(() => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const put=(id,text)=>{byId(id).textContent=text;};
  const app=window.LedgerReview, importer=window.TrialImport, excel=window.TrialWorkbook;
  const engine=window.TaxEngine;
  const fmt=cents=>engine.formatUSD(cents);
  // Same three bridge lines as the Atlas sample, so the same books and inputs give the same answer on every path.
  const BRIDGE=[['book-dep','import-book-dep',1,'Book depreciation added back'],['tax-dep','import-tax-dep',-1,'Assumed tax depreciation deducted'],
    ['non-deduct','import-nondeduct',1,'Assumed nondeductible expenses added back']];
  const BRIDGE_MAX=10000000000;
  const source=byId('trial-file'), inspect=byId('inspect'), root=document.documentElement;
  const snapshots=new Map(), groups=new Map();
  let candidate=null, workbook=null, workbookSheet=null, revisionId=0, readVersion=0;
  const fields=['account','name','debit','credit','kind'];
  function setTheme(theme){
    if(theme!=='dark')theme='light';
    root.dataset.theme=theme;
    const dark=theme==='dark';
    put('theme-toggle',dark?'Light mode':'Dark mode');
    byId('theme-toggle').setAttribute('aria-pressed',String(dark));
    try{localStorage.setItem('ledgerline-theme',theme);}catch{}
  }
  let theme;
  try{theme=localStorage.getItem('ledgerline-theme');}catch{}
  setTheme(theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
  byId('theme-toggle').addEventListener('click',()=>setTheme(root.dataset.theme==='dark'?'light':'dark'));
  function saveFile(name,mime,text){
    const url=URL.createObjectURL(new Blob([text],{type:mime}));
    const link=document.createElement('a');link.download=name;link.href=url;document.body.append(link);
    link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  byId('download-template').addEventListener('click',e=>{
    e.preventDefault();saveFile('Atlas-Trial-Balance.csv','text/csv;charset=utf-8',importer.seedCSV(window.AtlasData));
  });
  function open(snapshot){
    app.open(snapshot);
    byId('intake').hidden=true;byId('workbench').hidden=false;
    byId('company-title').focus();window.scrollTo(0,0);
  }
  byId('sample').addEventListener('click',()=>open(app.demo));
  byId('back').addEventListener('click',()=>{
    byId('workbench').hidden=true;byId('intake').hidden=false;byId('intake-title').focus();
  });
  byId('export-report').addEventListener('click',()=>saveFile('LedgeFast-Review.md','text/markdown;charset=utf-8',app.report()));
  function renderSnapshotList(){
    const target=byId('snapshot-links');target.replaceChildren();
    for(const snapshot of [...snapshots.values()].reverse()){
      const b=document.createElement('button');b.type='button';b.className='quiet';
      b.textContent=snapshot.meta.company+' · '+snapshot.meta.period+' · v'+snapshot.meta.revision;
      b.addEventListener('click',()=>open(snapshot));target.append(b);
    }
    byId('snapshot-list').hidden=!snapshots.size;
  }
  function renderCheck(){
    const unmapped=candidate.accounts.filter(a=>!a.kind).length;
    const balanced=candidate.debit===candidate.credit;
    const balance=byId('import-balance');
    balance.classList.toggle('blocked',!balanced);
    balance.textContent='Debits '+fmt(candidate.debit)+' · Credits '+fmt(candidate.credit)+
      (balanced?' · Balanced':' · Out of balance by '+fmt(Math.abs(candidate.debit-candidate.credit)));
    put('mapping-summary',candidate.accounts.length+' accounts · '+(unmapped?unmapped+' need a category before you can continue.':'All accounts have a category. Review these before continuing.'));
    const dep=candidate.accounts.filter(a=>a.side==='debit'&&/depreciation|amortization/i.test(a.name)&&a.kind!=='balance');
    put('bridge-hint',dep.length?'Expense accounts named depreciation/amortization: '+dep.map(a=>a.id+' '+fmt(a.cents)).join(', ')+'. Book depreciation is already deducted in book income; add it back here before deducting tax depreciation.':'No expense account named depreciation was found. Enter the book depreciation add-back yourself, or 0.');
    const count=candidate.formulaCells?.length||0;
    byId('formula-warning').hidden=!count;
    if(count)put('formula-message',count+' imported cells contain formulas. The workbook saved these values; LedgeFast did not recalculate them. First cells: '+candidate.formulaCells.slice(0,6).join(', ')+'.');
    byId('confirm-button').disabled=!balanced||!!unmapped||(count>0&&!byId('formula-confirm').checked);
  }
  function renderMappings(){
    const list=byId('mapping-rows');list.replaceChildren();
    for(const account of candidate.accounts){
      const tr=document.createElement('tr');
      const name=document.createElement('th');name.scope='row';name.textContent=account.id+' · '+account.name+(account.sourceRow?' · row '+account.sourceRow:'');tr.append(name);
      for(const side of ['debit','credit']){
        const td=document.createElement('td');td.textContent=account.side===side?fmt(account.cents):'—';tr.append(td);
      }
      const cell=document.createElement('td'), select=document.createElement('select');
      select.setAttribute('aria-label','Treatment for '+account.id+' '+account.name);
      for(const [id,label] of [['','Unmapped'],['revenue','Revenue'],['expense','Expense'],['balance','Balance sheet']])
        select.add(new Option(label,id));
      select.value=account.kind||'';
      select.addEventListener('change',()=>{account.kind=select.value||null;renderCheck();});
      cell.append(select);tr.append(cell);list.append(tr);
    }
    renderCheck();
  }
  function clearReview(){
    candidate=null;inspect.hidden=true;put('confirm-error','');
    byId('formula-confirm').checked=false;byId('formula-warning').hidden=true;
  }
  function showCandidate(parsed,filename){
    if(parsed.accounts.length>1000)throw new Error('This prototype supports up to 1,000 summarized accounts per import.');
    candidate={...parsed,filename};
    byId('formula-confirm').checked=false;
    for(const [, field] of BRIDGE)byId(field).value='';
    const details=parsed.sheet?' · '+parsed.sheet+' · '+parsed.rowsRead+' account rows, '+parsed.blankRows+' blank rows skipped':'';
    put('import-filename',filename+details+' · Confirm the company, period and basis below.');
    inspect.hidden=false;renderMappings();byId('inspect-title').focus();
  }
  function mapColumns(){
    const {choices,guess}=excel.headings(workbookSheet,Number(byId('workbook-header').value));
    for(const field of fields){
      const el=byId('excel-'+field);
      el.replaceChildren();
      el.add(new Option(field==='kind'?'No category column':'Choose a column',''));
      for(const candidate of choices)el.add(new Option(candidate.label+' (column '+(candidate.column+1)+')',String(candidate.column)));
      el.value=guess[field]===null?'':String(guess[field]);
    }
  }
  function configureSheet(){
    clearReview(); workbookSheet=null;put('workbook-error','');
    try{
      workbookSheet=excel.sheet(workbook.value,byId('workbook-sheet').value);
      byId('workbook-header').value=String(excel.suggest(workbookSheet));
      byId('workbook-end').value=String(workbookSheet.range.e.r+1);
      mapColumns();
      byId('workbook-preview').disabled=false;
    }catch(err){put('workbook-error',err.message);byId('workbook-preview').disabled=true;}
  }
  byId('workbook-sheet').addEventListener('change',configureSheet);
  byId('workbook-header').addEventListener('change',()=>{
    clearReview();
    try{mapColumns();put('workbook-error','');}catch(err){put('workbook-error',err.message);}
  });
  byId('workbook-end').addEventListener('change',clearReview);
  for(const field of fields)byId('excel-'+field).addEventListener('change',clearReview);
  byId('formula-confirm').addEventListener('change',()=>{if(candidate)renderCheck();});
  byId('workbook-preview').addEventListener('click',()=>{
    clearReview();put('workbook-error','');
    if(!workbookSheet)return;
    try{
      const columns=Object.fromEntries(fields.map(f=>{const v=byId('excel-'+f).value;return [f,v===''?null:Number(v)];}));
      const parsed=excel.extract(workbookSheet,{headerRow:Number(byId('workbook-header').value),
        endRow:Number(byId('workbook-end').value),columns});
      showCandidate(parsed,workbook.filename);
    }catch(err){put('workbook-error',err.message);}
  });
  source.addEventListener('change',async()=>{
    const generation=++readVersion;
    const file=source.files[0];if(!file)return;
    clearReview(); workbook=null;workbookSheet=null;byId('workbook-step').hidden=true;put('import-error','');
    try{
      if(/\.xlsx$/i.test(file.name)){
        if(!excel)throw new Error('The bundled Excel reader did not load.');
        if(file.size>excel.MAX_FILE)throw new Error('Choose an Excel workbook no larger than 8 MiB.');
        const value=excel.open(await file.arrayBuffer());
        if(generation!==readVersion)return;
        workbook={value,filename:file.name};
        if(!value.names.length)throw new Error('No visible worksheets are available.');
        const picker=byId('workbook-sheet');picker.replaceChildren();
        for(const name of value.names) picker.add(new Option(name,name));
        picker.value=value.names.find(n=>/trial[ _-]*balance/i.test(n))||value.names[0];
        put('workbook-file',file.name+' · '+value.names.length+' available worksheets');
        byId('workbook-step').hidden=false;configureSheet();byId('workbook-title').focus();
      }else{
        if(!/\.csv$/i.test(file.name)||file.size>2000000)throw new Error('Choose an XLSX workbook or a CSV file no larger than 2 MB.');
        const parsed=importer.parseTrialBalance(await file.text());
        if(generation===readVersion)showCandidate(parsed,file.name);
      }
    }catch(error){if(generation===readVersion)put('import-error',error.message);}
    finally{if(generation===readVersion)source.value='';}
  });
  byId('confirm-import').addEventListener('submit',event=>{
    event.preventDefault();
    if(!candidate||byId('confirm-button').disabled)return;
    const company=byId('import-company').value.trim(),period=byId('import-period').value,
      basis=byId('import-basis').value,stage=byId('import-status').value;
    if(!company||!period||!basis){put('confirm-error','Confirm the company, period, and basis.');return;}
    let adjustments;
    try{
      adjustments=BRIDGE.map(([id,field,sign,label])=>{
        const raw=byId(field).value;
        if(!raw.trim())throw new Error('Enter all three book-to-tax inputs (use 0 if none).');
        const cents=engine.normalizeCents(raw);
        if(cents<0||cents>BRIDGE_MAX)throw new Error(label+': enter an amount from $0 to $100 million.');
        return {id,label,cents:sign*cents||0,distributor:'ALL'};
      });
    }catch(err){put('confirm-error',err.message);return;}
    const group=JSON.stringify([company.toLowerCase(),period,basis]), prev=groups.get(group);
    const accounts=candidate.accounts.map(a=>({...a})),rows=candidate.rows.map(r=>({...r}));
    const prevAccounts=new Map(prev?.data.accounts.map(a=>[a.id,a])||[]);
    let changed=0;
    for(const a of accounts){
      const old=prevAccounts.get(a.id);
      if(!old||old.cents!==a.cents||old.side!==a.side||old.kind!==a.kind||old.name!==a.name)changed++;
      prevAccounts.delete(a.id);
    }
    changed+=prevAccounts.size;
    const bridgeChanged=!!prev&&prev.data.adjustments.some((a,i)=>a.cents!==adjustments[i]?.cents);
    const accountMap=new Map(accounts.map(a=>[a.id,a]));
    const engineRows=rows.map(row=>{
      const a=accountMap.get(row.account);
      const reverse=(a.kind==='revenue'&&a.side==='debit')||(a.kind==='expense'&&a.side==='credit');
      return {...row,cents:reverse?-row.cents:row.cents};
    });
    const meta={id:'import-'+(++revisionId),company,period,basis,stage,revision:(prev?.meta.revision||0)+1,
      source:candidate.sheet?{filename:candidate.filename,sheet:candidate.sheet,formulaCount:candidate.formulaCells.length}:null,
      diff:prev?changed+' account changes'+(bridgeChanged?' and changed book-to-tax inputs':'')+' from v'+prev.meta.revision+'. Prior snapshot kept in this session.':''};
    const snapshot={meta,data:{accounts,rows,engineRows,rateBps:2100,distributors:[{id:'IMPORTED',name:'Imported accounts'}],
      adjustments}};
    try{open(snapshot);}
    catch(error){put('confirm-error',error.message);return;}
    snapshots.set(meta.id,snapshot);groups.set(group,snapshot);renderSnapshotList();
    candidate=null;inspect.hidden=true;workbook=null;workbookSheet=null;byId('workbook-step').hidden=true;
  });
})();
