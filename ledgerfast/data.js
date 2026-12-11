/* Atlas is fictional. All money is integer USD cents. Regions are reporting segments, not entities. */
(function(root,factory){
  const data=factory();
  if(typeof module==='object' && module.exports) module.exports=data;
  else root.AtlasData=data;
})(typeof globalThis !== 'undefined' ? globalThis : this,function(){
  'use strict';
  const distributors=[
    ['FL','Florida (HQ)',7],['GA','Georgia',15],['TX','Texas',13],['IL','Illinois',11],
    ['CA','California',10],['OH','Ohio',9],['NJ','New Jersey',9],['CO','Colorado',8],
    ['WA','Washington',7],['AZ','Arizona',6],['PA','Pennsylvania',5]
  ].map(([id,name,weight])=>({id,name,weight}));
  const accounts=[
    ['1000','Cash','balance','debit',4200000],['1100','Accounts receivable','balance','debit',8400000],
    ['1200','Inventory','balance','debit',14600000],['1300','Prepaid expenses','balance','debit',800000],
    ['1500','Property, plant & equipment','balance','debit',12500000],['1590','Accumulated depreciation','balance','credit',4300000],
    ['2000','Accounts payable','balance','credit',7200000],['2100','Accrued expenses','balance','credit',2100000],
    ['2200','Debt','balance','credit',6500000],['3000','Equity','balance','credit',9000000],
    ['4000','Auto-parts sales','revenue','credit',72000000],['5000','Cost of goods sold','expense','debit',43200000],
    ['5100','Payroll','expense','debit',8100000],['5200','Freight','expense','debit',2600000],
    ['5300','Rent','expense','debit',1200000],['5400','Book depreciation','expense','debit',1400000],
    ['5500','Selling, general & admin','expense','debit',3500000],['5600','Interest','expense','debit',600000]
  ].map(([id,name,kind,side,dollars])=>({id,name,kind,side,cents:dollars*100}));
  const adjustments=[
    {id:'book-dep',label:'Book depreciation added back',cents:140000000,distributor:'ALL'},
    {id:'tax-dep',label:'Assumed tax depreciation deducted',cents:-170000000,distributor:'ALL'},
    {id:'non-deduct',label:'Assumed nondeductible expenses added back',cents:15000000,distributor:'ALL'}
  ];
  const rows=accounts.flatMap(account=>{
    let remaining=account.cents;
    return distributors.map((distributor,index)=>{
      const cents=index===distributors.length-1?remaining:Math.floor(account.cents*distributor.weight/100);
      remaining-=cents;
      return {account:account.id,distributor:distributor.id,cents};
    });
  });
  function expandRows(parts=1200){
    if(!Number.isInteger(parts)||parts<1||parts>10000) throw new RangeError('Use 1–10,000 records per summary row.');
    return rows.flatMap(row=>{
      const base=Math.floor(row.cents/parts), extra=row.cents%parts;
      return Array.from({length:parts},(_,index)=>({...row,cents:base+(index<extra?1:0)}));
    });
  }
  return {distributors,accounts,adjustments,rows,expandRows,rateBps:2100};
});
