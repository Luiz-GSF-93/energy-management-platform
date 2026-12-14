'use client';

import {useEffect,useState} from 'react';
import {Button,Card} from '@/app/components/ui';
import {breakevenMoney,type UnitBreakeven} from '@/app/components/BreakevenCards';
import {apiRequest} from '@/app/lib/api/client';
import TariffScenario,{type ModuleCatalog} from '@/app/components/TariffScenario';
import DocumentDialog from '../documents/DocumentDialog';
import {monthValue,tradingAllInComparison,type Observation} from './trading-analysis';
import styles from './trading.module.css';

const root=(id:string)=>id.split(':')[0];
const terms=(r:Observation)=>{
 const d=r.proposal.data,o=r.opportunity.data;
 return JSON.stringify([r.start,r.end,d.energyType,o.submarket,d.modulation,d.seasonality,d.flexibilityUpperPercent,
  d.flexibilityLowerPercent,d.flexibility,d.correctionIndex,d.guarantees,d.billingTerms,d.conditions]);
};
const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});

function HistoricalComparison({organizationId,visible}:{organizationId:string;visible:Observation[]}){
 const [benchmarks,setBenchmarks]=useState<{organizationId:string;breakeven?:UnitBreakeven[]}|null>(null);
 const [comparisonPage,setComparisonPage]=useState(0);
 useEffect(()=>{
  if(!organizationId)return;
  const abort=new AbortController();
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(new Date());
  const year=Number(parts.find(part=>part.type==='year')?.value),month=Number(parts.find(part=>part.type==='month')?.value);
  const index=year*12+month-1;
  const query=new URLSearchParams({from:monthValue(index-11),to:monthValue(index)});
  apiRequest<{organizationId:string;breakeven?:UnitBreakeven[]}>('/api/v1/financial-settlements/published?'+query,{signal:abort.signal,cache:'no-store'})
   .then(result=>{if(!abort.signal.aborted&&result?.organizationId===organizationId)setBenchmarks(result);})
   .catch(()=>{if(!abort.signal.aborted)setBenchmarks({organizationId});});
  return ()=>abort.abort();
 },[organizationId]);
 const reference=new Map((benchmarks&&benchmarks.organizationId===organizationId?benchmarks.breakeven??[]:[]).map(unit=>[
  JSON.stringify([unit.customerId,unit.unitId]),unit,
 ]));
 const hasReference=visible.some(({opportunity,price})=>tradingAllInComparison(reference.get(JSON.stringify([opportunity.data.customerId,opportunity.data.unitId])),price)!==null);
 const pageSize=10,maxPage=Math.max(0,Math.ceil(visible.length/pageSize)-1),page=Math.min(comparisonPage,maxPage);

 return <> {visible.length&&organizationId&&!hasReference?<p>Nenhuma unidade das cotações exibidas tem uma referência liberada para comparação. Consulte o breakeven no dashboard financeiro para ver o motivo.</p>:null}
 {hasReference?<Card title="Referência histórica de custo total ACR × ACL">
  <p>O custo total estimado soma a oferta aos demais custos publicados do ACL, como distribuidora, encargos CCEE e honorários. A referência de equilíbrio é o custo total do ACR. Os custos históricos foram ponderados pelo consumo das competências publicadas na janela dos últimos 12 meses. A simulação pressupõe o mesmo volume de consumo e mantém os demais custos históricos. Use a Inteligência Tarifária para simular com o volume contratado e o tratamento tributário da oferta.</p>
  <div style={{overflowX:'auto'}}><table className={styles.table}>
   <thead><tr><th>Cotação</th><th>Fornecedor</th><th>Fornecimento</th><th>Oferta R$/MWh</th><th>Demais custos ACL R$/MWh</th><th>ACL total estimado R$/MWh</th><th>ACR histórico R$/MWh</th><th>Diferença R$/MWh</th></tr></thead>
   <tbody>{visible.slice(page*pageSize,(page+1)*pageSize).map(row=>{
    const {customerId,unitId}=row.opportunity.data;
    const unit=reference.get(JSON.stringify([customerId,unitId]));
    const comparison=tradingAllInComparison(unit,row.price);
    const difference=comparison?.difference??null;
    return <tr key={row.proposal.id}>
     <td>{row.opportunity.data.title}{unit?<small> · {unit.unitName}</small>:null}</td>
     <td>{row.supplier.data.tradeName}</td><td>{monthValue(row.start)} a {monthValue(row.end)}</td>
     <td>{breakevenMoney(row.price)}</td>
     <td>{comparison?breakevenMoney(comparison.otherAcl):'—'}</td>
     <td>{comparison?breakevenMoney(comparison.acl):'—'}</td>
     <td>{comparison?<>{breakevenMoney(comparison.acr)} · {unit?.comparableMonths} meses</>:'Sem referência'}</td>
     <td>{difference===null?'—':difference===0?'Igual ao ACR de referência':breakevenMoney(Math.abs(difference))+(difference<0?' abaixo':' acima')}</td>
    </tr>;
   })}</tbody>
  </table></div>
  {maxPage>0?<div>
   <button type="button" disabled={page===0} onClick={()=>setComparisonPage(page-1)}>Anterior</button>
   <span> Página {page+1} de {maxPage+1} </span>
   <button type="button" disabled={page===maxPage} onClick={()=>setComparisonPage(page+1)}>Próxima</button>
  </div>:null}
 </Card>:null}
</>;
}

export default function TradingBreakeven({organizationId,rows}:{organizationId:string;rows:Observation[]}){
 const [catalog,setCatalog]=useState<ModuleCatalog|null>(null),[active,setActive]=useState<Observation|null>(null);
 const [page,setPage]=useState(0);
 useEffect(()=>{
  if(!organizationId)return;
  const controller=new AbortController();
  void apiRequest<ModuleCatalog>('/api/v1/breakeven/catalog',{signal:controller.signal,cache:'no-store'})
   .then(value=>{if(!controller.signal.aborted)setCatalog(value);}).catch(()=>{if(!controller.signal.aborted)setCatalog({name:'Inteligência Tarifária',available:false,enabled:false,historyAvailable:false});});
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
 return <><Card title="Inteligência Tarifária · Break-even">
  {catalog?.enabled?<>
   <p>Simule o volume a contratar da unidade ou consolide unidades da mesma cotação. <a href="/backoffice/tariff-intelligence">Abrir simulador independente</a></p>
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
  </>:<p>Disponível para organizações com licença de Inteligência Tarifária. <a href="/backoffice/tariff-intelligence">Consultar módulo</a></p>}
 </Card>{catalog&&!catalog.enabled?<HistoricalComparison organizationId={organizationId} visible={rows}/>:null}</>;
}
