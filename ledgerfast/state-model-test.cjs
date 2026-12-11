'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const model=require('./state-model.js');

test('Atlas has Florida HQ and 10 distinct distributor states whose receipts reconcile to the original $72M',()=>{
  const r=model.calculate(1125000000);
  assert.equal(r.rows.length,11);
  assert.equal(new Set(r.rows.map(x=>x.id)).size,11);
  assert.deepEqual(r.rows.filter(x=>x.role==='Headquarters').map(x=>x.id),['FL']);
  assert.equal(r.rows.filter(x=>x.role==='Distributor').length,10);
  assert.equal(r.rows.reduce((s,x)=>s+x.weight,0),100);
  assert.equal(r.receipts,7200000000);
  assert.equal(r.rows.reduce((s,x)=>s+x.receipts,0),r.receipts);
});

test('example independently reconciles different calculation bases and the sum in exact cents',()=>{
  const r=model.calculate(1125000000),s=Object.fromEntries(r.rows.map(x=>[x.id,x]));
  assert.deepEqual([s.FL.receipts,s.FL.base,s.FL.amount],[504000000,73750000,3687500]);
  assert.deepEqual([s.TX.receipts,s.TX.base,s.TX.amount],[936000000,655200000,4258800]);
  assert.deepEqual([s.OH.receipts,s.OH.base,s.OH.amount],[648000000,348000000,870000]);
  assert.deepEqual([s.WA.receipts,s.WA.base,s.WA.amount],[504000000,504000000,2268000]);
  assert.equal(new Set(r.rows.map(x=>x.basis)).size,3);
  assert.equal(r.illustrativeTotal,60471800);
});

test('federal figure changes income proxies only; a loss is not a refund and invalid cents are refused',()=>{
  const before=model.calculate(1125000000),after=model.calculate(-100),zero={};
  for(const x of after.rows)zero[x.id]=x;
  for(const x of before.rows){
    assert.equal(zero[x.id].amount,x.basis==='income'?0:x.amount);
    assert.equal(zero[x.id].receipts,x.receipts);
    assert.match(x.note,/fictional demo rate/);
  }
  for(const invalid of [NaN,Infinity,'123',1.1,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>model.calculate(invalid),/integer cents/);
});
