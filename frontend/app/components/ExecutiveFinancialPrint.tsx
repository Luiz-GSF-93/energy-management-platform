'use client';

import Image from 'next/image';
import {useEffect,useRef} from 'react';
import {PrintedFinancialCharts,type FinancialChartMonth} from './ApprovedFinancialCharts';
import {breakevenMoney,comparableBreakeven} from './BreakevenCards';
import {financialPeriodLabel} from './FinancialPeriodPicker';
import {financialDisplay} from './PublishedFinancialDashboard';
import {compositionColors,compositionLabel,compositionPercentage,CostCompositionMethodology} from './PublishedCostComposition';
import {publishedAdditionalLabel,type Amounts,type Analytics,type Result} from './financialReport';
import styles from './ExecutiveFinancialPrint.module.css';

const formatDate=(date:string)=>new Date(date).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
const monthLabel=(month:string)=>financialPeriodLabel({from:month,to:month});
const coverageLabel=(data:Analytics)=>data.coverage.publishedMonths+' de '+data.coverage.requestedMonths+' competências publicadas';

function Summary({totals}:{totals:Amounts|null}){
 if(!totals)return <p>Totais indisponíveis para este recorte.</p>;
 const negative=totals.savingsAfterFees.startsWith('-');
 const bars=[{label:'Custo ACR',value:totals.acr,tone:'acr'},{label:'Custo ACL com honorários',value:totals.aclAfterFees,tone:'acl'}];
 const maximum=Math.max(...bars.map(bar=>Number(bar.value)));
 const drawBars=maximum>0&&bars.every(bar=>Number(bar.value)>=0);
 return <>
  <dl className={styles.kpis}>
   <div data-tone={negative?'loss':'savings'}><dt>Economia líquida</dt><dd>{financialDisplay(totals.savingsAfterFees)}</dd><small>Após honorários de gestão</small></div>
   <div data-tone={negative?'loss':'savings'}><dt>Economia sobre ACR</dt><dd>{financialDisplay(totals.savingsPercent,false)}</dd><small>Sobre o custo regulado</small></div>
   <div data-tone="acr"><dt>Custo ACR</dt><dd>{financialDisplay(totals.acr)}</dd><small>Mercado regulado</small></div>
   <div data-tone="acl"><dt>Custo ACL com honorários</dt><dd>{financialDisplay(totals.aclAfterFees)}</dd><small>Mercado livre</small></div>
  </dl>
  <section className={styles.consolidated}>
   <h3>Comparativo consolidado</h3>
   {bars.map(bar=><div key={bar.tone} data-tone={bar.tone}>
    <p><span>{bar.label}</span><strong>{financialDisplay(bar.value)}</strong></p>
    {drawBars?<div className={styles.track} aria-hidden="true">
     <span className={styles.bar} style={{width:100*Number(bar.value)/maximum+'%'}}/>
    </div>:null}
   </div>)}
   <p>Os custos comparam as competências publicadas do mercado regulado e do mercado livre. Os honorários de gestão de <strong>{financialDisplay(totals.totalFees)}</strong> já integram o custo ACL.</p>
  </section>
 </>;
}

function Composition({data}:{data:Analytics}){
 const items=data.composition;
 const additionalLabel=publishedAdditionalLabel(data.invoices);
 if(!items?.length)return <p>Composição indisponível para este recorte.</p>;
 return <>
  <div className={styles.composition}>
   <div className={styles.donutCell}><div className={styles.donut}>
    <svg viewBox="0 0 42 42" role="img" aria-label="Participação das parcelas positivas na composição publicada do custo ACL">
     <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#d5dfea" strokeWidth="5"/>
     {items.map((item,index)=>Number(item.amount)<0||Number(item.percent)<=0?null:<circle key={item.key} cx="21" cy="21" r="15.9155"
      fill="none" stroke={compositionColors[index%compositionColors.length]} strokeWidth="5"
      strokeDasharray={item.percent+' '+String(100-Number(item.percent))} strokeDashoffset={String(25-Number(item.offset))}/>)}
    </svg>
    <div><span>Total ACL com honorários</span><strong>{financialDisplay(data.totals?.aclAfterFees??null)}</strong></div>
   </div></div>
   <div className={styles.legendCell}><table className={styles.costTable} aria-label="Detalhamento da composição">
    <thead><tr><th scope="col">Categoria</th><th scope="col" data-number>Valor</th><th scope="col" data-number>Parcela (%)</th></tr></thead>
    <tbody>{items.map((item,index)=><tr key={item.key}>
     <th scope="row"><i style={{background:compositionColors[index%compositionColors.length]}} aria-hidden="true"/>{compositionLabel(item,additionalLabel)}</th>
     <td data-number>{financialDisplay(item.amount)}</td><td data-number>{compositionPercentage(item)}</td>
    </tr>)}</tbody>
   </table></div>
  </div>
  <div className={styles.note}><h3>Tributos, CCEE e créditos</h3><CostCompositionMethodology/></div>
 </>;
}

