/* Offline trial balance importer. No network or external dependencies. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.TrialImport=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const LIMIT=2*1024*1024;
  const MAX_ROWS=10000;
  const allowedKinds=new Set(['revenue','expense','balance']);
  const invalid=(row,msg)=>new Error('CSV row '+row+': '+msg);

  function scan(text){
    if(typeof text!=='string')throw new TypeError('Choose a CSV text file.');
    if(text.length>LIMIT)throw new Error('CSV exceeds the 2 MiB prototype limit.');
    if(text.charCodeAt(0)===0xFEFF)text=text.slice(1);
    const records=[];
    let fields=[], field='', mode=0, line=1, recordLine=1;
    const pushField=()=>{fields.push(field);field='';mode=0;};
    const pushRow=()=>{
      pushField();
      if(fields.length!==1||fields[0].trim()!==''){
        if(records.length>=MAX_ROWS+1)throw new Error('CSV exceeds 10,000 accounts.');
        records.push({fields,line:recordLine});
      }
      fields=[];
    };
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(mode===1){
        if(c==='"'){
          if(text[i+1]==='"'){field+='"';i++;}
          else mode=2;
        }else{
          field+=c;
          if(c==='\n'||(c==='\r'&&text[i+1]!=='\n'))line++;
        }
      }else if(c===','){
        pushField();
      }else if(c==='\r'||c==='\n'){
        pushRow();
        if(c==='\r'&&text[i+1]==='\n')i++;
        recordLine=++line;
      }else if(c==='"'){
        if(mode!==0||field!=='')throw invalid(recordLine,'unexpected quote.');
        mode=1;
      }else{
        if(mode===2)throw invalid(recordLine,'expected a comma or a new line after a closing quote.');
        field+=c;
      }
    }
    if(mode===1)throw invalid(recordLine,'unclosed quoted field.');
    pushRow();
    return records;
  }

  function toCents(text,line,column){
    const raw=text.trim();
    if(raw==='')return null;
    if(!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw))
      throw invalid(line,column+' must be a nonnegative dollar amount with at most two decimal places.');
    const [d,f='']=raw.replace(/[$,]/g,'').split('.');
    const minor=BigInt(d)*100n+BigInt(f.padEnd(2,'0'));
    if(minor>BigInt(Number.MAX_SAFE_INTEGER))throw invalid(line,column+' exceeds the safe amount limit.');
    return Number(minor);
  }
  function add(a,b,line){
    if(b>Number.MAX_SAFE_INTEGER-a)throw invalid(line,'total exceeds the safe amount limit.');
    return a+b;
  }

  function parseTrialBalance(text){
    const records=scan(text);
    if(records.length<2)throw new Error('CSV needs a header and at least one account.');
    const header=records[0].fields.map(x=>x.trim().toLowerCase());
    if(new Set(header).size!==header.length)throw new Error('CSV header contains duplicate column names.');
    const indices=Object.fromEntries(header.map((h,index)=>[h,index]));
    for(const key of ['account','name','debit','credit']){
      if(!Object.hasOwn(indices,key))throw new Error('Missing CSV column: '+key+'.');
    }
    const accounts=[],rows=[],unmapped=[],ids=new Set();
    let debit=0,credit=0;
    for(const {fields,line} of records.slice(1)){
      if(fields.length!==header.length)throw invalid(line,'column count does not match the header.');
      const id=fields[indices.account].trim(),name=fields[indices.name].trim();
      if(!id||!name)throw invalid(line,'account and name are required.');
      if(ids.has(id))throw invalid(line,'duplicate account '+id+'.');
      ids.add(id);
      const kind=(Object.hasOwn(indices,'kind')?fields[indices.kind].trim().toLowerCase():'')||null;
      if(kind&&!allowedKinds.has(kind))throw invalid(line,'kind must be revenue, expense, balance, or blank.');
      const d=toCents(fields[indices.debit],line,'debit'),c=toCents(fields[indices.credit],line,'credit');
      if(d===null&&c===null)throw invalid(line,'enter a debit or credit, including an explicit zero if needed.');
      if(d>0&&c>0)throw invalid(line,'debit and credit cannot both be nonzero.');
      debit=add(debit,d??0,line);credit=add(credit,c??0,line);
      const side=c>0||(d===null&&c!==null)?'credit':'debit',cents=(side==='credit'?c:d)??0;
      if(!kind)unmapped.push(id);
      accounts.push({id,name,kind,side,cents});
      rows.push({account:id,distributor:'IMPORTED',cents});
    }
    return {accounts,rows,debit,credit,unmapped};
  }

  const csvField=input=>{const s=String(input??'');return /[,"\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
  function usd(cents){
    if(!Number.isSafeInteger(cents)||cents<0)throw new Error('Sample amount is invalid.');
    const n=BigInt(cents);
    return (n/100n).toString()+'.'+(n%100n).toString().padStart(2,'0');
  }
  function seedCSV(data){
    return ['account,name,debit,credit,kind',...data.accounts.map(a=>
      [a.id,a.name,a.side==='debit'?usd(a.cents):'',a.side==='credit'?usd(a.cents):'',a.kind].map(csvField).join(',')
    )].join('\r\n')+'\r\n';
  }
  return {parseTrialBalance,seedCSV};
});
