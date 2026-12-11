(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else api.setup(root.document);
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const official=[
    {label:'IRS Form 1120 and instructions',url:'https://www.irs.gov/forms-pubs/about-form-1120'},
    {label:'IRS Internal Revenue Bulletin',url:'https://www.irs.gov/internal-revenue-bulletins'},
    {label:'Federal Register: Internal Revenue Service',url:'https://www.federalregister.gov/agencies/internal-revenue-service'},
    {label:'U.S. public laws',url:'https://www.govinfo.gov/app/collection/PLAW'}
  ];
  const allowed=new Set(['irs.gov','www.irs.gov','federalregister.gov','www.federalregister.gov','govinfo.gov','www.govinfo.gov','api.congress.gov']);
  const statuses={
    'baseline-established':['Baseline recorded','A comparison baseline was recorded. This is not a review of applicability or implementation.'],
    'no-change-detected':['No changes detected','No changes were detected for the sources checked. This does not verify the calculation rules.'],
    'review-required':['Source change: review needed','One or more sources changed. The installed calculation has not changed.'],
    'check-incomplete':['Check incomplete','At least one source could not be checked. Do not interpret this as no change.']
  };
  const sourceStatuses={'baseline-established':'Baseline recorded','no-change-detected':'No change detected','changed':'Review needed','unavailable':'Could not check'};
  const iso=d=>typeof d==='string'&&Number.isFinite(Date.parse(d))&&/^\d{4}-\d{2}-\d{2}T/.test(d);
  function strictUrl(value){
    try{
      const u=new URL(value);
      return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&allowed.has(u.hostname)?u.href:null;
    }catch{return null;}
  }
  function viewOf(report,now=Date.now()){
    if(!report||report.schemaVersion!==1||!Object.hasOwn(statuses,report.status)||!iso(report.checkedAt)
       ||Date.parse(report.checkedAt)>now+300000||!Array.isArray(report.sources)||!report.sources.length||report.sources.length>30)
      throw new Error('This is not a valid version 1 source-check report.');
    const sources=report.sources.map(source=>{
      const url=strictUrl(source?.url);
      if(typeof source?.label!=='string'||!url||!Object.hasOwn(sourceStatuses,source.status))
        throw new Error('The report contains an unsupported source or status.');
      return {label:source.label.slice(0,120),url,status:sourceStatuses[source.status]};
    });
    const missed=report.sources.some(s=>s.status==='unavailable');
    const changed=report.status==='review-required'||report.sources.some(s=>s.status==='changed'||s.pendingChange===true);
    const outdated=now-Date.parse(report.checkedAt)>7*86400000;
    const status=changed?'review-required':missed?'check-incomplete':report.status;
    const [label,message]=statuses[status];
    return {label:(report.exampleOnly===true?'Example · ':'')+(outdated?label+' · Check older than 7 days':label),message:(report.exampleOnly===true?'Simulated report. ':'')+message+(missed&&changed?' At least one other source could not be checked.':''),
      checkedAt:report.checkedAt,sources,exampleOnly:report.exampleOnly===true,warning:outdated||missed||changed||status==='review-required'||status==='check-incomplete'};
  }
  function setup(document){
    const get=id=>document.getElementById(id);
    const output=get('rule-sources');
    function list(items){
      output.replaceChildren();
      for(const s of items){
        const li=document.createElement('li'),a=document.createElement('a');
        a.href=s.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=s.label;li.append(a);
        if(s.status)li.append(document.createTextNode(' · '+s.status));
        output.append(li);
      }
    }
    function checked(view){
      list(view.sources);
      get('rule-badge').textContent=view.label;
      get('rule-badge').classList.toggle('warning',view.warning);
      get('rule-checked').textContent=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(view.checkedAt))+' UTC';
      get('rule-message').textContent=view.message;
      get('rule-scope').textContent=view.exampleOnly?'Simulated example only':'Imported report · not authenticated';
    }
    list(official);
    let revision=0;
    const input=get('rule-file');
    input.addEventListener('change',async()=>{
      const file=input.files[0], requested=++revision;if(!file)return;
      get('rule-error').textContent='';
      try{
        if(!/\.json$/i.test(file.name)||file.size>250000)throw new Error('Choose a JSON report smaller than 250 KB.');
        const report=viewOf(JSON.parse(await file.text()));
        if(revision===requested)checked(report);
      }catch(err){
        if(revision===requested)get('rule-error').textContent=err.message;
      }finally{if(revision===requested)input.value='';}
    });
  }
  return {viewOf,setup};
});
