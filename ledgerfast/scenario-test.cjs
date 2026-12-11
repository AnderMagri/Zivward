const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const fs=require('node:fs');
const engine=require('./engine.js');
const AtlasData=require('./data.js');
const scenario=require('./scenario.js');
test('Atlas rates and edited adjustments yield exact independent expected figures',()=>{
  const book=engine.createBook(AtlasData);
  assert.deepEqual(scenario.compare(book.summary(),2100),{
    previous:236250000,proposed:258750000,delta:22500000,taxableIncome:1125000000,currentRate:2100,proposedRate:2300
  });
  book.setAdjustment('tax-dep',-190000000);
  const current={data:AtlasData,meta:{id:'atlas'},edits:{'tax-dep':-190000000,'book-dep':140000000,'non-deduct':15000000}};
  const copy=scenario.buildCopy(current,'copy');
  assert.equal(engine.createBook(copy.data).summary().illustrativeTax,254150000);
  assert.equal(book.summary().illustrativeTax,232050000);
  assert.equal(AtlasData.rateBps,2100);
  assert.notEqual(copy.data.rows,AtlasData.rows);
  assert.equal(scenario.compare({taxableIncome:-1000},2100).delta,0);
});
class El {
  constructor(){this.children=[];this.handlers={};this.attributes={};this.value='';this.textContent='';this.hidden=false;this.classList={toggle:(n,v)=>{this.attributes[n]=v;}};}
  append(e){this.children.push(e);}add(e){if(!this.children.length)this.value=e.value;this.append(e);}
  replaceChildren(){this.children=[];}addEventListener(n,cb){this.handlers[n]=cb;}
  setAttribute(k,v){this.attributes[k]=v;}removeAttribute(k){delete this.attributes[k];}
  focus(){} get selectedOptions(){return this.children.filter(e=>e.value===this.value);}
}
test('comparison and test copy in actual app wiring preserve original, including prior edits',()=>{
  const html=fs.readFileSync('index.html','utf8');
  const nodes=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,new El()]));
  const document={getElementById:id=>nodes[id],createElement:()=>new El(),body:new El()};
  const window={AtlasData,TaxEngine:engine};
  vm.runInNewContext(fs.readFileSync('app.js','utf8'),{document,window,Option:function(textContent,value){Object.assign(this,{textContent,value});},performance,requestAnimationFrame:fn=>fn()});
  window.LedgerRuleScenario=scenario.setup(document,window.LedgerReview);
  window.LedgerReview.open(window.LedgerReview.demo);
  const text=id=>nodes[id].textContent;
  const click=id=>nodes[id].handlers.click();
  const edit=amount=>{nodes.depreciation.value=amount;nodes['edit-form'].handlers.submit({preventDefault(){}});};
  click('compare-rate');
  assert.equal(text('diff-tax-delta'),'+$225,000');
  assert.equal(text('tax-value'),'$2,362,500');
  edit('1900000');assert.equal(text('diff-tax-delta'),'+$221,000');
  click('scenario-apply');
  assert.equal(text('tax-value'),'$2,541,500');
  assert.equal(text('workbench-rate'),'23% demo rate');
  assert.equal(nodes['scenario-original'].hidden,false);
  edit('2000000');
  assert.equal(text('tax-value'),'$2,518,500');
  click('scenario-original');
  assert.equal(text('tax-value'),'$2,320,500');
  assert.match(window.LedgerReview.report(),/demo v1 at 21%/);
});
