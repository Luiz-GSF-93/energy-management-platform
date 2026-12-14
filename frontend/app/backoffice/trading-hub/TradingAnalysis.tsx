'use client';
import {useEffect,useState} from 'react';
import {apiRequest} from '@/app/lib/api/client';
import {breakevenMoney,type UnitBreakeven} from '@/app/components/BreakevenCards';
import Plot from './TradingPricePlot';
import TradingQuoteComparison,{TradingQuoteMetrics} from '@/app/components/TradingQuoteComparison';
import {TRADING_SCATTER_THRESHOLD,type QuotePoint} from '@/app/lib/trading-quote-comparison';
import {Card,Input} from '@/app/components/ui';
import OperationChoice from '@/app/components/OperationChoice';
import {observations,filterObservations,monthIndex,monthValue,purchaseLabels,termLabels,expiredTradingHistory,tradingAllInComparison,type TradingRow,type Observation} from './trading-analysis';
import styles from './trading.module.css';
const money=(n:number)=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const energies:Record<string,string>={CONVENTIONAL:'Convencional',INCENTIVIZED_50:'Incentivada 50%',INCENTIVIZED_100:'Incentivada 100%'};
const markets:Record<string,string>={SE_CO:'Sudeste/Centro-Oeste',S:'Sul',NE:'Nordeste',N:'Norte'};
const statuses:Record<string,string>={RECEIVED:'Recebida',ANALYSIS:'Em análise',MANAGER_APPROVED:'Aprovada pelo gestor',CLIENT_APPROVED:'Aprovada pelo cliente',CONTRACTED:'Contratada'};
const colors=['#0891b2','#db2777','#16a34a','#d97706','#7c3aed','#475569'];
export default function TradingAnalysis({organizationId,rows,receivedIds}:{organizationId:string;rows:TradingRow[];receivedIds:string[]}){
 const [filters,setFilters]=useState({purchase:'',band:'',supplier:'',submarket:'',energy:'',from:'',to:''});
 const [axis,setAxis]=useState('received');const all=observations(rows,new Set(receivedIds)),visible=filterObservations(all,filters);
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
 const choice=(key:keyof typeof filters,label:string,values:Record<string,string>)=><OperationChoice label={label} value={filters[key]} onChange={v=>setFilters(f=>({...f,[key]:v}))} options={Object.entries(values).map(([value,label])=>({value,label}))} placeholder="Todos"/>;
 const points:QuotePoint[]=visible.map(r=>({
  id:r.proposal.id,quoteId:r.proposal.id.split(':')[0],supplierKey:r.supplier.id,supplier:r.supplier.data.tradeName,
  energy:r.proposal.data.energyType,price:r.price,receivedAt:r.proposal.created_at,title:r.opportunity.data.title,
  supply:monthValue(r.start)+' a '+monthValue(r.end),supplyAt:Date.parse(monthValue(r.start)+'-01'),
  validUntil:r.proposal.data.validUntil,terms:[
   r.proposal.data.flexibility?'Flexibilidade: '+r.proposal.data.flexibility:null,
   r.proposal.data.modulation?'Modulação: '+r.proposal.data.modulation:null,
   r.proposal.data.guarantees?'Garantias: '+r.proposal.data.guarantees:null,r.proposal.data.conditions,
  ].filter(Boolean).join(' · ')||undefined,
 }));
 const scatter=new Set(points.map(p=>p.quoteId)).size>TRADING_SCATTER_THRESHOLD;
 const lowest=(data:Observation[])=>data.length?Math.min(...data.map(r=>r.price)):null;
 const eligible=visible.filter(r=>r.proposal.status!=='CONTRACTED'),contracted=visible.filter(r=>r.proposal.status==='CONTRACTED');
 const summary=(data:Observation[])=>{const price=lowest(data);if(price===null)return <p>Sem observações neste recorte.</p>;const winners=data.filter(r=>r.price===price);return <><strong>{money(price)}/MWh</strong>{winners.map(r=><p key={r.proposal.id}>{r.supplier.data.tradeName} · fornecimento {monthValue(r.start)} a {monthValue(r.end)} · recebido em {new Date(r.proposal.created_at).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})} · {r.opportunity.data.title}</p>)}</>;};
 return <Card title="Janelas de compra e preços por fornecedor"><p>O filtro Período acima usa a data de recebimento. Os filtros abaixo usam a vigência do fornecimento, por sobreposição dos meses selecionados.</p><div className={styles.grid}>{choice('purchase','Tipo de compra',purchaseLabels)}{choice('band','Prazo de fornecimento',termLabels)}{choice('supplier','Fornecedor',Object.fromEntries(rows.filter(r=>r.kind==='supplier').map(r=>[r.id,r.data.tradeName])))}{choice('submarket','Submercado da compra',markets)}{choice('energy','Energia da compra',energies)}<Input label="Fornecimento de" type="month" value={filters.from} onChange={e=>setFilters(f=>({...f,from:e.target.value}))}/><Input label="Fornecimento até" type="month" value={filters.to} onChange={e=>setFilters(f=>({...f,to:e.target.value}))}/></div>{filters.from&&filters.to&&filters.from>filters.to?<p role="alert">O fim do período deve ser igual ou posterior ao início.</p>:null}
 <p className={styles.small}>Curto: 1–6 meses; médio: 7–11; longo: 12 ou mais. Avulsa exige classificação registrada na cotação; não comprova liquidação MCP. Registros antigos sem classificação continuam como “Não informado”.</p>
 <div className={styles.grid}><Card title="Menor preço nominal proposto">{summary(eligible)}<p className={styles.small}>Histórico de propostas, incluindo vencidas. Validade não implica contratação.</p></Card><Card title="Menor preço nominal contratado">{summary(contracted)}</Card><Card title="Amplitude dos preços observados"><strong>{visible.length} observação(ões)</strong><p>{visible.length?`${money(Math.min(...visible.map(r=>r.price))) } a ${money(Math.max(...visible.map(r=>r.price)))}/MWh`:'Sem preços disponíveis'}</p></Card></div>
 <Card title="Performance e recomendações"><p>{new Set(visible.map(r=>r.proposal.id.split(':')[0])).size} propostas com preços documentados · {new Set(visible.map(r=>r.supplier.id)).size} fornecedores · {visible.length} preços por unidade/período.</p>{visible.length?<ul><li>Menor preço nominal do recorte: {money(lowest(visible)!)}/MWh. Compare apenas a mesma unidade, vigência e modalidade antes de decidir.</li><li>{visible.filter(r=>expiredTradingHistory(r.proposal)).length} observações de rodadas vencidas preservadas para análise histórica. Solicite uma nova oferta antes de contratar.</li><li>Confira garantias, flexibilidade, modulação, índice de correção e tributos. Diferença nominal entre preços não comprova economia líquida.</li></ul>:<p>Não há preços documentados no filtro selecionado. Amplie o período para consultar o histórico.</p>}<p className={styles.small}>Resumo calculado das propostas salvas, sem nova chamada de IA.</p></Card>
 <OperationChoice label="Eixo do histórico de preços" value={axis} onChange={setAxis} allowEmpty={false} options={[{value:'received',label:'Mês de recebimento'},{value:'supply',label:'Início do fornecimento'}]}/>{scatter?<TradingQuoteComparison points={points} axis={axis as 'received'|'supply'}/>:<><TradingQuoteMetrics points={points}/><div style={{overflowX:'auto'}}><Plot rows={visible} axis={axis as 'received'|'supply'}/></div></>}
 <p>Menor preço nominal observado não comprova a melhor negociação. Compare tributos, volume, vigência, flexibilidade, modulação e garantias. Janelas históricas não preveem a melhor compra futura.</p>
 {!scatter?<div style={{overflowX:'auto'}}><table className={styles.table} aria-label="Preços por compra e fornecedor"><thead><tr>{['Cotação / origem','Fornecedor','Tipo / prazo','Fornecimento','Condições','Preço R$/MWh','Variação nominal','Situação / validade'].map(v=><th key={v}>{v}</th>)}</tr></thead><tbody>{visible.map(r=><tr key={r.proposal.id}><td>{r.opportunity.data.title}<details><summary>Identificador da proposta</summary>{r.proposal.id}</details><p>{new Date(r.proposal.created_at).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})}</p></td><td style={{overflowWrap:'anywhere'}}>{r.supplier.data.tradeName}</td><td>{purchaseLabels[r.purchase]}<p>{termLabels[r.band]} · {r.opportunity.data.months} meses</p></td><td>{monthValue(r.start)} a {monthValue(r.end)}</td><td>{markets[r.opportunity.data.submarket]} · {energies[r.proposal.data.energyType]}<p>{r.opportunity.data.averageMwhMonth} MWh/mês</p><details><summary>Conferir condições comerciais</summary><p>Flexibilidade: {r.proposal.data.flexibility??'Não informada'}</p><p>Modulação: {r.proposal.data.modulation??'Não informada'}</p><p>Garantias: {r.proposal.data.guarantees??'Não informadas'}</p><p>{r.proposal.data.conditions??'Base tributária e condições não demonstradas'}</p></details></td><td>{money(r.price)}</td><td>{r.variation===null?'Sem par equivalente':`${money(r.difference! )}/MWh · ${r.variation.toLocaleString('pt-BR',{maximumFractionDigits:2})}%`}</td><td>{expiredTradingHistory(r.proposal)?'Prazo encerrado · histórico':statuses[r.proposal.status]}<p>{r.proposal.data.validUntil??'Validade não informada'}</p></td></tr>)}</tbody></table>{!visible.length?<p>Nenhuma proposta com preço, fornecedor e vigência comprovados no recorte.</p>:null}</div>:null}
 {visible.length&&organizationId&&!hasReference?<p>Nenhuma unidade das cotações exibidas tem uma referência liberada para comparação. Consulte o breakeven no dashboard financeiro para ver o motivo.</p>:null}
 {hasReference?<Card title="Custo total estimado no ACL × breakeven da unidade">
  <p>O custo total estimado soma a oferta aos demais custos publicados do ACL, como distribuidora, encargos CCEE e honorários. A referência de equilíbrio é o custo total do ACR. Os custos históricos foram ponderados pelo consumo das competências publicadas na janela dos últimos 12 meses. A simulação pressupõe o mesmo volume de consumo e mantém os demais custos históricos. Confira a inclusão de tributos no preço da oferta, o volume contratado e as condições antes de decidir.</p>
  <div style={{overflowX:'auto'}}><table className={styles.table}>
   <thead><tr><th>Cotação</th><th>Fornecedor</th><th>Fornecimento</th><th>Oferta R$/MWh</th><th>Demais custos ACL R$/MWh</th><th>ACL total estimado R$/MWh</th><th>Equilíbrio total ACR R$/MWh</th><th>Diferença R$/MWh</th></tr></thead>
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
     <td>{difference===null?'—':difference===0?'No breakeven':breakevenMoney(Math.abs(difference))+(difference<0?' abaixo':' acima')}</td>
    </tr>;
   })}</tbody>
  </table></div>
  {maxPage>0?<div>
   <button type="button" disabled={page===0} onClick={()=>setComparisonPage(page-1)}>Anterior</button>
   <span> Página {page+1} de {maxPage+1} </span>
   <button type="button" disabled={page===maxPage} onClick={()=>setComparisonPage(page+1)}>Próxima</button>
  </div>:null}
 </Card>:null}
 <p className={styles.small}>Variação = (preço atual ÷ anterior − 1) × 100, apenas para o mesmo fornecedor, cotação, modalidade e condições textuais; comparação nominal, sem ajuste tributário. Entre cotações, as condições podem diferir. Recusadas, rejeitadas e cancelamentos manuais não entram. Encerramentos automáticos por prazo permanecem identificados no histórico. Esta análise não altera o ranking financeiro nem autoriza compras.</p>
 </Card>;
}
