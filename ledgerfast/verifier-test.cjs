/* Verifier power and stale-state tests.
   1. Inject known defects into the fast path; the in-app recheck (not just the fixtures) must catch each one.
   2. Rapid edits on a large book must never let an older recheck speak for a newer figure.
   3. A failed recheck must withhold the figures on screen and in the exported report. */
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const fs=require('node:fs');
const Atlas=require('./data.js');
const SOURCE=fs.readFileSync('engine.js','utf8');
function load(source){const ctx={};vm.runInNewContext(source,ctx);return ctx.TaxEngine;}
// Each edit sequence exercises: a normal edit, a second edit of the same input, a half-cent rounding case and a loss.
const EDITS=[-190000000,-170000050,-10000000000,-190000000];
function caught(engine){
  const book=engine.createBook(Atlas);
  if(!book.verify())return true;
  for(const cents of EDITS){book.setAdjustment('tax-dep',cents);if(!book.verify())return true;}
  return false;
}
const MUTATIONS=[
  ['fast path forgets to remove the old value','BigInt(cached.netAdjustments) - BigInt(liveAmounts.get(id)) + BigInt(cents)','BigInt(cached.netAdjustments) + BigInt(cents)'],
  ['fast path does not store the new input','        liveAmounts.set(id, cents);\n','\n'],
  ['tax truncates instead of rounding half up','+5000n)/10000n',')/10000n'],
  ['adjustment sign flipped','add(bookIncome, netAdjustments)','add(bookIncome, -netAdjustments)'],
  ['zero floor removed','BigInt(Math.max(0,taxableIncome))','BigInt(taxableIncome)'],
  ['balance-sheet rows counted as expenses',"if (kind === 'expense') expenses = add(","if (kind !== 'revenue') expenses = add("]
];
test('unmodified engine passes the recheck through every edit',()=>{
  assert.equal(caught(load(SOURCE)),false);
});
for(const [name,from,to] of MUTATIONS){
  test('recheck catches injected defect: '+name,()=>{
    assert.equal(SOURCE.split(from).length,2,'mutation target must appear exactly once; update this test if engine.js changed');
    assert.equal(caught(load(SOURCE.replace(from,to))),true);
  });
}

class El {
  constructor(){this.children=[];this.handlers={};this.attributes={};this.value='';this.textContent='';this.hidden=false;this.classList={toggle:(n,v)=>{this.attributes[n]=!!v;}};}
  append(e){this.children.push(e);}add(e){if(!this.children.length)this.value=e.value;this.append(e);}
  replaceChildren(){this.children=[];}addEventListener(n,cb){this.handlers[n]=cb;}
  setAttribute(k,v){this.attributes[k]=v;}removeAttribute(k){delete this.attributes[k];}focus(){}
  get selectedOptions(){return this.children.filter(e=>e.value===this.value);}
}
function boot(engine){
  const html=fs.readFileSync('index.html','utf8');
  const nodes=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,new El()]));
  const frames=[];
  const window={AtlasData:Atlas,TaxEngine:engine};
  vm.runInNewContext(fs.readFileSync('app.js','utf8'),{document:{getElementById:id=>nodes[id],createElement:()=>new El(),body:new El()},
    window,Option:function(t,v){Object.assign(this,{textContent:t,value:v});},performance,requestAnimationFrame:fn=>frames.push(fn)});
  const flush=()=>{while(frames.length)frames.shift()();};
  const edit=v=>{nodes.depreciation.value=v;nodes['edit-form'].handlers.submit({preventDefault(){}});};
  return {nodes,window,flush,edit,frames};
}
test('large book: figures are marked while rechecking, and a stale recheck is dropped',()=>{
  const real=require('./engine.js');let calls=0;
  const counting={...real,createBook(cfg){const b=real.createBook(cfg);const verify=b.verify;b.verify=()=>{calls++;return verify();};return b;}};
  const {nodes,window,flush,edit}=boot(counting);
  window.LedgerReview.open({meta:{id:'big',company:'Atlas 54k rows',period:'2025-12-31',basis:'Accrual',stage:'Synthetic',revision:1},
    data:{...Atlas,rows:Atlas.expandRows(300)}});
  flush();calls=0;
  edit('1,900,000');
  assert.equal(nodes['check-label'].textContent,'Rechecking…');
  assert.equal(nodes.metrics.attributes.pending,true);
  edit('2,000,000');                       // second edit before the first recheck runs
  flush();
  assert.equal(calls,1,'the stale recheck for the first edit must not run');
  assert.equal(nodes['check-label'].textContent,'Independent recheck matched');
  assert.equal(nodes.metrics.attributes.pending,false);
  assert.equal(nodes['tax-value'].textContent,'$2,299,500');
});
test('small book: the recheck finishes before any figure is shown, so no pending frame is ever painted',()=>{
  const {nodes,edit,frames}=boot(require('./engine.js'));
  edit('1,900,000');
  assert.equal(frames.length,0);
  assert.equal(nodes['check-label'].textContent,'Independent recheck matched');
});
test('a failed recheck withholds figures on screen, in the trail, the state sandbox and the report',()=>{
  const real=require('./engine.js');
  const failing={...real,createBook(cfg){const b=real.createBook(cfg);b.verify=()=>false;return b;}};
  const {nodes,window,edit}=boot(failing);
  window.AtlasStateModel=require('./state-model.js');
  window.LedgerReview.open(window.LedgerReview.demo);
  edit('1,900,000');
  for(const id of ['book-value','taxable-value','tax-value'])assert.equal(nodes[id].textContent,'Withheld');
  assert.equal(nodes['check-label'].textContent,'Recheck failed — figures withheld');
  assert.match(nodes['source-tax'].textContent,/Withheld/);
  assert.equal(nodes['state-total'].textContent,'Withheld');
  assert.equal(nodes['state-rows'].children.length,0);
  assert.equal(nodes['bridge-rows'].children.at(-1).children[1].textContent,'Withheld');
  const report=window.LedgerReview.report();
  assert.match(report,/FAILED/);
  assert.doesNotMatch(report,/\$2,320,500|\$11,050,000/);
});
