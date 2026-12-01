import {BadRequestException,ConflictException,ForbiddenException,Injectable,InternalServerErrorException,NotFoundException,ServiceUnavailableException} from '@nestjs/common';


import {SupabaseService} from '../../services/supabase.service';


import {LicensesService} from '../licenses/services/licenses.service';


import {TenantContext} from '../../common/interfaces/tenant-context.interface';


import {object,text,uuid,validateTrading,cnpj} from './trading-validation';


import {bindProposalSupply} from './trading-supply';
import {compareTrading} from './trading-comparison';
import {assertQuotationReady,quotationExpired} from './trading-terms';


const beyondExpiry=(r:any)=>quotationExpired(r.data);
export const TRADING_SUPPLIERS_MANAGE='f1c2d3a4-7c53-4b05-8ed3-f32b88f32131';
export const TRADING_VIEW='60f9690a-145b-4dba-b23f-9f945baca296',TRADING_MANAGE='beb6ec90-8ba8-40ce-a156-aeef6cc75cce';


@Injectable()


export class TradingHubService {


 constructor(private db:SupabaseService,private licenses:LicensesService){}


 private client(){return this.db.getClient();}


 private fail(e:any){if(!e)return;if(e.code==='42501')throw new ForbiddenException('Trading Hub exige licença e permissão na organização.');if(e.code==='P3151'||e.code==='23505')throw new ConflictException('Registro alterado ou duplicado. Atualize antes de salvar.');if(['22023','23514'].includes(e.code))throw new BadRequestException('Revise os campos e o estado do registro.');throw new InternalServerErrorException('Não foi possível concluir a operação Trading.');}


 async allowed(t:TenantContext,write=false,supplier=false){if(!t?.organizationId||!t.userId||(!['admin_org','gestor','operacional'].includes(t.role)&&t.accessMode!=='platform_operation')||!(t.permissions?.includes(write?TRADING_MANAGE:TRADING_VIEW)||write&&supplier&&t.permissions?.includes(TRADING_SUPPLIERS_MANAGE)&&t.permissions?.includes(TRADING_VIEW)))throw new ForbiddenException('Acesso exclusivo ao backoffice autorizado.');await this.licenses.requireEntitlement(t.organizationId,'trading_hub');}


 async list(t:TenantContext){await this.allowed(t);const r=await this.client().from('trading_records').select('*').eq('organization_id',t.organizationId).order('created_at',{ascending:false}).limit(1001);this.fail(r.error);if(!r.data||r.data.length>1000)throw new BadRequestException('Consulta extensa; solicite exportação por período.');return {supportsSupplyV3:true,rows:r.data,canManage:t.permissions.includes(TRADING_MANAGE),canManageSuppliers:t.permissions.includes(TRADING_MANAGE)||t.permissions.includes(TRADING_SUPPLIERS_MANAGE),canApprove:['admin_org','gestor'].includes(t.role)||t.accessMode==='platform_operation',comparisons:r.data.filter((v:any)=>v.kind==='opportunity').map((o:any)=>({opportunityId:o.id,rows:compareTrading(o,r.data.filter((p:any)=>p.kind==='proposal'&&p.parent_id===o.id)),historicalRows:compareTrading(o,r.data.filter((p:any)=>p.kind==='proposal'&&p.parent_id===o.id),'HISTORY')}))};}


 async documents(t:TenantContext){await this.allowed(t);const r=await this.client().from('documents').select('id,original_filename,customer_id,consumer_unit_id').eq('organization_id',t.organizationId).eq('file_verified',true).order('created_at',{ascending:false}).limit(1001);this.fail(r.error);if(r.data.length>1000)throw new BadRequestException('Muitos documentos; solicite a consulta por unidade.');return r.data;}
 async one(id:string,t:TenantContext){uuid(id);const r=await this.client().from('trading_records').select('*').eq('organization_id',t.organizationId).eq('id',id).maybeSingle();this.fail(r.error);if(!r.data)throw new NotFoundException('Registro indisponível na organização.');return r.data;}


