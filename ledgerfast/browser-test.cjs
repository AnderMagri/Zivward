/* Optional browser checks. Requires the Playwright package and Chromium (or CHROMIUM_PATH to an installed Chrome).
   Covers: desktop edits, recheck status, invalid input, filter + trace, meeting view, phone read-only summary,
   CSV/XLSX imports with the book-to-tax bridge, colour contrast in both themes, phone text and touch-target sizes,
   and edit latency measured from a real keystroke. Headless only: not a real display, phone or network. */
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

const MATCHED='Independent recheck matched';
// WCAG 2.x contrast for every visible text element against its effective background.
function contrastFailures(){
  const rgba=s=>(s.match(/[\d.]+/g)||[]).map(Number);
  const lum=([r,g,b])=>{const f=c=>{c/=255;return c<=.03928?c/12.92:((c+.055)/1.055)**2.4;};return .2126*f(r)+.7152*f(g)+.0722*f(b);};
  const bg=e=>{while(e){const c=rgba(getComputedStyle(e).backgroundColor);if(c.length===3||(c.length===4&&c[3]>0))return c.slice(0,3);e=e.parentElement;}return [255,255,255];};
  const ratio=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05);};
  const out=[];
  for(const e of document.querySelectorAll('body *')){
    if(!e.getClientRects().length||![...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))continue;
    const cs=getComputedStyle(e);if(cs.visibility==='hidden'||cs.clip==='rect(0px, 0px, 0px, 0px)'||parseFloat(cs.opacity)===0)continue;
    const size=parseFloat(cs.fontSize),bold=parseInt(cs.fontWeight,10)>=700;
    const need=size>=24||(bold&&size>=18.66)?3:4.5, r=ratio(rgba(cs.color).slice(0,3),bg(e));
    if(r<need)out.push((e.id||e.className||e.tagName)+' '+r.toFixed(2)+':1 "'+e.textContent.trim().slice(0,30)+'"');
  }
  return out;
}
function phoneAudit(){
  const vis=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const shown=[...document.querySelectorAll('button,a,select,summary,label.file-trigger')].filter(e=>vis(e)&&!e.closest('.sr')&&!e.classList.contains('skip'));
  const tax=document.getElementById('tax-value').getBoundingClientRect();
  return {
    noHorizontalScroll:document.documentElement.scrollWidth<=innerWidth,
    taxInFirstScreen:tax.bottom<=innerHeight,
    editVisible:vis(document.getElementById('edit-form'))||vis(document.getElementById('reset'))||vis(document.getElementById('scenario-apply')),
    smallTargets:shown.filter(e=>e.getBoundingClientRect().height<44&&!(e.tagName==='A'&&e.closest('p'))).map(e=>(e.id||e.textContent.trim().slice(0,20))+':'+Math.round(e.getBoundingClientRect().height)),
    smallText:[...document.querySelectorAll('body *')].filter(e=>vis(e)&&!e.closest('.sr')&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())&&parseFloat(getComputedStyle(e).fontSize)<12)
      .map(e=>(e.id||e.className||e.tagName)+':'+getComputedStyle(e).fontSize)
  };
}

