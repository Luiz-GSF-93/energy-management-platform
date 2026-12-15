'use client';
import Link from 'next/link';
import {FormEvent,type ReactNode,useEffect,useId,useState} from 'react';
import {Alert,Button} from '@/app/components/ui';
import BreakevenCards from './BreakevenCards';
import {financialDisplay} from './PublishedFinancialDashboard';
import ApprovedFinancialCharts from './ApprovedFinancialCharts';
import FinancialTariffs from './FinancialTariffs';
import FinancialPeriodPicker,{financialPeriodLabel,type FinancialPeriod,validFinancialPeriod} from './FinancialPeriodPicker';
import PublishedCostComposition from './PublishedCostComposition';
import {ArrowDownRight, ArrowUpRight, ChartNoAxesColumnIncreasing, ChevronDown, FileText, Landmark, SlidersHorizontal, Zap} from 'lucide-react';
import {publishedAdditionalLabel,readFinancialReport,type Amounts,type Analytics,type Result} from './financialReport';
import FinancialInvoiceReport from './FinancialInvoiceReport';
import FinancialPublicationHistory from './FinancialPublicationHistory';
import ExecutiveFinancialPrint from './ExecutiveFinancialPrint';
type Filters={from:string;to:string;customerId:string;unitId:string;compare:boolean;compareFrom:string;compareTo:string;compareUnitId:string};
const money=(v:string|null)=>financialDisplay(v);

function chartMonths(data:Analytics|null){
 return data?.months.map(month=>({
  month:month.month, acr:month.totals?.acr??null, acl:month.totals?.aclAfterFees??null,
  savings:month.totals?.savingsAfterFees??null, cumulative:month.totals?month.cumulative:null,
  widths:month.widths??{acr:null,acl:null,savings:null,cumulative:null},
 }))??[];
}