 async history(id:string,t:TenantContext){await this.allowed(t);await this.one(id,t);const r=await this.client().from('trading_history').select('*').eq('organization_id',t.organizationId).eq('record_id',id).order('revision',{ascending:false});this.fail(r.error);return r.data;}
 async attachments(id:string,t:TenantContext){
  await this.allowed(t);const proposal=await this.one(id,t);if(proposal.kind!=='proposal')throw new BadRequestException('Selecione uma proposta recebida.');
  const ids=proposal.data.documents??[];if(!Array.isArray(ids)||ids.length>10)throw new BadRequestException('Lista de anexos inválida.');if(!ids.length)return [];
  const fileIds=ids.filter((id:string)=>/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id));const files=fileIds.length?await this.client().from('trading_files').select('id,filename').eq('organization_id',t.organizationId).in('id',fileIds):{data:[],error:null};this.fail(files.error);
  const found=new Map<string,string>((files.data??[]).map((f:any)=>[f.id,f.filename]));const missing=ids.filter((id:string)=>!found.has(id));
  if(missing.length){const docs=await this.client().from('documents').select('id,original_filename').eq('organization_id',t.organizationId).eq('file_verified',true).in('id',missing);this.fail(docs.error);for(const d of docs.data??[])found.set(d.id,d.original_filename);}
  return ids.filter((id:string)=>found.has(id)).map((id:string)=>({id,name:found.get(id)}));
 }


 async save(kind:string,id:string|null,input:unknown,t:TenantContext){await this.allowed(t,true,kind==='supplier');if(id)uuid(id);const b=object(input);if(Object.keys(b).some(k=>!['revision','parentId','data','reason'].includes(k))||!Number.isInteger(b.revision)||b.revision<(id?1:0))throw new BadRequestException('Revisão ou campos inválidos.');const d=validateTrading(kind,b.data);const parent=kind==='proposal'?uuid(b.parentId):null;const opportunity=parent?await this.one(parent,t):null;if(opportunity&&(opportunity.kind!=='opportunity'||!['DRAFT','OPEN','ANALYSIS'].includes(opportunity.status)||opportunity.data.energyType!==d.energyType))throw new BadRequestException('Proposta fora da cotação ou modalidade.');


  if(kind==='proposal'&&opportunity&&quotationExpired(opportunity.data))throw new BadRequestException('Cotação expirada; crie uma nova rodada.');
  if(kind==='proposal'&&opportunity)bindProposalSupply(d,opportunity.data);
  if(kind==='proposal'){const s=await this.one(d.supplierId,t);if(s.kind!=='supplier'||s.status!=='ACTIVE')throw new BadRequestException('Selecione fornecedor ativo desta organização.');}


  if(kind==='opportunity'){
   if(d.supplyVersion===3){
    const u=await this.client().from('consumer_units').select('id,name,status').eq('organization_id',t.organizationId).eq('customer_id',d.customerId).in('id',d.unitIds);this.fail(u.error);
    if(!u.data||u.data.length!==d.unitIds.length||u.data.some((r:any)=>r.status!=='ACTIVE'))throw new ForbiddenException('Selecione unidades ativas deste cliente e organização.');
    if(d.discloseUnitCnpj&&d.unitCnpjs.some((r:any)=>!cnpj(r.cnpj)))throw new BadRequestException('Confira os CNPJs das unidades e seus dígitos verificadores.');
    d.unitSnapshots=d.unitIds.map((id:string)=>({id,name:u.data.find((r:any)=>r.id===id).name,...(d.discloseUnitCnpj?{cnpj:d.unitCnpjs.find((r:any)=>r.unitId===id).cnpj}:{})}));
   }else{const u=await this.client().from('consumer_units').select('id').eq('organization_id',t.organizationId).eq('customer_id',d.customerId).eq('id',d.unitId).maybeSingle();this.fail(u.error);if(!u.data)throw new ForbiddenException('Unidade fora do escopo.');}
  }


  for(const doc of d.documents??[]){const r=await this.client().from('documents').select('id,file_verified,customer_id,consumer_unit_id').eq('organization_id',t.organizationId).eq('id',doc).maybeSingle();this.fail(r.error);if(!r.data?.file_verified)throw new BadRequestException('Anexo deve ser documento verificado desta organização.');if((kind==='opportunity'||opportunity)&&(r.data.customer_id!==(opportunity?.data.customerId??d.customerId)||!((opportunity?.data.unitIds??d.unitIds??[opportunity?.data.unitId??d.unitId]).includes(r.data.consumer_unit_id))))throw new BadRequestException('Anexo fora do cliente e unidade.');}


  const r=await this.client().rpc('save_trading_record',{p_org:t.organizationId,p_actor:t.userId,p_kind:kind,p_id:id,p_revision:b.revision,p_parent:parent,p_data:d,p_reason:text(b.reason,3,500)});this.fail(r.error);return r.data;


 }


 async legacyWorkflowGuard(id:string,t:TenantContext){uuid(id);const r=await this.client().from('trading_approval_workflows').select('id').eq('organization_id',t.organizationId).eq('proposal_id',id).maybeSingle();if(r.error)throw new ServiceUnavailableException('Workflow unavailable.');if(r.data)throw new ConflictException('Use o acompanhamento de aprovacao desta proposta.');}
 async contract(id:string,input:unknown,t:TenantContext){await this.allowed(t,true);await this.legacyWorkflowGuard(id,t);const b=object(input);uuid(id);if(!Number.isInteger(b.revision)||Object.keys(b).some(k=>!['revision','documentId','reference','reason'].includes(k)))throw new BadRequestException('Campos ou revisão inválidos.');const r=await this.client().rpc('contract_trading_proposal',{p_org:t.organizationId,p_actor:t.userId,p_id:id,p_revision:b.revision,p_document:text(b.documentId,1,200),p_reference:text(b.reference,3,200),p_reason:text(b.reason,3,500)});this.fail(r.error);return r.data;}
 async transition(id:string,input:unknown,t:TenantContext){await this.allowed(t);uuid(id);await this.legacyWorkflowGuard(id,t);const record=await this.one(id,t);await this.allowed(t,true,record.kind==='supplier');if(record.kind==='opportunity'&&beyondExpiry(record))throw new BadRequestException('Cotação expirada; crie uma nova rodada.');if(record.kind==='opportunity'&&object(input).status==='OPEN'&&(process.env.TRADING_QUOTATION_TERMS_REQUIRED==='true'||record.data.commercialTermsVersion===2))assertQuotationReady(record.data);if(record.kind==='proposal'){const opportunity=await this.one(record.parent_id,t);if(quotationExpired(opportunity.data))throw new BadRequestException('Cotação expirada; crie uma nova rodada.');}const b=object(input);if(Object.keys(b).some(k=>!['status','revision','reason'].includes(k))||!Number.isInteger(b.revision)||b.revision<1)throw new BadRequestException('Revisão inválida.');if(b.status==='MANAGER_APPROVED'&&!(['admin_org','gestor'].includes(t.role)||t.accessMode==='platform_operation'))throw new ForbiddenException('Aprovação exige gestor ou administrador.');const r=await this.client().rpc('transition_trading_record',{p_org:t.organizationId,p_actor:t.userId,p_id:id,p_revision:b.revision,p_status:text(b.status,1,30),p_reason:text(b.reason,3,500)});this.fail(r.error);return r.data;}


}