function Units({data}:{data:Analytics}){
 const breakeven=data.breakeven??[];
 return <>
  <h3>Breakeven por unidade</h3>
  {breakeven.length?<><table>
   <thead><tr><th scope="col">Unidade consumidora</th><th scope="col" data-number>Breakeven</th><th scope="col" data-number>Base publicada</th></tr></thead>
   <tbody>{breakeven.map(unit=>{
    const value=comparableBreakeven(unit);
    return <tr key={JSON.stringify([unit.customerId,unit.unitId])}>
     <th scope="row">{unit.unitName}</th><td data-number>{value===null?'Indisponível':breakevenMoney(value)+'/MWh'}</td>
     <td data-number>{unit.comparableMonths} de {unit.months.length} competências</td>
    </tr>;
   })}</tbody>
  </table><p>Referência de preço que igualaria os custos ACL e ACR, com os demais custos e as medições das mesmas competências.</p></>:<p>Sem base publicada neste recorte.</p>}
  <h3>Comparação entre unidades publicadas</h3>
  {data.byUnit?.length?<table>
   <thead><tr><th scope="col">Unidade consumidora</th><th scope="col" data-number>ACR</th><th scope="col" data-number>ACL com honorários</th><th scope="col" data-number>Economia</th></tr></thead>
   <tbody>{data.byUnit.map(unit=><tr key={unit.id}><th scope="row">{unit.name}</th>
    <td data-number>{financialDisplay(unit.amounts?.acr??null)}</td><td data-number>{financialDisplay(unit.amounts?.aclAfterFees??null)}</td>
    <td data-number>{financialDisplay(unit.amounts?.savingsAfterFees??null)}</td></tr>)}</tbody>
  </table>:<p>Rateio completo por unidade indisponível neste recorte.</p>}
 </>;
}

function Consumption({data}:{data:Analytics}){
 const invoices=data.invoices.filter(invoice=>invoice.measurements?.measurements.consumptionTotal!=null);
 if(!invoices.length)return null;
 return <table>
  <thead><tr><th className={styles.tableTitle} colSpan={4}>Consumo de energia publicado</th></tr>
   <tr><th scope="col">Competência</th><th scope="col">Cliente</th><th scope="col">Unidade</th><th scope="col" data-number>Consumo (kWh)</th></tr></thead>
  <tbody>{invoices.map(invoice=><tr key={invoice.groupId+invoice.unitId}><td>{monthLabel(invoice.month)}</td><td>{invoice.customerName}</td>
   <td>{invoice.unitName}</td><td data-number>{invoice.measurements!.measurements.consumptionTotal!.replace('.',',')}</td></tr>)}</tbody>
 </table>;
}

function Publications({items}:{items:Analytics['publications']}){
 const notices=new Map<string,{ref:string;publications:Set<string>}>();
 const reservations=new Map<string,{ref:string;publications:Set<string>}>();
 function register(entries:Map<string,{ref:string;publications:Set<string>}>,text:string,prefix:string,publication:string){
  const existing=entries.get(text);
  if(existing){existing.publications.add(publication);return existing.ref;}
  const ref=prefix+(entries.size+1);
  entries.set(text,{ref,publications:new Set([publication])});
  return ref;
 }
 const rows=items.map((item,i)=>{
  const reference='P'+(i+1);
  return {item,reference,note:item.publicationNote?register(notices,item.publicationNote,'N',reference):null,
   reservations:Array.from(new Set(item.reservations.map(text=>register(reservations,text,'R',reference))))};
 });
 if(!rows.length)return <p>Sem publicações no recorte.</p>;
 return <>
  <h3>Publicações e ressalvas</h3>
  <table>
   <thead><tr><th scope="col">Ref.</th><th scope="col">Cliente</th><th scope="col">Competência</th><th scope="col">Versão</th><th scope="col">Situação</th><th scope="col">Notas e ressalvas</th></tr></thead>
   <tbody>{rows.map(({item,reference,note,reservations})=><tr key={reference}><th scope="row">{reference}</th><td>{item.customerName}</td>
    <td>{monthLabel(item.month)}</td><td>v{item.version}</td><td>Publicada</td><td>{[note,...reservations].filter(Boolean).join(', ')||'—'}</td></tr>)}</tbody>
  </table>
  {[{title:'Notas de publicação',entries:notices},{title:'Ressalvas das publicações',entries:reservations}].map(({title,entries})=>entries.size?<section key={title}>
   <h3>{title}</h3>
   <dl className={styles.statements}>
    {Array.from(entries,([text,{ref,publications}])=><div key={ref}><dt>{ref} · {Array.from(publications).join(', ')}</dt><dd>{text}</dd></div>)}
   </dl>
  </section>:null)}
  <section className={styles.annex}>
   <h3>Anexo de rastreabilidade</h3>
   <p>As referências remetem ao cliente, à competência e à versão na tabela de publicações.</p>
   <table>
    <thead><tr><th scope="col">Ref.</th><th scope="col">Grupo de publicação</th><th scope="col">Hash original</th></tr></thead>
    <tbody>{rows.map(({item,reference})=><tr key={reference}><th scope="row">{reference}</th><td><code>{item.id}</code></td><td><code>{item.payloadHash}</code></td></tr>)}</tbody>
   </table>
  </section>
 </>;
}