function Charts({data,prices,enabled=true,executivePrimary=false}:{data:Analytics|null;prices?:ReactNode;enabled?:boolean;executivePrimary?:boolean}){
 const [active,setActive]=useState<'costs'|'savings'|'prices'>('costs');
 const months=chartMonths(data);
 const analytical=enabled&&Boolean(data);
 const showTariffs=Boolean(prices)&&active==='prices';
 const customers=Array.from(new Map(data?.publications.map(item=>[item.customerId,{id:item.customerId,name:item.customerName}])).values());
 return <section className="premium-analysis" data-executive-primary={executivePrimary||undefined} aria-label="Análise financeira" hidden={!analytical}>
  {data&&analytical?<div className="financial-charts premium-charts">
   <div className="premium-charts__main">
    <header className="premium-analysis__heading">
     <h3>Análise financeira</h3>
     <div className="premium-analysis__selector" role="group" aria-label="Indicador da análise">
      <button type="button" aria-pressed={!showTariffs&&active==='costs'} onClick={()=>setActive('costs')}>Custos</button>
      <button type="button" aria-pressed={!showTariffs&&active==='savings'} onClick={()=>setActive('savings')}>Economia</button>
      {prices?<button type="button" aria-pressed={showTariffs} onClick={()=>setActive('prices')}>Tarifas</button>:null}
     </div>
    </header>
    <div className="premium-analysis__viewport">
     <div className="premium-analysis__amounts" hidden={showTariffs}>
      <ApprovedFinancialCharts months={months} selected={active==='savings'?'savings':'costs'}/>
     </div>
     {prices?<div className="premium-analysis__tariffs" hidden={!showTariffs}>
      <FinancialTariffs organizationId={data.organizationId} period={data.period} customers={customers}
       unitCustomer={data.units.find(unit=>unit.id===data.period.unitId)?.customerId} active={showTariffs}
       details={prices} reportMonths={months.map(month=>month.month)}/>
     </div>:null}
    </div>
   </div>
   <PublishedCostComposition items={data.composition} total={data.totals?.aclAfterFees??null}
    additionalLabel={publishedAdditionalLabel(data.invoices)}/>
  </div>:null}
 </section>;
}
function Publications({items,canPreview}:{items:Analytics['publications'];canPreview:boolean}){
 const accordionId=useId();
 const reservations=items.reduce((sum,item)=>sum+item.reservations.length,0);
 return <section className="premium-publication-card">
  <h3><FileText size={18} aria-hidden="true"/> Publicações, fontes e ressalvas</h3>
  <details className="financial-publications">
  <summary className="premium-publications__summary">
   <strong>Publicações financeiras</strong>
   <span>{items.length} {items.length===1?'publicação':'publicações'}</span>
   <ChevronDown size={16} aria-hidden="true"/>
  </summary>
  {items.length?items.map(item=><details className="financial-publication premium-publication" name={accordionId} key={item.id}>
   <summary>
    <strong>{item.customerName}</strong>
    <span>{item.month} · v{item.version} publicada</span>
    <span>{item.reservations.length} {item.reservations.length===1?'ressalva':'ressalvas'}</span>
    <ChevronDown size={15} aria-hidden="true"/>
   </summary>
   <div className="premium-publication__body">
    <p>{item.publicationNote}</p>
    <ul>{item.reservations.map((reservation,index)=><li key={index}>{reservation}</li>)}</ul>
    <p>Grupo {item.id}<br/>Hash {item.payloadHash}</p>
    {canPreview?<Link href={'/backoffice/client-portal?customerId='+encodeURIComponent(item.customerId)}>Conferir visão do cliente</Link>:null}
   </div>
  </details>):<p>Nenhuma publicação neste recorte.</p>}
  </details>
  <details className="premium-publication-info"><summary>Fontes de dados</summary>
   <p>Abra uma publicação para conferir o grupo, o hash e o vínculo com a visão do cliente, quando disponível.</p>
   <p>A memória da fatura reúne as fontes de medições e rubricas preservadas na apuração.</p>
  </details>
  <details className="premium-publication-info"><summary>Ressalvas e metodologia <span>{reservations} {reservations===1?'ressalva':'ressalvas'}</span></summary>
   <p>As ressalvas e notas acompanham cada competência publicada. O relatório histórico preserva as versões anteriores.</p>
  </details>
 </section>;
}

function Totals({value}:{value:Amounts|null}){
 if(!value)return <Alert>Não há total publicado disponível neste recorte. Ausência não é zero.</Alert>;
 const negative=value.savingsAfterFees.startsWith('-');
 const ResultIcon=negative?ArrowDownRight:ArrowUpRight;
 return <div className="premium-totals">
  <article className="premium-financial-hero premium-kpi" data-kind="savings" data-negative={negative}>
   <span><ResultIcon size={17} aria-hidden="true"/> Economia líquida</span>
   <strong>{money(value.savingsAfterFees)}</strong><small>Após honorários</small>
  </article>
  <article className="premium-kpi" data-kind="savings-rate" data-negative={negative}>
   <span><ResultIcon size={17} aria-hidden="true"/> Economia / ACR</span>
   <strong>{financialDisplay(value.savingsPercent,false)}</strong><small>Sobre o custo regulado</small>
  </article>
  <article className="premium-kpi" data-kind="acr">
   <span><Landmark size={17} aria-hidden="true"/> Custo ACR</span>
   <strong>{money(value.acr)}</strong><small>Mercado regulado</small>
  </article>
  <article className="premium-kpi" data-kind="acl">
   <span><Zap size={17} aria-hidden="true"/> Custo ACL</span>
   <strong>{money(value.aclAfterFees)}</strong><small>Com honorários</small>
  </article>
 </div>;
}
function ExecutiveSummary({data}:{data:Analytics}){
 const {publishedMonths,requestedMonths}=data.coverage;
 return <dl className="premium-executive-summary">
  <div><dt>Honorários de gestão</dt><dd>{money(data.totals?.totalFees??null)}</dd></div>
  <div><dt>Competências publicadas</dt><dd>{publishedMonths} de {requestedMonths}</dd></div>
  {data.publications.length?<div><dt>Clientes com publicação</dt><dd>{new Set(data.publications.map(item=>item.customerId)).size}</dd></div>:null}
  {data.invoices.length?<div><dt>Unidades com fatura publicada</dt><dd>{new Set(data.invoices.map(item=>item.unitId)).size}</dd></div>:null}
 </dl>;
}

