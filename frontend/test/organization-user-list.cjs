const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' });
for (const key of ['window','document','navigator','HTMLElement','Event','FormData']) {
  Object.defineProperty(global, key, { configurable:true, value:dom.window[key] });
}
global.IS_REACT_ACT_ENVIRONMENT = true;
for (const ext of ['.ts','.tsx']) require.extensions[ext] = (module, path) => {
  module._compile(ts.transpileModule(fs.readFileSync(path,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
  }).outputText,path);
};
require.extensions['.css'] = module => { module.exports = {}; };
const React=require('react'),{ act }=React,{ createRoot }=require('react-dom/client');
const user={userId:'pending-user',name:'Pessoa Convidada',email:'pending@example.test',role:{id:'reader',name:'consulta'},membershipStatus:'active',affiliationType:'external'};
const context={scope:'organization',user:{id:'admin'},currentOrganization:{id:'org',role:'admin_org'}};
const requests=[];
const original=Module._load;
Module._load=function(name,parent,isMain){
  if(name==='@/app/providers') return {useAuth:()=>({context,hasPermission:()=>true})};
  if(['@/app/components/BackofficeShell','@/app/components/ProtectedRoute'].includes(name)) return {__esModule:true,default:({children})=>children};
  if(name==='@/app/components/ui') return {
    Alert:({children})=>React.createElement('p',null,children),
    Button:({children,variant,...props})=>React.createElement('button',props,children),
    Input:({label,...props})=>React.createElement('label',null,label,React.createElement('input',props)),
  };
  if(name==='@/app/lib/api/client'||name==='./client'&&parent?.filename.endsWith('users.ts')) return {apiRequest:async(path,options)=>{
    requests.push({path,options});
    if(path.endsWith('/authentication-status')) return [{userId:user.userId,state:'PENDING',lastSignInAt:null,invitedAt:'2026-12-10T12:00:00Z',confirmedAt:null}];
    if(path.endsWith('/roles')) return [user.role];
    if(path.endsWith('/catalog')) return {roles:[],members:[],permissions:[],units:[]};
    if(path.endsWith('/resend-invite')) return {message:'Reenvio aceito'};
    return [user];
  }};
  if(name==='@/app/lib/api/users') return original.call(this,'../app/lib/api/users.ts',module,isMain);
  if(['./UserAccessGovernance','./PortalCustomerAccess','./StatusAction'].includes(name) && parent?.filename.endsWith('page.tsx')) {
    return {__esModule:true,default:()=>null,PermissionOptions:()=>null};
  }
  return original.call(this,name,parent,isMain);
};
const Page=require('../app/backoffice/users/page.tsx').default;
const root=createRoot(document.getElementById('root'));
const click=async text=>act(async()=>{
  const button=[...document.querySelectorAll('button')].find(element=>element.textContent===text);
  assert(button,text);
  button.click();
});
(async()=>{
  try {
    await act(async()=>root.render(React.createElement(Page)));
    assert(document.body.textContent.includes(user.name));
    assert(!document.body.textContent.includes(user.email));
    await click('Visualizar');
    const dialog=document.querySelector('[role="dialog"]');
    assert(dialog.textContent.includes(user.email));
    assert(dialog.textContent.includes('Convite pendente'));
    assert(dialog.textContent.includes('Nenhum login registrado'));
    assert.equal(requests.filter(entry=>entry.options?.method==='POST').length,0);
    await click('Reenviar convite');
    assert.equal(requests.filter(entry=>entry.options?.method==='POST').length,0);
    await click('Confirmar envio');
    assert.equal(requests.filter(entry=>entry.path.endsWith('/resend-invite')).length,1);
    assert(document.body.textContent.includes('Reenvio aceito'));
    await click('Editar');
    assert(document.querySelector('[aria-label="Editar usuário"]'));
    await click('Fechar');
    assert(document.querySelector('[aria-label="Dados de Pessoa Convidada"]'));
    await click('Fechar');
    assert(!document.body.textContent.includes(user.email));
    console.log('PASS organization users: compact list, invitation details, explicit resend and editing.');
  } finally {
    await act(async()=>root.unmount());
    dom.window.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
