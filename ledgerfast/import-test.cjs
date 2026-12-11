'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseTrialBalance,seedCSV}=require('./importer.js');
const header='account,name,debit,credit,kind\n';
const parse=rows=>parseTrialBalance(header+rows);
test('Atlas example round-trips and reconciles',()=>{
  const atlas=require('./data.js');
  const data=parseTrialBalance(seedCSV(atlas));
  assert.deepEqual(data.accounts,atlas.accounts);
  assert.equal(data.debit,10_110_000_000);
  assert.equal(data.credit,data.debit);
  assert.deepEqual(data.unmapped,[]);
  assert.equal(data.rows.length,18);
});
test('BOM, CRLF, leading zeros, comma amounts, escaped quotes and line breaks',()=>{
  const data=parseTrialBalance('\uFEFFaccount,name,debit,credit,kind\r\n0042,"Cash, \"A\"",1.50,,balance\r\n01,"Prior\nperiod",,"$1,003.50",\r\n03,Loss,1002,0,expense'.replace('"A"','""A""'));
  assert.equal(data.debit,100350);
  assert.equal(data.credit,100350);
  assert.equal(data.accounts[0].id,'0042');
  assert.equal(data.accounts[0].name,'Cash, "A"');
  assert.equal(data.accounts[1].name,'Prior\nperiod');
  assert.deepEqual(data.unmapped,['01']);
});
test('optional kind and zero handling',()=>{
  const data=parseTrialBalance('credit,account,name,debit\n0,01,No debit,\n,002,No credit,0');
  assert.equal(data.accounts[0].side,'credit');
  assert.equal(data.accounts[1].side,'debit');
  assert.deepEqual(data.unmapped,['01','002']);
});
test('unbalanced amounts are reported, not rejected',()=>{
  assert.equal(parse('1,Balance,1,,balance').debit,100);
  assert.equal(parse('1,Balance,1,,balance').credit,0);
});
test('invalid rows are rejected with a useful error',()=>{
  for(const [rows,message] of [
    ['1,A,1,,balance\n1,B,,1,balance',/duplicate account/],
    ['1,A,,,balance',/enter a debit or credit/],
    ['1,A,1,1,balance',/both be nonzero/],
    ['1,A,-1,,balance',/nonnegative/],
    ['1,A,0.001,,balance',/decimal places/],
    ['1,A,1.2e2,,balance',/dollar amount/],
    ['1,A,1,,stuff',/kind must be/],
    ['1,A,1,balance',/column count/],
    ['1,"A"Z,1,,balance',/closing quote/],
    ['1,"A,1,,balance',/unclosed/],
    ['1,A",1,,balance',/unexpected quote/],
    [',A,1,,balance',/required/],
    ['1,,1,,balance',/required/],
    ['1,A,90071992547409.91,,balance\n2,B,0.01,,balance',/total exceeds/],
    ['1,A,90071992547409.92,,balance',/safe amount limit/],
  ])assert.throws(()=>parse(rows),message,rows);
  assert.throws(()=>parseTrialBalance('account,account,name,debit,credit\n1,2,a,0,'),/duplicate column/);
  assert.throws(()=>parseTrialBalance('name,debit,credit\na,0,'),/Missing CSV column: account/);
  assert.throws(()=>parseTrialBalance('x'.repeat(2*1024*1024+1)),/2 MiB/);
});
