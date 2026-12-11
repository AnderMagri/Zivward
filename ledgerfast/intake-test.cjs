/* Tests the actual browser scripts with a simulated DOM; not a rendering test. */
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
test('intake validates, opens or revisits fixed snapshots, and switches themes',async()=>{
  const html=fs.readFileSync('index.html','utf8');
  const nodes=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,new El()]));
  const doc={getElementById:id=>nodes[id],createElement:()=>new El(),body:new El(),documentElement:new El()};
  const win={AtlasData:require('./data.js'),TaxEngine:require('./engine.js'),TrialImport:require('./importer.js'),TrialWorkbook:require('./workbook.js'),scrollTo(){}};
  const ctx={document:doc,window:win,Option:function(textContent,value){Object.assign(this,{textContent,value});},
    performance,requestAnimationFrame:fn=>fn(),matchMedia:()=>({matches:false}),localStorage:{getItem(){return null},setItem(){}}};
  for(const js of ['app.js','intake.js'])vm.runInNewContext(fs.readFileSync(js,'utf8'),ctx);
  nodes['theme-toggle'].handlers.click();assert.equal(doc.documentElement.dataset.theme,'dark');
  nodes['theme-toggle'].handlers.click();assert.equal(doc.documentElement.dataset.theme,'light');
  nodes.sample.handlers.click();assert.equal(nodes['tax-value'].textContent,'$2,362,500');
  nodes.back.handlers.click();
  const importText=csv=>{
    nodes['trial-file'].files=[{name:'trial.csv',size:csv.length,text:async()=>csv}];
    return nodes['trial-file'].handlers.change();
  };
  const intake='account,name,debit,credit\n100,Cash,100,0\n400,Revenue,0,';
  await importText(intake+'90\n');
  assert.equal(nodes['confirm-button'].disabled,true);
  assert.match(nodes['import-balance'].textContent,/Out of balance/);
  await importText(intake+'100\n');
  assert.match(nodes['mapping-summary'].textContent,/2 need a category/);
  const mapping=nodes['mapping-rows'].children;
  for(const [index,kind] of ['balance','revenue'].entries()){
    const select=mapping[index].children[3].children[0];select.value=kind;select.handlers.change();
  }
  assert.equal(nodes['confirm-button'].disabled,false);
  for(const [id,value] of Object.entries({'import-company':'Test Corp','import-period':'2025-12-31','import-basis':'Accrual','import-status':'Preliminary'}))
    nodes[id].value=value;
  const commit=()=>nodes['confirm-import'].handlers.submit({preventDefault(){}});
  const bridge=(book,tax,nd)=>{nodes['import-book-dep'].value=book;nodes['import-tax-dep'].value=tax;nodes['import-nondeduct'].value=nd;};
  commit();
  assert.match(nodes['confirm-error'].textContent,/book-to-tax inputs/);
  bridge('0','0','0');commit();
  assert.equal(nodes['company-title'].textContent,'Test Corp');
  assert.equal(nodes['book-value'].textContent,'$100');
  assert.match(win.LedgerReview.report(),/Snapshot v1/i);
  nodes.back.handlers.click();
  await importText('account,name,kind,debit,credit\n100,Cash,balance,125,0\n400,Revenue,revenue,0,125\n');
  nodes['import-status'].value='Adjusted';bridge('0','0','0');commit();
  assert.equal(nodes['book-value'].textContent,'$125');
  assert.match(nodes['snapshot-diff'].textContent,/2 account changes from v1/);
  assert.match(win.LedgerReview.report(),/Snapshot v2/i);
  nodes.back.handlers.click();
  nodes['snapshot-links'].children.at(-1).handlers.click();
  assert.equal(nodes['book-value'].textContent,'$100');
  assert.match(win.LedgerReview.report(),/Snapshot v1/i);
  nodes.back.handlers.click();
  const sample=fs.readFileSync('Atlas-Sample.xlsx');
  nodes['trial-file'].files=[{name:'Atlas-Sample.xlsx',size:sample.length,arrayBuffer:async()=>sample}];
  await nodes['trial-file'].handlers.change();
  assert.equal(nodes['workbook-step'].hidden,false);
  assert.equal(nodes['workbook-sheet'].value,'Trial Balance');
  assert.equal(nodes['workbook-header'].value,'4');
  nodes['workbook-preview'].handlers.click();
  assert.match(nodes['import-balance'].textContent,/Balanced/);
  assert.match(nodes['mapping-rows'].children[0].children[0].textContent,/row 5/);
  nodes['import-company'].value='Atlas Excel test';
  bridge('1,400,000','1,700,000','150,000');
  commit();
  assert.equal(nodes['book-value'].textContent,'$11,400,000');
  assert.equal(nodes['tax-value'].textContent,'$2,362,500');
  assert.match(win.LedgerReview.report(),/Source workbook: Atlas-Sample.xlsx \| Sheet: Trial Balance/);
});
