'use client';
import {FormEvent,useEffect,useRef,useState} from 'react';
import {apiRequest} from '@/app/lib/api/client';
import {Alert,Button,Input} from '@/app/components/ui';
type Option={id:string;company_name?:string;name?:string;customer_id?:string};
type Lookup = {
 organizationId:string; unitId:string; agentCode:string; selectedProfileCode:string|null;
 profiles:{code:string;principal:boolean;name:string}[];
 points:{code:string;name:string;meters:string[]}[];
 hashes:string[]; retrievedAt:string;
};
type SavedBinding = {organization_id:string;consumer_unit_id:string;customer_id:string;revision:number;status:string};
type Fields={profileCode:string;principalProfileCode:string;measurementPoint:string;meterCode:string;driAgentCode:string;driTaxId:string;validFrom:string;validTo:string;representationKind:string;measurementBasis:string;evidenceReference:string};
const empty:Fields={profileCode:'',principalProfileCode:'',measurementPoint:'',meterCode:'',driAgentCode:'',driTaxId:'',validFrom:'',validTo:'',representationKind:'PARTIAL',measurementBasis:'UNKNOWN',evidenceReference:''};
const date=(v:string)=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Não informada';
export function bindingPrefill(ctx:any):Fields{
 const b=ctx.previousBinding,p=ctx.discovery?.participant;
 return {...empty,...(b?{profileCode:b.profile_code??'',principalProfileCode:b.principal_profile_code??'',measurementPoint:b.measurement_point??'',meterCode:b.meter_code??'',driAgentCode:b.dri_agent_code??'',driTaxId:b.dri_tax_id??'',validFrom:b.valid_from??'',validTo:b.valid_to??'',representationKind:b.representation_kind??'PARTIAL',measurementBasis:b.measurement_basis??'UNKNOWN',evidenceReference:b.evidence_reference??''}:{}),
 driAgentCode:b?.dri_agent_code??p?.agentCode??'',driTaxId:b?.dri_tax_id??p?.taxId??String(ctx.customer?.document??'').replace(/\D/g,'')};
}
export default function BindingWizard({organizationId,customers,driEnabled,initialCustomer='',initialUnit='',onSaved}:{organizationId:string;customers:Option[];driEnabled:boolean;initialCustomer?:string;initialUnit?:string;onSaved:()=>Promise<void>}){
 const [customer,setCustomer]=useState(initialCustomer),[unit,setUnit]=useState(initialUnit),[units,setUnits]=useState<Option[]>([]),[ctx,setCtx]=useState<any>(null),[suggestions,setSuggestions]=useState<Lookup|null>(null),[fields,setFields]=useState<Fields>(empty),[services,setServices]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [lookupWarning,setLookupWarning]=useState(''),[lookupNotice,setLookupNotice]=useState('');
 const [confirmed,setConfirmed]=useState(false);
 const generation=useRef(0),lock=useRef(false),attempt=useRef<{key:string;id:string;saved?:boolean}|null>(null);
 const lookupCache=useRef(new Map<string,{expires:number;source:Lookup}>());
 const set=(key:keyof Fields,value:string)=>setFields(f=>({...f,[key]:value}));
 useEffect(()=>{let live=true;setUnits([]);if(customer)void apiRequest<Option[]>('/api/v1/consumer-units?customerId='+encodeURIComponent(customer)).then(rows=>{if(live)setUnits(rows.filter(r=>r.customer_id===customer));}).catch(e=>{if(live)setError(e.message);});return()=>{live=false};},[customer,organizationId]);
 useEffect(()=>{const n=++generation.current;setCtx(null);setSuggestions(null);setFields(empty);setServices([]);setError('');setNotice('');setLookupWarning('');setLookupNotice('');setConfirmed(false);attempt.current=null;lookupCache.current.clear();
  if(unit)void apiRequest<any>('/api/v1/ccee-data/binding-context/'+encodeURIComponent(unit)).then(v=>{if(n!==generation.current)return;if(v.organizationId!==organizationId||v.unit?.id!==unit||v.customer?.id!==customer)throw Error('Cadastro fora do cliente e da unidade selecionados.');setCtx(v);setFields(bindingPrefill(v));setServices(v.previousBinding?.status==='REVOKED'?[]:v.previousBinding?.service_scope??[]);}).catch(e=>{if(n===generation.current)setError(e.message);});
  return()=>{generation.current++;};
 },[organizationId,customer,unit]);
 async function discover(profileCode?:string){
  if(lock.current||!ctx)return;
  lock.current=true;setBusy(true);setLookupWarning('');setLookupNotice('');
  const n=generation.current,key=profileCode??'';
  try{
   const cached=lookupCache.current.get(key);
   const reuse=cached&&cached.expires>Date.now();
   const v=reuse?cached.source:await apiRequest<Lookup>('/api/v1/ccee-data/binding-context/'+encodeURIComponent(unit)+'/discover',{method:'POST',body:{requestId:crypto.randomUUID(),...(profileCode?{profileCode}:{})}});
   if(n!==generation.current)return;
   if(v.organizationId!==organizationId||v.unitId!==unit||!Array.isArray(v.profiles)||!Array.isArray(v.points))throw Error('Escopo da busca CCEE alterado.');
   if(!reuse){
    const entry={source:v,expires:Date.now()+5*60_000};
    lookupCache.current.set(key,entry);
    if(v.selectedProfileCode)lookupCache.current.set(v.selectedProfileCode,entry);
   }
   setSuggestions(v);
   const profile=v.selectedProfileCode??(v.profiles.length===1?v.profiles[0].code:'');
   const principal=v.profiles.filter(p=>p.principal);
   const point=v.points.find(p=>p.code===fields.measurementPoint)??(!fields.measurementPoint&&v.points.length===1?v.points[0]:null);
   const changedProfile=!!profile&&!!fields.profileCode&&profile!==fields.profileCode;
   const source='Sugestões consultadas na API CCEE em '+date(v.retrievedAt)+'. Fontes SHA-256: '+v.hashes.join(', ')+'. Conferir instalação, representação, vigência e perfil principal no SCDE antes de aprovar.';
   setFields(f=>{
    const suggestedPrincipal=principal.length===1?principal[0].code:'';
    const nextPoint=point?.code??(changedProfile?'':f.measurementPoint);
    const suggestedMeter=point?.meters.length===1?point.meters[0]:'';
    return {...f,profileCode:profile||f.profileCode,principalProfileCode:(changedProfile?'':f.principalProfileCode)||suggestedPrincipal,
     measurementPoint:nextPoint,meterCode:(nextPoint===f.measurementPoint?f.meterCode:'')||suggestedMeter,
     driAgentCode:v.agentCode??f.driAgentCode,evidenceReference:f.evidenceReference.trim()?f.evidenceReference:source};
   });
   if(changedProfile||point&&point.code!==fields.measurementPoint)setConfirmed(false);
   setLookupNotice(!v.profiles.length?'A CCEE não retornou perfis neste escopo. Confira a representação com o responsável.':v.profiles.length>1&&!profile?'A CCEE retornou vários perfis. Selecione o perfil do cliente para buscar seus pontos.':reuse?'Resultado desta unidade reaproveitado. Confira o perfil e o ponto antes de salvar.':'Dados recebidos. Confira a identificação do ponto e a vigência da representação antes de salvar a revisão.');
  }catch(e){
   if(n!==generation.current)return;
   const message=e instanceof Error?e.message:'Busca CCEE não confirmada.';
   setLookupWarning(message+' Você pode conferir os dados já preenchidos e salvar a revisão sem repetir a busca.');
  }finally{lock.current=false;if(n===generation.current)setBusy(false);}
 }
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(lock.current||!confirmed)return;
  const form=new FormData(e.currentTarget);
  const body={customerId:customer,unitId:unit,...fields,validFrom:String(form.get('validFrom')??''),validTo:String(form.get('validTo')??''),serviceScope:services,reason:String(form.get('reason')??'').trim()};
  if(!body.validFrom||body.validTo&&body.validTo<body.validFrom||body.reason.length<3||body.evidenceReference.trim().length<10){setNotice('');setError('Confira a vigência, a fonte da representação e o motivo da revisão.');return;}
  const key=JSON.stringify(body);
  if(attempt.current?.key!==key)attempt.current={key,id:crypto.randomUUID()};
  const current=attempt.current;
  if(current.saved)return;
  const n=generation.current;
  lock.current=true;setBusy(true);setError('');setNotice('');
  try{
   const receipt=await apiRequest<SavedBinding>('/api/v1/ccee-data/bindings',{method:'POST',body:{...body,requestId:current.id}});
   if(n!==generation.current)return;
   if(receipt.organization_id!==organizationId||receipt.customer_id!==customer||receipt.consumer_unit_id!==unit||receipt.status!=='DRAFT'||!Number.isInteger(receipt.revision)||receipt.revision<1)throw Error('Não foi possível validar o recibo desta revisão.');
   current.saved=true;setLookupWarning('');setLookupNotice('');
   setNotice('Revisão '+receipt.revision+' salva para aprovação. Consulte a aba Vínculos para conferir o rascunho.');
   await onSaved().catch(()=>{if(n===generation.current)setNotice('Revisão '+receipt.revision+' salva para aprovação. Atualize a lista de vínculos para exibi-la.');});
  }catch(e){
   if(n===generation.current)setError((e instanceof Error?e.message:'Resultado não confirmado.')+' Consulte o histórico antes de repetir.');
  }finally{lock.current=false;if(n===generation.current)setBusy(false);}
 }
 const canDiscover=!!ctx?.discovery?.participant?.agentCode||ctx?.previousBinding?.status==='APPROVED'&&!!ctx?.previousBinding?.dri_agent_code;
 return <details><summary>Preparar nova revisão de vínculo</summary><section aria-label="Preparação guiada do vínculo CCEE" style={{display:'grid',gap:16,maxWidth:900,paddingBlock:16}}>
  <h3>1. Escolha o cliente e a unidade</h3><p>O cadastro identifica a instalação. Os códigos CCEE vêm de uma revisão anterior ou de uma busca na API; não são o número da UC.</p>
  <label>Cliente<select className="ds-input" value={customer} disabled={busy} onChange={e=>{setCustomer(e.target.value);setUnit('');}}><option value="">Selecione</option>{customers.map(c=><option key={c.id} value={c.id}>{c.company_name||c.name}</option>)}</select></label>
  <label>Unidade<select className="ds-input" value={unit} disabled={busy||!customer} onChange={e=>setUnit(e.target.value)}><option value="">Selecione</option>{units.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
  {error&&<Alert variant="error">{error}</Alert>}{notice&&<p role="status">{notice}</p>}{unit&&!ctx&&!error&&<p role="status">Preenchendo os dados disponíveis do cadastro e do histórico…</p>}
  {ctx&&<><section aria-label="Cadastro da unidade selecionada"><h4>{ctx.customer.name} · {ctx.unit.name}</h4><p>CNPJ cadastrado: {ctx.customer.document} · UC / instalação: {ctx.unit.installation}</p><p>Endereço: {ctx.unit.address||'Não informado no cadastro'}</p>{ctx.previousBinding&&<p>Dados reaproveitados da revisão {ctx.previousBinding.revision} desta unidade. Situação anterior: {ctx.previousBinding.status==='APPROVED'?'aprovada':ctx.previousBinding.status==='REVOKED'?'revogada · exige nova conferência':'rascunho · ainda não aprovada'}.</p>}</section>
   <h3>2. Busque os códigos na CCEE</h3><p>A busca é opcional quando você já tem os códigos e a evidência da unidade.</p>
   <Button type="button" disabled={busy||!canDiscover} onClick={()=>void discover()}>{busy?'Consultando fontes…':'Buscar dados na API CCEE'}</Button>
   {lookupWarning&&<p role="status">{lookupWarning}</p>}{lookupNotice&&<p role="status">{lookupNotice}</p>}
   {!canDiscover&&<Alert>O participante ainda não foi confirmado para este CNPJ. Consulte “Integração por cadastro”. Se a empresa for representada por uma comercializadora varejista, solicite a ela a identificação do agente, do perfil e do ponto; a API somente devolve o que a representação da credencial permite consultar.</Alert>}
   {ctx.discovery&&<p>Consulta cadastral: {ctx.discovery.reason} Atualizada em {date(ctx.discovery.updatedAt)}.</p>}
   {suggestions&&suggestions.profiles.length>0&&<label>Perfil recebido da CCEE<select className="ds-input" value={fields.profileCode} disabled={busy} onChange={e=>{if(e.target.value&&e.target.value!==fields.profileCode)void discover(e.target.value);}}><option value="">Selecione o perfil do cliente</option>{suggestions.profiles.map((p:any)=><option key={p.code} value={p.code}>{p.name} · código {p.code}{p.principal?' · principal':''}</option>)}</select></label>}
   {suggestions&&suggestions.points.length>0&&<label>Ponto de medição recebido da CCEE<select className="ds-input" value={fields.measurementPoint} disabled={busy} onChange={e=>{const point=suggestions.points.find((p:any)=>p.code===e.target.value);set('measurementPoint',e.target.value);set('meterCode',point?.meters?.length===1?point.meters[0]:'');}}><option value="">Selecione o ponto desta instalação</option>{suggestions.points.map((p:any)=><option key={p.code} value={p.code}>{p.name} · {p.code}</option>)}</select></label>}
   {suggestions&&<p>Fonte: API CCEE · {date(suggestions.retrievedAt)} · {suggestions.profiles.length} perfil(is) e {suggestions.points.length} ponto(s). Um ponto sugerido ainda exige a conferência da instalação.</p>}
   <form onSubmit={save} onInvalid={e=>{setNotice('');setError('Confira os campos obrigatórios indicados no formulário.');if(e.target instanceof HTMLElement){const section=e.target.closest('details');if(section)section.open=true;}}} style={{display:'grid',gap:14}}>
    <h3>3. Confira a representação e prepare a revisão</h3><fieldset disabled={busy}><legend>O que esta representação autoriza consultar?</legend>{[['POINTS','Dados do ponto'],['MEASUREMENTS','Medições de consumo'],['AGENDA','Obrigações e agenda da unidade'],...(driEnabled?[['DRI_READ','Resultados contábeis DRI do agente']]:[])].map(([value,label])=><label key={value} style={{display:'block',paddingBlock:5}}><input type="checkbox" checked={services.includes(value)} onChange={e=>setServices(s=>e.target.checked?[...s,value]:s.filter(v=>v!==value))}/> {label}</label>)}</fieldset>
    <details open={!fields.profileCode||!fields.measurementPoint||services.includes('MEASUREMENTS')&&!fields.principalProfileCode||services.includes('DRI_READ')&&(!fields.driAgentCode||!fields.driTaxId)}><summary>Conferir códigos e complementar dados técnicos</summary><p>Use a fonte da CCEE ou o representante responsável. Perfil, agente, ponto, UC e medidor são identificadores diferentes.</p>
     <Input label="Código do perfil do cliente" value={fields.profileCode} onChange={e=>set('profileCode',e.target.value)} required pattern="[0-9]{1,12}" disabled={busy}/>
     <Input label="Perfil principal para medições · conferir no SCDE" value={fields.principalProfileCode} onChange={e=>set('principalProfileCode',e.target.value)} required={services.includes('MEASUREMENTS')} pattern="[0-9]{1,12}" disabled={busy}/><small>O indicador de perfil principal recebido na API é uma sugestão. O revisor deve confirmar que é o perfil principal da medição no SCDE.</small>
     <Input label="Código do ponto de medição" value={fields.measurementPoint} onChange={e=>set('measurementPoint',e.target.value)} required maxLength={100} disabled={busy}/>
     <Input label="Código do medidor · opcional, usado na consulta de faltantes" value={fields.meterCode} onChange={e=>set('meterCode',e.target.value)} maxLength={100} disabled={busy}/>
     {driEnabled&&<><Input label="Código do agente CCEE · necessário para DRI" value={fields.driAgentCode} onChange={e=>set('driAgentCode',e.target.value)} required={services.includes('DRI_READ')} pattern="[0-9]{1,12}" disabled={busy}/><Input label="CNPJ do agente representado · necessário para DRI" value={fields.driTaxId} onChange={e=>set('driTaxId',e.target.value)} required={services.includes('DRI_READ')} pattern="[0-9]{14}" disabled={busy}/></>}
    </details>
    <label>Representação<select className="ds-input" value={fields.representationKind} disabled={busy} onChange={e=>set('representationKind',e.target.value)}><option value="PARTIAL">Parcial · somente os serviços selecionados</option><option value="TOTAL">Total · conforme documento comprobatório</option></select></label>
    <Input name="validFrom" type="date" label="Representação válida a partir de" value={fields.validFrom} onChange={e=>set('validFrom',e.target.value)} required disabled={busy}/><Input name="validTo" type="date" label="Representação válida até · quando houver" value={fields.validTo} onChange={e=>set('validTo',e.target.value)} disabled={busy}/><small>A data de adesão do participante não comprova a vigência da representação. Use o documento que autoriza estes serviços.</small>
    <label>Base de perdas da medição<select className="ds-input" value={fields.measurementBasis} disabled={busy} onChange={e=>set('measurementBasis',e.target.value)}><option value="UNKNOWN">Ainda não comprovada · manter para conferência</option><option value="NO_LOSSES">Sem perdas · comprovado na fonte</option><option value="WITH_LOSSES">Com perdas · exige conciliação</option></select></label>
    <label>Fonte da representação e dos dados<textarea className="ds-input" value={fields.evidenceReference} onChange={e=>set('evidenceReference',e.target.value)} required minLength={10} maxLength={2000} disabled={busy}/></label>
    <Input name="reason" label="Motivo desta revisão" required minLength={3} maxLength={500} disabled={busy}/>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} required disabled={busy}/> Conferi que o ponto corresponde à instalação acima. Os códigos sugeridos não substituem a comprovação da representação.</label>
    <Button type="submit" disabled={busy||!services.length||!fields.profileCode||!fields.measurementPoint}>Salvar vínculo para revisão</Button><p>Salvar prepara uma revisão. A aprovação continua com um responsável diferente do autor; o histórico e os fechamentos publicados são preservados.</p>
   </form>
  </>}
 </section></details>;
}
