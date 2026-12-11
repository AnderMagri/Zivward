const assert=require('node:assert/strict');
const {test}=require('node:test');
const {viewOf}=require('./rule-status.js');
const now=Date.parse('2026-12-11T00:00:00Z');
const source={label:'IRS',url:'https://www.irs.gov/internal-revenue-bulletins',status:'no-change-detected'};
const report={schemaVersion:1,checkedAt:'2026-12-09T00:00:00Z',status:'no-change-detected',sources:[source]};
test('fresh check does not imply rules are reviewed',()=>{
  const result=viewOf(report,now);
  assert.equal(result.label,'No changes detected');
  assert.match(result.message,/does not verify/);
});
test('pending source review and incomplete checks are not obscured',()=>{
  const result=viewOf({...report,sources:[{...source,status:'changed'},{...source,status:'unavailable'}]},now);
  assert.equal(result.label,'Source change: review needed');
  assert.match(result.message,/could not be checked/);
  assert.equal(viewOf({...report,status:'review-required',sources:[{...source,status:'unavailable',pendingChange:true}]},now).label,'Source change: review needed');
});
test('older source check is surfaced and unsafe links/future dates rejected',()=>{
  assert.match(viewOf({...report,checkedAt:'2026-11-01T00:00:00Z'},now).label,/older than 7 days/);
  assert.throws(()=>viewOf({...report,checkedAt:'2027-01-01T00:00:00Z'},now));
  for(const url of ['javascript:alert(1)','https://www.irs.gov.evil.example','https://example.com','https://someone@irs.gov'])
    assert.throws(()=>viewOf({...report,sources:[{...source,url}]},now));
});
