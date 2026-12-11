/* Node 20+: selected federal source watcher. Never applies or certifies tax rules. */
'use strict';
const {createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {parseArgs}=require('node:util');
const SCHEMA_VERSION=1;
const SCOPE='Selected U.S. federal corporate tax sources';
const MAX_BYTES=4*1024*1024;
const hash=text=>createHash('sha256').update(text).digest('hex');
const config=new URL('https://www.federalregister.gov/api/v1/documents.json');
for(const [key,value] of [
  ['conditions[agencies][]','internal-revenue-service'],['conditions[type][]','RULE'],
  ['conditions[term]','corporation'],['order','newest'],['per_page','40'],
  ...['document_number','publication_date','title','html_url','type'].map(field=>['fields[]',field])
]) config.searchParams.append(key,value);
const area=text=>text.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1];
function instructions(text){
  const main=area(text);
  if(!main||!/instructions for form\s*1120\b/i.test(main.replace(/<[^>]*>/g,' ')))
    throw new Error('Expected Form 1120 instructions not found.');
  const normalized=main.replace(/<!--[\s\S]*?-->/g,' ')
    .replace(/<(script|style|nav)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
    .replace(/<[^>]+>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();
  if(normalized.length<100)throw new Error('Instructions unexpectedly short.');
  return {fingerprint:hash(normalized),notes:'Tracked normalized instructions text; changes may be editorial.'};
}
function bulletins(text){
  const htmlIssues=[...text.matchAll(/\/irb\/(\d{4}-\d{2})_IRB\b/gi)].map(m=>m[1]);
  const pdfIssues=[...text.matchAll(/\/pub\/irs-irbs\/irb(\d{2}-\d{2})\.pdf\b/gi)].map(m=>'20'+m[1]);
  const found=[...new Set([...htmlIssues,...pdfIssues])].sort().reverse().slice(0,25);
  if(!found.length)throw new Error('No Internal Revenue Bulletin issue links found.');
  return {fingerprint:hash(JSON.stringify(found)),notes:'Latest indexed issue: '+found[0]+'. New issues require relevance review.'};
}
function federalRegister(text){
  const payload=JSON.parse(text);
  if(!payload||!Array.isArray(payload.results)||!Number.isInteger(payload.count)||
     payload.count<0||payload.count<payload.results.length||(payload.count>0&&!payload.results.length))
    throw new Error('Unexpected Federal Register search response.');
  const docs=payload.results.map(x=>{
    if(!x||!/^\d{4}-\d{4,6}$/.test(x.document_number)||!/^\d{4}-\d{2}-\d{2}$/.test(x.publication_date)||
        typeof x.title!=='string'||!x.title||x.type!=='Rule')
      throw new Error('Missing expected final-rule publication metadata.');
    return [x.document_number,x.publication_date,x.title.replace(/\s+/g,' ').trim()];
  }).sort((a,b)=>a[0].localeCompare(b[0]));
  const latest=docs.map(x=>x[1]).sort().at(-1);
  return {fingerprint:hash(JSON.stringify(docs)),notes:docs.length
    ?'IRS final rules matching “corporation”; newest '+latest+'. Limited to 40 results.'
    :'No matches for the curated search; not a completeness signal.'};
}
const SOURCES=[
  {id:'irs-1120',label:'IRS Form 1120 instructions',url:'https://www.irs.gov/instructions/i1120',normalize:instructions},
  {id:'irs-irb',label:'IRS Internal Revenue Bulletin index',url:'https://www.irs.gov/internal-revenue-bulletins',normalize:bulletins},
  {id:'federal-register',label:'Federal Register · selected IRS final rules',url:config.href,normalize:federalRegister}
];
function validReport(report){
  if(!report||report.schemaVersion!==SCHEMA_VERSION||!Array.isArray(report.sources)||
     report.sources.length!==SOURCES.length||new Set(report.sources.map(s=>s?.id)).size!==SOURCES.length||
     report.sources.some(s=>!s||!SOURCES.some(x=>x.id===s.id)||
       ![s.fingerprint,s.baselineFingerprint].every(f=>f===null||/^[a-f0-9]{64}$/.test(f))||
       (s.lastSuccessAt!==null&&!Number.isFinite(Date.parse(s.lastSuccessAt)))||
       (s.fingerprint===null)!==(s.baselineFingerprint===null)))
    throw new Error('Prior report is invalid; keep it for inspection rather than resetting the baseline.');
  return report;
}
async function textBounded(response){
  if(Number(response.headers?.get('content-length')||0)>MAX_BYTES)throw new Error('Source response exceeded size limit.');
  if(!response.body?.getReader){
    const value=await response.text();
    if(Buffer.byteLength(value)>MAX_BYTES)throw new Error('Source response exceeded size limit.');
    return value;
  }
  const decoder=new TextDecoder(), reader=response.body.getReader();
  let bytes=0, output='';
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    bytes+=value.byteLength;
    if(bytes>MAX_BYTES){await reader.cancel();throw new Error('Source response exceeded size limit.');}
    output+=decoder.decode(value,{stream:true});
  }
  return output+decoder.decode();
}
async function checkSources({previous=null,fetchImpl=fetch,now=new Date(),timeoutMs=8000}={}){
  if(previous)validReport(previous);
  const checkedAt=now.toISOString();
  const sources=await Promise.all(SOURCES.map(async source=>{
    const {id,label,url}=source;
    const prior=previous?.sources.find(x=>x.id===id);
    try{
      const response=await fetchImpl(url,{signal:AbortSignal.timeout(timeoutMs)});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const final=response.url?new URL(response.url):null;
      if(final&&(final.protocol!=='https:'||final.hostname!==new URL(url).hostname))
        throw new Error('Unexpected source redirect.');
      const data=source.normalize(await textBounded(response));
      const baselineFingerprint=prior?.baselineFingerprint??data.fingerprint;
      const differs=baselineFingerprint!==data.fingerprint;
      const pendingChange=differs||prior?.pendingChange===true;
      if(pendingChange&&!differs)data.notes+=' Source returned to baseline; earlier activity still requires review.';
      return {id,label,url,status:prior?.baselineFingerprint?(pendingChange?'changed':'no-change-detected'):'baseline-established',
        checkedAt,lastSuccessAt:checkedAt,...data,baselineFingerprint,pendingChange};
    }catch(error){
      const fingerprint=prior?.fingerprint??null,baselineFingerprint=prior?.baselineFingerprint??null;
      return {id,label,url,status:'unavailable',checkedAt,
        lastSuccessAt:prior?.lastSuccessAt??null,fingerprint,baselineFingerprint,pendingChange:prior?.pendingChange===true||fingerprint!==baselineFingerprint,
        notes:'Source not verified: '+String(error?.message||error).slice(0,140)};
    }
  }));
  const incomplete=sources.some(s=>s.status==='unavailable');
  const status=sources.some(s=>s.pendingChange)?'review-required':incomplete?'check-incomplete':
    sources.some(s=>s.status==='baseline-established')?'baseline-established':'no-change-detected';
  return {schemaVersion:SCHEMA_VERSION,checkedAt,scope:SCOPE,status,incomplete,sources};
}
if(require.main===module){
  (async()=>{
    const {positionals}=parseArgs({allowPositionals:true});
    if(positionals.length>1)throw new Error('Usage: node rules-check.cjs [previous-report.json]');
    const previous=positionals[0]?JSON.parse(readFileSync(positionals[0],'utf8')):null;
    const report=await checkSources({previous});
    process.stdout.write(JSON.stringify(report,null,2)+'\n');
    if(report.incomplete)process.exitCode=2;
  })().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={checkSources,SOURCES};
