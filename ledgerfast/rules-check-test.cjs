'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {checkSources,SOURCES}=require('./rules-check.cjs');
const instructions='Instructions for Form 1120 complete financial reporting and corporate filing worksheets; keep source information for accurate review.';
const stage=(opts={})=>async url=>{
  const src=SOURCES.find(s=>s.url===url);
  if(opts.fail===src.id)return new Response('',{status:503});
  if(src.id==='irs-1120')return new Response('<main><h1>'+instructions+'</h1><p>'+(opts.edit||'2025')+'</p><script>'+ (opts.noise||'1')+'</script></main>');
  if(src.id==='irs-irb')return new Response('<a href="/pub/irs-irbs/irb'+(opts.issue||'2026-48').slice(2)+'.pdf">Link</a>');
  return Response.json({count:1,results:[{title:'Determination applicable to a corporation',type:'Rule',document_number:'2026-12345',publication_date:'2026-12-05'}]});
};
const now=new Date('2026-12-11T10:30:00Z');
test('creates baseline without claiming tax rules were updated; script noise does not change it',async()=>{
  const first=await checkSources({fetchImpl:stage(),now});
  assert.equal(first.schemaVersion,1);
  assert.equal(first.status,'baseline-established');
  assert.equal(first.sources.length,3);
  assert.equal(first.checkedAt,now.toISOString());
  assert.ok(first.sources.every(s=>s.fingerprint===s.baselineFingerprint&&!s.pendingChange));
  const next=await checkSources({previous:first,fetchImpl:stage({noise:'2'}),now});
  assert.equal(next.status,'no-change-detected');
});
test('changed source remains review required over repeat checks and an outage',async()=>{
  const before=await checkSources({fetchImpl:stage(),now});
  const second=await checkSources({previous:before,fetchImpl:stage({issue:'2026-49'}),now});
  assert.equal(second.status,'review-required');
  assert.equal(second.sources[1].status,'changed');
  const third=await checkSources({previous:second,fetchImpl:stage({issue:'2026-49'}),now});
  assert.equal(third.status,'review-required');
  const failed=await checkSources({previous:third,fetchImpl:stage({fail:'irs-irb'}),now:new Date('2026-12-12T10:30:00Z')});
  assert.equal(failed.status,'review-required');
  assert.equal(failed.incomplete,true);
  assert.equal(failed.sources[1].status,'unavailable');
  assert.equal(failed.sources[1].lastSuccessAt,now.toISOString());
  assert.equal(failed.sources[1].fingerprint,third.sources[1].fingerprint);
  const reverted=await checkSources({previous:failed,fetchImpl:stage(),now});
  assert.equal(reverted.status,'review-required');
  assert.match(reverted.sources[1].notes,/returned to baseline/);
});
test('a source outage without known changes cannot say no change detected',async()=>{
  const report=await checkSources({fetchImpl:stage({fail:'irs-1120'}),now});
  assert.equal(report.status,'check-incomplete');
  assert.equal(report.sources[0].fingerprint,null);
  assert.equal(report.sources[0].lastSuccessAt,null);
  assert.match(report.sources[0].notes,/503/);
});
test('malformed source and invalid prior report fail closed',async()=>{
  const malformed=await checkSources({fetchImpl:async()=>new Response('<p>no expected structure</p>'),now});
  assert.ok(malformed.sources.every(s=>s.status==='unavailable'));
  await assert.rejects(checkSources({previous:{schemaVersion:1,sources:[]},fetchImpl:stage(),now}),/Prior report is invalid/);
});
