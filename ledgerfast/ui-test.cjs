/* Dependency-free UI wiring smoke test. This is not a real browser or CSS layout test. */
const assert=require('node:assert/strict');
const {test}=require('node:test');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
class El {
  constructor(){this.children=[];this.handlers={};this.attributes={};this.value='';this.textContent='';this.classList={toggle:(name,on)=>this.attributes[name]=on};}
  append(e){this.children.push(e);}
  add(e){if(!this.children.length)this.value=e.value;this.append(e);}
  replaceChildren(){this.children=[];}
  addEventListener(name,cb){this.handlers[name]=cb;}
  setAttribute(k,v){this.attributes[k]=v;}
  removeAttribute(k){delete this.attributes[k];}
  get selectedOptions(){return this.children.filter(e=>e.value===this.value);}
}
test('actual app script wires baseline, edits, invalid input, distributor, meeting view, and reset',()=>{
  const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
  const nodes=Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,new El()]));
  const document={getElementById:id=>nodes[id],createElement:()=>new El(),body:new El()};
  const context={document,window:{AtlasData:require('./data.js'),TaxEngine:require('./engine.js')},
    Option:function(textContent,value){Object.assign(this,{textContent,value});},
    performance,requestAnimationFrame:fn=>fn()};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'app.js'),'utf8'),context);
  const text=id=>nodes[id].textContent;
  assert.equal(text('tax-value'),'$2,362,500');
  assert.equal(nodes.region.children.length,12);
  assert.equal(nodes['tb-rows'].children.at(-1).children[1].textContent,'$101,100,000');
  const edit=value=>{
    nodes.depreciation.value=value;
    nodes['edit-form'].handlers.submit({preventDefault(){}});
  };
  edit('1.999');assert.match(text('edit-error'),/two decimal/);
  assert.equal(text('tax-value'),'$2,362,500');
  edit('1900000');assert.equal(text('tax-value'),'$2,320,500');
  assert.equal(text('tax-delta'),'−$42,000 vs. baseline');
  assert.equal(text('check-label'),'Independent recheck matched');
  assert.equal(text('figures-status'),'✓ Independently rechecked');
  nodes.region.value='TX';nodes.region.handlers.change();
  assert.match(text('tb-summary'),/Texas/);
  assert.equal(text('tax-value'),'$2,320,500');
  nodes['view-toggle'].handlers.click();assert.equal(document.body.attributes.meeting,true);
  nodes.reset.handlers.click();assert.equal(text('tax-value'),'$2,362,500');
});
