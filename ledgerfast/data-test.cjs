const assert=require('node:assert/strict');
const test=require('node:test');
const Atlas=require('./data.js');
const {createBook}=require('./engine.js');

test('the 11 synthetic regions reconcile to the $101.1M trial balance',()=>{
  assert.equal(Atlas.rows.length,198);
  assert.equal(new Set(Atlas.rows.map(x=>x.distributor)).size,11);
  const accounts=new Map(Atlas.accounts.map(a=>[a.id,a]));
  const sides={debit:0,credit:0};
  for(const r of Atlas.rows) sides[accounts.get(r.account).side]+=r.cents;
  assert.deepEqual(sides,{debit:10110000000,credit:10110000000});
  for(const a of Atlas.accounts)
    assert.equal(Atlas.rows.filter(r=>r.account===a.id).reduce((s,r)=>s+r.cents,0),a.cents);
});

test('baseline and scenario exact independently specified expected values, summary and 237,600 source allocations',()=>{
  for(const rows of [Atlas.rows,Atlas.expandRows()]){
    const book=createBook({...Atlas,rows});
    const before=book.summary();
    assert.equal(before.bookIncome,1140000000);
    assert.equal(before.taxableIncome,1125000000);
    assert.equal(before.illustrativeTax,236250000);
    const after=book.setAdjustment('tax-dep',-190000000);
    assert.equal(after.bookIncome,before.bookIncome);
    assert.equal(after.taxableIncome,1105000000);
    assert.equal(after.illustrativeTax,232050000);
    assert.equal(after.illustrativeTax-before.illustrativeTax,-4200000);
    assert.equal(book.verify(),true);
  }
});
