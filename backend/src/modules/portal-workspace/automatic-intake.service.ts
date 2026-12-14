import {readRpc} from '../../common/services/read-deadline';
import {wakeEvaWorkers} from '../../common/workers/eva-poller';
import {identityContinuation} from './identity-continuation';
import {BadRequestException,ConflictException,ForbiddenException,HttpException,Injectable,Logger,ServiceUnavailableException,StreamableFile} from '@nestjs/common';
import {createHash,randomUUID} from 'node:crypto';
import {SupabaseService} from '../../services/supabase.service';
import {TenantContext} from '../../common/interfaces/tenant-context.interface';
import {DocumentFile,DOCUMENT_BUCKET,inspectDocumentUpload} from '../documents/services/document-file';
import {assertPortalInvoiceUpload} from './portal-invoice-kind';
import {readFiscalXml} from '../ocr/fiscal-xml';
import {intakeReconciliationError} from './intake-reconciliation-error';

export async function inspectInvoiceUpload(file:DocumentFile){
 if(/\.xml$/i.test(file?.originalname??'')||['application/xml','text/xml'].includes(file?.mimetype)){
  readFiscalXml(file?.buffer);
  const name=file.originalname?.split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f]/g,'').trim();
  if(!name||name.length>255||!/\.xml$/i.test(name)||!['application/xml','text/xml','application/octet-stream',''].includes(file.mimetype))throw new BadRequestException('Selecione um arquivo XML fiscal válido.');
  return {name,mime:'application/xml',extension:'xml'};
 }
 return inspectDocumentUpload(file,false);
}

