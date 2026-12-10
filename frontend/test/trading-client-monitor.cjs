const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript'),{JSDOM}=require('jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/backoffice/trading-hub',pretendToBeVisual:true});for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','FormData'])Object.defineProperty(global,k,{value:dom.window[k],configurable:true});global.IS_REACT_ACT_ENVIRONMENT=true;dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,f);
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client'),load=Module._load;let calls=[],closed=0;
const id='00000000-0000-4000-8000-000000000001';
Module._load=function(n,p,m){
 if(n==='@/app/components/ui')return {Input:({label,...props})=>React.createElement('label',null,label,React.createElement('input',props)),Button:({children,variant,...props})=>React.createElement('button',{type:'button',...props},children),Alert:({children})=>React.createElement('div',{role:'alert'},children),Card:({title,children})=>React.createElement('section',null,React.createElement('h2',null,title),children)};
 if(n==='@/app/lib/api/client')return {apiRequest:async(url,options={})=>{calls.push({url,options});if(url.endsWith('/attachments'))return [{id,name:'Proposta fornecedor.pdf'}];if(options.method==='POST')return {queued:1};if(url.includes('/thanks'))return {title:'Cotação de teste',text:'Agradecemos a participação nesta cotação.',fingerprint:'a'.repeat(32),recipients:[{invitationId:id,supplier:'Participante não selecionado',email:'contato@example.test'}]};throw Error('Unexpected test route');}};
 if(n.startsWith('@/'))return load.call(this,path.resolve(__dirname,'..',n.slice(2)),p,m);return load.call(this,n,p,m);
};
const {default:Dashboard,remainingLabel}=require('../app/components/TradingClientDashboard.tsx');
const root=createRoot(document.getElementById('root'));let expired=0;
const fixture={serverNow:'2026-11-16T12:00:00Z',expiresAt:'2026-11-18T12:00:00Z',updatedAt:'2026-11-16T12:00:00Z',title:'Rodada sintética',startMonth:'2027-01',months:24,topFive:[{proposalId:'p',strengths:['Melhor preço nominal','Dispensa de garantia declarada']}],customer:'Cliente sintético',unit:'Unidade sintética',submarket:'SE_CO',references:[],proposals:[{id:'p',supplier:'Fornecedor A',priceBrlMwh:210,rank:1,score:100,validUntil:'2026-11-18',receivedAt:'2026-11-16',guarantee:{text:'Sem garantia',waived:true,explanation:'Dispensa declarada'},terms:{flexibilityUpperPercent:40,flexibilityLowerPercent:-20,seasonality:'Flat',correctionIndex:'IPCA',billingTerms:'5DU após NF'},explanation:'Condições coincidentes'}],history:[],invitations:{issued:3,responded:1,pending:2},pld:{rows:[{month:'2026-10-01',priceBrlMwh:230,source:'Referência CCEE sintética',publishedAt:'2026-11-01'}],fresh:true,variationPercent:null},eva:{method:'Análise por regras',notes:['Referência histórica não prevê contratação.']},scoreMethod:'Índice nominal de preço, sem garantia de economia.'};
(async()=>{try{
 assert.equal(remainingLabel(90061000),'1d 01:01:01');assert.equal(remainingLabel(-1000),'00:00:00');
 await act(async()=>root.render(React.createElement(Dashboard,{data:fixture,onExpired:()=>{expired++;}})));
 assert(document.querySelector('[role="timer"]'));assert.match(document.querySelector('[role="timer"]').textContent,/1d 23:59:5|2d 00:00:00/);assert(document.body.textContent.includes('Convites disparados'));assert(document.body.textContent.includes('EVA · resumo da negociação'));assert(document.querySelectorAll('svg').length===2);assert(document.body.textContent.includes('Fornecedor A'));assert.equal(document.querySelectorAll('form,button,input').length,0);assert.equal(expired,0);assert(document.body.textContent.includes('Top 5'));assert(document.body.textContent.includes('Dispensa de garantia declarada'));assert.equal(document.querySelectorAll('[data-proposal-bar]').length,1);assert.equal(document.querySelector('[data-proposal-bar]').closest('svg').style.minWidth,'0');assert(document.body.textContent.includes('100/100'));
 await act(async()=>document.querySelector('[data-proposal-bar]').dispatchEvent(new MouseEvent('mouseover',{bubbles:true})));assert(document.body.textContent.includes('210,00'));assert([...document.querySelectorAll('[role="status"]')].every(el=>el.style.background==='transparent'));
 const proposals=Array.from({length:65},(_,i)=>({...fixture.proposals[0],id:'p'+i,supplier:'Fornecedor '+(i%3),
  priceBrlMwh:100+i,receivedAt:new Date(Date.parse(fixture.serverNow)-(65-i)*60_000).toISOString(),
  terms:{...fixture.proposals[0].terms,energyType:i%2?'CONVENTIONAL':'INCENTIVIZED_50'}}));
 const count=(selector)=>document.querySelectorAll(selector).length;
 const render=async(n)=>act(async()=>root.render(React.createElement(Dashboard,{data:{...fixture,proposals:proposals.slice(0,n)}})));
 await render(6);assert.equal(count('[data-proposal-bar]'),6);assert.equal(count('[data-quote-point]'),0);
 const bars=Array.from(document.querySelectorAll('[data-proposal-bar]')).map(bar=>bar.getAttribute('fill'));
 assert.equal(bars[0],bars[3]);assert.equal(new Set(bars).size,3);
 await render(7);assert.equal(count('[data-proposal-bar]'),0);assert.equal(count('[data-quote-point]'),7);
 await render(65);assert.equal(count('[data-quote-point]'),65);assert.equal(count('[data-quote-row]'),15);
 assert.match(document.querySelector('[aria-label="Indicadores das cotações"]').textContent,/64,00.*64%.*1 min/);
 const first=document.querySelector('[data-quote-point="p0"]');
 await act(async()=>first.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})));
 assert.match(document.querySelector('[role="tooltip"]').textContent,/Fornecedor 0/);
 await act(async()=>first.dispatchEvent(new MouseEvent('click',{bubbles:true})));
 assert.equal(document.querySelector('[data-quote-row="p0"]').dataset.selected,'true');
 const colors=[...document.querySelectorAll('[data-quote-point]')].slice(0,3).map(mark=>[...mark.children].find(node=>node.getAttribute('fill')?.startsWith('hsl(')).getAttribute('fill'));
 assert.equal(new Set(colors).size,3);
 const button=(label)=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
 await act(async()=>button('Ampliar período').click());assert(count('[data-quote-point]')<65);
 await act(async()=>button('Restaurar zoom').click());assert.equal(count('[data-quote-point]'),65);
 await act(async()=>[...document.querySelectorAll('[aria-label="Legenda e seleção de fornecedores"] button')][0].click());
 assert.equal(count('[data-quote-point]'),22);
 await act(async()=>button('Limpar seleção e filtros').click());
 const coincident=proposals.slice(0,7).map(p=>({...p,receivedAt:proposals[0].receivedAt,priceBrlMwh:proposals[0].priceBrlMwh}));
 await act(async()=>root.render(React.createElement(Dashboard,{data:{...fixture,proposals:coincident}})));
 assert.equal(new Set(Array.from(document.querySelectorAll('[data-quote-point]')).map(mark=>mark.getAttribute('transform'))).size,7);
 await act(async()=>root.render(React.createElement(Dashboard,{data:{...fixture,serverNow:'2026-11-19T00:00:00Z'},onExpired:()=>{expired++;}})));
 assert(document.body.textContent.includes('Rodada encerrada'));assert(!document.body.textContent.includes('Fornecedor A'));assert.equal(document.querySelectorAll('svg').length,0);assert(expired>=1);assert(!calls.some(c=>c.options.method==='POST'));
 console.log('PASS client dashboard: server-relative countdown, read-only controls, graphs, nominal-score explanation and expired data removal.');
 }finally{await act(async()=>root.unmount());dom.window.close();}})().catch(e=>{console.error(e);process.exitCode=1});