(async()=>{
  const browser=await chromium.launch({headless:true,
    executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const url=pathToFileURL(path.join(__dirname,process.env.TEST_HTML||'index.html')).href;
    await page.goto(url);
    assert.equal(await page.getByRole('heading',{name:'Start with the books.'}).isVisible(),true);
    await page.getByRole('button',{name:'Dark mode'}).click();
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
    await page.getByRole('button',{name:'Light mode'}).click();
    await page.getByRole('button',{name:'Open Atlas sample'}).click();
    const read=async(id)=>page.locator('#'+id).textContent();
    const apply=async(value)=>{
      await page.getByLabel('Tax depreciation deduction (USD)').fill(value);
      await page.getByRole('button',{name:'Apply change'}).click();
    };
    await page.locator('#check-label').filter({hasText:MATCHED}).waitFor();
    assert.equal(await page.getByLabel('Tax depreciation deduction (USD)').inputValue(),'1700000','field shows the applied value');
    assert.equal(await read('book-value'),'$11,400,000');
    assert.equal(await read('taxable-value'),'$11,250,000');
    assert.equal(await read('tax-value'),'$2,362,500');
    assert.equal(await page.getByRole('row',{name:'Total $101,100,000 $101,100,000'}).count(),1);
    await apply('1.999');
    assert.match(await read('edit-error'),/at most two/);
    assert.equal(await read('tax-value'),'$2,362,500');
    await apply('1,900,000');
    assert.equal(await read('tax-value'),'$2,320,500');
    assert.equal(await read('taxable-value'),'$11,050,000');
    assert.equal(await read('tax-delta'),'−$42,000 vs. baseline');
    await page.locator('#check-label').filter({hasText:MATCHED}).waitFor();
    await apply('1,700,000.50');
    assert.equal(await read('tax-value'),'$2,362,499.90');
    await apply('1,900,000');
    await page.getByLabel('Region').selectOption('TX');
    assert.match(await read('tb-summary'),/Texas/);
    assert.match(await read('source-book'),/filtered to Texas/);
    assert.equal(await read('tax-value'),'$2,320,500');
    await page.getByLabel('Region').selectOption('ALL');
    if(process.env.CAPTURE)await page.screenshot({path:process.env.CAPTURE+'-desktop.png'});

    const contrast={};
    for(const theme of ['light','dark']){
      await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
      await page.locator('#state-sandbox summary').click();
      contrast[theme]=await page.evaluate(contrastFailures);
      await page.locator('#state-sandbox summary').click();
      if(process.env.CAPTURE)await page.screenshot({path:process.env.CAPTURE+'-'+theme+'-full.png',fullPage:true});
    }
    await page.evaluate(()=>{document.documentElement.dataset.theme='light';});
    assert.deepEqual(contrast,{light:[],dark:[]},'text contrast below WCAG AA');

    await page.getByRole('button',{name:'Meeting view'}).click();
    assert.equal(await page.getByRole('button',{name:'Apply change'}).isVisible(),false);
    await page.getByRole('button',{name:'Back to workbench'}).click();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.getByRole('button',{name:'Apply change'}).isVisible(),false);
    assert.equal(await read('tax-value'),'$2,320,500');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(process.env.CAPTURE)await page.screenshot({path:process.env.CAPTURE+'-mobile.png'});
    // A new device/session starts from the bundled baseline; there is no server sync.
    const phones={};
    for(const [w,h] of [[390,844],[360,740],[320,568]]){
      const mobile=await browser.newPage({viewport:{width:w,height:h},isMobile:true,hasTouch:true});
      await mobile.goto(url);
      await mobile.getByRole('button',{name:'Open Atlas sample'}).click();
      await mobile.locator('#check-label').filter({hasText:MATCHED}).waitFor();
      assert.equal(await mobile.locator('#tax-value').textContent(),'$2,362,500');
      await mobile.evaluate(()=>window.scrollTo(0,0));
      phones[w]=await mobile.evaluate(phoneAudit);
      if(process.env.CAPTURE)await mobile.screenshot({path:process.env.CAPTURE+'-phone-'+w+'.png'});
      await mobile.close();
      assert.deepEqual(phones[w],{noHorizontalScroll:true,taxInFirstScreen:true,editVisible:false,smallTargets:[],smallText:[]},'phone '+w+'px');
    }
    await page.setViewportSize({width:1440,height:900});

    const bridge=async()=>{
      await page.locator('#import-book-dep').fill('1,400,000');
      await page.locator('#import-tax-dep').fill('1,700,000');
      await page.locator('#import-nondeduct').fill('150,000');
    };
    await page.getByRole('button',{name:'Books'}).click();
    await page.locator('#trial-file').setInputFiles(path.join(__dirname,'Atlas-Trial-Balance.csv'));
    await page.locator('#import-balance').filter({hasText:'Balanced'}).waitFor();
    assert.match(await read('bridge-hint'),/5400/);
    await page.locator('#import-company').fill('Atlas CSV test');
    await page.locator('#import-period').fill('2025-12-31');
    await page.locator('#import-basis').selectOption('Accrual');
    await page.getByRole('button',{name:'Open reviewed snapshot'}).click();
    // Native validation stops the submit: the snapshot does not open without the bridge inputs.
    assert.equal(await page.locator('#import-book-dep').evaluate(el=>el.validity.valueMissing),true);
    assert.equal(await page.locator('#inspect').isVisible(),true);
    await bridge();
    await page.getByRole('button',{name:'Open reviewed snapshot'}).click();
    assert.equal(await read('company-title'),'Atlas CSV test');
    assert.equal(await read('book-value'),'$11,400,000');
    assert.equal(await read('tax-value'),'$2,362,500','same books, same inputs as the sample');
    await apply('1,900,000');
    assert.equal(await read('tax-value'),'$2,320,500');
    assert.equal(await page.locator('#state-sandbox').isVisible(),false,'state sandbox is Atlas-sample only');
    await page.getByRole('button',{name:'Books'}).click();
    await page.locator('#trial-file').setInputFiles(path.join(__dirname,'Atlas-Sample.xlsx'));
    await page.getByRole('heading',{name:'Choose the trial balance'}).waitFor();
    assert.equal(await page.locator('#workbook-sheet').evaluate(el=>el.value),'Trial Balance');
    await page.getByRole('button',{name:'Preview selected rows'}).click();
    await page.locator('#import-balance').filter({hasText:'Balanced'}).waitFor();
    await page.locator('#import-company').fill('Atlas XLSX browser test');
    await page.locator('#import-period').fill('2025-12-31');
    await page.locator('#import-basis').selectOption('Accrual');
    await bridge();
    await page.getByRole('button',{name:'Open reviewed snapshot'}).click();
    assert.equal(await read('book-value'),'$11,400,000');
    assert.equal(await read('tax-value'),'$2,362,500');
    await page.getByRole('button',{name:'Books'}).click();
    await page.getByRole('button',{name:'Open Atlas sample'}).click();
    await page.getByRole('button',{name:'Reset baseline'}).click();
    assert.equal(await read('tax-value'),'$2,362,500');

    // Latency from a real Enter keystroke (event timestamp) to the frame after the update. Proxy for paint, not a paint timestamp.
    await page.evaluate(()=>{window.__lat=[];document.getElementById('depreciation').addEventListener('keydown',e=>{
      if(e.key!=='Enter')return;const t=e.timeStamp;requestAnimationFrame(()=>setTimeout(()=>window.__lat.push(performance.now()-t),0));},{capture:true});});
    const field=page.getByLabel('Tax depreciation deduction (USD)');
    for(let i=0;i<48;i++){await field.fill(i%2?'1700000':'1900000');await field.press('Enter');await page.waitForTimeout(20);}
    await page.waitForTimeout(200);
    const lat=(await page.evaluate(()=>window.__lat)).slice(8).sort((a,b)=>a-b);
    const pct=p=>+lat[Math.ceil(lat.length*p)-1].toFixed(1);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({desktopEdit:'pass',recheck:'pass',mobileReadOnly:'pass',sourceFilter:'pass',reset:'pass',
      importsMatchSample:'pass',contrast:'pass (light and dark)',phones:'pass (390, 360, 320 px)',
      keystrokeToNextFrame:{samples:lat.length,p50Ms:pct(.5),p95Ms:pct(.95)},
      scope:'Local headless Chromium, 198 summary rows; not a real display, phone, network or persistence.'},null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
