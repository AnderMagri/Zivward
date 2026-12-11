/* Atlas FY2025 multi-state sandbox. All inputs, rates, and thresholds are fictional. */
(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.AtlasStateModel=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const receiptTotal=7200000000; // $72M, stored as integer USD cents
  const definitions=[
    ['FL','Florida',7,'income',500,5000000,'https://www.floridarevenue.com/taxes/taxesfees/Pages/corporate.aspx'],
    ['GA','Georgia',15,'income',500,0,'https://dor.georgia.gov/taxes/corporate-income-and-net-worth-tax'],
    ['TX','Texas',13,'margin',65,0,'https://comptroller.texas.gov/taxes/publications/98-806.php'],
    ['IL','Illinois',11,'income',900,0,'https://tax.illinois.gov/research/taxinformation/income/corporate.html'],
    ['CA','California',10,'income',850,0,'https://www.ftb.ca.gov/file/business/types/corporations/c-corporations.html'],
    ['OH','Ohio',9,'receipts',25,300000000,'https://tax.ohio.gov/business/commercial-activity-tax/'],
    ['NJ','New Jersey',9,'income',850,0,'https://www.nj.gov/treasury/taxation/cbt/'],
    ['CO','Colorado',8,'income',450,0,'https://tax.colorado.gov/corporate-income-tax-guide'],
    ['WA','Washington',7,'receipts',45,0,'https://dor.wa.gov/taxes-rates/business-occupation-tax'],
    ['AZ','Arizona',6,'income',500,0,'https://azdor.gov/business/corporate-income-tax'],
    ['PA','Pennsylvania',5,'income',750,0,'https://www.pa.gov/agencies/revenue/resources/tax-types-and-information/corporation-taxes/corporate-net-income-tax']
  ];
  const regimes={income:'Corporate income proxy',margin:'Franchise margin proxy',receipts:'Gross receipts proxy'};
  const regions=Object.freeze(definitions.map(([id,name,weight,basis,rateBps,allowanceCents,sourceUrl])=>Object.freeze({
    id,name,weight,basis,rateBps,allowanceCents,sourceUrl,role:id==='FL'?'Headquarters':'Distributor',
    regime:regimes[basis],receipts:receiptTotal/100*weight
  })));
  const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
  const usd=cents=>money.format(cents/100);
  const percent=bps=>(bps/100)+'%';
  function mul(cents,numerator,denominator){
    // Nonnegative inputs only; half-up rounding to a cent.
    return Number((BigInt(cents)*BigInt(numerator)+BigInt(denominator/2))/BigInt(denominator));
  }
  function calculate(federalTaxableCents){
    if(!Number.isSafeInteger(federalTaxableCents))throw new TypeError('Atlas requires federal demo taxable income in safe integer cents.');
    const rows=regions.map(region=>{
      const {basis,receipts,weight,rateBps,allowanceCents}=region;
      const raw=basis==='income'?mul(Math.max(0,federalTaxableCents),weight,100):
        basis==='margin'?mul(receipts,70,100):receipts;
      const base=Math.max(0,raw-allowanceCents);
      const amount=mul(base,rateBps,10000);
      const start=basis==='income'?'Nonnegative federal demo taxable income × '+weight+'% receipts share':
        basis==='margin'?'Local receipts × fictional 70% margin':'Local gross receipts';
      const note=start+(allowanceCents?' − '+usd(allowanceCents)+' demo allowance':'')+
        '; floor base at $0, then × '+percent(rateBps)+' fictional demo rate.';
      return {...region,base,amount,note};
    });
    return {receipts:receiptTotal,illustrativeTotal:rows.reduce((total,row)=>total+row.amount,0),rows};
  }
  return Object.freeze({regions,calculate});
});