const csvCell=(v:unknown)=>typeof v==='string'&&/^-?\d+\.\d{1,6}$/.test(v)?'"'+v.replace('.',',')+'"':'"'+String(v??'').replace(/^[\s]*[=+@-]/,"'$&").replace(/"/g,'""')+'"';
export function financialAnalyticsCsv(result:Result,view:string){
 const a=result.primary,rows:unknown[][]=[['EnergyOS',view,result.updatedAt],['Período A',a.period.from,a.period.to,'Unidade',a.period.unitId??'Consolidado'],['Cobertura',a.coverage.publishedMonths,a.coverage.requestedMonths],['Aviso',a.disclosure]];
 if(view==='fatura'){rows.push(['Cliente','Unidade','Mês','Cenário','Componente','Valor R$','Fonte','Revisão','Grupo','Hash']);for(const inv of a.invoices){for(const s of inv.scenarios??[])for(const e of s.entries)rows.push([inv.customerName,inv.unitName,inv.month,s.scenario,e.label,e.amount,e.source,e.revision,inv.groupId,inv.payloadHash]);rows.push(['Honorários','Consultar total do recorte e rateio publicado']);for(const [k,v] of Object.entries(inv.measurements?.measurements??{}))rows.push(['Medição',inv.unitName,k,v,inv.measurements?.source]);for(const [scenario,values] of Object.entries(inv.measurements?.billedDemand??{}))if(values)for(const [k,v] of Object.entries(values))rows.push(['Demanda faturada',scenario,k,v]);for(const f of inv.findings)rows.push(['Revisão',f.message]);for(const r of inv.reservations)rows.push(['Ressalva',r]);}}
 else if(view==='historico'){rows.push(['Cliente','Mês','Versão','Vigente nos totais','ACR R$','ACL R$','Economia R$','Grupo','Hash']);for(const h of result.history){rows.push([h.customerName,h.month,h.version,h.current?'Sim':'Anterior, fora dos totais',h.amounts?.acr,h.amounts?.aclAfterFees,h.amounts?.savingsAfterFees,h.id,h.payloadHash]);rows.push(['Publicação',h.publicationNote]);for(const r of h.reservations)rows.push(['Ressalva',r]);}}
 else{rows.push(['Mês','ACR R$','ACL com honorários R$','Honorários R$','Economia R$','Acumulado R$']);for(const m of a.months)rows.push([m.month,m.totals?.acr??'Sem publicação',m.totals?.aclAfterFees,m.totals?.totalFees,m.totals?.savingsAfterFees,m.cumulative]);for(const p of a.publications){rows.push(['Publicação',p.customerName,p.month,p.version,p.id,p.payloadHash]);for(const r of p.reservations)rows.push(['Ressalva',r]);}}
 if(result.comparison){rows.push(['Período B',result.comparison.period.from,result.comparison.period.to,result.comparison.period.unitId??'Consolidado'],['Comparação',result.comparisonResult?.warning],['Economia A',a.totals?.savingsAfterFees],['Economia B',result.comparison.totals?.savingsAfterFees],['Diferença A menos B',result.comparisonResult?.delta?.savingsAfterFees??'Não disponível']);}
 return '\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n');
}
function FinancialReportBody({history,children}:{history:boolean;children:ReactNode}){
 const content=<div className="financial-report">{children}</div>;
 return history?<details className="premium-history-support"><summary>Totais, evolução e publicações do recorte</summary>{content}</details>:content;
}

