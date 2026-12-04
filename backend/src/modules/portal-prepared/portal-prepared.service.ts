import {portalPreparationContext as preparation} from '../../common/services/portal-preparation-context';
import {ForbiddenException,Injectable,ServiceUnavailableException} from '@nestjs/common';
import {SupabaseService} from '../../services/supabase.service';
import {TenantContext} from '../../common/interfaces/tenant-context.interface';
import {portalRequestScope,validatePortalContext} from '../../common/services/portal-customer-context';
import {PREPARED_FORMAT,PreparedKind,preparedPayload,preparedQuery} from './portal-prepared.model';
type Builder=(t:TenantContext,q:Record<string,string>)=>Promise<any>;

@Injectable()
export class PortalPreparedService{
 private lastSeed=0;
 private builders=new Map<PreparedKind,Builder>();
 constructor(private db:SupabaseService){}
 enabled(){return process.env.PORTAL_PREPARED_VIEWS_ENABLED==='true';}
 register(kind:PreparedKind,builder:Builder){// The financial provider is shared by OCR and Contracts modules.
  if(this.builders.has(kind))return;this.builders.set(kind,builder);}
 async serve(t:TenantContext,kind:PreparedKind,input:any,live:()=>Promise<any>){
  if(!this.enabled()||preparation.getStore())return live();
  if(t.role!=='consulta'||t.accessMode||!t.organizationId||!t.userId||!t.roleId)throw new ForbiddenException('Use o vínculo atual do Portal.');
  if(kind==='usage'&&process.env.PORTAL_CLIENT_WORKSPACE_ENABLED!=='true'||kind==='planning'&&process.env.ENERGY_FORECAST_ENABLED!=='true')throw new ForbiddenException('Módulo indisponível.');
  const query=preparedQuery(kind,input),r=await this.db.getClient().rpc('portal_prepared_view',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_kind:kind,p_query:query});
  if(r.error?.code==='42501')throw new ForbiddenException('Vínculo, permissão, licença ou unidade indisponível.');
  if(r.error||r.data?.state!=='READY'||r.data.format!==PREPARED_FORMAT||!r.data.payload)throw new ServiceUnavailableException({code:'PORTAL_VIEW_PREPARING',message:'Os resultados publicados estão sendo preparados. A atualização aparecerá automaticamente, sem reenviar documentos.'});
  return {...r.data.payload,preparedView:{revision:r.data.revision,preparedAt:r.data.preparedAt,format:r.data.format}};
 }
 async runOnce(){
  if(!this.enabled())return false;
  const db=this.db.getClient(),claim=await db.rpc('portal_prepared_claim',{});
  if(claim.error)throw Error('PORTAL_PREPARED_CLAIM_FAILED');
  if(!claim.data){if(Date.now()-this.lastSeed>30000){this.lastSeed=Date.now();const seed=await db.rpc('portal_prepared_seed',{p_kinds:['financial','composition','prices',...(process.env.PORTAL_CLIENT_WORKSPACE_ENABLED==='true'?['usage']:[]),...(process.env.ENERGY_FORECAST_ENABLED==='true'?['planning']:[])]});if(seed.error)throw Error('PORTAL_PREPARED_SEED_FAILED');return !!seed.data;}return false;}
  const job=claim.data;
  try{
   const builder=this.builders.get(job.kind);if(!builder)throw Error('PORTAL_PREPARED_BUILDER_UNAVAILABLE');
   const scope=validatePortalContext(job.scope,job.organizationId,job.userId,job.roleId);
   if(!scope||scope.customerId!==job.customerId)throw Error('PORTAL_PREPARED_SCOPE_INVALID');
   const tenant:TenantContext={organizationId:job.organizationId,userId:job.userId,roleId:job.roleId,role:'consulta',email:'',permissions:job.permissions,scope:'organization',...(job.scoped?{portalCustomerScope:scope}:{})};
   const build=()=>preparation.run(true,()=>builder(tenant,preparedQuery(job.kind,job.query)));
   const result=await(job.scoped?portalRequestScope.run(scope,build):build());
   const finished=await db.rpc('portal_prepared_finish',{p_key:job.key,p_lease:job.lease,p_generation:job.generation,p_payload:preparedPayload(job.kind,result),p_failed:false});
   if(finished.error)throw Error('PORTAL_PREPARED_FINISH_UNCONFIRMED');
  }catch{
   // Never replay an uncertain finish. Release only the same durable lease.
   await db.rpc('portal_prepared_finish',{p_key:job.key,p_lease:job.lease,p_generation:job.generation,p_payload:null,p_failed:true});
  }
  return true;
 }
}
