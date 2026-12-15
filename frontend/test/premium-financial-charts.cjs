const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const {JSDOM} = require('jsdom');

const dom = new JSDOM('<div id="root"></div>', {url:'http://127.0.0.1'});
for (const key of ['window','document','navigator']) {
  Object.defineProperty(global,key,{value:dom.window[key],configurable:true});
}
global.IS_REACT_ACT_ENVIRONMENT = true;
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  if (name.endsWith('.module.css')) return new Proxy({}, {get:(_,name)=>name==='__esModule'?false:name});
  if (name === './PublishedFinancialDashboard') {
    return {financialDisplay:value=>value===null?'Não disponível':'R$ '+value};
  }
  return originalLoad.call(this,name,...args);
};
require.extensions['.tsx'] = (module,file) => module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}
}).outputText,file);

const React = require('react');
const {createRoot} = require('react-dom/client');
const Chart = require('../app/components/ApprovedFinancialCharts.tsx').default;
const Donut = require('../app/components/PublishedCostComposition.tsx').default;
const root = createRoot(document.getElementById('root'));
const widths = {acr:null,acl:null,savings:null,cumulative:null};
const months = [
  {month:'2026-01',acr:'100.00',acl:'110.00',savings:'-10.00',cumulative:'-10.00',widths},
  {month:'2026-02',acr:null,acl:null,savings:null,cumulative:null,widths},
  {month:'2026-03',acr:'120.00',acl:'80.00',savings:'40.00',cumulative:'30.00',widths},
];
async function verify() {
  await React.act(async()=>root.render(React.createElement(Chart,{months})));
  const [cost,savings] = document.querySelectorAll('figure');
  const [acr] = cost.querySelectorAll('.legend button');
  assert.equal(acr.getAttribute('aria-pressed'),'true');
  assert.equal(cost.querySelectorAll('rect[data-series="acr"]').length,2);
  await React.act(async()=>acr.click());
  assert.equal(acr.getAttribute('aria-pressed'),'false');
  assert.equal(cost.querySelectorAll('rect[data-series="acr"]').length,0);
  await React.act(async()=>cost.querySelector('button[aria-label="Valores de 2026-01"]').focus());
  assert.match(cost.querySelector('.tooltip').textContent,/R\$ 110,00/);
  assert.doesNotMatch(cost.querySelector('.tooltip').textContent,/R\$ 100,00/);
  await React.act(async()=>savings.querySelector('button[aria-label="Valores de 2026-01"]').focus());
  assert.match(savings.querySelector('.tooltip').textContent,/R\$ -10,00/);
  assert.equal(savings.querySelectorAll('rect[data-series="savings"][data-negative="true"]').length,1);
  assert.equal(savings.querySelector('path').getAttribute('d').match(/M/g).length,2);
  await React.act(async()=>savings.querySelector('button[aria-label="Valores de 2026-02"]').click());
  assert.match(savings.querySelector('.tooltip').textContent,/Não disponível/);
  assert.doesNotMatch(savings.querySelector('.tooltip').textContent,/R\$ 0,00/);
  await React.act(async()=>root.render(React.createElement(Donut,{
    total:'90.00',items:[{key:'energy',label:'Energia',amount:'100.00',percent:'100.00',offset:'0.00'},
      {key:'credit',label:'Crédito publicado',amount:'-10.00',percent:'0.00',offset:'100.00'}],
  })));
  assert.equal(document.querySelectorAll('circle[stroke-dasharray]').length,1);
  await React.act(async()=>document.querySelectorAll('button')[1].focus());
  assert.match(document.querySelector('.premium-donut__total').textContent,/Crédito publicado.*-10\.00/);
  await React.act(async()=>root.render(React.createElement(Donut,{items:null,total:null})));
  assert.equal(document.querySelectorAll('svg circle').length,0);
}
verify().then(()=>console.log('PASS premium: keyboard, visible series, negative values, gaps, ACL credits and missing composition.'))
  .catch(error=>{console.error(error);process.exitCode=1;})
  .finally(async()=>{await React.act(async()=>root.unmount());dom.window.close();});
