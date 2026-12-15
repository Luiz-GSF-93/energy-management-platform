/* Isolated DOM/API: no production writes or financial recalculation in the UI. */
const assert=require('node:assert/strict'),fs=require('node:fs'),Module=require('node:module'),ts=require('typescript');
const {JSDOM}=require('jsdom'),dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid'});
for(const k of ['window','document','HTMLElement','HTMLInputElement','HTMLSelectElement','Event','MouseEvent'])global[k]=dom.window[k];global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client');
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,f);
let api;const original=Module._load;Module._load=function(name,parent,main){if(name.endsWith('.module.css'))return {};if(name==='next/link')return {__esModule:true,default:({children,...props})=>React.createElement('a',props,children)};if(name==='@/app/lib/api/client')return {apiRequest:(p,o)=>api(p,o)};if(name==='@/app/components/ui')return {Button:({children,variant,...props})=>React.createElement('button',props,children),Card:({title,children})=>React.createElement('section',null,React.createElement('h4',null,title),children),Alert:({children})=>React.createElement('div',{role:'alert'},children)};return original.call(this,name,parent,main);};
const {default:Panel,financialAnalyticsCsv}=require('../app/components/FinancialAnalyticsPanel.tsx');
const root=createRoot(document.getElementById('root'));let checks=0;const ok=(value,message)=>{assert.ok(value,message);checks++;};
const amounts={acr:'41944.00',aclBeforeFees:'36142.79',totalFees:'1600.00',aclAfterFees:'37742.79',savingsBeforeFees:'5801.21',savingsAfterFees:'4201.21',savingsPercent:'10.02'};
function response(path,org='org',rows=true){const q=new URL('https://test.invalid'+path).searchParams,month=q.get('from');return {organizationId:org,period:{from:month,to:q.get('to'),customerId:q.get('customerId')},updatedAt:'2026-10-03T12:00:00Z',publicationCount:rows?1:0,customerCount:rows?1:0,unitMonthCount:rows?1:0,totals:rows?amounts:null,months:[{month,publicationCount:rows?1:0,totals:rows?amounts:null}],disclosure:'Somente publicações; ausência não é zero.',rows:rows?[{id:'group',customerId:'customer',customerName:'Cenourão',month,version:2,payloadHash:'a'.repeat(64),publishedAt:'2026-10-02T15:14:52Z',publicationNote:'Aprovado com ressalvas.',units:[{id:'u',name:'Bonfim'}],reservations:['Compra sem NF e revisão pela CCEE.'],amounts}]:[]};}
const text=()=>document.body.textContent,button=t=>[...document.querySelectorAll('button')].find(b=>b.textContent===t);
const change=async(el,value)=>act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));});
const submit=()=>act(async()=>document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));

