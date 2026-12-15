'use client';

import Link from 'next/link';
import {CalendarDays, ChevronLeft, ChevronRight, FileText, ShieldCheck} from 'lucide-react';
import {type FormEvent,type ReactNode,useEffect,useId,useState} from 'react';
import {Alert,Button} from './ui';
import {InvoiceTrend} from './ApprovedFinancialCharts';
import FinancialInvoiceDetails from './FinancialInvoiceDetails';
import PublishedCostComposition from './PublishedCostComposition';
import {financialDisplay} from './PublishedFinancialDashboard';
import {publishedAdditionalLabel,readFinancialReport,type Analytics,type Invoice,type Result} from './financialReport';
import styles from './FinancialInvoiceReport.module.css';
import {contractDemandInMonth,demandTolerance,publishedContractDemand,publishedDemandTolerance,readInvoiceDemand,registeredContractDemand} from './invoiceDemand';

type Selection={month:string;customerId:string;unitId:string};
type Customer={id:string;name:string};
type DetailTab='overview'|'demand'|'consumption'|'costs'|'details'|'audit';
type Measurement={key:string;label:string;unit:string};
const tabs:[DetailTab,string][]=[
 ['overview','Visão geral'],['demand','Demanda'],['consumption','Consumo'],
 ['costs','Custos e tributos'],['details','Detalhamento'],['audit','Auditoria'],
];
const demandPosts=[
 {key:'single',measurement:'demandSingle',label:'Única'},
 {key:'peak',measurement:'demandPeak',label:'Ponta'},
 {key:'offPeak',measurement:'demandOffPeak',label:'Fora ponta'},
] as const;
const consumptions:Measurement[]=[
 {key:'consumptionTotal',label:'Total',unit:'kWh'},
 {key:'consumptionPeak',label:'Ponta',unit:'kWh'},
 {key:'consumptionOffPeak',label:'Fora ponta',unit:'kWh'},
 {key:'reactiveTotal',label:'Energia reativa',unit:'kvarh'},
 {key:'reactiveBilledPeakKwh',label:'Reativa faturada · ponta',unit:'kWh'},
 {key:'reactiveBilledOffPeakKwh',label:'Reativa faturada · fora ponta',unit:'kWh'},
];
const monthFormat=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'});
const monthLabel=(month:string)=>monthFormat.format(new Date(month+'-01T00:00:00Z'));
const measurementValue=(value:string|null|undefined,unit:string)=>value==null?'Indisponível':Number(value).toLocaleString('pt-BR',{maximumFractionDigits:6})+' '+unit;
const monthKey=(date:Date)=>date.getUTCFullYear()+'-'+String(date.getUTCMonth()+1).padStart(2,'0');
const shiftMonth=(month:string,delta:number)=>{
 const date=new Date(month+'-01T00:00:00Z');
 date.setUTCMonth(date.getUTCMonth()+delta);
 return monthKey(date);
};
const measure=(invoice:Invoice|undefined,field:string)=>invoice?.measurements?.measurements[field]??null;
function sumPublishedConsumption(invoices:Invoice[],field:string){
 const values=invoices.map(row=>measure(row,field)).filter((value):value is string=>value!=null&&/^\d+(\.\d{1,9})?$/.test(value));
 if(!values.length)return null;
 const scale=BigInt(1_000_000_000);
 const total=values.reduce((sum,value)=>{
  const [whole,decimals='']=value.split('.');
  return sum+BigInt(whole)*scale+BigInt(decimals.padEnd(9,'0'));
 },BigInt(0));
 return (total/scale)+'.'+(total%scale).toString().padStart(9,'0');
}
const billed=(invoice:Invoice|undefined,key:typeof demandPosts[number]['key'])=>invoice?.measurements?.billedDemand?.ACL?.[key]??null;
const identity=(invoice:Invoice)=>invoice.groupId+'|'+invoice.unitId;
const invoiceDocument=(invoice:Invoice|undefined)=>invoice?.scenarios?.find(scenario=>scenario.scenario==='ACL')?.invoiceReconciliation??null;

function Indicator({label,value,tone}:{label:string;value:string;tone?:string}){
 return <div data-tone={tone}><span>{label}</span><strong>{value}</strong></div>;
}

