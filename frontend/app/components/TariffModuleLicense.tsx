'use client';

import {FormEvent,useEffect,useState} from 'react';
import {apiRequest} from '@/app/lib/api/client';
import {Alert,Button,Card,Input} from '@/app/components/ui';
import type {ModuleCatalog} from './TariffScenario';

export default function TariffModuleLicense({canEdit}:{canEdit:boolean}){
 const [data,setData]=useState<ModuleCatalog|null>(null),[revision,setRevision]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{
  const abort=new AbortController();
  void apiRequest<ModuleCatalog>('/api/v1/breakeven/catalog',{signal:abort.signal,cache:'no-store'})
   .then(result=>{if(!abort.signal.aborted)setData(result);}).catch(e=>{if(!abort.signal.aborted)setError(e.message);});
  return()=>abort.abort();
 },[revision]);
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(busy||!data?.available||!canEdit)return;
  setBusy(true);setError('');setNotice('');
  const form=new FormData(e.currentTarget);
  try{
   await apiRequest('/api/v1/breakeven/license',{method:'PUT',body:{enabled:form.has('enabled'),startsOn:String(form.get('startsOn')),
    endsOn:form.get('endsOn')||null,reference:String(form.get('reference')),revision:data.configuration?.revision??0}});
   setNotice('Habilitação atualizada.');setRevision(v=>v+1);
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar a licença.');}finally{setBusy(false);}
 }
 return <Card title="Inteligência Tarifária">
  <p>Módulo independente para simular o equilíbrio ACR × ACL e utilizar o mesmo cálculo no Trading Hub.</p>
  {error?<Alert variant="error">{error}</Alert>:null}{notice?<Alert>{notice}</Alert>:null}
  {data?<p>{data.available?(data.enabled?'Módulo ativo.':'Módulo ainda sem liberação vigente.'):'Consulta da habilitação indisponível.'}</p>:null}
  {canEdit&&data?.available?<form className="organizations-create__form" onSubmit={save} key={data.configuration?.revision??0}>
   <label><input type="checkbox" name="enabled" defaultChecked={data.configuration?.enabled??false} disabled={busy}/> Habilitar módulo</label>
   <Input label="Início da vigência" name="startsOn" type="date" required defaultValue={data.configuration?.starts_on??''} disabled={busy}/>
   <Input label="Fim da vigência" name="endsOn" type="date" defaultValue={data.configuration?.ends_on??''} disabled={busy}/>
   <Input label="Referência comercial da liberação" name="reference" minLength={5} maxLength={300} required defaultValue={data.configuration?.license_reference??''} disabled={busy}/>
   <Button type="submit" disabled={busy}>Salvar habilitação</Button>
  </form>:null}
 </Card>;
}
