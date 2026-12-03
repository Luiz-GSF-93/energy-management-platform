import {manualPreparationCommand} from './eva-manual-receipt';
import {Injectable,Logger,OnModuleDestroy,OnModuleInit} from '@nestjs/common';
import {SupabaseService} from '../../services/supabase.service';
import {TenantContext} from '../../common/interfaces/tenant-context.interface';
import {EvaPoller} from '../../common/workers/eva-poller';
import {scheduledWorkEnabled} from '../../common/workers/process-role';
import {observeEvaStage} from '../../common/services/eva-stage-metrics';
import {EvaAssistedClosingService} from './eva-assisted-closing.service';
import {EvaManualPreparationQueue} from './eva-manual-preparation.queue';

function preparationDiagnostic(error:unknown){
 try{
  const response=(error as any)?.getResponse?.();
  const message=typeof response==='string'?response:response?.message;
  const known:Record<string,string>={
   'Não foi possível confirmar a regra automática dos honorários. Confira a vigência do contrato e se o rateio inclui as unidades atuais. As fontes foram preservadas.':'PREPARATION_FEE_DEFAULT_UNCONFIRMED',
   'A regra recorrente de honorários foi alterada ou revogada. Confira a regra mensal antes de preparar a nova versão.':'PREPARATION_FEE_DEFAULT_REVIEW',
   'Integridade do fechamento anterior requer conferência.':'PREPARATION_PRIOR_INTEGRITY_REVIEW',
   'Fechamento anterior ambíguo.':'PREPARATION_PRIOR_AMBIGUOUS',
   'Histórico anterior indisponível; nenhuma referência parcial.':'PREPARATION_PRIOR_UNAVAILABLE',
   'O vínculo ou arquivo mudou durante a consulta.':'PREPARATION_DOCUMENT_CHANGED',
   'A memória contratual mudou durante a captura. Reconfira as fontes antes de preparar.':'PREPARATION_CONTRACT_MEMORY_CHANGED',
   'As fontes da memória contratual mudaram. Reconfira a competência.':'PREPARATION_CONTRACT_HISTORY_CHANGED',
   'A nota documentada mudou durante a captura. Reconfira antes de preparar.':'PREPARATION_SUPPLIER_DOCUMENT_CHANGED',
   'Uma das notas do conjunto mudou durante a captura. Reconfira todas as fontes antes de preparar.':'PREPARATION_SUPPLIER_SET_CHANGED',
   'Conjunto completo de unidades indisponível.':'PREPARATION_UNIT_SCOPE_UNAVAILABLE',
   'Unidades indisponíveis para conferir rateio.':'PREPARATION_UNIT_SCOPE_UNAVAILABLE',
   'Fontes ou execução mudaram. Reconfira o histórico.':'PREPARATION_DRAFT_SOURCE_CONFLICT',
   'Resultado não confirmado. Consulte o histórico antes de repetir.':'PREPARATION_DATABASE_UNCONFIRMED',
  };
  if(typeof message==='string'&&Object.prototype.hasOwnProperty.call(known,message))return known[message];

  if(response?.code==='EVA_CLOSING_COMMAND_UNCONFIRMED'&&['reserve','finish','fee-default'].includes(response.stage))return 'PREPARATION_'+String(response.stage).replace('-','_').toUpperCase()+'_RECEIPT_PENDING';
  if(response?.code==='EVA_CLOSING_SOURCE_TIMEOUT'&&['capture','reserve','finish'].includes(response.stage))return 'PREPARATION_'+String(response.stage).toUpperCase()+'_TIMEOUT';
  if(response?.code==='EVA_READ_UNAVAILABLE'){
   const reads:Record<string,string>={'closing:snapshot':'PREPARATION_SNAPSHOT_TIMEOUT','eva_scoped_closing_action:capture':'PREPARATION_CAPTURE_TIMEOUT','eva_scoped_closing_action:history':'PREPARATION_HISTORY_TIMEOUT'};
   if(typeof response.read==='string'&&Object.prototype.hasOwnProperty.call(reads,response.read))return reads[response.read];
  }
 }catch{/* Only fixed diagnostics may enter the journal. */}
 if(error instanceof TypeError)return 'PREPARATION_SOURCE_TYPE_ERROR';
 return 'PREPARATION_RECONCILIATION_REQUIRED';
}

