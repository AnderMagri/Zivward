(function(root,factory){
  'use strict';
  const api=factory(typeof module==='object'&&module.exports?require('./engine.js'):root.TaxEngine);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.LedgerRuleScenario=api.setup(root.document,root.LedgerReview);
})(typeof globalThis==='object'?globalThis:this,function(engine){
  'use strict';
  const PROPOSED=2300;
  const usd=n=>engine.formatUSD(n);
  const pct=bps=>bps/100+'%';
  function compare(summary, currentRate, proposedRate=PROPOSED){
    const previous=engine.taxAtRate(summary.taxableIncome,currentRate),proposed=engine.taxAtRate(summary.taxableIncome,proposedRate);
    return {previous,proposed,delta:proposed-previous,taxableIncome:summary.taxableIncome,currentRate,proposedRate};
  }
  function buildCopy(snapshot,id){
    if(!snapshot||snapshot.meta.ruleVersion===2||snapshot.data.rateBps!==2100)throw new Error('Open the original 21% review to create a test copy.');
    return {
      meta:{...snapshot.meta,id,ruleVersion:2,stage:'Hypothetical test copy',diff:'Original review and source books were not changed.'},
      data:{...snapshot.data,rateBps:PROPOSED,
        accounts:snapshot.data.accounts.map(a=>({...a})),
        rows:snapshot.data.rows.map(r=>({...r})),
        engineRows:snapshot.data.engineRows?.map(r=>({...r})),
        distributors:snapshot.data.distributors.map(d=>({...d})),
        adjustments:snapshot.data.adjustments.map(a=>({...a,cents:snapshot.edits[a.id]}))}
    };
  }
  function setup(document,app){
    const get=id=>document.getElementById(id), put=(id,text)=>{get(id).textContent=text;};
    const section=get('scenario-comparison'),toggle=get('compare-rate'),apply=get('scenario-apply'),returnButton=get('scenario-original');
    let id=0, expanded=false;const originals=new Map();
    function sync(){
      const s=app.current(), isCopy=s.meta.ruleVersion===2;
      toggle.hidden=isCopy;returnButton.hidden=!isCopy;
      get('scenario-copy-state').hidden=!isCopy;
      put('scenario-copy-state',isCopy?'You are in a 23% hypothetical copy. Return to the original to see its unchanged 21% result.':'');
      section.hidden=isCopy||!expanded;
      toggle.setAttribute('aria-expanded',String(!section.hidden));
      if(section.hidden)return;
      const c=compare(s.summary,s.data.rateBps);
      put('diff-baseline-rate',pct(c.currentRate));
      put('diff-new-rate',pct(c.proposedRate));
      const pp=(c.proposedRate-c.currentRate)/100;
      put('diff-rate-delta',(pp>0?'+':'')+pp+' percentage points');
      put('diff-base-income',usd(c.taxableIncome));
      put('diff-new-income',usd(c.taxableIncome));
      put('diff-income-delta',usd(0));
      put('diff-original-tax',usd(c.previous));
      put('diff-proposed-tax',usd(c.proposed));
      put('diff-tax-delta',(c.delta>0?'+':'')+usd(c.delta));
    }
    toggle.addEventListener('click',()=>{expanded=!expanded;sync();});
    apply.addEventListener('click',()=>{
      if(section.hidden)return;
      const current=app.current(), copyId='scenario-copy-'+(++id);
      const copy=buildCopy(current,copyId);
      originals.set(copyId,{meta:current.meta,data:current.data});
      expanded=false;app.open(copy);sync();returnButton.focus();
    });
    returnButton.addEventListener('click',()=>{
      const original=originals.get(app.current().meta.id);
      if(!original)return;
      expanded=true;app.open(original);sync();toggle.focus();
    });
    sync();
    return {sync};
  }
  return {compare,buildCopy,setup};
});
