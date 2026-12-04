import {PortalPreparedService} from '../portal-prepared/portal-prepared.service';
import {preparedQuery} from '../portal-prepared/portal-prepared.model';
import {portalPreparationContext} from '../../common/services/portal-preparation-context';
import {unitMarketReference} from './unit-market-reference';
import {resolvePortalUnits,selectedPortalUnits} from '../../common/services/portal-selected-units';
import {normalizePublishedDetail} from '../portal-insights/portal-legacy-detail';
import {Optional,BadRequestException,ConflictException,ForbiddenException,Injectable,InternalServerErrorException,ServiceUnavailableException} from '@nestjs/common';
import {SupabaseService} from '../../services/supabase.service';
import {LicensesService} from '../licenses/services/licenses.service';
import {TenantContext} from '../../common/interfaces/tenant-context.interface';
import {validateWriteDto} from '../../common/validation/validate-write-dto';
import {EnergyPriceQueryDto,EnergyPricePublishDto} from './energy-price.dto';
import {preparedEnergyPriceFacts,renderPreparedEnergyPrices} from './energy-price-dashboard';
import {baselineFromStudy} from './energy-price-score';
import {clientPublishedInsight} from '../portal-insights/portal-insights.model';
@Injectable()
export class EnergyPriceService{
 constructor(private readonly db:SupabaseService,private readonly licenses:LicensesService,@Optional() private prepared?:PortalPreparedService){prepared?.register('prices',(t,q)=>this.readLive(q,t,true));}
 private async scope(t:TenantContext,portal:boolean){if(!t.organizationId||!t.userId||!t.roleId||(t.scope as string)==='global'||portal&&(t.role!=='consulta'||t.accessMode))throw new ForbiddenException('Selecione o contexto autorizado.');await this.licenses.requireEntitlement(t.organizationId,'free_market_management');}
 private fail(e:any){if(!e)return;if(e.code==='42501')throw new ForbiddenException('Acesso ao indicador não autorizado.');if(e.code==='40001')throw new ConflictException('A fonte foi alterada. Atualize o estudo.');throw new InternalServerErrorException('Indicador indisponível; nenhum valor foi presumido.');}
 async read(input:unknown,t:TenantContext,portal=false){
  if(!portal||!this.prepared?.enabled())return this.readLive(input,t,portal);
  await this.scope(t,true);
  const q=preparedQuery('prices',{...(input as Record<string,unknown>)}),scope=t.portalCustomerScope;
  if(scope&&(q.unitId||q.unitIds)){
   const unitIds=new Set(selectedPortalUnits(q.unitIds,scope.units.map(unit=>unit.id),q.unitId)!);
   const annual={year:q.year};
   try{
    const snapshot=await this.prepared.serve(t,'prices',annual,()=>this.readLive(annual,t,true)) as Awaited<ReturnType<EnergyPriceService['readLive']>>;
    if(snapshot.organizationId!==t.organizationId||snapshot.customerId!==scope.customerId||snapshot.year!==Number(q.year))throw new ForbiddenException('Escopo de preços divergente.');
    const facts=snapshot.preparedPriceFacts;
    if(facts){
     const selected=<T extends {unitId:string}>(rows:T[])=>rows.filter(row=>unitIds.has(row.unitId));
     const result=renderPreparedEnergyPrices(t.organizationId,snapshot.year,{
      ...facts,units:facts.units.filter(unit=>unitIds.has(unit.id)),baselines:selected(facts.baselines),prices:selected(facts.prices),
      evaDetails:selected(facts.evaDetails),submarkets:selected(facts.submarkets),unitMarketReferences:selected(facts.unitMarketReferences),
     },true);
     const {preparedPriceFacts,...view}=snapshot;
     return {...view,...result};
    }
   }catch(error){
    if(!(error instanceof ServiceUnavailableException))throw error;
    const detail=error.getResponse();if(typeof detail!=='object'||(detail as {code?:string}).code!=='PORTAL_VIEW_PREPARING')throw error;
   }
  }
  const {preparedPriceFacts,...view}=await this.prepared.serve(t,'prices',q,()=>this.readLive(input,t,true));
  return view;
 }
 private async readLive(input:unknown,t:TenantContext,portal=false){await this.scope(t,portal);const d=await validateWriteDto(EnergyPriceQueryDto,input as EnergyPriceQueryDto);if(portal&&d.customerId)throw new BadRequestException('O cliente é resolvido pelo vínculo de acesso.');
 if(d.unitIds&&(!portal||d.unitId))throw new BadRequestException('Recorte múltiplo exclusivo do Portal, sem filtro unitário simultâneo.');
 const selection=await resolvePortalUnits(this.db.getClient(),t,d.unitIds);
 const r=await this.db.getClient().rpc(process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED==='true'?'energy_price_read_workspace':'energy_price_read',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_portal:portal,p_year:Number(d.year),p_customer:d.customerId??null,p_unit:d.unitId??null});this.fail(r.error);
 if(r.data?.customerId){const modern=await this.db.getClient().rpc(process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED==='true'?'read_portal_financial_components_v2':'read_eva_published_components',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_portal:portal,p_from:d.year+'-01',p_to:d.year+'-12',p_customer:r.data.customerId});this.fail(modern.error);if(!Array.isArray(modern.data)||modern.data.some((x:any)=>x.customerId!==r.data.customerId||!r.data.units.some((u:any)=>u.id===x.unitId)))throw new ConflictException('Escopo das fontes de preço divergente.');r.data.workspaceV2=process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED==='true';r.data.evaDetails=modern.data.map((r:any)=>clientPublishedInsight(normalizePublishedDetail(r,t.organizationId),process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED==='true'));}
 if(selection){for(const key of ['units','studies','baselines','financial','evaDetails','submarkets'])if(Array.isArray(r.data?.[key]))r.data[key]=r.data[key].filter((x:any)=>selection.includes(key==='units'?x.id:x.unitId));}
 if(r.data?.customerId&&r.data.units?.length){
  const ids=r.data.units.map((u:any)=>u.id);if(ids.length>500)throw new ConflictException('Recorte de unidades muito amplo.');
  const [locations,supply]=await Promise.all([
   this.db.getClient().from('consumer_units').select('id,organization_id,customer_id,state').eq('organization_id',t.organizationId).eq('customer_id',r.data.customerId).in('id',ids),
   this.db.getClient().from('energy_contracts').select('organization_id,customer_id,consumer_unit_id,submarket').eq('organization_id',t.organizationId).eq('customer_id',r.data.customerId).eq('contract_type','ENERGY_PURCHASE').eq('status','ACTIVE').in('consumer_unit_id',ids)]);
  this.fail(locations.error);this.fail(supply.error);
  if(!Array.isArray(locations.data)||!Array.isArray(supply.data)||locations.data.length!==ids.length||locations.data.some((u:any)=>u.organization_id!==t.organizationId||u.customer_id!==r.data.customerId||!ids.includes(u.id))||supply.data.some((c:any)=>c.organization_id!==t.organizationId||c.customer_id!==r.data.customerId||!ids.includes(c.consumer_unit_id)))throw new ConflictException('Referência cadastral fora do recorte autorizado.');
  r.data.unitMarketReferences=locations.data.map((u:any)=>({unitId:u.id,...unitMarketReference(u.state,supply.data.filter((c:any)=>c.consumer_unit_id===u.id&&c.submarket).map((c:any)=>c.submarket))}));
 }
 try{
  const facts=preparedEnergyPriceFacts(t.organizationId,r.data,portal);
  const view=renderPreparedEnergyPrices(t.organizationId,Number(d.year),facts,portal);
  return {...view,...(portal&&!d.unitId&&!d.unitIds&&portalPreparationContext.getStore()?{preparedPriceFacts:facts}:{})};
 }catch{throw new ConflictException('Fontes ou escopo do indicador exigem conferência.');}
 }
 async publish(input:unknown,t:TenantContext){await this.scope(t,false);const d=await validateWriteDto(EnergyPricePublishDto,input as EnergyPricePublishDto);
 // Gateway read resolves relationship and live authorization before loading any study.
 // A study cannot be selected through a global admission-less read. Resolve the admission in an org-bounded lookup and require the existing read gateway.
 const lookup=await this.db.getClient().from('acl_economic_studies').select('admission_id').eq('organization_id',t.organizationId).eq('id',d.studyId).maybeSingle();this.fail(lookup.error);if(!lookup.data)throw new ForbiddenException('Estudo indisponível.');
 const r=await this.db.getClient().rpc('acl_economic_study_read',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_id:lookup.data.admission_id,p_after:null});this.fail(r.error);
 const study=(Array.isArray(r.data)?r.data:[]).find((s:any)=>s.id===d.studyId);if(!study||study.hash!==d.hash||!study.financialReview)throw new ConflictException('Estudo exige revisão independente antes de publicar.');
 let baseline:any;try{baseline=baselineFromStudy(study.body.result);}catch{throw new ConflictException('Referência de preço não conciliada.');}if(baseline.state!=='AVAILABLE')throw new ConflictException(baseline.reason);
 const saved=await this.db.getClient().rpc('energy_price_publish',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_study:d.studyId,p_hash:d.hash,p_request:d.requestId,p_payload:baseline});this.fail(saved.error);return saved.data;
 }
}
