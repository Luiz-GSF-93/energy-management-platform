'use client';
import {useEffect,useState} from 'react';
import {apiRequest} from '@/app/lib/api/client';
import {Button,Card} from '@/app/components/ui';
import type {Binding} from './BindingEvidence';

const financialRubrics={MCP:'Liquidação MCP',EER:'Energia de reserva',ASSOCIATIVE:'Contribuição associativa',PENALTY:'Penalidades'} as const;
type FinancialRubric=keyof typeof financialRubrics;
type Allocation={bindingId:string;rubrics:FinancialRubric[];sourceReference:string;allocationMethod?:'UNIT'|'EQUAL_SPLIT'};
export default function EvaClosingFlow(){
 const [data,setData]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[reason,setReason]=useState('');
 const [recovery,setRecovery]=useState<any>(null),[recoveryReason,setRecoveryReason]=useState(''),[recoveryConfirmed,setRecoveryConfirmed]=useState(false);
 const [financialBindings,setFinancialBindings]=useState<Binding[]|null>(null);
 const [financialBindingId,setFinancialBindingId]=useState('');
 const [rubrics,setRubrics]=useState<FinancialRubric[]>([]);
 const [allocationMethod,setAllocationMethod]=useState<'UNIT'|'EQUAL_SPLIT'>('UNIT');
 const [allocationEvidence,setAllocationEvidence]=useState('');
 const [allocationReason,setAllocationReason]=useState('');
 const [allocationConfirmed,setAllocationConfirmed]=useState(false);
 const [allocationNotice,setAllocationNotice]=useState('');
 const allocations:Allocation[]=data?.policy?.financial_rules??[];
 const existingAllocation=allocations.find(rule=>rule.bindingId===financialBindingId);
 async function loadFinancialBindings(){
  const workspace=await apiRequest<{bindings:Binding[]}>('/api/v1/ccee-data');
  setFinancialBindings((workspace.bindings??[]).filter(binding=>binding.status==='APPROVED'&&binding.service_scope?.includes('DRI_READ')));
 }
 function selectFinancialBinding(id:string){
  const allocation=allocations.find(rule=>rule.bindingId===id);
  setFinancialBindingId(id);
  setRubrics(allocation?.rubrics??[]);
  setAllocationEvidence(allocation?.sourceReference??'');
  setAllocationMethod(allocation?.allocationMethod??'UNIT');
  setAllocationReason('');
  setAllocationConfirmed(false);
  setAllocationNotice('');
 }
 async function saveAllocation(remove=false){
  if(busy||!data?.canConfigure||!financialBindingId||!allocationConfirmed||allocationReason.trim().length<20)return;
  if(remove?!existingAllocation:!rubrics.length||allocationEvidence.trim().length<20)return;
  setBusy(true);setError('');setAllocationNotice('');
  try{
   const policy=data.policy;
   const financialRules=allocations.filter(rule=>rule.bindingId!==financialBindingId);
   if(!remove)financialRules.push({bindingId:financialBindingId,rubrics,sourceReference:allocationEvidence.trim(),allocationMethod});
   await apiRequest('/api/v1/eva-assisted-closing/flow/policy',{method:'POST',body:{
    requestId:crypto.randomUUID(),reason:allocationReason.trim(),enabled:policy?.enabled??false,
    revision:policy?.revision,discoverBindings:policy?.discover_bindings??true,
    prepareSources:policy?.prepare_sources??true,calendarRules:policy?.calendar_rules??[],financialRules
   }});
   setAllocationReason('');setAllocationConfirmed(false);
   if(remove){setRubrics([]);setAllocationEvidence('');}
   setAllocationNotice(remove?'Regra removida. Consulte os rascunhos existentes para conferir valores já preparados.':'Regra salva para as rubricas e o vínculo selecionados.');
   await load();
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível confirmar a configuração da alocação.');}
  finally{setBusy(false);}
 }
 async function load(){const r=await apiRequest('/api/v1/eva-assisted-closing/flow');setData(r);setError('')}
 useEffect(()=>{let active=true;void apiRequest('/api/v1/eva-assisted-closing/flow').then(r=>{if(active)setData(r)}).catch(()=>{if(active)setError('Não foi possível consultar os protocolos operacionais. As coletas existentes foram preservadas.');});return()=>{active=false}},[]);
 if(!data?.enabled&&!error)return null;
 async function toggle(){if(busy||reason.trim().length<20)return;setBusy(true);setError('');try{const p=data.policy;await apiRequest('/api/v1/eva-assisted-closing/flow/policy',{method:'POST',body:{requestId:crypto.randomUUID(),reason:reason.trim(),enabled:!p?.enabled,revision:p?.revision,discoverBindings:p?.discover_bindings??true,prepareSources:p?.prepare_sources??true,calendarRules:p?.calendar_rules??[],financialRules:p?.financial_rules??[]}});setReason('');await load();}catch(e){setError(e instanceof Error?e.message:'Configuração não confirmada. Consulte o protocolo.');}finally{setBusy(false)}}
 async function recover(){if(busy||!recoveryConfirmed||recoveryReason.trim().length<20)return;setBusy(true);setError('');try{await apiRequest('/api/v1/eva-assisted-closing/flow/reconcile',{method:'POST',body:{consumerUnitId:recovery.consumer_unit_id,month:recovery.month,flowId:recovery.id,requestId:crypto.randomUUID(),reason:recoveryReason.trim(),confirmed:true}});setRecovery(null);setRecoveryReason('');setRecoveryConfirmed(false);await load();}catch(e){setError(e instanceof Error?e.message:'Retomada não confirmada; histórico preservado.');}finally{setBusy(false)}}
 const states:Record<string,string>={QUEUED:'Na fila',RUNNING:'Validando, aguarde',WAITING:'Aguardando fonte ou representação',SUCCEEDED:'Preenchimento preparado',UNKNOWN:'Conferir protocolo de gravação',PAUSED:'Rotina pausada'};
 return <Card><h2>EVA · fechamento por unidade e competência</h2><p>A fatura e a NF alimentam a mesma proposta. A coleta privada exige representação válida; a ausência dela não interrompe o preenchimento documental.</p><Button variant='secondary' disabled={busy} onClick={()=>void load().catch(()=>setError('Consulta indisponível; protocolos preservados.'))}>Atualizar protocolos</Button>
  {data?.canConfigure?<details><summary>Responsabilidade e ativação da rotina</summary><p>{data.policy?.enabled?'Ativa':'Pausada'} · a rotina usa a conta responsável da organização e mantém os limites existentes. Novos vínculos privados exigem revisão inicial.</p><label>Justificativa<textarea value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label><Button disabled={busy||reason.trim().length<20} onClick={()=>void toggle()}>{data.policy?.enabled?'Pausar orquestração':'Ativar orquestração documental'}</Button></details>:null}
  {data?.canConfigure?<details onToggle={e=>{if(e.currentTarget.open&&!financialBindings)void loadFinancialBindings().catch(()=>setError('Não foi possível consultar os vínculos financeiros.'));}}>
   <summary>Alocação automática dos custos CCEE</summary>
   <p>Selecione a atribuição integral para uma rubrica exclusiva da unidade. Para um valor consolidado, a EVA prepara parcelas iguais para as unidades ativas da empresa com representação DRI confirmada para o mesmo agente. Se faltar vínculo ou houver custo conflitante, a competência segue para conferência.</p>
   {financialBindings?.length===0?<p>Nenhum vínculo DRI aprovado disponível.</p>:null}
   {financialBindings?.length?<form onSubmit={e=>{e.preventDefault();void saveAllocation();}} style={{display:'grid',gap:8,maxWidth:680}}>
    <label>Vínculo DRI aprovado <select value={financialBindingId} disabled={busy} onChange={e=>selectFinancialBinding(e.target.value)} required>
     <option value=''>Selecione uma unidade</option>
     {financialBindings.map(binding=><option key={binding.id} value={binding.id}>{binding.customer_name} · {binding.unit_name} · revisão {binding.revision}</option>)}
    </select></label>
    {financialBindingId?<fieldset disabled={busy}>
     <legend>Rubricas autorizadas</legend>
     {(Object.keys(financialRubrics) as FinancialRubric[]).map(rubric=><label key={rubric} style={{display:'block'}}><input type='checkbox' checked={rubrics.includes(rubric)} onChange={e=>setRubrics(e.target.checked?[...rubrics,rubric]:rubrics.filter(value=>value!==rubric))}/>{financialRubrics[rubric]}</label>)}
    </fieldset>:null}
    <label>Método de alocação <select value={allocationMethod} disabled={busy||!financialBindingId} onChange={e=>setAllocationMethod(e.target.value==='EQUAL_SPLIT'?'EQUAL_SPLIT':'UNIT')}>
     <option value='UNIT'>Integral na unidade</option>
     <option value='EQUAL_SPLIT'>Partes iguais entre as unidades da empresa</option>
    </select></label>
    <label>Referência da evidência de alocação<textarea value={allocationEvidence} maxLength={550} disabled={busy||!financialBindingId} onChange={e=>setAllocationEvidence(e.target.value)}/></label>
    <label>Justificativa da alteração<textarea value={allocationReason} maxLength={1000} disabled={busy||!financialBindingId} onChange={e=>setAllocationReason(e.target.value)}/></label>
    <label><input type='checkbox' checked={allocationConfirmed} disabled={busy||!financialBindingId} onChange={e=>setAllocationConfirmed(e.target.checked)}/>Confirmo a alteração da regra para esta unidade.</label>
    <div>
     <Button type='submit' disabled={busy||!financialBindingId||!rubrics.length||allocationEvidence.trim().length<20||allocationReason.trim().length<20||!allocationConfirmed}>Salvar regra de alocação</Button>{' '}
     {existingAllocation?<Button type='button' variant='secondary' disabled={busy||allocationReason.trim().length<20||!allocationConfirmed} onClick={()=>void saveAllocation(true)}>Remover regra</Button>:null}
    </div>
    {allocationNotice?<p role='status'>{allocationNotice}</p>:null}
   </form>:null}
  </details>:null}
  <p>{data?.runs?.length??0} de {data?.runsTotal??0} protocolos · mais recentes primeiro.</p><div style={{overflowX:'auto'}}><table><thead><tr><th>Empresa / unidade</th><th>Competência</th><th>Etapa</th><th>Resultado e próximo passo</th></tr></thead><tbody>{data?.runs?.map((r:any)=><tr key={r.id}><td>{r.customer_name}<br/>{r.unit_name}</td><td>{r.month}</td><td>{states[r.state]??r.state}<br/>{r.kind==='CLOSING'?'Proposta financeira':'Vínculo e agenda'}</td><td>{r.result?.notice??'Aguardando verificação das fontes.'}<details><summary>Protocolo e atualização</summary><p>{r.id} · geração {r.generation}</p><p>{new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'medium'}).format(new Date(r.updated_at))} · São Paulo</p>{r.result?.binding?.candidate?<p>Cadastro identificado: CNPJ {r.result.binding.candidate.taxId??'não comprovado'} · agente {r.result.binding.candidate.participant?.agentCode??'não comprovado'}. Perfil, ponto, vigência e representação devem estar documentados antes da revisão do vínculo.</p>:null}{r.last_error?<p>Diagnóstico: {r.last_error}</p>:null}</details>{data.canConfigure&&r.kind==='CLOSING'&&r.state==='UNKNOWN'?<Button variant='secondary' disabled={busy} onClick={()=>{setRecovery(r);setRecoveryReason('');setRecoveryConfirmed(false)}}>Conferir retomada auditada</Button>:null}</td></tr>)}</tbody></table></div>{data?.runs?.length===0?<p>Nenhuma execução registrada. A ativação prepara os protocolos das unidades cadastradas.</p>:null}
  {recovery?<section aria-label='Retomada auditada'><h3>Conferir retomada · {recovery.unit_name} · {recovery.month}</h3><p>A EVA verifica a fonte original, a assinatura, o prazo de segurança e a ausência de alterações financeiras. A justificativa e as respostas anteriores serão preservadas; esta ação não aprova nem publica valores. Havendo efeito incerto, a rotina continuará pausada.</p><label>Justificativa da retomada<textarea value={recoveryReason} maxLength={1000} disabled={busy} onChange={e=>setRecoveryReason(e.target.value)}/></label><label><input type='checkbox' checked={recoveryConfirmed} disabled={busy} onChange={e=>setRecoveryConfirmed(e.target.checked)}/>Conferi o protocolo e autorizo a reconferência das mesmas fontes.</label><Button disabled={busy||!recoveryConfirmed||recoveryReason.trim().length<20} onClick={()=>void recover()}>Reconciliar e retomar com as fontes preservadas</Button><Button variant='secondary' disabled={busy} onClick={()=>setRecovery(null)}>Cancelar</Button></section>:null}
  {error?<p role='alert'>{error}</p>:null}
 </Card>;
}
