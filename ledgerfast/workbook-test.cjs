const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const W=require('./workbook.js');
const {createBook}=require('./engine.js');
const {build}=require('./workbook-fixture.cjs');
const X=require('./vendor/xlsx.mini.min.js');
function extract(tab,overrides={}){
  const headerRow=W.suggest(tab);
  return W.extract(tab,{headerRow,endRow:tab.range.e.r+1,columns:W.headings(tab,headerRow).guess,...overrides});
}
test('bundled native workbook lists sheets, selects trial balance, runs from real XLSX bytes',()=>{
  for(const bytes of [readFileSync('Atlas-Sample.xlsx'),build()]){
    const w=W.open(bytes);
    assert.deepEqual(w.names,['Start Here','Trial Balance','Workpapers','State Receipts']);
    const tab=W.sheet(w,'Trial Balance');
    assert.equal(W.suggest(tab),4);
    const sample=extract(tab);
    assert.equal(sample.accounts.length,18);
    assert.equal(sample.debit,10110000000);
    assert.equal(sample.credit,10110000000);
    assert.equal(sample.accounts[0].sourceRow,5);
    const model=createBook({...sample,rateBps:2100,adjustments:[]});
    assert.equal(model.summary().bookIncome,1140000000);
  }
});
test('cached Excel formula is identified; missing cached value is refused',()=>{
  const b=X.utils.book_new(),s=X.utils.aoa_to_sheet([['Code','Description','Debit','Credit'],['001','Cash',100,null],['004','Sales',null,100]]);
  s.C2={t:'n',f:'50+50',v:100};
  X.utils.book_append_sheet(b,s,'TB');
  const tab=W.sheet(W.open(X.write(b,{type:'buffer',bookType:'xlsx'})),'TB');
  const parsed=extract(tab);
  assert.deepEqual(parsed.formulaCells,['C2']);
  assert.equal(parsed.accounts[0].id,'001');
  delete tab.ws.C2.v;
  assert.throws(()=>extract(tab),/C2.*without a saved value/);
});
test('requires unique mapped columns, explicit totals exclusion, and real XLSX input',()=>{
  assert.throws(()=>W.open(new Uint8Array(40)),/supported XLSX/);
  const b=X.utils.book_new(),s=X.utils.aoa_to_sheet([['A x','B y','C z','D w'],['001','Cash',100,null],['002','Sales',null,100],[null,'Total',100,100]]);
  X.utils.book_append_sheet(b,s,'TB');
  const tab=W.sheet(W.open(X.write(b,{type:'buffer',bookType:'xlsx'})),'TB');
  const columns={account:0,name:1,debit:2,credit:3,kind:null};
  assert.throws(()=>extract(tab,{columns}),/Worksheet row 4/);
  assert.throws(()=>extract(tab,{columns:{...columns,credit:2},endRow:3}),/different columns/);
  assert.equal(extract(tab,{columns,endRow:3}).debit,10000);
});
