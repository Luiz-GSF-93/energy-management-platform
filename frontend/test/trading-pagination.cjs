
const assert=require('node:assert/strict'),fs=require('node:fs'),Module=require('node:module'),ts=require('typescript');
const {JSDOM}=require('jsdom'),dom=new JSDOM('<div id="root"></div>');
for(const key of ['window','document','HTMLElement','Event'])global[key]=dom.window[key];
global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client');
require.extensions['.tsx']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
const load=Module._load;
Module._load=function(name,...rest){
 if(name.endsWith('.module.css'))return {};
 if(name==='@/app/components/ui')return {Button:({children,variant,...props})=>React.createElement('button',props,children)};
 return load.call(this,name,...rest);
};
const Pages=require('../app/backoffice/trading-hub/TradingPages.tsx').default;
const root=createRoot(document.getElementById('root'));
const rows=Array.from({length:24},(_,i)=>i+1);
const render=async (data,key='all')=>act(async()=>root.render(React.createElement(Pages,{key,rows:data,label:'Páginas de cotações'},page=>React.createElement('ul',null,page.map(item=>React.createElement('li',{key:item},item))))));
const visible=()=>Array.from(document.querySelectorAll('li'),li=>Number(li.textContent));
const button=name=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===name);
const click=async name=>act(async()=>button(name).click());
(async()=>{
 await render(rows);assert.deepEqual(visible(),rows.slice(0,10));assert.equal(button('Anterior').disabled,true);
 await click('Próxima');assert.deepEqual(visible(),rows.slice(10,20));
 await click('Próxima');assert.deepEqual(visible(),rows.slice(20));assert.equal(button('Próxima').disabled,true);
 await click('Anterior');assert.deepEqual(visible(),rows.slice(10,20));
 await render(rows.slice(0,5),'filtered');assert.deepEqual(visible(),rows.slice(0,5));assert.equal(document.querySelector('nav'),null);
 await act(async()=>root.unmount());console.log('Trading pagination renders all 24 rows exactly once across pages and resets on selection.');
})().catch(e=>{console.error(e);process.exitCode=1;});

