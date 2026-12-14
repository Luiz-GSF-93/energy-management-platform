/* Isolated DOM/API: no production writes or financial recalculation in the UI. */
const assert=require('node:assert/strict'),fs=require('node:fs'),Module=require('node:module'),ts=require('typescript');
const {JSDOM}=require('jsdom'),dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid'});
for(const k of ['window','document','HTMLElement','HTMLInputElement','HTMLSelectElement','Event','MouseEvent'])global[k]=dom.window[k];global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client');
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,f);
let api;const original=Module._load;Module._load=function(name,parent,main){if(name.endsWith('.module.css'))return {};if(name==='@/app/lib/api/client')return {apiRequest:(p,o)=>api(p,o)};if(name==='@/app/components/ui')return {Button:({children,variant,...props})=>React.createElement('button',props,children),Card:({title,children})=>React.createElement('section',null,React.createElement('h4',null,title),children),Alert:({children})=>React.createElement('div',{role:'alert'},children)};return original.call(this,name,parent,main);};
const {default:Panel,financialDisplay,publishedFinancialCsv}=require('../app/components/PublishedFinancialDashboard.tsx');
const root=createRoot(document.getElementById('root'));let checks=0;const ok=(value,message)=>{assert.ok(value,message);checks++;};
const amounts={acr:'41944.00',aclBeforeFees:'36142.79',totalFees:'1600.00',aclAfterFees:'37742.79',savingsBeforeFees:'5801.21',savingsAfterFees:'4201.21',savingsPercent:'10.02'};
function response(path,org='org',rows=true){const q=new URL('https://test.invalid'+path).searchParams,month=q.get('from');return {organizationId:org,period:{from:month,to:q.get('to'),customerId:q.get('customerId')},updatedAt:'2026-10-03T12:00:00Z',publicationCount:rows?1:0,customerCount:rows?1:0,unitMonthCount:rows?1:0,totals:rows?amounts:null,months:[{month,publicationCount:rows?1:0,totals:rows?amounts:null}],disclosure:'Somente publicações; ausência não é zero.',rows:rows?[{id:'group',customerId:'customer',customerName:'Cenourão',month,version:2,payloadHash:'a'.repeat(64),publishedAt:'2026-10-02T15:14:52Z',publicationNote:'Aprovado com ressalvas.',units:[{id:'u',name:'Bonfim'}],reservations:['Compra sem NF e revisão pela CCEE.'],amounts}]:[]};}
const text=()=>document.body.textContent,button=t=>[...document.querySelectorAll('button')].find(b=>b.textContent===t);
const change=async(el,value)=>act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));});
const submit=()=>act(async()=>document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
(async()=>{try{
 let calls=[];api=async(p,o)=>{calls.push([p,o]);return response(p);};await act(async()=>root.render(React.createElement(Panel,{key:'org',organizationId:'org',organizationName:'Expert'})));
 ok(calls.every(([,o])=>!o.method||o.method==='GET'),'read only API');ok(text().includes('41.944,00')&&text().includes('4.201,21'),'only returned totals formatted');ok(text().includes('v2 publicada')&&text().includes('Compra sem NF'),'published version and all reservations visible');
 const publications=document.querySelector('.published-financial__publications'),toggle=document.querySelector('button[aria-controls]');ok(publications.hidden,'publications start collapsed');await act(async()=>toggle.click());ok(!publications.hidden,'publications expand on demand');toggle.focus();let finish;api=p=>new Promise(resolve=>finish=()=>resolve(response(p)));await act(async()=>window.dispatchEvent(new Event('portal-updated')));ok(document.querySelector('.published-financial__publications')===publications&&!publications.hidden,'refresh retains open content while request pending');ok(document.activeElement===toggle,'refresh retains focus');await act(async()=>finish());ok(document.querySelector('.published-financial__publications')===publications&&!publications.hidden,'refresh result retains panel identity');api=async p=>response(p);
 let printed=0,clicked=null,revoked=[];window.print=()=>printed++;URL.createObjectURL=()=> 'blob:report-test';URL.revokeObjectURL=u=>revoked.push(u);dom.window.HTMLAnchorElement.prototype.click=function(){clicked={attached:document.body.contains(this),download:this.download,href:this.href};};
 await act(async()=>button('Imprimir / salvar PDF').click());ok(printed===1,'PDF action opens browser print only');await act(async()=>button('Exportar CSV para Excel').click());ok(clicked?.attached&&clicked.href==='blob:report-test'&&clicked.download.endsWith('.csv'),'download uses connected anchor and explicit CSV filename');ok(!revoked.length,'download URL remains alive for browser to consume');ok(!document.querySelector('a'),'temporary download anchor removed');
 ok(financialDisplay('999999999999999.99')==='R$ 999.999.999.999.999,99','exact formatting beyond floating point integer precision');ok(financialDisplay(null)==='Não disponível','missing not zero');ok(financialDisplay('-101.01')==='R$ -101,01','negative economy preserved');
 const csvData=response(calls[0][0]);csvData.rows[0].customerName='=HYPERLINK("evil")';csvData.rows[0].amounts={...amounts,savingsAfterFees:'-101.01'};const csv=publishedFinancialCsv(csvData);ok(csv.startsWith('\uFEFF')&&csv.includes('"\'=HYPERLINK(""evil"")"'),'UTF8 BOM and spreadsheet formula escaping');ok(csv.includes(';-101,01;')&&csv.includes('Compra sem NF'),'CSV preserves negative money and reservations');
 await change(document.querySelector('input[type=month]'),'2026-08');ok(!text().includes('41.944,00')&&!button('Exportar CSV para Excel'),'editing filters clears prior report');
 api=async()=>{throw Error('Licença indisponível');};await submit();ok(text().includes('Licença indisponível')&&!text().includes('4.201,21'),'failed refresh emits no stale total');
 api=async p=>response(p,'org',false);await submit();ok(text().includes('Nenhuma apuração publicada')&&!text().includes('R$ 0,00'),'no publications stays unavailable');ok(button('Imprimir / salvar PDF').disabled&&button('Exportar CSV para Excel').disabled,'empty report cannot export');
 api=async p=>response(p,'foreign');await submit();ok(text().includes('escopo da consulta mudou')&&!text().includes('4.201,21'),'foreign scope rejected');
 let release;api=p=>new Promise(resolve=>release=()=>resolve(response(p)));await submit();const oldRelease=release;api=async p=>response(p,'other',false);await act(async()=>root.render(React.createElement(Panel,{key:'other',organizationId:'other',organizationName:'Outra'})));await act(async()=>oldRelease());ok(!text().includes('Cenourão')&&!text().includes('4.201,21'),'late response after organization change discarded');
 api=async p=>({...response(p),customerId:'customer',audience:'client',breakeven:[
  {customerId:'customer',unitId:'u',unitName:'Bonfim',referenceBrlMwh:'390.04',comparableMonths:1,months:[{month:'2026-01'}]},
  {customerId:'foreign',unitId:'u',unitName:'Unidade fora do acesso',referenceBrlMwh:'998.00',comparableMonths:1,months:[{month:'2026-01'}]},
 ]});
 await act(async()=>root.render(React.createElement(Panel,{key:'client',audience:'client',previewCustomerId:'customer',organizationId:'org',organizationName:'Expert'})));
 const card=document.querySelector('[aria-label="Ponto de equilíbrio da compra de energia"]');
 const comparison=[...document.querySelectorAll('h4')].find(heading=>heading.textContent==='Comparativo mensal');
 ok(card?.textContent.includes('390,04/MWh')&&!card.textContent.includes('998,00'),'client sees only the published unit reference');
 ok(card.compareDocumentPosition(comparison)&dom.window.Node.DOCUMENT_POSITION_FOLLOWING,'breakeven comes before the detailed comparison');
 api=async p=>({...response(p,'org',false),customerId:'customer',audience:'client'});
 await act(async()=>root.render(React.createElement(Panel,{key:'client-empty',audience:'client',previewCustomerId:'customer',organizationId:'org',organizationName:'Expert'})));
 ok(text().includes('Sem base publicada para calcular o breakeven'),'breakeven remains visible when the period has no basis');
 api=async p=>({...response(p),customerId:'customer',audience:'client',breakeven:[{
  customerId:'customer',unitId:'u',unitName:'Bonfim',referenceBrlMwh:'-28.09',comparableMonths:1,months:[{month:'2026-04'}],
  status:'REVIEW_BASIS',costReductionToZeroBrl:'4952.72',estimatedMonths:['2026-04'],
 }]});
 await act(async()=>root.render(React.createElement(Panel,{key:'client-review',audience:'client',previewCustomerId:'customer',organizationId:'org',organizationName:'Expert'})));
 const review=document.querySelector('[aria-label="Ponto de equilíbrio da compra de energia"]');
 ok(review.textContent.includes('Custos em conferência')&&!review.textContent.includes('-28,09'),'the client sees the review status instead of a negative offer benchmark');
 await act(async()=>review.querySelector('summary').click());
 ok(review.querySelector('details').open&&review.textContent.includes('4.952,72')&&review.textContent.includes('ajuda a comparar propostas')&&!review.textContent.includes('Memória e revisão do cálculo'),'Entenda explains the gap in client language');
 ok(calls.every(([,o])=>o.cache==='no-store'),'private publication reads bypass browser fetch cache');console.log(checks+' published financial dashboard checks passed');
}finally{await act(async()=>root.unmount());dom.window.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
