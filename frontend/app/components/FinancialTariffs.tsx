'use client';

import {ChartNoAxesCombined, X} from 'lucide-react';
import {type ReactNode, useEffect, useId, useRef, useState} from 'react';
import {apiRequest} from '@/app/lib/api/client';
import {FinancialTariffChart} from './ApprovedFinancialCharts';
import {type EnergyPriceMonth} from './EnergyPriceChart';
import {usePublicationRefresh} from './usePublicationRefresh';

type Scope = {from:string; to:string; customerId:string|null; unitId:string|null};
type Customer = {id:string; name:string};
type PublishedPrices = {
 organizationId:string; audience:string; year:number; customerId:string|null;
 units:{id:string; customerId:string}[]; months:EnergyPriceMonth[];
};
type RequestState = {key:string; months:EnergyPriceMonth[]; failed:boolean};

export default function FinancialTariffs({organizationId, period, customers, unitCustomer, active, details, reportMonths}:{
 organizationId:string; period:Scope; customers:Customer[]; unitCustomer?:string; active:boolean; details:ReactNode; reportMonths:string[];
}){
 const {from,to,unitId} = period;
 const [selected,setSelected] = useState('');
 const [result,setResult] = useState<RequestState|null>(null);
 const [detailsOpen,setDetailsOpen] = useState(false);
 const [retry,setRetry] = useState(0);
 const dialog = useRef<HTMLDialogElement>(null);
 const title = useId();
 const customer = period.customerId || unitCustomer || (customers.length===1?customers[0].id:'') ||
  (customers.some(item=>item.id===selected)?selected:'');
 const key = JSON.stringify([organizationId,from,to,customer,unitId]);
 const current = result?.key===key?result:null;
 const revision = usePublicationRefresh({paused:!active});

 useEffect(()=>{
  if(!customer||!active)return;
  const controller = new AbortController();
  const first = Number(from.slice(0,4)), last = Number(to.slice(0,4));
  const years = Array.from({length:last-first+1},(_,index)=>first+index);
  async function load(){
   try{
    const months:EnergyPriceMonth[] = [];
    for(const year of years){
     const query = new URLSearchParams({year:String(year),customerId:customer});
     if(unitId)query.set('unitId',unitId);
     const data = await apiRequest<PublishedPrices>('/api/v1/energy-prices?'+query,{signal:controller.signal,cache:'no-store'});
     if(controller.signal.aborted)return;
     if(data.organizationId!==organizationId||data.audience!=='backoffice'||data.customerId!==customer||data.year!==year||
       data.units.some(unit=>unit.customerId!==customer||(unitId&&unit.id!==unitId)))throw Error('Escopo da publicação inválido.');
     months.push(...data.months.filter(month=>month.month.startsWith(year+'-')&&month.month>=from&&month.month<=to));
    }
    setResult({key,months,failed:false});
   }catch{
    if(!controller.signal.aborted)setResult({key,months:[],failed:true});
   }
  }
  void load();
  return ()=>controller.abort();
 },[active,customer,from,to,unitId,organizationId,key,revision,retry]);

 const priceMonths = current?.months??[];
 const comparable = priceMonths.some(month=>month.acr!=null&&month.acl!=null&&month.pld!=null);
 const chooseCustomer = !period.customerId&&!unitCustomer&&customers.length>1;
 const date = (month:string)=>month.slice(5)+'/'+month.slice(0,4);
 const publishedByMonth = new Map(priceMonths.map(month=>[month.month,month]));
 const tariffMonths = reportMonths.map(month=>{
  const published = publishedByMonth.get(month);
  return {month, acrRate:published?.acr, aclRate:published?.acl, pld:published?.pld, note:published?.priceNotice};
 });
 const scopeText = date(from)+' a '+date(to);

 return <section className="premium-tariffs" aria-label="Tarifas de energia">
  <div className="premium-tariffs__controls">
   <span>{scopeText} · R$/MWh</span>
   {chooseCustomer?<label>Cliente <select value={customer} onChange={event=>setSelected(event.target.value)}>
    <option value="">Selecione um cliente</option>
    {customers.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
   </select></label>:null}
   <button type="button" aria-haspopup="dialog" onClick={()=>{setDetailsOpen(true);dialog.current?.showModal();}}>Detalhes de preços</button>
  </div>
  {comparable?<FinancialTariffChart months={tariffMonths}/>:<div className="premium-tariffs__empty" role="status">
   <ChartNoAxesCombined size={26} aria-hidden="true"/>
   {current?.failed?<><strong>Não foi possível consultar as tarifas</strong><button type="button" onClick={()=>{setResult(null);setRetry(value=>value+1);}}>Tentar novamente</button></>:
    customer&&!current?<strong>Consultando referências publicadas…</strong>:
    <><strong>{chooseCustomer&&!customer?'Selecione um cliente para comparar as tarifas':'Comparativo tarifário indisponível'}</strong>
     <p>{chooseCustomer&&!customer?'A consulta usa as referências publicadas do cliente para o período do relatório.':
       'O período selecionado ainda não tem referências publicadas de TE ACR, TE ACL e PLD na mesma competência.'}</p></>}
   <span>TE ACR · TE ACL · PLD</span>
  </div>}
  <dialog ref={dialog} className="premium-tariffs__dialog" aria-labelledby={title}>
   <header><h2 id={title}>Detalhes das referências de energia</h2>
    <button type="button" autoFocus aria-label="Fechar detalhes de preços" onClick={()=>dialog.current?.close()}><X size={20} aria-hidden="true"/></button>
   </header>
   <p>Consulta anual de preços. O ano selecionado neste painel é independente do período do relatório.</p>
   {detailsOpen?details:null}
  </dialog>
 </section>;
}
