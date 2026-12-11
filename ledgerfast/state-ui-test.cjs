const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const fs=require('node:fs');
const data=require('./data.js');
const model=require('./state-model.js');
const engine=require('./engine.js');
const fixture=require('./workbook-fixture.cjs');

class El {
  constructor(){this.children=[];this.handlers={};this.attributes={};this.value='';this.textContent='';this.hidden=false;this.classList={toggle:(n,v)=>{this.attributes[n]=v;}};}
  append(e){this.children.push(e);}
  add(e){if(!this.children.length)this.value=e.value;this.append(e);}
  replaceChildren(){this.children=[];}
  addEventListener(n,cb){this.handlers[n]=cb;}
  setAttribute(k,v){this.attributes[k]=v;}
  removeAttribute(k){delete this.attributes[k];}
  focus(){}
  get selectedOptions(){return this.children.filter(e=>e.value===this.value);}
}
test('Atlas receipts tie to trial balance and the separate Excel source sheet',()=>{
  const byId=Object.fromEntries(data.rows.filter(r=>r.account==='4000').map(r=>[r.distributor,r.cents]));
  const result=model.calculate(1125000000);
  assert.equal(result.receipts,7200000000);
  assert.equal(result.rows.length,11);
  assert.equal(result.rows[0].id,'FL');
  assert.equal(result.rows[0].role,'Headquarters');
  for(const row of result.rows)assert.equal(row.receipts,byId[row.id],row.id);
  const X=require('./vendor/xlsx.mini.min.js');
  const w=X.read(fixture.build(),{type:'buffer'});
  const receipts=X.utils.sheet_to_json(w.Sheets['State Receipts'],{range:3});
  assert.equal(receipts.length,11);
  assert.equal(receipts.reduce((a,x)=>a+x['Receipts (USD)'],0),72000000);
});

test('Atlas-only UI recalculates income proxies but keeps receipts and margin estimates stable',()=>{
  const html=fs.readFileSync('index.html','utf8');
  const nodes=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,new El()]));
  const document={getElementById:id=>nodes[id],createElement:()=>new El(),body:new El()};
  const window={AtlasData:data,TaxEngine:engine,AtlasStateModel:model};
  vm.runInNewContext(fs.readFileSync('app.js','utf8'),{document,window,Option:function(textContent,value){Object.assign(this,{textContent,value});},performance,requestAnimationFrame:fn=>fn()});
  window.LedgerReview.open(window.LedgerReview.demo);
  assert.equal(nodes['state-sandbox'].hidden,false);
  assert.equal(nodes['state-total'].textContent,'$604,718');
  assert.equal(nodes['state-receipts'].textContent,'$72,000,000');
  const items=()=>Object.fromEntries(nodes['state-rows'].children.map(row=>[row.children[0].textContent,row.children[3].textContent]));
  const before=items();
  assert.equal(before['Florida · HQ'],'$36,875');
  nodes.depreciation.value='1900000';
  nodes['edit-form'].handlers.submit({preventDefault(){}});
  const after=items();
  assert.equal(after['Florida · HQ'],'$36,175');
  for(const state of ['Texas','Ohio','Washington'])assert.equal(after[state],before[state]);
  const snap=window.LedgerReview.demo;
  window.LedgerReview.open({meta:{...snap.meta,id:'independent',atlas:false},data:snap.data});
  assert.equal(nodes['state-sandbox'].hidden,true);
});
