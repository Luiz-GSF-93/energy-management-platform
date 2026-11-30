'use client';
import {useEffect,useState} from 'react';
import {apiRequest} from '@/app/lib/api/client';
import {Card,Button,Alert} from '@/app/components/ui';
export default function CoreCustomizations(){
 const[data,setData]=useState<any>(null),[error,setError]=useState('');const load=()=>apiRequest('/api/v1/admin/sales/energy-core/customizations').then(setData).catch(()=>setError('Não foi possível conferir as personalizações recebidas do Core.'));
 useEffect(()=>{let live=true;apiRequest('/api/v1/admin/sales/energy-core/customizations').then(d=>{if(live)setData(d);}).catch(()=>{if(live)setError('Consulta de personalizações indisponível.');});return()=>{live=false;};},[]);
 return<Card title="Personalizações do site · Owner EnergyOS"><p>Label, URL própria e ERP exigem alinhamento de escopo e preço antes da contratação.</p><Button variant="secondary" onClick={()=>void load()}>Atualizar solicitações</Button>{error?<Alert>{error}</Alert>:null}{data?.rows?.length?data.rows.map((row:any)=><details key={row.event_id}><summary>{row.body.customer.legal_name} · {new Date(row.created_at).toLocaleString('pt-BR')}</summary><p>{row.body.customer.contact_name} · {row.body.customer.email} · {row.body.customer.phone}</p><p>{['label','url','erp'].filter(k=>row.body.needs.customization[k]).map(k=>({label:'Identidade visual',url:'URL própria',erp:'Integração ERP'}[k])).join(' · ')}</p><p style={{whiteSpace:'pre-wrap'}}>{row.body.needs.customization.details}</p><p>{row.body.needs.limits.units} unidades · {row.body.needs.limits.users} acessos simultâneos</p><p>Protocolo no Core: {row.core_request_id}. Abra Sales EnergyOS no Core, alinhe o escopo e elabore a proposta específica.</p></details>):<p>Nenhuma personalização recebida nesta consulta.</p>}</Card>;
}