/** Shared product rollout. Licenses, consent and tenant delegation remain database gates. */
export const intakeOrganizations=()=>process.env.EVA_AUTOMATIC_INTAKE_ENABLED!=='true'?[]:process.env.EVA_AUTOMATIC_INTAKE_ROLLOUT==='ALLOWLIST'?String(process.env.EVA_AUTOMATIC_INTAKE_ORGANIZATIONS??'').split(',').map(s=>s.trim()).filter(Boolean):['*'];
export const intakeEnabled=(org:string)=>!!org&&(intakeOrganizations().includes('*')||intakeOrganizations().includes(org));
export async function intakeWorkerOrganizations(db:any,kind:'INTAKE'|'EXPLANATION'){
 const configured=intakeOrganizations();if(!configured.includes('*'))return configured;
 const r=await db.rpc('eva_intake_worker_organizations',{p_kind:kind});
 if(r.error||!Array.isArray(r.data)||r.data.length>100||r.data.some((v:unknown)=>typeof v!=='string'||!v||v==='*')||new Set(r.data).size!==r.data.length)throw Error('EVA_WORKER_SCOPE_UNAVAILABLE');
 return r.data as string[];
}
export const intakePath=(org:string,id:string,mime:string)=>org+'/eva-intake/'+id+(mime==='application/xml'?'.xml':mime==='application/pdf'?'.pdf':mime==='image/png'?'.png':'.jpg');
@Injectable()
export class AutomaticIntakeService{
 private readonly log=new Logger(AutomaticIntakeService.name);
 constructor(private db:SupabaseService){}
 enabled(org:string){return intakeEnabled(org);}
 private async action(t:TenantContext,action:string,id:string|null,body:any,administration=false){
  if(!this.enabled(t.organizationId))throw new ServiceUnavailableException('Recebimento automático ainda não habilitado nesta organização.');
  const name=administration?'eva_intake_administration':'eva_intake_action',args={p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_action:action,p_id:id,p_body:body};
  const r=action==='list'?await readRpc(this.db.getClient(),name,args,8000):await this.db.getClient().rpc(name,args);
  if(r.error?.code==='42501')throw new ForbiddenException('Vínculo ou permissão de documentos indisponível.');
  if(r.error?.code==='P3391')throw new ConflictException('A cota de documentos está esgotada. O envio não foi iniciado.');
  if(r.error&&action==='reconcile_preparation'){
   const failure=intakeReconciliationError(r.error);
   this.log.warn('EVA_INTAKE_RECOVERY '+(failure.getResponse() as {code:string}).code);
   throw failure;
  }
  if(r.error)throw new ConflictException('Recebimento não confirmado. Confira os envios antes de repetir.');
  if(['stored','resolve','resume','retry'].includes(action))wakeEvaWorkers();
  return r.data;
 }
 async list(t:TenantContext,query:any={}){
  if(Object.keys(query).some(k=>!['customerId','queueOnly'].includes(k))||query.queueOnly!==undefined&&!['true','false'].includes(query.queueOnly))throw new BadRequestException('Consulta inválida.');
  if(!this.enabled(t.organizationId))return {enabled:false,rows:[]};
  const external=t.role==='consulta'&&!t.accessMode;
  const selection=external?{...query,queueOnly:'true'}:query;
  const present=(result:any)=>external?{...result,completed:[]}:result;
  const administer=async(result:any)=>{if(external)return result;const ids=(result.rows??[]).filter((r:any)=>r.state==='REVIEW_REQUIRED').map((r:any)=>r.id);const [admin,identity]=await Promise.all([this.action(t,'list',null,{},true),ids.length?this.identityAction(t,'list',null,{ids:ids.slice(0,25)}):Promise.resolve({items:[]})]);const items=identity.items;const diagnostics=new Map((items??[]).map((v:any)=>[v.id,v]));return {...result,dismissed:admin.dismissed??[],rows:(result.rows??[]).map((r:any)=>{const d:any=diagnostics.get(r.id);if(!d&&!(admin.dismissible??[]).includes(r.id))return r;return {...r,...(d?{identityReview:{...d,continuation:identityContinuation(d,t.role)}}:{}),status:{...r.status,...((admin.dismissible??[]).includes(r.id)?{canDismiss:true}:{}),...(d?.diagnostic?.read&&!r.status?.read?{read:true,percent:45}:{})}};})};};
  const data=present(await this.action(t,'list',null,selection));
  const candidates=[...(data.rows??[]),...(data.completed??[])].filter((r:any)=>r.documentId&&r.documentType==='INVOICE_DISTRIBUTOR'&&(['UNKNOWN','AWAITING_SOURCES','PROPOSAL_READY'].includes(r.state)||!external&&r.state==='REVIEW_REQUIRED'&&r.status?.archived===true));
  const ids=[...new Set<string>(candidates.map((r:any)=>r.id))];if(!ids.length)return administer({enabled:true,...data});
  const proof=await readRpc(this.db.getClient(),'eva_intake_published_completions',{p_org:t.organizationId,p_ids:ids},8000);
  const validId=(v:any)=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
  if(proof.error||!Array.isArray(proof.data)||proof.data.length>ids.length||new Set(proof.data.map((p:any)=>p?.id)).size!==proof.data.length||proof.data.some((p:any)=>!p||!ids.includes(p.id)||!validId(p.closingId)||!validId(p.publicationId)||typeof p.publishedAt!=='string'||!Number.isFinite(Date.parse(p.publishedAt))))throw new ServiceUnavailableException('Não foi possível confirmar o andamento atual. Os documentos e as decisões anteriores foram preservados.');
  const pending=ids.filter(id=>!proof.data.some((p:any)=>p.id===id));
  const prepared=!external&&pending.length?await readRpc(this.db.getClient(),'eva_intake_prepared_completions',{p_org:t.organizationId,p_ids:pending},8000).catch(()=>{throw new ServiceUnavailableException('Não foi possível confirmar o relatório do preenchimento. A leitura e o histórico foram preservados.');}):{data:[]};
  if(prepared.error||!Array.isArray(prepared.data)||prepared.data.length>pending.length||new Set(prepared.data.map((p:any)=>p?.id)).size!==prepared.data.length||prepared.data.some((p:any)=>!p||!pending.includes(p.id)||!validId(p.closingId)||!['READY_FOR_REVIEW','INCOMPLETE','REJECTED','APPROVED'].includes(p.stage)||typeof p.eligible!=='boolean'||typeof p.preparedAt!=='string'||!Number.isFinite(Date.parse(p.preparedAt))||!Array.isArray(p.missing)||p.missing.some((m:any)=>typeof m!=='string')||p.reason!==null&&p.reason!==undefined&&typeof p.reason!=='string'))throw new ServiceUnavailableException('Não foi possível confirmar o relatório do preenchimento. A leitura e o histórico foram preservados.');
  const completed=new Map([...proof.data,...prepared.data].map((p:any)=>[p.id,p]));
  const project=(r:any)=>{
   const p:any=completed.get(r.id);
   if(r.state==='REVIEW_REQUIRED'&&p?.stage==='INCOMPLETE')return {
    ...r,processingState:r.state,state:'AWAITING_SOURCES',percent:85,updatedAt:p.preparedAt,
    status:{...r.status,percent:85,prepared:true,canRetry:false},
    note:'Leitura e proposta preservadas. Confira as pendências da versão atual do fechamento.',
    completion:{closingId:p.closingId,stage:p.stage,missing:p.missing},
   };
   if(p&&!p.publicationId)return {...r,processingState:r.state,state:'PREPARATION_ARCHIVED',percent:p.eligible?100:85,updatedAt:p.preparedAt,status:{...r.status,percent:p.eligible?100:85,prepared:true},note:p.stage==='REJECTED'?'Preenchimento devolvido para correção: '+(p.reason||'Consulte o histórico da conferência.') :p.stage==='APPROVED'?'Fechamento aprovado. Confira a etapa de publicação.':p.eligible?'Preenchimento concluído. Disponível para conferência financeira.':'Leitura e proposta preservadas. Confira as informações complementares na aba de conferência.',completion:{closingId:p.closingId,stage:p.stage,missing:p.missing,reason:p.reason}};return p?{...r,processingState:r.state,state:'PUBLISHED',percent:100,updatedAt:p.publishedAt,status:{...r.status,percent:100,prepared:true},note:'Concluído pela versão aprovada e publicada. O processamento anterior permanece no histórico.',completion:{closingId:p.closingId,publicationId:p.publicationId}}:r;};
  const projected=(data.rows??[]).map(project);
  const closed=(row:any)=>row.state==='PREPARATION_ARCHIVED'||row.state==='PUBLISHED'&&completed.has(row.id);
  const archived=[...(data.completed??[]).map(project),...projected.filter(closed)];
  return administer(present({enabled:true,...data,revision:createHash('sha256').update(JSON.stringify([data.revision??null,proof.data,prepared.data])).digest('hex'),rows:projected.filter((r:any)=>selection.queueOnly!=='true'||!closed(r)),completed:[...new Map(archived.map((r:any)=>[r.id,r])).values()].sort((a:any,b:any)=>String(b.updatedAt??'').localeCompare(String(a.updatedAt??''))).slice(0,25)}));
 }
 async operations(t:TenantContext,q:Record<string,string>={}){
  if(Object.keys(q).some(k=>!['group','page'].includes(k))||q.group!==undefined&&!['ALL','TECHNICAL','HUMAN','SOURCES','PROCESSING','DONE'].includes(q.group)||q.page!==undefined&&!/^\d{1,4}$/.test(q.page))throw new BadRequestException('Filtro operacional inválido.');
  if(!this.enabled(t.organizationId))return {enabled:false};
  const r=await readRpc(this.db.getClient(),'eva_intake_operational_dashboard',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_group:q.group??'ALL',p_offset:Number(q.page??0)*25},8000);
  if(r.error?.code==='42501')throw new ForbiddenException('Painel restrito à equipe interna autorizada.');
  if(r.error)throw new ServiceUnavailableException('Não foi possível consultar o painel. O processamento foi preservado.');
  return {enabled:true,...r.data};
 }
 async readingRecovery(t:TenantContext,id:string,body:any){
  if(!this.enabled(t.organizationId)||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!body||Object.keys(body).join(',')!=='reading')throw new BadRequestException('Retomada da leitura inválida.');
  const inspect=body.reading===true,b=inspect?{}:body.reading;
  if(!inspect&&(!b||Object.keys(b).sort().join(',')!=='confirmed,expectedUpdatedAt,reason,requestId,sourceHash'||b.confirmed!==true||typeof b.reason!=='string'||b.reason.trim().length<20||b.reason.length>1000||typeof b.sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(b.sourceHash)||typeof b.expectedUpdatedAt!=='string'||!Number.isFinite(Date.parse(b.expectedUpdatedAt))||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(b.requestId??'')))throw new BadRequestException('Confira o original e confirme uma única nova tentativa de OCR.');
  const r=await this.db.getClient().rpc('eva_intake_reading_recovery',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_id:id,p_action:inspect?'inspect':'resume',p_body:b});
  if(r.error?.code==='42501')throw new ForbiddenException('A retomada exige acesso interno e licença de documentos vigente.');
  if(r.error)throw new ConflictException('A etapa de leitura mudou ou já foi retomada. Atualize o acompanhamento; não reenvie o arquivo.');
  if(r.data?.id!==id||inspect&&!r.data?.readingRecovery||!inspect&&!r.data?.replayed&&r.data?.state!=='RECOGNIZING')throw new ServiceUnavailableException('Confirmação da retomada indisponível. Confira o acompanhamento antes de repetir.');
  if(!inspect)wakeEvaWorkers();return r.data;
 }
 async reconcile(t:TenantContext,id:string,body:any){
  if(body&&Object.prototype.hasOwnProperty.call(body,'reading'))return this.readingRecovery(t,id,body);
  if(!this.enabled(t.organizationId)||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!body||Object.keys(body).length)throw new BadRequestException('Reconciliação inválida.');
  let result:any;
  try{result=await this.action(t,'reconcile_preparation',id,{reason:'Reconferência técnica do resultado preservado solicitada pela equipe interna autorizada.'},true);}
  catch(e){if(e instanceof HttpException)throw e;throw intakeReconciliationError({});}
  if(result?.id!==id||result?.state!=='AWAITING_SOURCES')throw intakeReconciliationError({});
  wakeEvaWorkers();
  return result;
 }
 async retry(t:TenantContext,id:string,body:any){
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!body||Object.keys(body).length)throw new BadRequestException('Retomada inválida.');
  return this.action(t,'retry',id,{});
 }
 private async identityAction(t:TenantContext,action:string,id:string|null,body:any){
  if(!this.enabled(t.organizationId))throw new ServiceUnavailableException('Recebimento automático indisponível.');
  const args={p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_action:action,p_id:id,p_body:body};
  const r=['list','justifications'].includes(action)?await readRpc(this.db.getClient(),'eva_intake_identity_action',args,8000):await this.db.getClient().rpc('eva_intake_identity_action',args);
  if(r.error?.code==='42501')throw new ForbiddenException('A decisão de identidade exige acesso interno autorizado.');
  if(r.error)throw new ConflictException('A conferência mudou ou não foi confirmada. Atualize o andamento antes de repetir.');return r.data;
 }
 async identityDecision(t:TenantContext,id:string,body:any){
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!body||Object.keys(body).filter(k=>k!=='continuation').sort().join(',')!=='decision,fingerprint,reason'||body.continuation!==undefined&&!['UC','ADDRESS'].includes(body.continuation)||!['CONTINUE','STOP'].includes(body.decision)||!/^[a-f0-9]{64}$/.test(body.fingerprint)||typeof body.reason!=='string'||body.reason.trim().length<20||body.reason.length>1000)throw new BadRequestException('Confirme a decisão e justifique com 20 a 1000 caracteres.');
  if(body.continuation==='ADDRESS'&&(!['admin_org','gestor','operacional'].includes(t.role)||body.decision!=='CONTINUE'))throw new ForbiddenException('A confirmação de endereço exige acesso interno autorizado aos documentos.');
  return this.identityAction(t,body.continuation==='ADDRESS'?'address':'decide',id,{decision:body.decision,fingerprint:body.fingerprint,reason:body.reason.trim()});
 }
 async identityJustifications(t:TenantContext,query:any){
  if(!query||Object.keys(query).join(',')!=='refs'||typeof query.refs!=='string')throw new BadRequestException('Referências inválidas.');
  const refs=query.refs.split(',');if(refs.length>100||refs.some((v:string)=>!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v)))throw new BadRequestException('Referências inválidas.');
  return this.identityAction(t,'justifications',null,{refs});
 }
 async restore(t:TenantContext,id:string,body:any){
  if(!this.enabled(t.organizationId)||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!body||Object.keys(body).join(',')!=='reason'||typeof body.reason!=='string'||body.reason.trim().length<30||body.reason.length>1000)throw new BadRequestException('Confirme a retomada e justifique com 30 a 1000 caracteres.');
  const r=await this.db.getClient().rpc('eva_intake_restore',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_id:id,p_body:{reason:body.reason.trim()}});
  if(r.error?.code==='42501')throw new ForbiddenException('Retomada restrita ao gestor ou administrador interno.');
  if(r.error)throw new ConflictException('Retomada não confirmada. Reconfira o envio antes de repetir.');return r.data;
 }
 async dismiss(t:TenantContext,id:string,body:any){
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!body||Object.keys(body).sort().join(',')!=='reason'||typeof body.reason!=='string'||body.reason.trim().length<15||body.reason.length>1000)throw new BadRequestException('Informe o motivo do envio incorreto, com 15 a 1000 caracteres.');
  return this.action(t,'dismiss',id,{reason:body.reason.trim()},true);
 }
 async resolve(t:TenantContext,id:string,body:any){
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!body||Object.keys(body).filter(k=>k!=='continueJustified').sort().join(',')!=='customerId,month,reason,unitId'||body.continueJustified!==undefined&&body.continueJustified!==true)throw new BadRequestException('Confira somente o vínculo solicitado.');
  if(!this.enabled(t.organizationId))throw new ServiceUnavailableException('Recebimento automático indisponível.');
  if(body.continueJustified===true){
   const {continueJustified,...binding}=body;
   if(typeof binding.reason!=='string'||binding.reason.trim().length<20)throw new BadRequestException('Justifique o vínculo com pelo menos 20 caracteres.');
   const result=await this.db.getClient().rpc('eva_intake_resolve_justified',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_id:id,p_body:binding});
   if(result.error?.code==='42501')throw new ForbiddenException('A continuação exige vínculo e permissões internos válidos.');
   if(result.error)throw new ConflictException('O vínculo mudou ou não foi confirmado. Atualize o andamento antes de repetir.');
   wakeEvaWorkers();return result.data;
  }
  const result=await this.action(t,'resolve',id,body);wakeEvaWorkers();return result;
 }
 async content(t:TenantContext,id:string){
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))throw new BadRequestException('Envio inválido.');
  const source=await this.action(t,'source',id,{}),path=intakePath(t.organizationId,id,source.mime);
  const result=await this.db.getClient().storage.from(DOCUMENT_BUCKET).download(path);
  if(result.error||!result.data||result.data.size!==source.size)throw new ServiceUnavailableException('Arquivo original indisponível.');
  const bytes=Buffer.from(await result.data.arrayBuffer());if(createHash('sha256').update(bytes).digest('hex')!==source.hash)throw new ConflictException('Integridade do original não confirmada.');
  const fresh=await this.action(t,'source',id,{});if(fresh.hash!==source.hash)throw new ConflictException('Fonte alterada.');
  return new StreamableFile(bytes,{type:source.mime,disposition:source.mime==='application/xml'?'attachment; filename="original.xml"':'inline',length:bytes.length});
 }
 async upload(t:TenantContext,input:any,file:DocumentFile){
  if(input?.customerId!==undefined&&(typeof input.customerId!=='string'||!input.customerId.trim()||input.customerId.length>100))throw new BadRequestException('Selecione uma empresa válida.');
  if(!input||Object.keys(input).some(k=>!['requestId','customerId','unitId','month','consent'].includes(k))||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.requestId??'')||input.month&&!/^20\d{2}-(0[1-9]|1[0-2])$/.test(input.month)||!['true','false',true,false].includes(input.consent))throw new BadRequestException('Confira o arquivo e a autorização de leitura.');
  const detected=await inspectInvoiceUpload(file),hash=createHash('sha256').update(file.buffer).digest('hex');
  if(t.role==='consulta'&&!t.accessMode)await assertPortalInvoiceUpload(file,detected.mime);
  const hints=Object.fromEntries(['unitId','month'].filter(k=>input[k]).map(k=>[k,input[k]]));
  const receipt=await this.action(t,'reserve',randomUUID(),{...(input.customerId?{customerId:input.customerId}:{}),requestId:input.requestId,hash,filename:detected.name,mime:detected.mime,size:file.buffer.length,consent:input.consent===true||input.consent==='true',hints});
  if(!receipt.stored){
   const storage=this.db.getClient().storage.from(DOCUMENT_BUCKET),path=intakePath(t.organizationId,receipt.id,detected.mime);
   const stored=await storage.upload(path,file.buffer,{contentType:detected.mime,upsert:false});
   if(stored.error){
    // A lost acknowledgement may have stored the original. Inspect that exact
    // immutable key; never overwrite it or remove a potentially referenced file.
    const prior=await storage.download(path);
    if(prior.error||!prior.data||prior.data.size!==file.buffer.length||createHash('sha256').update(Buffer.from(await prior.data.arrayBuffer())).digest('hex')!==hash)throw new ServiceUnavailableException('Arquivo em conferência. Atualize os envios antes de repetir.');
   }
   await this.action(t,'stored',receipt.id,{hash});
  }
  wakeEvaWorkers();return {id:receipt.id,replayed:receipt.replayed,state:receipt.state,message:'Arquivo recebido. A EVA reconhecerá o vínculo, a competência e as fontes disponíveis automaticamente.'};
 }
}
