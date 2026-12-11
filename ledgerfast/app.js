(() => {
  'use strict';
  const engine=window.TaxEngine, demo=window.AtlasData;
  let data=demo;
  const byId=id=>document.getElementById(id);
  const put=(id,text)=>{byId(id).textContent=text;};
  // One formatter for every figure: whole dollars, or exactly two decimals when there are cents.
  const money=cents=>engine.formatUSD(cents);
  const signed=cents=>cents>0?'+'+money(cents):money(cents);
  // Plain editable value for the input field (no thousands separators, no sign).
  const plain=cents=>Math.floor(cents/100)+(cents%100?'.'+String(cents%100).padStart(2,'0'):'');
  const rateLabel=bps=>(bps/100)+'%';
  const delta=cents=>cents===0?'Unchanged from baseline':(cents<0?'−':'+')+money(Math.abs(cents))+' vs. baseline';
  const WITHHELD='Withheld';
  // Books up to this size are rechecked before anything is painted, so an unchecked figure is never shown.
  // Larger books show the figure in a marked "rechecking" state and finish the recheck after the next frames.
  const SYNC_RECHECK_ROWS=50000;
  let book=engine.createBook(data), baseline={...book.summary()};
  let edits=Object.fromEntries(data.adjustments.map(row=>[row.id,row.cents]));
  const selectors=byId('region'), verifyState=byId('check-indicator');
  const input=byId('depreciation');
  let initialDeduction=-edits['tax-dep']||0;
  let audit=[];
  let version=0, meeting=false, checkFailed=false, meta={id:'atlas',company:'Atlas Auto Parts',period:'2025-12-31',basis:'Accrual',stage:'Synthetic sample',revision:1,atlas:true};
  const sessions=new Map();
  function addRow(body, values, total=false) {
    const row=document.createElement('tr');
    if(total)row.className='total';
    values.forEach((value,i)=>{
      const cell=document.createElement(i===0?'th':'td');
      if(i===0)cell.scope='row';
      cell.textContent=value;
      row.append(cell);
    });
    body.append(row);
  }
  function renderBridge(s){
    const tbody=byId('bridge-rows');
    tbody.replaceChildren();
    addRow(tbody,['Book pretax income',money(s.bookIncome)]);
    for(const a of data.adjustments) addRow(tbody,[a.label,signed(edits[a.id])]);
    addRow(tbody,['Illustrative taxable income',money(s.taxableIncome)],true);
  }
  function bookTrace(s){
    const filtered=selectors.value!=='ALL'&&selectors.selectedOptions[0];
    return money(s.revenue)+' revenue less '+money(s.expenses)+' book expenses. '+
      (filtered?'Company total; the trial balance below is filtered to '+filtered.textContent+'. Choose “All” to trace it.':'See trial balance below.');
  }
  function render(s){
    put('book-value',money(s.bookIncome));
    put('taxable-value',money(s.taxableIncome));
    put('tax-value',money(s.illustrativeTax));
    put('taxable-delta',delta(s.taxableIncome-baseline.taxableIncome));
    put('tax-delta',delta(s.illustrativeTax-baseline.illustrativeTax));
    put('effective-rate',s.bookIncome>0?(100*s.illustrativeTax/s.bookIncome).toFixed(2)+'% (demo estimate)':'Not applicable');
    put('source-book',bookTrace(s));
    put('source-taxable',money(s.bookIncome)+' book income plus '+money(s.netAdjustments)+' net adjustments.');
    put('source-tax',money(Math.max(0,s.taxableIncome))+' × '+rateLabel(data.rateBps)+' illustrative rate.');
    put('workbench-rate',rateLabel(data.rateBps)+' demo rate');
    put('active-rule-version',meta.ruleVersion===2?'Hypothetical demo v2':'Illustrative demo v1');
    window.LedgerRuleScenario?.sync();
    renderBridge(s);
    renderStates(s);
  }
  function renderStates(s){
    const section=byId('state-sandbox'),model=window.AtlasStateModel;
    if(!section)return;
    section.hidden=!meta.atlas||!model;
    if(section.hidden)return;
    const {receipts,illustrativeTotal,rows}=model.calculate(s.taxableIncome);
    put('state-receipts',money(receipts));
    put('state-total',money(illustrativeTotal));
    const tbody=byId('state-rows');tbody.replaceChildren();
    for(const state of rows){
      const row=document.createElement('tr');
      const name=document.createElement('th');name.scope='row';
      name.textContent=state.name+(state.id==='FL'?' · HQ':'');
      if(state.sourceUrl){
        const a=document.createElement('a');a.href=state.sourceUrl;a.target='_blank';a.rel='noopener noreferrer';
        a.textContent='Official state source';a.setAttribute('aria-label',state.name+' official source (opens in a new tab)');name.append(a);
      }
      row.append(name);
      const rec=document.createElement('td');rec.textContent=money(state.receipts);row.append(rec);
      const base=document.createElement('td');base.className='state-basis';base.textContent=state.regime+' · '+money(state.base);
      if(state.note){const note=document.createElement('small');note.textContent=state.note;base.append(note);}
      row.append(base);
      const amount=document.createElement('td');amount.textContent=money(state.amount);row.append(amount);
      tbody.append(row);
    }
  }
  function renderBooks(){
    const totals=new Map(data.accounts.map(a=>[a.id,0]));
    for(const row of data.rows) if(selectors.value==='ALL'||row.distributor===selectors.value) {
      totals.set(row.account,totals.get(row.account)+row.cents);
    }
    let debit=0,credit=0;
    const tbody=byId('tb-rows');
    tbody.replaceChildren();
    for(const account of data.accounts){
      const cents=totals.get(account.id);
      if(account.side==='debit')debit+=cents;else credit+=cents;
      addRow(tbody,[account.id+' · '+account.name+(account.sourceRow?' · row '+account.sourceRow:''),account.side==='debit'?money(cents):'—',account.side==='credit'?money(cents):'—']);
    }
    addRow(tbody,['Total',money(debit),money(credit)],true);
    put('tb-summary',selectors.value==='ALL'?data.accounts.length+' accounts · '+(debit===credit?'Debits and credits balance.':'Debits and credits do not balance.'):'Allocation for '+selectors.selectedOptions[0].textContent+'. This filter does not change the federal demo.');
  }
  // A failed recheck replaces every derived figure, so nothing unverified can be read, copied or exported as final.
  function withhold(){
    for(const id of ['book-value','taxable-value','tax-value'])put(id,WITHHELD);
    put('taxable-delta','Recheck failed');put('tax-delta','Recheck failed');put('effective-rate','Withheld');
    for(const id of ['source-book','source-taxable','source-tax'])put(id,'Withheld until the independent recheck matches.');
    const tbody=byId('bridge-rows');tbody.replaceChildren();
    for(const a of data.adjustments) addRow(tbody,[a.label,signed(edits[a.id])]);
    addRow(tbody,['Illustrative taxable income',WITHHELD],true);
    if(!byId('state-sandbox').hidden){put('state-total',WITHHELD);byId('state-rows').replaceChildren();}
  }
  function showCheck(state){
    checkFailed=state==='failed';
    verifyState.className=state==='ok'?'dot':state==='failed'?'dot failed':'dot pending';
    byId('metrics').classList.toggle('pending',state==='pending');
    byId('metrics').classList.toggle('failed',state==='failed');
    put('check-label',state==='ok'?'Independent recheck matched':state==='failed'?'Recheck failed — figures withheld':'Rechecking…');
    put('figures-status',state==='ok'?'✓ Independently rechecked':state==='failed'?'Recheck failed. These figures are withheld until the mismatch is resolved.':'Rechecking these figures…');
    if(checkFailed)withhold();
  }
  function runCheck(){
    const requestedVersion=++version;
    if(book.rowCount<=SYNC_RECHECK_ROWS){showCheck(book.verify()?'ok':'failed');return;}
    showCheck('pending');
    // Large book: let the marked figures paint first. A newer edit makes this check stale, and it is dropped.
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(requestedVersion!==version)return;
      showCheck(book.verify()?'ok':'failed');
    }));
  }
  function setDeduction(cents){
    const old=edits['tax-dep'];
    const before=book.summary().illustrativeTax;
    const start=performance.now();
    book.setAdjustment('tax-dep',-cents||0);
    const s=book.summary();
    const elapsed=performance.now()-start;
    edits['tax-dep']=-cents||0;
    if(old!==edits['tax-dep']){
      audit.push({old:-old||0,new:cents,taxDelta:s.illustrativeTax-before});
      const last=audit.at(-1);
      put('latest-edit',money(last.old)+' → '+money(last.new)+' deduction; tax '+(last.taxDelta<0?'fell by ':last.taxDelta>0?'rose by ':'changed by ')+money(Math.abs(last.taxDelta))+'.');
    }
    render(s);
    put('engine-time',elapsed.toFixed(2)+' ms engine only');
    put('announcement','Illustrative federal tax '+money(s.illustrativeTax)+'.');
    runCheck();
  }
  function renderOptions(){
    selectors.replaceChildren();
    selectors.add(new Option(data.distributors.length>1?'All '+data.distributors.length+' regions':'All accounts','ALL'));
    if(data.distributors.length>1) data.distributors.forEach(d=>selectors.add(new Option(d.name+' ('+d.id+')',d.id)));
    selectors.value='ALL';
  }
  function open(snapshot){
    if(!sessions.has(snapshot.meta.id)){
      const fresh=engine.createBook({...snapshot.data,rows:snapshot.data.engineRows||snapshot.data.rows});
      sessions.set(snapshot.meta.id,{data:snapshot.data,meta:snapshot.meta,book:fresh,baseline:fresh.summary(),
        edits:Object.fromEntries(snapshot.data.adjustments.map(a=>[a.id,a.cents])),audit:[]});
    }
    ({data,meta,book,baseline,edits,audit}=sessions.get(snapshot.meta.id));
    initialDeduction=-data.adjustments.find(a=>a.id==='tax-dep').cents||0;
    // The field always shows the deduction that is applied, never an unapplied suggestion.
    input.value=plain(-edits['tax-dep']||0);
    put('edit-help','Enter the deduction as a positive amount.'+(meta.atlas?' Try 1,900,000 to see the $200,000 scenario.':''));
    input.removeAttribute('aria-invalid');put('edit-error','');put('engine-time','');
    put('company-title',meta.company);
    put('company-meta',meta.stage+' · Period ending '+meta.period+' · '+meta.basis+' · Snapshot v'+meta.revision+(meta.atlas?' · Florida HQ + 10 states':'')+(meta.source?' · '+meta.source.sheet:''));
    put('snapshot-diff',meta.diff||'');
    const last=audit.at(-1);
    put('latest-edit',last?money(last.old)+' → '+money(last.new)+' deduction.':'No changes in this review.');
    renderOptions();render(book.summary());renderBooks();runCheck();
  }
  window.LedgerReview={open, demo:{meta,data:demo},
    current(){return {meta,data,edits:{...edits},summary:book.summary()};},
    report(){
      const s=book.summary(), ok=book.verify();
      const head=['# Tax review summary','',meta.company+' | '+meta.period+' | '+meta.basis,
        meta.stage+' | Source snapshot v'+meta.revision,
        'Calculation scenario: '+(meta.ruleVersion===2?'hypothetical demo v2':'illustrative demo v1')+' at '+rateLabel(data.rateBps),
        ...(meta.source?['Source workbook: '+meta.source.filename+' | Sheet: '+meta.source.sheet,
          'Imported formula cells with saved values: '+meta.source.formulaCount]:[]),''];
      const tail=['Generated locally. This illustrative scenario is not a tax return or signed approval.'];
      if(!ok)return [...head,'Independent recheck: FAILED. Figures are withheld from this report.','',...tail].join('\n');
      return [...head,'Book revenue: '+money(s.revenue),'Book expenses: '+money(s.expenses),
        'Book pretax income: '+money(s.bookIncome),'',
        ...data.adjustments.map(a=>a.label+': '+signed(edits[a.id])),
        'Illustrative taxable income: '+money(s.taxableIncome),
        'Illustrative federal estimate: '+money(s.illustrativeTax),
        '','Independent recheck: matched (a separately written recalculation reproduced every figure).',...tail].join('\n');
    }
  };
  renderOptions();
  selectors.addEventListener('change',()=>{
    renderBooks();
    if(!checkFailed)put('source-book',bookTrace(book.summary()));
  });
  byId('view-toggle').addEventListener('click',()=>{
    meeting=!meeting;
    document.body.classList.toggle('meeting',meeting);
    put('view-toggle',meeting?'Back to workbench':'Meeting view');
  });
  byId('edit-form').addEventListener('submit',e=>{
    e.preventDefault();
    try{
      const cents=engine.normalizeCents(input.value);
      if(cents<0||cents>10000000000) throw new Error('Enter a deduction from $0 to $100 million.');
      input.removeAttribute('aria-invalid');
      put('edit-error','');
      setDeduction(cents);
    }catch(err){
      input.setAttribute('aria-invalid','true');
      put('edit-error',err.message||'Enter a valid dollar amount.');
    }
  });
  byId('reset').addEventListener('click',()=>{
    input.value=plain(initialDeduction);
    input.removeAttribute('aria-invalid');put('edit-error','');
    setDeduction(initialDeduction);
  });
  put('latest-edit','No changes in this session.');
  render(book.summary());renderBooks();runCheck();
})();
