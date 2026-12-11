/* Build the synthetic multi-worksheet workbook used by the prototype and tests. */
const fs=require('node:fs');
const X=require('./vendor/xlsx.mini.min.js');
const Atlas=require('./data.js');
function build(){
  const book=X.utils.book_new();
  X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([
    ['Atlas Auto Parts — synthetic example'],['USD; fictional test data only.'],
    ['Choose the Trial Balance tab. Its headers are on row 4.']
  ]),'Start Here');
  X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([
    ['Atlas Auto Parts'],['FY 2025 · USD · accrual'],[],
    ['Account Code','Description','Debit','Credit','Treatment'],
    ...Atlas.accounts.map(a=>[a.id,a.name,a.side==='debit'?a.cents/100:null,a.side==='credit'?a.cents/100:null,a.kind])
  ]),'Trial Balance');
  X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['Supporting notes'],['This tab is not imported as part of the trial balance.']]),'Workpapers');
  X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([
    ['Atlas multi-state receipts · synthetic FY 2025'],['Reference sheet only; not combined with the trial-balance import.'],[],
    ['State','Region','Role','Share %','Receipts (USD)'],
    ...Atlas.distributors.map(d=>[d.id,d.name,d.id==='FL'?'Headquarters':'Distributor market',d.weight,
      Atlas.rows.find(r=>r.account==='4000'&&r.distributor===d.id).cents/100])
  ]),'State Receipts');
  return X.write(book,{bookType:'xlsx',type:'buffer',compression:true});
}
if(require.main===module)fs.writeFileSync('Atlas-Sample.xlsx',build());
module.exports={build};