/** Executes a persisted intent once. Expired/uncertain writes never become automatic retries. */
@Injectable()
export class EvaManualPreparationWorker implements OnModuleInit,OnModuleDestroy{
 private poller=new EvaPoller('PREPARATION');private busy=false;private stopped=false;private log=new Logger(EvaManualPreparationWorker.name);
 constructor(private db:SupabaseService,private queue:EvaManualPreparationQueue,private closing:EvaAssistedClosingService){}
 onModuleInit(){if(this.queue.enabled()&&scheduledWorkEnabled('EVA'))this.poller.start(()=>this.runOnce(),5000,()=>this.log.warn('EVA_MANUAL_QUEUE_PENDING'));}
 onModuleDestroy(){this.stopped=true;this.poller.stop();}
 private async rpc(action:string,id?:string,token?:string,body:any={}){
  const r=await manualPreparationCommand(this.db.getClient(),'eva_manual_preparation_worker',{p_action:action,...(id?{p_id:id,p_token:token}:{}),p_body:body});
  if(r.error)throw Error('MANUAL_PREPARATION_ACK_PENDING');return r.data;
 }
 async runOnce(){
  if(this.stopped||this.busy||!this.queue.enabled()||!scheduledWorkEnabled('EVA'))return;this.busy=true;
  try{
   const claim=await this.rpc('claim');if(!claim)return;this.poller.activity();
   let job:any,t:TenantContext|undefined;
   let writing=false,done=false,heartbeat:ReturnType<typeof setTimeout>|undefined;
   const keepAlive=()=>{if(done||this.stopped)return;heartbeat=setTimeout(async()=>{try{await this.rpc('heartbeat',claim.id,claim.token);}catch{this.log.warn('EVA_MANUAL_LEASE_UNCONFIRMED');}finally{keepAlive();}},30000);heartbeat.unref();};keepAlive();
   try{
    const context=await this.rpc('context',claim.id,claim.token),actor=context?.delegate;job=context?.job;
    if(job?.id!==claim.id||!job.organizationId||!job.consumerUnitId||!job.customerId||!job.executionId||!['UNIT','CUSTOMER'].includes(job.scopeKind)||!actor?.userId||!actor.roleId||!Array.isArray(actor.permissions))throw Error('MANUAL_PREPARATION_CONTEXT_INVALID');
    const requester:TenantContext={...actor,scope:'organization',organizationId:job.organizationId,email:''};t=requester;
    // Set the uncertainty boundary before invoking any service capable of draft writes.
    const began=await this.rpc('begin',claim.id,claim.token);
    if(began?.deferred){await this.rpc('defer',claim.id,claim.token);return;}
    if(began?.accepted!==true)throw Error('MANUAL_PREPARATION_BEGIN_UNCONFIRMED');writing=true;
    const result=await observeEvaStage('MANUAL_PREPARATION',()=>this.closing.prepare({consumerUnitId:job.consumerUnitId,month:job.month,scopeKind:job.scopeKind,requestId:job.executionId},requester));
    if(!result?.row?.id||result.row.organization_id!==job.organizationId||result.row.customer_id!==job.customerId||result.row.month!==job.month||!result.row.report?.unitIds?.includes(job.consumerUnitId))throw Error('MANUAL_PREPARATION_RESULT_INVALID');
    await this.rpc('finish',claim.id,claim.token,{state:'SUCCEEDED',closingId:result.row.id});
   }catch(error){
    // A lost response is not a lost report. Read only the exact execution's
    // durable result; the protected finish RPC still checks the live lease.
    if(writing&&job&&t){try{
     const history=await this.closing.history({consumerUnitId:job.consumerUnitId,month:job.month,scopeKind:job.scopeKind},t);
     const proven=history.rows?.find((r:any)=>r.id===job.executionId&&r.organization_id===job.organizationId&&r.customer_id===job.customerId&&r.month===job.month&&r.report?.unitIds?.includes(job.consumerUnitId)&&(r.report?.scope?.kind??'CUSTOMER')===job.scopeKind&&['READY_FOR_REVIEW','INCOMPLETE','APPROVED','REJECTED'].includes(r.state));
     if(proven){await this.rpc('finish',claim.id,claim.token,{state:'SUCCEEDED',closingId:proven.id});return;}
    }catch{/* An absent, denied or uncertain receipt must remain uncertain. */}}
    try{await this.rpc('finish',claim.id,claim.token,{state:writing?'UNKNOWN':'FAILED',code:writing?preparationDiagnostic(error):'PREPARATION_ACCESS_OR_SOURCE_UNAVAILABLE'});}catch{this.log.warn('EVA_MANUAL_RESULT_UNCONFIRMED');}
   }finally{done=true;clearTimeout(heartbeat);}
  }finally{this.busy=false;}
 }
}