function reportResponse(path,org='org'){
 const q=new URL('https://test.invalid'+path).searchParams,from=q.get('from'),to=q.get('to'),customerId=q.get('customerId'),unitId=q.get('unitId'),base={organizationId:org,period:{from,to,customerId,unitId},totals:amounts,publicationCount:1,months:[{month:from,totals:amounts,cumulative:'4201.21',widths:{acr:'100.00',acl:'90.00',savings:'10.00',cumulative:'10.00'}}],units:[{id:'u',name:'Bonfim',customerId:'customer'}],byUnit:[{id:'u',name:'Bonfim',amounts}],unitRows:[{unitName:'Bonfim',month:from,amounts}],invoices:[{groupId:'g',payloadHash:'a'.repeat(64),version:2,month:from,unitId:'u',unitName:'Bonfim',customerName:'Cenourão',measurements:{source:'PDF',version:2,measurements:{demandPeak:'116'},billedDemand:{ACL:{used:'136.92',source:'Fatura'},ACR:null}},scenarios:[{scenario:'ACL',subtotal:'18427.67',invoiceReconciliation:null,entries:[{id:'entry',revision:2,label:'TUSD',group:'DISTRIBUTOR',amount:'18427.67',source:'<script>evil</script>'}]}],findings:[{code:'TAX',message:'Revisar tributos'}],warnings:[],reservations:['Compra sem NF']}],composition:[{key:'distributor',label:'Distribuidora',amount:'18427.67',percent:'48.82',offset:'0'}],publications:[{id:'g',customerId:'customer',customerName:'Cenourão',month:from,version:2,payloadHash:'a'.repeat(64),publicationNote:'Ressalvas explícitas',reservations:['Compra sem NF']}],coverage:{publishedMonths:1,requestedMonths:10,missingMonths:['2026-02'],unitBreakdownAvailable:true},unavailable:['ROI indisponível','CCEE indisponível'],disclosure:'Somente publicado; ausência não é zero.'};
 const comparison=q.has('compareFrom')?{...base,period:{from:q.get('compareFrom'),to:q.get('compareTo'),customerId,unitId:q.get('compareUnitId')}}:null;
 return {organizationId:org,primary:base,comparison,comparisonResult:comparison?{delta:{...amounts,savingsAfterFees:'0.00'},sameUnits:true,completeCoverage:false,warning:'Comparação A − B'}:null,history:[{id:'g',month:from,version:2,customerName:'Cenourão',payloadHash:'a'.repeat(64),publishedAt:'2026-10-02T18:00:00Z',amounts,current:true,reservations:['Compra sem NF'],publicationNote:'Ressalvas'}],updatedAt:'2026-10-03T14:00:00Z',mode:'PUBLISHED_REPORTS'};
}
(async()=>{try{
 let calls=[];api=async(p,o)=>{calls.push([p,o]);return reportResponse(p);};await act(async()=>root.render(React.createElement(Panel,{key:'org',organizationId:'org',organizationName:'Expert',canPreview:true})));
 ok(calls[0][0].startsWith('/api/v1/financial-settlements/reports?')&&calls[0][1].cache==='no-store','private backend report read');ok(text().includes('41.944,00')&&text().includes('4.201,21'),'figures from backend');ok(document.querySelector('svg[role=img]')&&text().includes('Economia mensal e acumulada'),'charts have accessible title and exact values');ok(text().includes('Sem publicação:')&&text().includes('ROI indisponível'),'coverage and unavailable metrics explicit');
 const finance=document.querySelector('.financial-analytics');
 const hero=finance.querySelector('.premium-financial-hero');
 const chart=finance.querySelector('.premium-analysis');
 const publications=finance.querySelector('details.financial-publications');
 ok(Boolean(hero.compareDocumentPosition(chart)&dom.window.Node.DOCUMENT_POSITION_FOLLOWING)&&Boolean(chart.compareDocumentPosition(publications)&dom.window.Node.DOCUMENT_POSITION_FOLLOWING),'KPIs and analytical charts precede the publication archive');
 const [costPlot,savingsPlot]=chart.querySelectorAll('figure');
 ok(!costPlot.hidden&&savingsPlot.hidden,'costs visible initially');
 await act(async()=>button('Economia').click());
 ok(costPlot.hidden&&!savingsPlot.hidden,'chart selector switches displayed series');
 ok(!publications.open,'publication archive begins closed');
 await act(async()=>publications.querySelector('summary').click());
 const publication=publications.querySelector('details');
 await act(async()=>publication.querySelector('summary').click());
 ok(publications.open&&publication.open&&publication.textContent.includes('Compra sem NF'),'archive and individual evidence remain accessible');
 await act(async()=>button('Relatório da fatura').click());ok(text().includes('TUSD')&&text().includes('Demanda medida ponta')&&text().includes('Demanda faturada'),'invoice components and measured/billed demands separate');ok(!document.querySelector('script')&&text().includes('<script>evil</script>'),'source escaped, never executed');
 await act(async()=>button('Relatório histórico').click());ok(text().includes('Versões publicadas preservadas')&&text().includes('Vigente'),'published version history visible');
 const sample=reportResponse(calls[0][0]);sample.primary.publications[0].customerName='=HYPERLINK("evil")';ok(financialAnalyticsCsv(sample,'executivo').includes(`"'=HYPERLINK(""evil"")"`),'formula escaping');ok(financialAnalyticsCsv(sample,'fatura').includes('136,92')&&financialAnalyticsCsv(sample,'fatura').includes('Revisar tributos'),'invoice CSV includes billed evidence and doubts');ok(financialAnalyticsCsv(sample,'historico').includes('Compra sem NF'),'historical CSV preserves reservations');
 let clicked=null;URL.createObjectURL=()=> 'blob:financial-report';URL.revokeObjectURL=()=>{};dom.window.HTMLAnchorElement.prototype.click=function(){clicked={attached:document.body.contains(this),download:this.download};};await act(async()=>button('Exportar CSV para Excel').click());ok(clicked?.attached&&clicked.download.includes('historico')&&clicked.download.endsWith('.csv'),'export current report using connected anchor and filename');let printed=0;window.print=()=>printed++;await act(async()=>button('Imprimir / salvar PDF').click());ok(printed===1,'print current report only');
 await act(async()=>document.querySelector('input[type=checkbox]').click());ok(!text().includes('41.944,00')&&text().includes('Recorte B'),'changing compare scope clears stale totals');api=async(p,o)=>{calls.push([p,o]);return reportResponse(p);};await submit();ok(calls.at(-1)[0].includes('compareFrom=')&&text().includes('Comparação A × B'),'comparison requested on server, shown with coverage');
 api=async p=>reportResponse(p,'foreign');await submit();ok(!text().includes('4.201,21')&&text().includes('escopo do relatório mudou'),'foreign report rejected');
 api=async()=>{throw Error('Licença indisponível');};await submit();ok(!text().includes('4.201,21')&&text().includes('Licença indisponível'),'failure does not show stale financial data');
 let release;api=p=>new Promise(resolve=>release=()=>resolve(reportResponse(p)));await submit();const oldRelease=release;api=async p=>reportResponse(p,'other');await act(async()=>root.render(React.createElement(Panel,{key:'other',organizationId:'other',organizationName:'Outra'})));const snapshot=text();await act(async()=>oldRelease());ok(text()===snapshot,'late organization response discarded');
 let tariffState='pld-only'; const tariffCalls=[];
 api=async(p,o)=>{
  if(!p.startsWith('/api/v1/energy-prices?'))return reportResponse(p);
  const q=new URL('https://test.invalid'+p).searchParams,year=Number(q.get('year'));
  tariffCalls.push([q,o]);
  return {organizationId:tariffState==='foreign'?'another':'org',audience:'backoffice',year,customerId:'customer',
   units:[{id:'u',customerId:'customer'}],months:[{month:year+'-01',pld:'75.00',
    acr:tariffState==='pld-only'?null:'110.25',acl:tariffState==='pld-only'?null:'95.00'}]};
 };
 await act(async()=>root.render(React.createElement(Panel,{key:'prices',organizationId:'org',organizationName:'Expert',prices:React.createElement('div',null,'Detalhes da referência')})));
 const main=document.querySelector('.premium-charts__main');
 ok(main.contains(button('Tarifas'))&&tariffCalls.length===0,'integrated selector; no background tariff read before the tab is opened');
 await act(async()=>button('Tarifas').click());
 ok(main.contains(document.querySelector('.premium-tariffs__empty'))&&text().includes('Comparativo tarifário indisponível')&&!main.querySelector('[data-tariff-chart]'),'PLD alone keeps the integrated empty state');
 ok(tariffCalls[0][0].get('customerId')==='customer'&&tariffCalls[0][1].cache==='no-store','tariffs are fetched for the selected customer without cache');
 tariffState='full';
 await act(async()=>button('Custos').click());
 await act(async()=>button('Tarifas').click());
 const pricePlot=main.querySelector('[data-tariff-chart]');
 ok(pricePlot?.querySelectorAll('[data-line]').length===3&&pricePlot.textContent.includes('R$/MWh'),'all three published prices share one chart and unit');
 const monthPrice=pricePlot.querySelector('button[aria-label^="Valores de "]');
 await act(async()=>monthPrice.focus());
 ok(pricePlot.querySelector('[aria-live]').textContent.includes('R$ 110,25/MWh'),'keyboard lookup shows the published tariff with the correct unit');
 const hit=pricePlot.querySelector('rect[fill="transparent"]');
 await act(async()=>hit.dispatchEvent(new MouseEvent('pointerover',{bubbles:true})));
 ok(pricePlot.querySelector('div[aria-hidden="true"]')?.textContent.includes('R$ 75,00/MWh'),'pointer tooltip shows the published PLD');

 await act(async()=>[...pricePlot.querySelectorAll('button')].find(b=>b.textContent==='TE ACR').click());
 ok(!pricePlot.querySelector('[data-line="acrRate"]')&&pricePlot.querySelector('[data-line="pld"]'),'tariff legend hides a single series');
 tariffState='foreign';
 await act(async()=>button('Custos').click());
 await act(async()=>button('Tarifas').click());
 ok(!main.querySelector('[data-tariff-chart]')&&text().includes('Não foi possível consultar as tarifas'),'foreign tariff scope is rejected and stale prices disappear');
 let additionalEntries=[
  {group:'ADDITIONAL',label:'Encargo de rede ACL',amount:'45.00'},
  {group:'ADDITIONAL',label:'Ausência de custos adicionais',amount:'0.00'},
 ];
 api=async p=>{
  const report=reportResponse(p);
  const primary=report.primary;
  primary.composition=[
   {key:'additional',label:'Encargos adicionais',amount:'45.00',percent:'100.00',offset:'0.00'},
   {key:'taxes',label:'Tributos adicionais',amount:'0.00',percent:'0.00',offset:'100.00'},
  ];
  primary.invoices[0].scenarios=[{scenario:'ACL',additional:'45.00',entries:additionalEntries}];
  return report;
 };
 await act(async()=>root.render(React.createElement(Panel,{key:'cost-label',organizationId:'org',organizationName:'Expert'})));
 const legend=()=>document.querySelector('.premium-donut__legend').textContent;
 ok(legend().includes('Encargo de rede ACL100,00%R$ 45,00'),'the identified ACL source label carries the published amount and share');
 ok(!legend().includes('Custos CCEE')&&!legend().includes('ICMS'),'CCEE and individual taxes are not inferred');
 ok(document.querySelector('.premium-donut__total').textContent.includes('37.742,79'),'the doughnut center shows the published ACL total including fees');
 additionalEntries=[...additionalEntries,{group:'ADDITIONAL',label:'Outra rubrica de rede',amount:'1.00'}];
 await submit();
 ok(legend().includes('Encargos adicionais')&&!legend().includes('Encargo de rede ACL'),'mixed labels keep the published aggregate name');
 const periodCalls=[];
 const choose=async(name)=>{await act(async()=>document.querySelector('.premium-period-trigger').click());await act(async()=>[...document.querySelectorAll('.premium-period-options button')].find(el=>el.firstElementChild?.textContent===name).click());};
 const apply=async()=>act(async()=>button('Aplicar período').click());
 api=async(p,o)=>{periodCalls.push([p,o]);return reportResponse(p);};
 await act(async()=>root.render(React.createElement(Panel,{key:'period',organizationId:'org',organizationName:'Expert'})));
 await choose('Mês anterior');
 ok(periodCalls.length===1&&document.querySelector('.premium-period-status').textContent.includes('Seleção pendente')&&text().includes('41.944,00'),'preset is only a draft and the prior report stays visible');
 const selected=document.querySelector('.premium-period-options [aria-pressed=true]');
 await act(async()=>{selected.focus();selected.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));});
 ok(!document.querySelector('.premium-period-popover')&&document.activeElement===document.querySelector('.premium-period-trigger'),'Escape closes the picker and returns focus');
 await choose('Período personalizado');
 await change(document.querySelector('.premium-period-months input:first-of-type'), '2025-12');
 await change(document.querySelectorAll('.premium-period-months input')[1], '2026-11');
 await apply();
 ok(periodCalls.at(-1)[0].includes('from=2025-12&to=2026-11')&&document.querySelector('.premium-period-trigger').textContent.includes('12/2025 a 11/2026'),'custom months use the existing report query and become applied after success');
 const beforeExec=periodCalls.length;
 await act(async()=>button('Relatório executivo').click());
 const heading=document.querySelector('.premium-executive-heading');
 ok(heading?.textContent.includes('Expert · 12/2025 a 11/2026')&&heading.textContent.includes('Honorários: R$ 1.600,00')&&periodCalls.length===beforeExec,'existing executive view identifies the applied organization, period and fees, with no new read');
 await act(async()=>button('Exportar CSV para Excel').click());
 ok(clicked.download==='EnergyOS-executivo-2025-12-2026-11.csv','executive export uses the confirmed months');
 await act(async()=>button('Voltar ao dashboard').click());
 ok(!document.querySelector('.premium-executive-heading'),'return from executive keeps the dashboard');
 const waiting=[];
 api=(p,o)=>new Promise(resolve=>waiting.push({p,o,resolve}));
 await choose('Últimos 3 meses');await apply();
 await choose('Últimos 6 meses');await apply();
 ok(waiting.length===2&&waiting[0].o.signal.aborted&&document.querySelector('.premium-period-trigger').textContent.includes('Consultando'),'replacing an in-flight period aborts it and displays loading');
 await act(async()=>waiting[1].resolve(reportResponse(waiting[1].p)));
 const accepted=document.querySelector('.premium-period-trigger strong').textContent;
 await act(async()=>waiting[0].resolve(reportResponse(waiting[0].p)));
 ok(document.querySelector('.premium-period-trigger strong').textContent===accepted&&!text().includes('Conferindo publicações'),'late period result is ignored after the newer confirmation');
 api=async p=>{const report=reportResponse(p);report.primary={...report.primary,publicationCount:0,composition:null,totals:null,publications:[]};return report;};
 await choose('Ano anterior');await apply();
 ok(text().includes('Sem publicações no período consultado')&&button('Exportar CSV para Excel').disabled,'successful empty periods are distinct from errors and disable CSV');
 const invoiceCalls=[];
 api=async(path,options)=>{
  invoiceCalls.push([path,options]);
  const fixture=reportResponse(path);
  const primary=fixture.primary;
  for(const line of primary.invoices){
   line.measurements.measurements={demandSingle:'187',consumptionTotal:'164600',consumptionPeak:'19130'};
   line.measurements.billedDemand.ACL.single='210';
   line.scenarios[0]={scenario:'ACL',additional:'120',subtotal:'37742.79',entries:[{id:'network',group:'ADDITIONAL',label:'Encargo de rede ACL',amount:'120',revision:1,source:'Rubrica validada'}]};
  }
  return fixture;
 };
 await act(async()=>root.render(React.createElement(Panel,{key:'invoices',organizationId:'org',organizationName:'Expert',canPreview:true})));
 await act(async()=>button('Relatório da fatura').click());
 const invoiceView=document.querySelector('#relatorio-faturas');
 ok(Boolean(invoiceView)&&dom.window.location.hash==='#relatorio-faturas','invoice report has the original navigation entry and a local deep link');
 const monthUrl=new URL('https://test.invalid'+invoiceCalls[1][0]),historyUrl=new URL('https://test.invalid'+invoiceCalls[2][0]);
 ok(monthUrl.searchParams.get('from')===monthUrl.searchParams.get('to')&&historyUrl.searchParams.get('unitId')==='u','monthly and unit history read through the published report endpoint');
 ok(invoiceView.textContent.includes('187 kW')&&invoiceView.textContent.includes('210 kW')&&invoiceView.textContent.includes('Sem vigência validada no mês'),'registered and billed demand stay separate from the unavailable contract');
 const demandLegend=[...invoiceView.querySelectorAll('button')].find(el=>el.textContent==='Registrada');
 await act(async()=>demandLegend.click());
 ok(demandLegend.getAttribute('aria-pressed')==='false','invoice demand legend can hide the registered series');
 await act(async()=>button('Consumo').click());
 ok(text().includes('164.600 kWh')&&Boolean(invoiceView.querySelector('[aria-label="Consumo"] svg')),'the consumption tab uses validated consumption in kWh');
 await act(async()=>button('Auditoria').click());
 ok(text().includes('Ressalvas explícitas')&&invoiceView.querySelector('[aria-label="Auditoria"] a[href*="customerId="]'),'audit preserves publication evidence and the existing authorized client preview');
 await act(async()=>button('Custos e tributos').click());
 ok(invoiceView.querySelector('.premium-donut')?.textContent.includes('37.742,79'),'composition preserves the published ACL total');
 const previousMonth=invoiceView.querySelector('button[aria-label="Mês anterior"]');
 await act(async()=>previousMonth.click());
 ok(text().includes('Seleção pendente')&&Boolean(invoiceView.querySelector('[role="status"]')),'month navigation shows pending state until consultation');
 await act(async()=>button('Consultar').click());
 ok(!text().includes('Seleção pendente'),'successful consultation confirms the selected month');
 api=async(path)=>reportResponse(path,'foreign');
 await act(async()=>previousMonth.click());
 await act(async()=>button('Consultar').click());
 ok(text().includes('O escopo do relatório mudou')&&!invoiceView.querySelector('.premium-donut circle[stroke-dasharray]'),'invoice state clears if the response belongs to another organization');
 const lateInvoices=[];
 api=(path,options)=>new Promise(resolve=>lateInvoices.push({path,options,resolve}));
 await act(async()=>previousMonth.click());
 await act(async()=>button('Consultar').click());
 await act(async()=>previousMonth.click());
 await act(async()=>button('Consultar').click());
 ok(lateInvoices[0].options.signal.aborted,'a new invoice request cancels the previous month');
 await act(async()=>lateInvoices[0].resolve(reportResponse(lateInvoices[0].path)));
 ok(!text().includes('Competência consultada'),'an aborted invoice response cannot restore the previous month');
 const {contractDemandInMonth,registeredContractDemand}=require('../app/components/invoiceDemand.ts');
 const contractUnit={tariff_modality:'GREEN',contracted_demand:210};
 const contractPeriod={id:'period',start_date:'2026-11-01',end_date:'2026-11-30',modality:'GREEN',single_kw:'208'};
 ok(registeredContractDemand(contractUnit,'single')==='210'&&registeredContractDemand(contractUnit,'peak')===null,'unique contracted demand comes from the Green modality registration');
 ok(contractDemandInMonth([contractPeriod],'2026-11','single')==='208'&&contractDemandInMonth([contractPeriod],'2026-10','single')===null,'month history does not copy the current registered contract into earlier months');
 ok(contractDemandInMonth([contractPeriod,{...contractPeriod,id:'overlap',single_kw:'209'}],'2026-11','single')===null,'ambiguous approved periods are not plotted');
 console.log(checks+' financial analytics UI checks passed');
}finally{await act(async()=>root.unmount());dom.window.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
