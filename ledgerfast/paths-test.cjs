/* Same books, same inputs, same answer: sample, CSV, XLSX and a CSV with a contra-revenue account.
   Runs the real app.js + intake.js against a stub DOM; expected values are hand-computed, not read from the engine. */
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const fs=require('node:fs');
class El {
  constructor(){this.children=[];this.handlers={};this.attributes={};this.value='';this.textContent='';this.hidden=false;this.disabled=false;this.dataset={};this.classList={toggle:(n,v)=>{this.attributes[n]=v;}};}
  append(e){this.children.push(e);}
  add(e){if(!this.children.length)this.value=e.value;this.append(e);}
  replaceChildren(){this.children=[];}
  addEventListener(n,cb){this.handlers[n]=cb;}
  setAttribute(k,v){this.attributes[k]=v;}
  removeAttribute(k){delete this.attributes[k];}
  focus(){}
  get selectedOptions(){return this.children.filter(e=>e.value===this.value);}
}
function boot(){
  const html=fs.readFileSync('index.html','utf8');
  const nodes=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,new El()]));
  const doc={getElementById:id=>nodes[id],createElement:()=>new El(),body:new El(),documentElement:new El()};
  const win={AtlasData:require('./data.js'),TaxEngine:require('./engine.js'),TrialImport:require('./importer.js'),TrialWorkbook:require('./workbook.js'),scrollTo(){}};
  const ctx={document:doc,window:win,Option:function(textContent,value){Object.assign(this,{textContent,value});},
    performance,requestAnimationFrame:fn=>fn(),matchMedia:()=>({matches:false}),localStorage:{getItem(){return null},setItem(){}}};
  for(const js of ['app.js','intake.js'])vm.runInNewContext(fs.readFileSync(js,'utf8'),ctx);
  return {nodes,win};
}
// Hand-computed: book income $11.4M; add-backs $1.4M and $150,000; 21% half-up after a $0 floor.
const EXPECTED=[
  {deduction:null,taxable:'$11,250,000',tax:'$2,362,500'},
  {deduction:'1,900,000',taxable:'$11,050,000',tax:'$2,320,500'},
  {deduction:'1,700,000.50',taxable:'$11,249,999.50',tax:'$2,362,499.90'}, // 2,362,499.895 rounds half up
  {deduction:'100,000,000',taxable:'−$87,050,000',tax:'$0'}                   // a loss is floored at $0 tax
];
function walk({nodes,win}){
  const seen=[];
  for(const step of EXPECTED){
    if(step.deduction){nodes.depreciation.value=step.deduction;nodes['edit-form'].handlers.submit({preventDefault(){}});}
    assert.equal(nodes['edit-error'].textContent,'');
    assert.equal(nodes['check-label'].textContent,'Independent recheck matched');
    seen.push({taxable:nodes['taxable-value'].textContent,tax:nodes['tax-value'].textContent,
      book:nodes['book-value'].textContent,summary:win.LedgerReview.current().summary});
  }
  return seen;
}
async function importCSV(env,csv,company){
  const {nodes}=env;
  nodes.back.handlers.click();
  nodes['trial-file'].files=[{name:'atlas.csv',size:csv.length,text:async()=>csv}];
  await nodes['trial-file'].handlers.change();
  return confirm(env,company);
}
function confirm({nodes},company){
  for(const [id,value] of Object.entries({'import-company':company,'import-period':'2025-12-31','import-basis':'Accrual',
    'import-book-dep':'1,400,000','import-tax-dep':'1,700,000','import-nondeduct':'150,000'}))nodes[id].value=value;
  nodes['confirm-import'].handlers.submit({preventDefault(){}});
  assert.equal(nodes['confirm-error'].textContent,'');
  assert.equal(nodes['company-title'].textContent,company);
}
test('sample, CSV, XLSX and contra-revenue CSV give identical figures for identical inputs',async()=>{
  const env=boot(),{nodes}=env;
  nodes.sample.handlers.click();
  const sample=walk(env);
  sample.forEach((row,i)=>{assert.equal(row.taxable,EXPECTED[i].taxable);assert.equal(row.tax,EXPECTED[i].tax);assert.equal(row.book,'$11,400,000');});

  const csv=fs.readFileSync('Atlas-Trial-Balance.csv','utf8');
  await importCSV(env,csv,'Atlas via CSV');
  assert.deepEqual(walk(env),sample);

  // Contra revenue: $72.5M sales less a $500,000 debit-side returns account is the same $72M of revenue.
  const contra=csv.replace('4000,Auto-parts sales,,72000000.00,revenue','4000,Auto-parts sales,,72500000.00,revenue\r\n4010,Sales returns,500000.00,,revenue');
  assert.notEqual(contra,csv);
  await importCSV(env,contra,'Atlas with returns');
  assert.match(nodes['import-balance'].textContent,/Balanced/);
  assert.deepEqual(walk(env).map(({summary,...shown})=>shown),sample.map(({summary,...shown})=>shown));

  nodes.back.handlers.click();
  const bytes=fs.readFileSync('Atlas-Sample.xlsx');
  nodes['trial-file'].files=[{name:'Atlas-Sample.xlsx',size:bytes.length,arrayBuffer:async()=>bytes}];
  await nodes['trial-file'].handlers.change();
  nodes['workbook-preview'].handlers.click();
  confirm(env,'Atlas via XLSX');
  assert.deepEqual(walk(env),sample);
});
test('an import cannot open without the bridge, and the depreciation hint points at the book expense',async()=>{
  const env=boot(),{nodes}=env;
  const csv=fs.readFileSync('Atlas-Trial-Balance.csv','utf8');
  nodes['trial-file'].files=[{name:'atlas.csv',size:csv.length,text:async()=>csv}];
  await nodes['trial-file'].handlers.change();
  assert.match(nodes['bridge-hint'].textContent,/5400 \$1,400,000/);
  for(const [id,value] of Object.entries({'import-company':'No bridge','import-period':'2025-12-31','import-basis':'Accrual'}))nodes[id].value=value;
  nodes['confirm-import'].handlers.submit({preventDefault(){}});
  assert.match(nodes['confirm-error'].textContent,/all three book-to-tax inputs/);
  Object.assign(nodes['import-book-dep'],{value:'-5'});nodes['import-tax-dep'].value='0';nodes['import-nondeduct'].value='0';
  nodes['confirm-import'].handlers.submit({preventDefault(){}});
  assert.match(nodes['confirm-error'].textContent,/from \$0 to \$100 million/);
  assert.notEqual(nodes['company-title'].textContent,'No bridge');
});
test('money always shows whole dollars or exactly two decimals, with one minus sign',()=>{
  const {formatUSD}=require('./engine.js');
  for(const [cents,text] of [[0,'$0'],[-0,'$0'],[5,'$0.05'],[150,'$1.50'],[236249990,'$2,362,499.90'],[-170000000,'−$1,700,000'],[100000,'$1,000']])
    assert.equal(formatUSD(cents),text);
  assert.throws(()=>formatUSD(1.5));
});
