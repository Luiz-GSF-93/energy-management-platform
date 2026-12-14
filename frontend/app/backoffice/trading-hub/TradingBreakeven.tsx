'use client';

import {useEffect,useState} from 'react';
import Link from 'next/link';
import {Button,Card} from '@/app/components/ui';
import {apiRequest} from '@/app/lib/api/client';
import TariffScenario,{type ModuleCatalog} from '@/app/components/TariffScenario';
import DocumentDialog from '../documents/DocumentDialog';
import {monthValue,type Observation} from './trading-analysis';
import styles from './trading.module.css';

const root=(id:string)=>id.split(':')[0];
const terms=(r:Observation)=>{
 const d=r.proposal.data,o=r.opportunity.data;
 return JSON.stringify([r.start,r.end,d.energyType,o.submarket,d.modulation,d.seasonality,d.flexibilityUpperPercent,
  d.flexibilityLowerPercent,d.flexibility,d.correctionIndex,d.guarantees,d.billingTerms,d.conditions]);
};
const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});

export default function TradingBreakeven({organizationId,rows}:{organizationId:string;rows:Observation[]}){
 const [catalog,setCatalog]=useState<ModuleCatalog|null>(null),[active,setActive]=useState<Observation|null>(null);
 const [page,setPage]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  void apiRequest<ModuleCatalog>('/api/v1/breakeven/catalog',{signal:controller.signal,cache:'no-store'})
   .then(value=>{if(!controller.signal.aborted)setCatalog(value);}).catch(()=>{if(!controller.signal.aborted)setCatalog(null);});
  return()=>controller.abort();
 },[organizationId]);
 const current=Math.min(page,Math.max(0,Math.ceil(rows.length/10)-1));
 const same=active?rows.filter(row=>row.start===active.start&&row.end===active.end&&root(row.opportunity.id)===root(active.opportunity.id)):[];
 const activeRows=active?same.filter(row=>root(row.proposal.id)===root(active.proposal.id)):[];
 const units=activeRows.map(row=>({id:String(row.opportunity.data.unitId),name:row.opportunity.data.unitSnapshots?.find((u:any)=>u.id===row.opportunity.data.unitId)?.name??row.opportunity.data.title,
  offer:String(row.price),first:monthValue(row.start),last:monthValue(row.end)}));
 const offers=active?Array.from(new Set(same.map(row=>root(row.proposal.id)))).flatMap(id=>{
  const matched=same.filter(row=>root(row.proposal.id)===id&&activeRows.some(base=>base.opportunity.data.unitId===row.opportunity.data.unitId&&terms(base)===terms(row)));
  return matched.length?[{id,name:matched[0].supplier.data.tradeName,prices:Object.fromEntries(matched.map(row=>[row.opportunity.data.unitId,String(row.price)]))}]:[];
 }):[];
 return <Card title="Inteligência Tarifária · Break-even">
  {catalog?.enabled?<>
   <p>Simule o volume a contratar da unidade ou consolide unidades da mesma cotação. <Link href="/backoffice/tariff-intelligence">Abrir simulador independente</Link></p>
   {rows.length?<div style={{overflowX:'auto'}}><table className={styles.table}><thead><tr><th>Cotação e unidade</th><th>Fornecedor</th><th>Fornecimento</th><th>Oferta</th><th>Análise</th></tr></thead><tbody>
    {rows.slice(current*10,(current+1)*10).map(row=><tr key={row.proposal.id}><td>{row.opportunity.data.title}</td><td>{row.supplier.data.tradeName}</td>
     <td>{monthValue(row.start)} a {monthValue(row.end)}</td><td>{brl.format(row.price)}/MWh</td><td><Button variant="secondary" onClick={()=>setActive(row)}>Simular breakeven</Button></td>
    </tr>)}
   </tbody></table>{rows.length>10?<div><Button variant="secondary" disabled={current===0} onClick={()=>setPage(current-1)}>Anterior</Button> Página {current+1} <Button variant="secondary" disabled={(current+1)*10>=rows.length} onClick={()=>setPage(current+1)}>Próxima</Button></div>:null}</div>:null}
   {active?<DocumentDialog label="Simulação de contratação" onClose={()=>setActive(null)}><h2>{active.supplier.data.tradeName} · Simulação de contratação</h2>
    <Button variant="secondary" onClick={()=>setActive(null)}>Fechar</Button>
    <p>{active.opportunity.data.distributor} · {active.opportunity.data.submarket} · {active.proposal.data.energyType}. Use os volumes efetivos, incluindo meses parciais.</p>
    <TariffScenario key={active.proposal.id} organizationId={organizationId} customerId={active.opportunity.data.customerId} units={units}
     initialFrom={monthValue(active.start)} initialTo={monthValue(Math.min(active.end,active.start+11))} historyAvailable={catalog.historyAvailable} alternatives={offers}/>
   </DocumentDialog>:null}
  </>:<p>Disponível para organizações com licença de Inteligência Tarifária. <Link href="/backoffice/tariff-intelligence">Consultar módulo</Link></p>}
 </Card>;
}