export default function FinancialInvoiceReport({organizationId,organizationName,initial,customers,units,eva,canPreview,canViewUnits,canViewDemandHistory,onBack,onHistory,onExport}:{
 organizationId:string; organizationName:string; initial:Analytics|null;customers:Customer[];
 units:Analytics['units'];eva:ReactNode;canPreview:boolean;canViewUnits:boolean;canViewDemandHistory:boolean;onBack:()=>void;onHistory:()=>void;onExport:(result:Result)=>void;
}){
 const [draft,setDraft]=useState<Selection>(()=>({
  month:initial?.invoices.map(invoice=>invoice.month).sort().at(-1)??initial?.period.to??monthKey(new Date()),
  customerId:initial?.period.customerId??'',unitId:initial?.period.unitId??'',
 }));
 const [request,setRequest]=useState({...draft,revision:0});
 const [monthly,setMonthly]=useState<Result|null>(null);
 const [historical,setHistorical]=useState<Result|null>(null);
 const [knownUnits,setKnownUnits]=useState(units);
 const [knownCustomers,setKnownCustomers]=useState(customers);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [historyState,setHistoryState]=useState<'loading'|'ready'|'error'>('loading');
 const [tab,setTab]=useState<DetailTab>('demand');
 const [demandContext,setDemandContext]=useState<{key:string;data:Awaited<ReturnType<typeof readInvoiceDemand>>}|null>(null);
 const [postChoice,setPostChoice]=useState<typeof demandPosts[number]['key']|null>(null);
 const [consumptionChoice,setConsumptionChoice]=useState('consumptionTotal');
 const panelId=useId();

 useEffect(()=>{
  const controller=new AbortController();
  const {month,customerId,unitId}=request;
  readFinancialReport(organizationId,{from:month,to:month,customerId,unitId},controller.signal).then(result=>{
   if(controller.signal.aborted)return;
   setMonthly(result);
   setKnownUnits(previous=>Array.from(new Map([...previous,...result.primary.units].map(unit=>[unit.id,unit])).values()));
   setKnownCustomers(previous=>Array.from(new Map([...previous,...result.primary.publications.map(pub=>({id:pub.customerId,name:pub.customerName}))].map(customer=>[customer.id,customer])).values()));
  }).catch(cause=>{
   if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'Não foi possível consultar a competência.');
  }).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return ()=>controller.abort();
 },[organizationId,request]);

 const confirmed=monthly?.organizationId===organizationId?monthly:null;
 const invoices=confirmed?.primary.invoices??[];
 const invoice=invoices.length===1?invoices[0]:undefined;
 const currentMonth=confirmed?.primary.period.to;
 const demandView=tab==='demand';
 const historyUnit=request.unitId||(demandView?invoice?.unitId??'':'');
 const year=request.month.slice(0,4);
 const historyFrom=year+'-01';
 const historyTo=year+'-12';
 useEffect(()=>{
  if(!confirmed)return;
  if(demandView&&!historyUnit){setHistoryState('ready');return;}
  const controller=new AbortController();
  setHistoryState('loading');
  readFinancialReport(organizationId,{from:historyFrom,to:historyTo,customerId:request.customerId,unitId:historyUnit},controller.signal).then(result=>{
   if(controller.signal.aborted)return;
   const sameMonth=result.primary.invoices.find(row=>row.month===request.month&&row.unitId===invoice?.unitId);
   if(invoice&&(!sameMonth||identity(sameMonth)!==identity(invoice)||sameMonth.payloadHash!==invoice.payloadHash)){
    setHistoryState('error');return;
   }
   setHistorical(result);
   setHistoryState('ready');
  }).catch(()=>{if(!controller.signal.aborted)setHistoryState('error');});
  return ()=>controller.abort();
 },[confirmed,demandView,historyUnit,historyFrom,historyTo,invoice,organizationId,request]);
 const scopedUnit=knownUnits.find(unit=>unit.id===(request.unitId||invoice?.unitId));
 const scopeKey=scopedUnit?JSON.stringify([organizationId,scopedUnit.id,scopedUnit.customerId,canViewDemandHistory]):'';
 useEffect(()=>{
  if(tab!=='demand'||!scopedUnit||!canViewUnits)return;
  const controller=new AbortController();
  readInvoiceDemand({organizationId,unitId:scopedUnit.id,customerId:scopedUnit.customerId},canViewDemandHistory,controller.signal)
   .then(data=>{if(!controller.signal.aborted)setDemandContext({key:scopeKey,data});})
   .catch(()=>{if(!controller.signal.aborted)setDemandContext(null);});
  return ()=>controller.abort();
 },[tab,scopedUnit,organizationId,canViewUnits,canViewDemandHistory,scopeKey]);
 const demandSource=canViewUnits&&demandContext?.key===scopeKey?demandContext.data:null;
 const history=historical?.organizationId===organizationId&&historical.primary.period.unitId===(historyUnit||null)
  &&historical.primary.period.from===historyFrom&&historical.primary.period.to===historyTo
  &&historical.primary.period.customerId===(request.customerId||null)?historical.primary:null;
 const pending=draft.month!==request.month||draft.customerId!==request.customerId||draft.unitId!==request.unitId;
 const monthValid=/^\d{4}-(0[1-9]|1[0-2])$/.test(draft.month);
 const submit=(event:FormEvent)=>{
  event.preventDefault();
  if(!monthValid||(loading&&!pending))return;
  setMonthly(null);setHistorical(null);setError('');setLoading(true);setHistoryState('loading');setPostChoice(null);
  setRequest(previous=>({...draft,revision:previous.revision+1}));
 };
 const seriesInvoices=history?.invoices??(invoice?[invoice]:[]);
 const availablePosts=demandPosts.filter(post=>seriesInvoices.some(row=>measure(row,post.measurement)!=null||
  billed(row,post.key)!=null||publishedContractDemand(row.measurements?.measurements,post.key)!=null)||
  (demandSource?.periods??[]).some(period=>period.modality===(post.key==='single'?'GREEN':'BLUE')));
 const post=availablePosts.find(value=>value.key===postChoice)
  ??availablePosts.find(value=>measure(invoice,value.measurement)!=null)
  ??availablePosts.find(value=>seriesInvoices.some(row=>measure(row,value.measurement)!=null))
  ??availablePosts[0]??demandPosts[0];
 const consumption=consumptions.find(value=>value.key===consumptionChoice)??consumptions[0];
 const historyByMonth=new Map(seriesInvoices.map(row=>[row.month,row]));
 if(invoice)historyByMonth.set(invoice.month,invoice);
 const demandLabel=measure(invoice,post.measurement);
 const billedLabel=billed(invoice,post.key);
 const contractReference=(month:string,row:Invoice|undefined)=>publishedContractDemand(row?.measurements?.measurements,post.key)
  ??contractDemandInMonth(demandSource?.periods??[],month,post.key);
 const contracted=currentMonth?contractReference(currentMonth,invoice):null;
 const contractedCurrent=registeredContractDemand(demandSource?.unit??null,post.key);
 const contractedLabel=post.key==='single'?'Demanda única contratada':'Demanda contratada · '+post.label;
 const document=invoiceDocument(invoice);
 const availableMonths=Array.from(new Set([...(initial?.invoices??[]),...seriesInvoices]
  .filter(row=>(!draft.unitId||row.unitId===draft.unitId)&&(!draft.customerId||knownUnits.some(unit=>unit.id===row.unitId&&unit.customerId===draft.customerId))).map(row=>row.month))).sort().reverse();
 const monthlyFigures=confirmed?.primary;
 const historicalOptions=history?.months.map(row=>row.month)??(currentMonth?[currentMonth]:[]);
 const consumptionByMonth=new Map<string,Invoice[]>();
 for(const row of history?.invoices??invoices){
  const month=consumptionByMonth.get(row.month)??[];
  month.push(row);
  consumptionByMonth.set(row.month,month);
 }
 const totals=monthlyFigures?.totals;
 const activeTab=tabs.find(([value])=>value===tab)?.[1];
 const fiscal=monthlyFigures?.composition;
 const label='Competência consultada';

 return <section id="relatorio-faturas" className={styles.report} aria-label="Relatório de faturas">
  <header className={styles.heading}>
   <div><h1>Relatório de faturas</h1><p>{organizationName} · Inteligência tarifária e energética</p></div>
   <div className={styles.actions}>
    <Button type="button" variant="secondary" onClick={onBack}>Voltar ao dashboard</Button>
    <Button type="button" variant="secondary" onClick={onHistory}>Relatório histórico</Button>
    <Button type="button" variant="secondary" disabled={!confirmed?.primary.publicationCount} onClick={()=>confirmed&&onExport(confirmed)}>Exportar CSV para Excel</Button>
    <Button type="button" variant="secondary" disabled={!invoices.length} onClick={()=>window.print()}>Imprimir / salvar PDF</Button>
   </div>
  </header>

  <form className={styles.filters} aria-label="Consultar faturas publicadas" onSubmit={submit}>
   <label>Cliente<select value={draft.customerId} onChange={event=>setDraft({...draft,customerId:event.target.value,unitId:''})}>
    <option value="">Todos os clientes publicados</option>
    {knownCustomers.map(customer=><option key={customer.id} value={customer.id}>{customer.name}</option>)}
   </select></label>
   <label>Unidade consumidora<select value={draft.unitId} onChange={event=>setDraft({...draft,unitId:event.target.value})}>
    <option value="">Consolidado das unidades</option>
    {knownUnits.filter(unit=>!draft.customerId||unit.customerId===draft.customerId).map(unit=><option key={unit.id} value={unit.id}>{unit.name}</option>)}
   </select></label>
   <div className={styles.period}>
    <label htmlFor={panelId+'-month'}>Competência</label>
    <div className={styles.monthControl}>
     <button type="button" aria-label="Mês anterior" disabled={!monthValid} onClick={()=>setDraft({...draft,month:shiftMonth(draft.month,-1)})}><ChevronLeft size={17} aria-hidden="true"/></button>
     <input id={panelId+'-month'} type="month" required value={draft.month} onChange={event=>setDraft({...draft,month:event.target.value})}/>
     <button type="button" aria-label="Próximo mês" disabled={!monthValid} onClick={()=>setDraft({...draft,month:shiftMonth(draft.month,1)})}><ChevronRight size={17} aria-hidden="true"/></button>
    </div>
   </div>
   <Button type="submit" disabled={!monthValid||(loading&&!pending)}>{loading&&!pending?'Consultando…':'Consultar'}</Button>
  </form>
  <div className={styles.status} role="status">
   <CalendarDays size={15} aria-hidden="true"/>
   {currentMonth?<span>{label} · {monthLabel(currentMonth)}</span>:<span>{loading?'Consultando publicações…':'Consulta indisponível'}</span>}
   {pending?<span>Seleção pendente · {monthValid?monthLabel(draft.month):'informe o mês'}</span>:null}
   {invoice?<span>{invoice.customerName} · {invoice.unitName}</span>:null}
  </div>
  {error?<Alert variant="error">{error}</Alert>:null}
  {confirmed&&!invoices.length?<Alert>Não há memória de fatura publicada para esta competência e seleção.</Alert>:null}
  {invoices.length>1?<p className={styles.scopeNote}>O recorte contém {invoices.length} faturas. Selecione uma unidade para conferir a demanda e o consumo individualmente. A composição financeira mantém o consolidado publicado.</p>:null}

  <div className={styles.indicators} aria-label="Indicadores da competência">
   <Indicator label="Valor da fatura" value={financialDisplay(document?.total??null)}/>
   <Indicator label="Consumo registrado" value={measurementValue(sumPublishedConsumption(invoices,'consumptionTotal'),'kWh')} tone="cyan"/>
   <Indicator label={'Demanda registrada · '+post.label} value={measurementValue(demandLabel,'kW')} tone="cyan"/>
   <Indicator label={contractedLabel+(contracted==null&&contractedCurrent!=null?' · cadastro atual':'')} value={measurementValue(contracted??contractedCurrent,'kW')} tone="violet"/>
  </div>

  <nav className={styles.tabs} aria-label="Análises da fatura">
   {tabs.map(([value,title])=><button key={value} type="button" aria-pressed={tab===value} aria-controls={panelId} onClick={()=>setTab(value)}>{title}</button>)}
  </nav>

  <section id={panelId} className={styles.analysis} aria-label={activeTab} aria-busy={loading}>
   {tab==='demand'?<div className={styles.board}>
    <section className={styles.card}>
     <header><div><h2>Histórico de demanda</h2><p>Registrada, contratada e faturada no ACL · kW</p></div>
      {availablePosts.length>1?<label>Posto <select value={post.key} onChange={event=>setPostChoice(event.target.value as typeof demandPosts[number]['key'])}>
       {availablePosts.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}
      </select></label>:<span>{availablePosts[0]?.label??''}</span>}
     </header>
     <InvoiceTrend title="Demanda por competência" description="A linha pontilhada marca 105% da demanda contratada. Meses sem leitura publicada ficam sem marca." unit="kW" demand referenceMonth={currentMonth??''}
      months={historicalOptions.map(month=>{
       const row=historyByMonth.get(month),demandContracted=contractReference(month,row);
       const tolerance=publishedDemandTolerance(row?.measurements?.measurements,post.key)??demandTolerance(demandContracted);
       return {month,demandMeasured:measure(row,post.measurement),demandContracted,demandTolerance:tolerance,demandBilled:billed(row,post.key)};
      })}/>
     {historyState==='loading'&&historyUnit?<p role="status">Consultando histórico de demanda…</p>:null}
     {historyState==='error'?<p role="status">Histórico indisponível ou com versão divergente. Consulte novamente para atualizar.</p>:null}
    </section>
    <section className={styles.card}>
     <h2>Demanda da competência</h2><p>{currentMonth?monthLabel(currentMonth):'Aguardando consulta'}</p>
     <dl className={styles.readings}>
      <div><dt>Registrada · {post.label}</dt><dd className={styles.cyan}>{measurementValue(demandLabel,'kW')}</dd></div>
      <div><dt>Faturada · {post.label}, ACL</dt><dd>{measurementValue(billedLabel,'kW')}</dd></div>
      <div><dt>{contractedLabel}</dt><dd>{contracted==null?'Sem vigência validada no mês':measurementValue(contracted,'kW')}</dd></div>
      {contracted==null&&contractedCurrent!=null?<div><dt>Contratada · cadastro atual</dt><dd>{measurementValue(contractedCurrent,'kW')}</dd></div>:null}
     </dl>
     <p>A demanda contratada segue o fechamento publicado ou a vigência validada da competência. O cadastro atual é exibido como referência quando necessário. A linha pontilhada indica o limite para comparar a demanda registrada.</p>
    </section>
   </div>:null}
   {tab==='consumption'?<div className={styles.board}>
    <section className={styles.card}><header><div><h2>Histórico de consumo</h2><p>Medições da fatura publicadas · {consumption.unit}</p></div>
     <label>Série <select value={consumption.key} onChange={event=>setConsumptionChoice(event.target.value)}>
      {consumptions.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}
     </select></label></header>
     <InvoiceTrend title={consumption.label} description={request.unitId?"Leituras validadas na versão publicada da fatura.":"Soma das leituras publicadas disponíveis por competência. Meses sem leitura ficam sem marca."} unit={consumption.unit} referenceMonth={currentMonth??''}
      months={historicalOptions.map(month=>({month,consumption:sumPublishedConsumption(consumptionByMonth.get(month)??[],consumption.key)}))}/>
     {historyState==='loading'&&confirmed?<p role="status">Consultando histórico de consumo…</p>:null}
     {historyState==='error'?<p role="status">Histórico de consumo indisponível. Consulte novamente.</p>:null}
    </section>
    <section className={styles.card}><h2>Consumo da competência</h2><dl className={styles.readings}>
     {consumptions.map(item=><div key={item.key}><dt>{item.label}</dt><dd>{measurementValue(sumPublishedConsumption(invoices,item.key),item.unit)}</dd></div>)}
    </dl></section>
   </div>:null}
   {tab==='costs'?<div className={styles.board}>
    <section className={styles.card}><PublishedCostComposition items={fiscal??null} total={totals?.aclAfterFees??null} additionalLabel={publishedAdditionalLabel(invoices)}/></section>
    <section className={styles.card}><h2>Valores de referência</h2><dl className={styles.readings}>
     <div><dt>Valor documental da fatura</dt><dd>{financialDisplay(document?.total??null)}</dd></div>
     <div><dt>Custo ACR publicado</dt><dd>{financialDisplay(totals?.acr??null)}</dd></div>
     <div><dt>Custo ACL com honorários</dt><dd>{financialDisplay(totals?.aclAfterFees??null)}</dd></div>
     <div><dt>Honorários de gestão</dt><dd>{financialDisplay(totals?.totalFees??null)}</dd></div>
    </dl><p>A composição reproduz a apuração ACL publicada. O total documental é exibido quando há conciliação com a fatura.</p></section>
   </div>:null}
   {tab==='overview'?<div className={styles.board}>
    <section className={styles.card}><h2>Faturas publicadas</h2>
     {invoices.length?<ul>{invoices.map(item=><li key={identity(item)}>{item.customerName} · {item.unitName} · v{item.version}</li>)}</ul>:<p>Nenhuma memória de fatura neste recorte.</p>}
     <Button type="button" variant="secondary" onClick={()=>setTab('details')}>Abrir detalhamento</Button>
    </section>
    <section className={styles.card}><h2>Competências disponíveis</h2>
     {availableMonths.length?<select aria-label="Competências disponíveis" value={availableMonths.includes(draft.month)?draft.month:''} onChange={event=>{if(event.target.value)setDraft({...draft,month:event.target.value});}}>
      <option value="">Selecione a competência</option>{availableMonths.map(month=><option key={month} value={month}>{monthLabel(month)}</option>)}
     </select>:<p>Consulte as competências pelo filtro mensal.</p>}
     <p>Use Consultar para aplicar a competência escolhida.</p>
     {historical?.primary.publicationCount?<Button type="button" variant="secondary" onClick={()=>onExport(historical)}>Exportar memória histórica em CSV</Button>:null}
    </section>
   </div>:null}
   {tab==='details'?<section className={styles.card}><h2>Memória e fontes da fatura</h2>
    {invoices.length?invoices.map(item=><details className={styles.disclosure} key={identity(item)}>
     <summary>{item.customerName} · {item.unitName} · versão {item.version}</summary><FinancialInvoiceDetails invoice={item}/>
    </details>):<p>O detalhamento depende de uma memória de fatura publicada.</p>}
   </section>:null}
   {tab==='audit'?<section className={styles.card}><h2>Auditoria e ressalvas publicadas</h2>
    {invoices.length?invoices.map(item=>{
     const publication=monthlyFigures?.publications.find(pub=>pub.id===item.groupId);
     return <details className={styles.disclosure} key={identity(item)}>
     <summary>{item.unitName} · {item.findings.length} revisões · {item.warnings.length} avisos · {item.reservations.length} ressalvas</summary>
     {item.findings.length||item.warnings.length||item.reservations.length?<ul>
      {item.findings.map((finding,index)=><li key={'f'+index}>{finding.code} · {finding.message}</li>)}
      {item.warnings.map((warning,index)=><li key={'w'+index}>{warning}</li>)}
      {item.reservations.map((reservation,index)=><li key={'r'+index}>{reservation}</li>)}
     </ul>:<p>Sem apontamentos nesta versão publicada. A ausência de apontamentos não confirma conformidade.</p>}
     {publication?.publicationNote?<p>{publication.publicationNote}</p>:null}
     <p>Grupo {item.groupId} · versão {item.version}<br/>Hash <code>{item.payloadHash}</code></p>
     {canPreview&&publication?<Link href={'/backoffice/client-portal?customerId='+encodeURIComponent(publication.customerId)}>Conferir visão do cliente</Link>:null}
    </details>;
    }):<p>Não há evidência de auditoria publicada no recorte.</p>}
   </section>:null}
  </section>

  <div className={styles.support}>
   <section className={styles.card}><h2><ShieldCheck size={17} aria-hidden="true"/> Fatura, documentos e auditoria</h2>
    <div className={styles.actions}>
     <button type="button" onClick={()=>setTab('details')}><FileText size={16} aria-hidden="true"/> Consultar detalhamento</button>
     <button type="button" onClick={()=>setTab('audit')}>Ver auditoria e ressalvas</button>
    </div>
   </section>
   {eva}
  </div>
  <div className={styles.print}>
   {invoices.map(item=><FinancialInvoiceDetails key={identity(item)} invoice={item}/>)}
  </div>
 </section>;
}
