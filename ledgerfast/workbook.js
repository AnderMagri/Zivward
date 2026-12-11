/* Native XLSX intake and normalization. Workbook data remains in this browser session. */
(function(root,factory){
  const api=typeof module==='object'&&module.exports ?
    factory(require('./vendor/xlsx.mini.min.js'),require('./importer.js')) : factory(root.XLSX,root.TrialImport);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.TrialWorkbook=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(X,CSV){
  'use strict';
  const MAX_FILE=8*1024*1024,MAX_UNPACKED=48*1024*1024;
  const MAX_ROWS=5000,MAX_COLUMNS=100,MAX_ACCOUNTS=1000;
  const required=['account','name','debit','credit'];
  const aliases={
    account:['account','account id','account code','account number','account no','gl account','gl code','number','code'],
    name:['name','account name','gl account name','description','account description'],
    debit:['debit','debits','debit amount','debit balance','opening debit','ending debit'],
    credit:['credit','credits','credit amount','credit balance','opening credit','ending credit'],
    kind:['kind','category','tax category','treatment']
  };
  const normal=s=>String(s??'').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');
  const quote=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
  function checkedBytes(input){
    const data=input instanceof Uint8Array?input:new Uint8Array(input);
    if(data.length<22||data.length>MAX_FILE)throw new Error('Choose an unencrypted XLSX workbook no larger than 8 MiB.');
    const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    let e=-1;
    for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--){
      if(u32(i)===0x06054b50&&i+22+u16(i+20)===data.length){e=i;break;}
    }
    if(e<0||u32(0)!==0x04034b50||u16(e+4)||u16(e+6)||u16(e+8)!==u16(e+10))
      throw new Error('The file is not a supported XLSX workbook. Save a fresh .xlsx copy in Excel.');
    const count=u16(e+10), end=u32(e+12)+u32(e+16);
    if(!count||count>4000||end!==e)throw new Error('This workbook archive is too complex for the pilot.');
    let pos=u32(e+16),bytes=0,workbook=false;
    const seen=new Set();
    for(let i=0;i<count;i++){
      if(pos+46>end||u32(pos)!==0x02014b50)throw new Error('Workbook archive metadata is invalid.');
      const size=u32(pos+24),packed=u32(pos+20),method=u16(pos+10);
      const start=u32(pos+42),nameLength=u16(pos+28),next=pos+46+nameLength+u16(pos+30)+u16(pos+32);
      if(u16(pos+8)&1||![0,8].includes(method)||next>end||start+30>u32(e+16)||u32(start)!==0x04034b50)
        throw new Error('Encrypted or unsupported workbook archive.');
      const localName=u16(start+26), extra=u16(start+28);
      if(start+30+localName+extra+packed>u32(e+16))throw new Error('Workbook archive entry is outside its allowed bounds.');
      bytes+=size;
      if(bytes>MAX_UNPACKED)throw new Error('The workbook expands beyond the pilot size limit.');
      const name=new TextDecoder().decode(data.subarray(pos+46,pos+46+nameLength));
      if(seen.has(name)||name.split('/').includes('..'))throw new Error('Workbook archive paths are invalid.');
      seen.add(name);
      if(name==='xl/workbook.xml')workbook=true;
      if(/vbaProject|macrosheets/i.test(name))throw new Error('Macro-enabled workbooks are not supported. Save a .xlsx copy without macros.');
      pos=next;
    }
    if(!workbook||pos!==end)throw new Error('No standard Excel workbook data was found.');
    return data;
  }
  function open(bytes){
    if(!X||!CSV)throw new Error('The local Excel reader did not load.');
    const data=checkedBytes(bytes),info=X.read(data,{type:'array',bookSheets:true,bookProps:true});
    const names=info.SheetNames;
    if(!Array.isArray(names)||!names.length||names.length>100)throw new Error('Choose a workbook with 1–100 worksheets.');
    const visibility=info.Workbook?.Sheets??[];
    return {data,names:names.filter((name,i)=>!visibility[i]?.Hidden)};
  }
  function sheet(book,name){
    if(!book.names.includes(name))throw new Error('Select a worksheet from this workbook.');
    const read=X.read(book.data,{type:'array',sheets:[name],cellFormula:true,cellText:true,sheetStubs:true,
      cellHTML:false,cellStyles:false,bookVBA:false,sheetRows:MAX_ROWS+1});
    const ws=read.Sheets[name];
    if(!ws||!ws['!ref'])throw new Error('That worksheet is blank or unsupported.');
    const range=X.utils.decode_range(ws['!fullref']||ws['!ref']);
    if(range.e.r>=MAX_ROWS||range.e.c>=MAX_COLUMNS)
      throw new Error('Use a trial-balance sheet within the first 5,000 rows and 100 columns.');
    return {name,ws,range};
  }
  function cellAt(tab,r,c){return tab.ws[X.utils.encode_cell({r:r-1,c})];}
  function headings(tab,headerRow){
    if(!Number.isInteger(headerRow)||headerRow<1||headerRow>tab.range.e.r+1)throw new Error('Enter a header row within the selected sheet.');
    const choices=[];
    for(let c=tab.range.s.c;c<=tab.range.e.c;c++){
      const value=cellAt(tab,headerRow,c)?.v;
      if(value===undefined||String(value).trim()==='')continue;
      choices.push({column:c,label:String(value).slice(0,100)});
    }
    const guess=Object.fromEntries(Object.entries(aliases).map(([field,words])=>{
      const matches=choices.filter(x=>words.includes(normal(x.label)));
      return [field,matches.length===1?matches[0].column:null];
    }));
    return {choices,guess};
  }
  function suggest(tab){
    let best=tab.range.s.r+1,score=-1;
    for(let r=best;r<=Math.min(tab.range.e.r+1,tab.range.s.r+20);r++){
      const {guess}=headings(tab,r), matches=required.filter(key=>guess[key]!==null).length;
      if(matches>score){best=r;score=matches;}
      if(score===required.length)break;
    }
    return best;
  }
  function extract(tab,{headerRow,endRow,columns}){
    if(!Number.isInteger(endRow)||endRow<=headerRow||endRow>tab.range.e.r+1)throw new Error('Choose a last account row after the header and inside the worksheet.');
    const {choices}=headings(tab,headerRow),valid=new Set(choices.map(x=>x.column));
    const fields=[...required,...(Number.isInteger(columns.kind)?['kind']:[])];
    const chosen=fields.map(f=>columns[f]);
    if(chosen.some(c=>!valid.has(c))||new Set(chosen).size!==chosen.length)
      throw new Error('Map Account, Name, Debit and Credit to different columns.');
    const values=[], rows=[], formulas=[];
    for(let row=headerRow+1;row<=endRow;row++){
      const cells=chosen.map(col=>cellAt(tab,row,col));
      if(cells.every(c=>!c||((c.v==null||String(c.v).trim()==='')&&!c.f&&!c.F)))continue;
      if(values.length>=MAX_ACCOUNTS)throw new Error('Import up to 1,000 summarized account rows at a time.');
      const normalized=cells.map((cell,i)=>{
        if(!cell)return '';
        const address=X.utils.encode_cell({r:row-1,c:chosen[i]});
        if(cell.t==='e')throw new Error(address+' contains an Excel error. Correct it before importing.');
        if(cell.f||cell.F){
          if(cell.v==null||cell.t==='z'||String(cell.v).trim()==='')throw new Error(address+' has a formula without a saved value. Recalculate and save the workbook, or export values from Excel.');
          formulas.push(address);
        }
        if(cell.v==null)return '';
        if(typeof cell.v==='boolean'||typeof cell.v==='object')throw new Error(address+' is not a supported trial-balance value.');
        if(fields[i]==='account'&&cell.t==='n'&&typeof cell.w==='string'&&/^0\d+$/.test(cell.w))return cell.w;
        return String(cell.v);
      });
      values.push(normalized);rows.push(row);
    }
    if(!values.length)throw new Error('No account rows were found in the selected range.');
    const csv=[fields.join(','),...values.map(v=>v.map(quote).join(','))].join('\n');
    let parsed;
    try{parsed=CSV.parseTrialBalance(csv);}catch(err){
      throw new Error(String(err.message).replace(/CSV row (\d+)/,(_,n)=>'Worksheet row '+(rows[Number(n)-2]||n)));
    }
    parsed.accounts.forEach((a,i)=>{a.sourceRow=rows[i];});
    return {...parsed,sheet:tab.name,formulaCells:formulas,rowsRead:values.length,blankRows:endRow-headerRow-values.length};
  }
  return {open,sheet,headings,suggest,extract,MAX_FILE};
});