export default function FinancialAnalyticsPanel({organizationId,organizationName,canPreview=false,canViewUnits=false,canViewDemandHistory=false,prices,metrics,eva}:{organizationId:string;organizationName:string;canPreview?:boolean;canViewUnits?:boolean;canViewDemandHistory?:boolean;prices?:ReactNode;metrics?:ReactNode;eva?:ReactNode}){
 const now=new Date(),from=now.getFullYear()+'-01',to=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0'),initial:Filters={from,to,customerId:'',unitId:'',compare:false,compareFrom:from,compareTo:to,compareUnitId:''};
 const filterFormId=useId();
 const [mobileFiltersOpen,setMobileFiltersOpen]=useState(false);
 const [periodOpen,setPeriodOpen]=useState(false);
 const [confirmed,setConfirmed]=useState<{organizationId:string;period:FinancialPeriod;noPublications:boolean}|null>(null);
 const [filters,setFilters]=useState(initial),[request,setRequest]=useState({...initial,revision:0}),[data,setData]=useState<Result|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[view,setView]=useState('dashboard'),[units,setUnits]=useState<Analytics['units']>([]),[customers,setCustomers]=useState<{id:string;name:string}[]>([]);
 useEffect(()=>{
  let cancelled=false;
  const abort=new AbortController();
  const {from,to,customerId,unitId,compare,compareFrom,compareTo,compareUnitId}=request;
  const scope={from,to,customerId,unitId,...(compare?{compareFrom,compareTo,compareUnitId}:{})};
  readFinancialReport(organizationId,scope,abort.signal).then(result=>{
   if(cancelled)return;
   setData(result);
   setConfirmed({organizationId,period:result.primary.period,noPublications:!result.primary.publicationCount});
   setUnits(Array.from(new Map([...result.primary.units,...(result.comparison?.units??[])].map(unit=>[unit.id,unit])).values()));
   if(!customerId)setCustomers(Array.from(new Map(result.primary.publications.map(pub=>[pub.customerId,{id:pub.customerId,name:pub.customerName}])).values()));
  }).catch(error=>{
   if(!cancelled)setError(error instanceof Error?error.message:'Relatório indisponível.');
  }).finally(()=>{if(!cancelled)setLoading(false);});
  return ()=>{cancelled=true;abort.abort();};
 },[organizationId,request]);
 useEffect(()=>{
  const openInvoices=()=>{if(window.location.hash==='#relatorio-faturas')setView('fatura');};
  openInvoices();
  window.addEventListener('hashchange',openInvoices);
  return ()=>window.removeEventListener('hashchange',openInvoices);
 },[]);
 const showView=(next:string)=>{
  if(next==='fatura'){
   window.history.replaceState(window.history.state,'','#relatorio-faturas');
  }else if(window.location.hash==='#relatorio-faturas'){
   window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
  }
  setView(next);
 };
 const applied=confirmed?.organizationId===organizationId?confirmed:undefined;
 const changedSinceRequest=(Object.keys(filters) as (keyof Filters)[]).some(key=>filters[key]!==request[key]);
 const pending=changedSinceRequest||Boolean(applied&&(filters.from!==applied.period.from||filters.to!==applied.period.to));
 const validRange=validFinancialPeriod(filters)&&(!filters.compare||validFinancialPeriod({from:filters.compareFrom,to:filters.compareTo}));
 const canSubmit=validRange&&(!loading||changedSinceRequest);
 const update=(patch:Partial<Filters>)=>{setFilters(f=>({...f,...patch}));setData(null);setError('');};
 const updatePeriod=(period:FinancialPeriod)=>setFilters(previous=>({...previous,from:period.from,to:period.to}));
 const submit=(event:FormEvent)=>{
  event.preventDefault();
  if(!canSubmit)return;
  setPeriodOpen(false);
  setData(null);
  setError('');
  setLoading(true);
  setRequest(previous=>({...filters,revision:previous.revision+1}));
 };
 const exportCsv=(result:Result|null=data, mode=view)=>{if(!result||result.organizationId!==organizationId||!result.primary.publicationCount)return;const url=URL.createObjectURL(new Blob([financialAnalyticsCsv(result,mode)],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='EnergyOS-'+mode+'-'+result.primary.period.from+'-'+result.primary.period.to+'.csv';link.hidden=true;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 const showReport=data?.organizationId===organizationId&&!loading;
 const executive=view==='executivo';
 const history=view==='historico';
 const customerName=showReport&&data.primary.period.customerId?(customers.find(customer=>customer.id===data.primary.period.customerId)?.name??data.primary.publications[0]?.customerName):null;
 const unitName=showReport&&data.primary.period.unitId?
  units.find(unit=>unit.id===data.primary.period.unitId)?.name??'Unidade selecionada':'Consolidado das unidades';
 const scope=showReport?financialPeriodLabel(data.primary.period)+' · '+(customerName??'Todos os clientes publicados')+' · '+unitName:'';
 const showCharts=view==='dashboard'||executive;
 const printExecutive=showCharts&&showReport&&data.primary.publicationCount>0;
 if(view==='fatura'&&loading)return <section className="financial-analytics" aria-label="Relatório de faturas">
  <p role="status">Consultando o recorte publicado…</p>
 </section>;
 if(view==='fatura')return <FinancialInvoiceReport organizationId={organizationId} organizationName={organizationName}
  initial={showReport?data.primary:null} customers={customers} units={units} eva={eva} canPreview={canPreview} canViewUnits={canViewUnits} canViewDemandHistory={canViewDemandHistory}
  onBack={()=>showView('dashboard')} onHistory={()=>showView('historico')} onExport={result=>exportCsv(result,'fatura')}/>;
 return <section className="financial-analytics" data-history={history} data-executive={executive} aria-label="Dashboard financeiro e relatórios">
  <div className="premium-financial-heading">
   <div className="premium-dashboard-title"><span><ChartNoAxesColumnIncreasing size={23} aria-hidden="true"/></span><div><h1 className="dashboard-financial-title">{executive?'Relatório executivo':history?'Histórico financeiro':'Visão geral'}</h1><p>{executive?'Desempenho financeiro e energético consolidado':history?'Publicações e rastreabilidade':'Gestão de energia e desempenho financeiro'}</p></div></div>
   <button className="premium-mobile-filters" type="button" aria-expanded={mobileFiltersOpen} aria-controls={filterFormId}
    onClick={()=>setMobileFiltersOpen(open=>!open)}><SlidersHorizontal size={15} aria-hidden="true"/> Filtros</button>
   {showReport?<div className="premium-export" role="group" aria-label={executive&&scope?'Exportação do recorte consultado · '+scope:undefined}>
    <Button variant="secondary" disabled={!data.primary.publicationCount} onClick={()=>window.print()}>Imprimir / salvar PDF</Button>
    <Button variant="secondary" disabled={!data.primary.publicationCount} onClick={()=>exportCsv()}>Exportar CSV para Excel</Button>
   </div>:null}
  </div>
  <nav className="premium-report-tabs" aria-label="Tipo de relatório">
   {[['dashboard','Dashboard'],['executivo','Relatório executivo'],['fatura','Relatório da fatura'],['historico','Relatório histórico']].map(([value,label])=>
    <button key={value} type="button" aria-pressed={view===value} onClick={()=>showView(value)}>{label}</button>)}
  </nav>
  <form id={filterFormId} className="financial-filters" data-mobile-open={mobileFiltersOpen} onSubmit={submit}>
   <fieldset aria-label="Recorte A" className="premium-filters__primary">
    <FinancialPeriodPicker value={filters} applied={applied?.period} requested={request} loading={loading}
     failed={Boolean(error)} noPublications={Boolean(applied?.noPublications)&&!pending}
     pending={pending} canSubmit={canSubmit}
     open={periodOpen} onOpenChange={setPeriodOpen} onChange={updatePeriod}/>
    <label className="premium-filter-extra">Cliente <select disabled={loading} value={filters.customerId} onChange={e=>update({customerId:e.target.value,unitId:'',compareUnitId:''})}>
     <option value="">Todos os clientes publicados</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
    <label className="premium-filter-extra">{executive?'Unidade consumidora':'Unidade A'} <select disabled={loading} value={filters.unitId} onChange={e=>update({unitId:e.target.value})}>
     <option value="">Consolidado das unidades publicadas</option>{units.filter(u=>!filters.customerId||u.customerId===filters.customerId).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
    </select></label>
    <Button type="submit" disabled={!canSubmit}>{loading&&!changedSinceRequest?'Consultando…':'Consultar relatório'}</Button>
    <details className="premium-filter-options premium-filter-extra">
     <summary><SlidersHorizontal size={15} aria-hidden="true"/> Opções do período</summary>
     <div>
      <Button type="button" variant="secondary" onClick={()=>updatePeriod({from:filters.from.slice(0,4)+'-01',to:filters.from.slice(0,4)+'-12'})}>Consolidar ano de A</Button>
      <label><input type="checkbox" disabled={loading} checked={filters.compare} onChange={e=>update({compare:e.target.checked})}/> Comparar com outro período ou unidade</label>
     </div>
    </details>
   </fieldset>
   {filters.compare?<fieldset disabled={loading} className="premium-filters__comparison"><legend>Recorte B</legend>
    <label>De B <input type="month" required value={filters.compareFrom} max={filters.compareTo} onChange={e=>update({compareFrom:e.target.value})}/></label>
    <label>Até B <input type="month" required value={filters.compareTo} min={filters.compareFrom} onChange={e=>update({compareTo:e.target.value})}/></label>
    <label>Unidade B <select value={filters.compareUnitId} onChange={e=>update({compareUnitId:e.target.value})}>
     <option value="">Consolidado das unidades publicadas</option>{units.filter(u=>!filters.customerId||u.customerId===filters.customerId).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
    </select></label>
   </fieldset>:null}
  </form>
  {executive?<p className="premium-executive-scope"><strong>{organizationName}</strong>{scope?<span>{scope}</span>:null}</p>:null}
  {error?<Alert variant="error">{error}</Alert>:null}
  {history&&showReport?<FinancialPublicationHistory report={data} canPreview={canPreview}/>:null}
  <FinancialReportBody history={history}>
  {showReport?<>
   {data.primary.coverage.missingMonths.length?(executive?<p className="premium-executive-coverage">
    Sem publicação em {data.primary.coverage.missingMonths.map(month=>month.slice(5)+'/'+month.slice(0,4)).join(', ')}. Os resultados consideram somente as competências publicadas.
   </p>:<Alert>Sem publicação: {data.primary.coverage.missingMonths.join(', ')}. Totais representam apenas o conjunto publicado.</Alert>):null}
   {data.primary.publicationCount?<Totals value={data.primary.totals}/>:<Alert>Sem publicações no período consultado. Os indicadores ficam indisponíveis até que haja resultados publicados.</Alert>}
  </>:null}
  <Charts data={showReport?data.primary:null} prices={prices} enabled={showCharts} executivePrimary={executive}/>
  {executive&&showReport?<ExecutiveSummary data={data.primary}/>:null}
  <div className="premium-dashboard-overview">
   {executive?null:metrics}{history?null:eva}
   {showReport?<Publications items={data.primary.publications} canPreview={canPreview}/>:null}
  </div>
  {showReport?<>
   {executive&&data.primary.invoices.some(invoice=>invoice.measurements?.measurements.consumptionTotal!=null)?<details className="premium-secondary-details">
    <summary>Consumo de energia publicado</summary>
    <div className="published-financial__table"><table>
     <thead><tr><th scope="col">Competência</th><th scope="col">Cliente</th><th scope="col">Unidade</th><th scope="col">Consumo (kWh)</th></tr></thead>
     <tbody>{data.primary.invoices.map(invoice=>{
      const consumption=invoice.measurements?.measurements.consumptionTotal;
      return consumption==null?null:<tr key={invoice.groupId+invoice.unitId}><td>{invoice.month}</td><td>{invoice.customerName}</td><td>{invoice.unitName}</td><td>{consumption.replace('.',',')}</td></tr>;
     })}</tbody>
    </table></div>
   </details>:null}
   <header className="premium-report-context">
    <h2 className="premium-report-print-title">EnergyOS · {view==='dashboard'?'Dashboard financeiro':view==='executivo'?'Relatório executivo':view==='fatura'?'Relatório da fatura':'Relatório histórico'}</h2>
    {!executive?<p>{organizationName} · {data.primary.period.from} a {data.primary.period.to} · {data.primary.period.unitId?units.find(u=>u.id===data.primary.period.unitId)?.name:'Consolidado'}</p>:null}
    <details className="premium-report-context__details"><summary>Sobre o recorte</summary>
     <p>Consulta em {new Date(data.updatedAt).toLocaleString('pt-BR')}. Cobertura: {data.primary.coverage.publishedMonths} de {data.primary.coverage.requestedMonths} meses publicados.</p>
     <p>{data.primary.disclosure}</p>
     {!executive?<p>Honorários: <strong>{money(data.primary.totals?.totalFees??null)}</strong></p>:null}
    </details>
   </header>
 {data.comparison?<section><h3>Comparação A × B</h3><p>B: {data.comparison.period.from} a {data.comparison.period.to} · {data.comparison.period.unitId?units.find(u=>u.id===data.comparison!.period.unitId)?.name:'Consolidado'}</p><Totals value={data.comparison.totals}/><p>Honorários: {money(data.comparison.totals?.totalFees??null)} · Cobertura: {data.comparison.coverage.publishedMonths} de {data.comparison.coverage.requestedMonths} meses publicados.</p><p>{data.comparisonResult?.warning}</p>{!data.comparisonResult?.sameDuration?<Alert>Os períodos têm durações diferentes. Totais absolutos, sem normalização.</Alert>:null}{!data.comparisonResult?.sameUnits?<Alert>Os conjuntos de unidades são diferentes.</Alert>:null}{!data.comparisonResult?.completeCoverage?<Alert>Há períodos sem publicação em pelo menos um recorte.</Alert>:null}<p>Diferença de economia A − B: <strong>{money(data.comparisonResult?.delta?.savingsAfterFees??null)}</strong></p><Charts data={data.comparison}/></section>:null}
 {showCharts?<details className="premium-secondary-details"><summary>Indicadores e alertas</summary><ul>{data.primary.unavailable.map(v=><li key={v}>{v}</li>)}</ul><p>Alertas abaixo são ressalvas preservadas nas publicações. Não há inferência de desperdício ou eventos não registrados.</p></details>:null}
 {view==='dashboard'?<><BreakevenCards units={data.primary.breakeven} audience="backoffice"/><h3>Comparação entre unidades publicadas</h3>{data.primary.byUnit?<div className="published-financial__table"><table className="financial-unit-table"><thead><tr><th>Unidade</th><th>ACR</th><th>ACL com honorários</th><th>Economia</th></tr></thead><tbody>{data.primary.byUnit.map(u=><tr key={u.id}><td>{u.name}</td><td>{money(u.amounts?.acr??null)}</td><td>{money(u.amounts?.aclAfterFees??null)}</td><td>{money(u.amounts?.savingsAfterFees??null)}</td></tr>)}</tbody></table></div>:<Alert>Esta captura não possui rateio completo por unidade.</Alert>}</>:null}

 {view==='historico'?<><h3>Evolução mensal</h3><Charts data={data.primary}/></>:null}
   <footer>Powered by Expert Energy</footer>
  </>:null}
  </FinancialReportBody>
  {printExecutive?<ExecutiveFinancialPrint result={data} organizationName={organizationName}
   customerName={customerName??(data.primary.period.customerId?'Cliente selecionado':'Todos os clientes publicados')} unitName={unitName} months={chartMonths(data.primary)}/>:null}
  {history&&eva?<div className="premium-dashboard-overview">{eva}</div>:null}
 </section>;
}
