'use client';
import {usePortalUnitScope} from './PortalUnitContext';
import {notifyPublicationUpdated,usePublicationRefresh} from './usePublicationRefresh';
import {isTemporaryReadingFailure,useReadingRefresh} from './useReadingRefresh';
import ReadingRefreshControl from './ReadingRefreshControl';
import {type ReactNode,useEffect,useRef,useState} from 'react';
import {apiRequest} from '@/app/lib/api/client';
import EnergyPriceChart,{EnergyPriceMonth} from './EnergyPriceChart';
import {Alert,Button} from './ui';
import styles from './EnergyPriceDashboard.module.css';
type Unit={id:string;name:string;customerId:string;customerName:string};
type Baseline={unitId:string;published:boolean;baseline:{state:string;reason?:string;from?:string;to?:string;disclosure?:string};study:{id:string;hash:string;version:number;reviewed:boolean}|null};
type Data={workspaceV2?:boolean;organizationId:string;audience:string;customerId:string|null;year:number;units:Unit[];baselines:Baseline[];months:EnergyPriceMonth[];acrAverage:string|null;aclAverage:string|null;indicative:{value:string|null;notice:string;reason:string;basis?:string};canPublish:boolean;disclosure:string;footer:string};
const display=(v:string|null)=>v===null?'Aguardando referência':'R$ '+Number(v).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})+'/MWh';
function PriceReferences({empty,children}:{empty:boolean;children:ReactNode}){
 return empty?<details><summary>Detalhes das referências e dos critérios de comparação</summary>{children}</details>:<>{children}</>;
}
export default function EnergyPriceDashboard({organizationId,audience='backoffice',compact=false}:{organizationId:string;audience?:'backoffice'|'client';compact?:boolean}){
 const portalScope=usePortalUnitScope(),scopeUnits=audience==='client'?JSON.stringify(portalScope?.unitIds??null):'null';
 const scopeRef=useRef('');
 const [year,setYear]=useState(new Date().getFullYear()),[customer,setCustomer]=useState(''),[unit,setUnit]=useState(''),[options,setOptions]=useState<Unit[]>([]),[data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0),[publishing,setPublishing]=useState(false),[checked,setChecked]=useState<string[]>([]);
 const [refreshing,setRefreshing]=useState(false),[updatedAt,setUpdatedAt]=useState<string|null>(null);
 const reading=useReadingRefresh({defer:audience==='client',autoApplyMs:3000,scope:JSON.stringify([organizationId,audience,year,customer,unit,scopeUnits]),data,apply:setData});
 const publicationRevision=usePublicationRefresh({paused:refreshing||publishing||checked.length>0});
 useEffect(()=>{
  const abort=new AbortController();let current=true;
  const scope=JSON.stringify([organizationId,audience,year,customer,unit,scopeUnits]);
  if(scopeRef.current!==scope){scopeRef.current=scope;setData(null);setError('');setLoading(true);setChecked([]);setUpdatedAt(null);}
  setRefreshing(true);
  const query=new URLSearchParams({year:String(year)});if(audience==='backoffice'&&customer)query.set('customerId',customer);if(scopeUnits!=='null')query.set('unitIds',JSON.parse(scopeUnits).join(','));else if(unit)query.set('unitId',unit);
  apiRequest<Data>('/api/v1/'+(audience==='client'?'portal/':'')+'energy-prices?'+query,{signal:abort.signal,cache:'no-store'}).then(result=>{
   if(result.organizationId!==organizationId||result.audience!==audience||result.year!==year||audience==='backoffice'&&customer!==''&&result.customerId!==customer||audience==='client'&&!result.customerId||unit&&result.units.some(u=>u.id!==unit)||result.customerId&&result.units.some(u=>u.customerId!==result.customerId)||scopeUnits!=='null'&&result.units.some(u=>!JSON.parse(scopeUnits).includes(u.id)))throw Error('Escopo do indicador alterado; atualize a consulta.');
   if(!current)return;if(audience==='backoffice'&&!customer&&result.customerId){setCustomer(result.customerId);setOptions(result.units);return;}setError('');reading.offer(result);setUpdatedAt(new Date().toISOString());if(!unit&&(audience==='client'||!customer))setOptions(result.units);
  }).catch(e=>{if(current){if(audience!=='client'||!isTemporaryReadingFailure(e)){setData(null);reading.clear();}setError(e instanceof Error?e.message:'Indicador indisponível.');}}).finally(()=>{if(current){setLoading(false);setRefreshing(false);}});
  return()=>{current=false;abort.abort();};
 },[organizationId,audience,year,customer,unit,revision,publicationRevision,scopeUnits]);
 const emptyPrices=compact&&data?.customerId&&!data.months.some(m=>m.pld!==null||m.acr!==null||m.acl!==null||m.availablePrices?.acr!=null||m.availablePrices?.acl!=null);
 const marketReference=data?[...data.months].reverse().find(m=>m.pldSpread5!=null&&m.pldSpread15!=null):undefined;
 const customers=Array.from(new Map(options.map(u=>[u.customerId,{id:u.customerId,name:u.customerName}])).values());
 const select=(key:'year'|'customer'|'unit',value:string)=>{setData(null);setError('');setLoading(true);if(key==='year')setYear(Number(value));if(key==='customer'){setCustomer(value);setUnit('');}if(key==='unit')setUnit(value);};
 const publish=async(b:Baseline)=>{
  if(!b.study||!checked.includes(b.unitId)||publishing)return;setPublishing(true);setError('');
  try{await apiRequest('/api/v1/energy-prices/publish',{method:'POST',body:{studyId:b.study.id,hash:b.study.hash,requestId:crypto.randomUUID(),checked:true}});setChecked(v=>v.filter(id=>id!==b.unitId));notifyPublicationUpdated();}catch(e){setError(e instanceof Error?e.message:'Publicação indisponível.');}finally{setPublishing(false);}
 };
 return <section className={styles.panel} aria-label="Dashboard de preço da energia"><h2>Preço da energia · PLD × TE ACR × TE ACL</h2><p>Compare referências publicadas em R$/MWh. O score só aparece com custos de energia de bases tributárias compatíveis. Os spreads de PLD são cenários estimados.</p><p>Publicações EVA usam TE ACR da biblioteca sem tributos; a compra ACL exige segregação fiscal explícita para o score. Meses sem referência não representam preço zero.</p>
  <div className={styles.filters}><label>Ano <select value={year} disabled={publishing} onChange={e=>select('year',e.target.value)}>{Array.from({length:101},(_,i)=>2000+i).map(y=><option key={y} value={y}>{y}</option>)}</select></label>
   {audience==='backoffice'?<label>Cliente <select value={customer} disabled={publishing} onChange={e=>select('customer',e.target.value)}><option value="">Selecione um cliente</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>:null}
   <label hidden={audience==='client'&&!!portalScope}>Unidades <select disabled={publishing||audience==='backoffice'&&!customer} value={unit} onChange={e=>select('unit',e.target.value)}><option value="">Consolidar unidades do cliente</option>{options.filter(u=>audience==='client'||u.customerId===customer).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
   <Button variant="secondary" disabled={loading||publishing} onClick={()=>{reading.expectRefresh();setRevision(v=>v+1);}}>Atualizar</Button></div>
  {audience==='client'?<ReadingRefreshControl pending={reading.pending} onApply={reading.accept} error={data?error:''}/>:null}
  {loading?<p role="status">Conferindo referências e publicações…</p>:null}{error&&!(data&&audience==='client')?<Alert variant="error">{error}</Alert>:null}
  {updatedAt&&(!error||data&&audience==='client')?<p role="status">Última consulta: {new Date(updatedAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} · atualização automática a cada minuto com a página visível.</p>:null}
  {data?.customerId&&!loading?<>{emptyPrices?<p className={styles.disclosure}>Sem referências publicadas de PLD, TE ACR ou TE ACL neste recorte.</p>:null}<PriceReferences empty={Boolean(emptyPrices)}><div className={styles.cards}><article><span>{data.workspaceV2?'TE ACR · referência publicada':'Antes da adesão · TE ACR'}</span><strong>{display(data.acrAverage)}</strong><small>{data.workspaceV2?'Média dos meses disponíveis, ponderada pelo consumo.':'Referência anual; confira período e estimativas abaixo.'}</small></article><article><span>Perfil ACL · valor contratado</span><strong>{display(data.aclAverage)}</strong><small>Preço médio efetivo da energia faturada, incluindo compras avulsas; exclui distribuidora, demanda e honorários. Confira a base tributária publicada.</small></article><article><span>PLD mensal · CCEE</span><strong>{display([...data.months].reverse().find(m=>m.pld!==null)?.pld??null)}</strong><small>{data.months.filter(m=>m.pld!==null).slice(-1).map(m=>'Referência '+m.month+' · CCEE. ')}Média de mês encerrado; o mês em andamento aguarda todas as horas. Cenários de +5%, +10% e +15% no gráfico.</small></article></div>
   <div className={styles.layout}><EnergyPriceChart months={data.months} footer={data.footer}/><aside className={styles.strategy}><h3>Preço indicativo de compra</h3>{data.indicative.value!==null?<><strong>{display(data.indicative.value)}</strong><p className={styles.notice}>{data.indicative.notice}</p><p>{data.indicative.reason}</p></>:marketReference?<><strong>{display(marketReference.pldSpread5??null)} a {display(marketReference.pldSpread15??null)}</strong><p className={styles.notice}>Faixa estimada · PLD + 5% a + 15% · {marketReference.month}</p><p>Cenários de mercado já demonstrados no gráfico, sem tributos. Não representam cotação ou oferta. A comparação líquida entre ACR e compras faturadas ainda depende da segregação fiscal das fontes.</p></>:<><strong>{display(null)}</strong><p>{data.indicative.reason}</p></>}<p>Compare propostas com a mesma vigência, volume, perdas e flexibilidade. Confirme a estratégia com seu Consultor.</p></aside></div>
   </PriceReferences><p className={styles.disclosure}>{data.disclosure}</p>
   {data.baselines.map(b=><article className={styles.reference} key={b.unitId}><strong>{data.units.find(u=>u.id===b.unitId)?.name}</strong><p>{b.published?'Referência publicada':audience==='backoffice'?'Prévia interna — ainda não publicada':'Referência ainda não publicada'}{b.baseline.from?' · '+b.baseline.from+' a '+b.baseline.to:''}</p><small>{b.baseline.disclosure||b.baseline.reason}</small>
    {!b.published&&data.canPublish&&b.study?.reviewed&&b.baseline.state==='AVAILABLE'?<div><label><input type="checkbox" checked={checked.includes(b.unitId)} onChange={e=>setChecked(v=>e.target.checked?[...v,b.unitId]:v.filter(id=>id!==b.unitId))}/> Conferi a referência anual e as estimativas da versão {b.study.version} revisada independentemente.</label><Button disabled={!checked.includes(b.unitId)||publishing} onClick={()=>publish(b)}>Publicar referência no Portal</Button></div>:null}
   </article>)}
  </>:!loading&&!error?<p>Selecione um cliente para visualizar suas unidades. O consolidado reúne apenas unidades desse cliente.</p>:null}
 </section>;
}
