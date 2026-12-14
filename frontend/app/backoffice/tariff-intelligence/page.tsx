'use client';

import {useEffect,useState} from 'react';
import BackofficeShell from '@/app/components/BackofficeShell';
import ProtectedRoute from '@/app/components/ProtectedRoute';
import {useAuth} from '@/app/providers';
import {apiRequest} from '@/app/lib/api/client';
import {Alert} from '@/app/components/ui';
import TariffScenario,{type ModuleCatalog} from '@/app/components/TariffScenario';

type Customer={id:string;company_name:string};
type Unit={id:string;name:string;customer_id:string;status:string};
function Simulator({organizationId}:{organizationId:string}){
 const [catalog,setCatalog]=useState<ModuleCatalog|null>(null),[error,setError]=useState('');
 const [customers,setCustomers]=useState<Customer[]>([]),[units,setUnits]=useState<Unit[]>([]),[customer,setCustomer]=useState('');
 useEffect(()=>{
  const abort=new AbortController();
  void apiRequest<ModuleCatalog>('/api/v1/breakeven/catalog',{signal:abort.signal,cache:'no-store'}).then(async entry=>{
   if(abort.signal.aborted)return;
   setCatalog(entry);
   if(!entry.enabled)return;
   const [list,consumerUnits]=await Promise.all([
    apiRequest<Customer[]>('/api/v1/customers',{signal:abort.signal}),
    apiRequest<Unit[]>('/api/v1/consumer-units',{signal:abort.signal}),
   ]);
   if(!abort.signal.aborted){setCustomers(list);setUnits(consumerUnits);}
  }).catch(e=>{if(!abort.signal.aborted)setError(e.message);});
  return()=>abort.abort();
 },[organizationId]);
 const selected=units.filter(u=>u.customer_id===customer&&u.status==='ACTIVE');
 return <section className="backoffice-page">
  <h1>Inteligência Tarifária</h1>
  {error?<Alert variant="error">{error}</Alert>:null}
  {!catalog&&!error?<p role="status">Consultando a licença do módulo…</p>:null}
  {catalog&&!catalog.enabled?<Alert>{catalog.available?'Inteligência Tarifária precisa ser liberada na licença da organização.':'Não foi possível confirmar a disponibilidade do módulo.'}</Alert>:null}
  {catalog?.enabled?<><h2>Break-even ACR × ACL</h2>
   <label>Cliente<select className="ds-input" value={customer} onChange={e=>setCustomer(e.target.value)}><option value="">Selecione</option>
    {customers.map(item=><option key={item.id} value={item.id}>{item.company_name}</option>)}
   </select></label>
   {customer&&!selected.length?<p>O cliente não possui unidades ativas para a simulação.</p>:null}
   {selected.length?<TariffScenario key={customer} customerId={customer} organizationId={organizationId}
    units={selected} historyAvailable={catalog.historyAvailable}/>:null}
  </>:null}
 </section>;
}
export default function Page(){
 const {context}=useAuth();
 const org=context?.scope==='organization'?context.currentOrganization.id:null;
 return <ProtectedRoute><BackofficeShell>{org?<Simulator key={org} organizationId={org}/>:null}</BackofficeShell></ProtectedRoute>;
}