function Comparison({result}:{result:Result}){
 const data=result.comparison;
 if(!data)return null;
 const unit=data.units.find(item=>item.id===data.period.unitId)?.name;
 const comparison=result.comparisonResult;
 return <section>
  <h3>Comparação A × B</h3>
  <p>Recorte B · {financialPeriodLabel(data.period)} · {unit??(data.period.unitId?'Unidade selecionada':'Consolidado das unidades')} · {coverageLabel(data)}</p>
  <table>
   <thead><tr><th scope="col">Indicador</th><th scope="col" data-number>Recorte A</th><th scope="col" data-number>Recorte B</th></tr></thead>
   <tbody>{([{label:'Custo ACR',key:'acr'},{label:'Custo ACL com honorários',key:'aclAfterFees'},{label:'Honorários de gestão',key:'totalFees'},
    {label:'Economia líquida',key:'savingsAfterFees'},{label:'Economia sobre ACR',key:'savingsPercent'}] as const).map(({label,key})=><tr key={key}>
    <th scope="row">{label}</th><td data-number>{financialDisplay(result.primary.totals?.[key]??null,key!=='savingsPercent')}</td>
    <td data-number>{financialDisplay(data.totals?.[key]??null,key!=='savingsPercent')}</td></tr>)}</tbody>
  </table>
  <p>Diferença de economia A − B · {financialDisplay(comparison?.delta?.savingsAfterFees??null)}</p>
  {comparison?.warning?<p>{comparison.warning}</p>:null}
  {comparison&&!comparison.sameDuration?<p>Os recortes têm durações diferentes. Totais absolutos, sem normalização.</p>:null}
  {comparison&&!comparison.sameUnits?<p>Os conjuntos de unidades são diferentes.</p>:null}
  {comparison&&!comparison.completeCoverage?<p>Há competências sem publicação em pelo menos um recorte.</p>:null}
 </section>;
}

export default function ExecutiveFinancialPrint({result,organizationName,customerName,unitName,months}:{
 result:Result;organizationName:string;customerName:string;unitName:string;months:FinancialChartMonth[];
}){
 const data=result.primary;
 const issuedAt=useRef<HTMLTimeElement>(null);
 useEffect(()=>{
  const stamp=()=>{
   const node=issuedAt.current;
   if(!node)return;
   node.dateTime=new Date().toISOString();
   node.textContent=formatDate(node.dateTime);
  };
  window.addEventListener('beforeprint',stamp);
  return ()=>window.removeEventListener('beforeprint',stamp);
 },[]);
 const detailed=months.length>=6&&Boolean(data.totals);
 return <article className={styles.document} data-energyos-executive-print data-detailed={detailed}>
  <header className={styles.masthead}>
   <div className={styles.brand}><Image src="/brand/energyos-logo-horizontal-color.svg" width={198} height={46} alt="EnergyOS" loading="eager" unoptimized/><p>Powered by Expert Energy</p></div>
   <h1>Relatório Executivo de Gestão de Energia</h1><p className={styles.organization}>{organizationName}</p>
   <dl className={styles.scope}>
    <div><dt>Cliente</dt><dd>{customerName}</dd></div>
    <div><dt>Unidade consumidora</dt><dd>{unitName}</dd></div>
    <div><dt>Período consultado</dt><dd>{financialPeriodLabel(data.period)}</dd></div>
    <div><dt>Emissão</dt><dd><time ref={issuedAt} dateTime={result.updatedAt}>{formatDate(result.updatedAt)}</time></dd></div>
   </dl>
   <p className={styles.coverage}><strong>{coverageLabel(data)}</strong>
    {data.coverage.missingMonths.length?<span>Sem publicação em {data.coverage.missingMonths.map(monthLabel).join(', ')}. Os resultados consideram somente as competências publicadas.</span>:null}
   </p>
  </header>
  <section><h2>Resumo executivo</h2><Summary totals={data.totals}/></section>
  <section className={styles.chapter}><h2>Análise financeira</h2><PrintedFinancialCharts months={months}/></section>
  <section className={styles.chapter}><h2>Composição dos custos ACL</h2><Composition data={data}/><Consumption data={data}/></section>
  <section className={styles.chapter}>
   <h2>Indicadores, metodologia e transparência</h2>
   <Units data={data}/><Comparison result={result}/>
   {data.unavailable.length?<section><h3>Indicadores e alertas</h3><ul>{data.unavailable.map(item=><li key={item}>{item}</li>)}</ul></section>:null}
   <h3>Fontes e metodologia</h3>
   <p>{data.disclosure}</p>
   <p>Consulta em {formatDate(result.updatedAt)}. Fontes, medições e rubricas podem ser conferidas na memória das faturas e nas publicações identificadas abaixo.</p>
   <Publications items={data.publications}/>
  </section>
 </article>;
}
