import {BackofficePreparedFinanceService} from '../../portal-prepared/backoffice-prepared-finance.service';
import {backofficeFinanceComposition} from './backoffice-finance-composition';
import {financialDetail} from '../../portal-insights/portal-financial-detail';
import {economicReference,publishedBreakeven} from './published-breakeven';
import {PortalPreparedService} from '../../portal-prepared/portal-prepared.service';
import {preparedQuery} from '../../portal-prepared/portal-prepared.model';
import {portalPreparationContext} from '../../../common/services/portal-preparation-context';
import {aggregate,cents} from './published-financial-summary';
import {consolidatePublishedComposition} from '../../portal-insights/portal-composition-summary';
import {normalizePublishedDetail} from '../../portal-insights/portal-legacy-detail';
import {clientPublishedInsight} from '../../portal-insights/portal-insights.model';
import {resolvePortalUnits,selectedPortalUnits} from '../../../common/services/portal-selected-units';
import {evaPublication,latestPublications,publicFinancialCharts} from './eva-approved-publications';
import {financialAnalytics,compareFinancialAnalytics} from './financial-analytics';
import {Optional,Injectable,BadRequestException,ConflictException,ForbiddenException,InternalServerErrorException,NotFoundException,ServiceUnavailableException,UnauthorizedException} from '@nestjs/common';
import {SupabaseService} from '../../../services/supabase.service';
import {LicensesService} from '../../licenses/services/licenses.service';
import {TenantContext} from '../../../common/interfaces/tenant-context.interface';
import {PERMISSIONS as P} from '../../../common/constants/permissions';
import {validateWriteDto} from '../../../common/validation/validate-write-dto';
import {PreparationQueryDto} from '../dto/preparation.dto';
import {PrepareFinancialSettlementDto,FinancialSettlementTransitionDto,PublishedFinancialQueryDto,PortalFinancialQueryDto,FinancialAnalyticsQueryDto} from '../dto/financial-settlements.dto';
import {publishedFinancialSummary} from './published-financial-summary';
import {portalPublicationUnits} from './portal-publication-units';
import {assertCurrentPortalScope} from '../../../common/services/portal-customer-context';
import {CalculationPreparationService} from './preparation.service';
import {frozenPreparationClient} from './frozen-preparation-client';
import {customerFinancialPreview} from './customer-financial-preview';
import {adjustedContracts} from './fee-adjustment';
import {reviewDigest} from './review-snapshots.service';
import {feeCents,feeMoney} from './management-fee';
type PreparedFinancialUnit={id:string;name:string;acr:string;aclBeforeFees:string;totalFees:string;aclAfterFees:string;savingsAfterFees:string};
type PortalFinancialCoverage={expectedUnits:number;months:{month:string;coveredUnits:number;expectedUnits:number}[]};
const portalFinancialDisclosure='Somente a última versão publicada de cada mês do seu cliente. Meses sem publicação não representam custo zero. Publicações com ressalvas exigem consulta à equipe de gestão sobre as condições desta versão.';
const portalFinancialSelectionDisclosure=' Recorte das unidades selecionadas; somas incluem apenas parcelas publicadas. Confira a cobertura por mês.';
@Injectable()
export class FinancialSettlementsService {
 constructor(private db:SupabaseService,private licenses:LicensesService,@Optional() private prepared?:PortalPreparedService,
  @Optional() private backofficePrepared?:BackofficePreparedFinanceService) {
  prepared?.register('financial',(t,q)=>this.portalFinancialLive(q as any,t));
  backofficePrepared?.register(async(t,year,filters)=>{
   if(filters)return this.liveReports(filters,t);
   const from=year+'-01';
   const throughDecember=await this.liveReports({from,to:year+'-12'},t);
   const period=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(new Date());
   const month=period.find(part=>part.type==='month')?.value;
   const currentYear=Number(period.find(part=>part.type==='year')?.value);
   if(year!==currentYear||!month||month==='12')return throughDecember;
   return {...throughDecember,yearToDate:await this.liveReports({from,to:year+'-'+month},t)};
  });
 }
 private client(){return this.db.getClient();}
 private fail(error:any){
  if(!error)return;
  if(error.code==='P8403')throw new ConflictException('As fontes mudaram. Prepare uma nova versão e confira novamente antes de aprovar ou publicar.');
  if(['P8402','23505'].includes(error.code))throw new ConflictException('A versão ou a solicitação mudou. Atualize o histórico antes de continuar.');
  if(error.code==='P8404')throw new NotFoundException('Apuração não encontrada nesta organização.');
  if(['P8401','23514','23502'].includes(error.code))throw new BadRequestException('Confira escopo, fontes, justificativa e aceite explícito das ressalvas.');
  throw new InternalServerErrorException('Não foi possível consultar ou registrar o fechamento financeiro.');
 }
 private async allowed(t:TenantContext,permission:string){
  if(!t.organizationId||!t.userId)throw new UnauthorizedException('Contexto organizacional ausente.');
  if(!t.permissions?.includes(permission)||!t.permissions.includes(P.ORGANIZATION_CONTRACTS_VIEW))throw new ForbiddenException('Permissão insuficiente para esta operação financeira.');
  await this.licenses.requireEntitlement(t.organizationId,'free_market_management');
 }
 canManage(t:TenantContext){return (['admin_org','gestor'].includes(t.role)||t.accessMode==='platform_operation')&&t.permissions.includes(P.ORGANIZATION_CONTRACTS_UPDATE);}
 private async unit(id:string,t:TenantContext){
  const u=await this.client().from('consumer_units').select('id,organization_id,customer_id').eq('id',id).eq('organization_id',t.organizationId).maybeSingle();this.fail(u.error);
  if(!u.data)throw new NotFoundException('Unidade não encontrada nesta organização.');
  await this.customer(u.data.customer_id,t);return u.data;
 }
 private async customer(id:string,t:TenantContext){
  const c=await this.client().from('customers').select('id').eq('id',id).eq('organization_id',t.organizationId).is('deleted_at',null).maybeSingle();this.fail(c.error);
  if(!c.data)throw new NotFoundException('Cliente indisponível nesta organização.');
 }
 private summary(row:any){const utc=(value:any)=>typeof value==='string'&&!/(Z|[+-][0-9]{2}:[0-9]{2})$/.test(value)?value+'Z':value;return {id:row.financial_group_id,consumerUnitId:row.consumer_unit_id,customerId:row.customer_id,month:String(row.month).slice(0,7),version:row.version_number,status:row.status,payloadHash:row.financial_hash,reservations:row.financial_reservations,note:row.preparation_note,approvalNote:row.approval_note,publicationNote:row.publication_note,createdBy:row.created_by,createdAt:utc(row.created_at),approvedBy:row.approved_by,approvedAt:utc(row.approved_at),publishedBy:row.published_by,publishedAt:utc(row.published_at)};}
 async list(input:PreparationQueryDto,t:TenantContext){
  await this.allowed(t,P.ORGANIZATION_CONTRACTS_VIEW);const d=await validateWriteDto(PreparationQueryDto,input);await this.unit(d.consumerUnitId,t);
  const r=await this.client().from('monthly_energy_settlements').select('financial_group_id,consumer_unit_id,customer_id,month,version_number,status,financial_hash,financial_reservations,preparation_note,approval_note,publication_note,created_by,created_at,approved_by,approved_at,published_by,published_at').eq('organization_id',t.organizationId).eq('consumer_unit_id',d.consumerUnitId).eq('month',d.month+'-01').eq('financial_format','financial-settlement-1.0').order('version_number',{ascending:false}).limit(101);this.fail(r.error);
  if(!Array.isArray(r.data)||r.data.length>100)throw new InternalServerErrorException('Histórico extenso; nenhum histórico parcial foi emitido.');
  return {rows:r.data.map((row:any)=>this.summary(row)),canManage:this.canManage(t)};
 }
 private async load(groupId:string,t:TenantContext){
  const r=await this.client().from('monthly_energy_settlements').select('financial_group_id,consumer_unit_id,customer_id,month,version_number,status,validation_status,financial_hash,financial_reservations,preparation_note,approval_note,publication_note,created_by,created_at,approved_by,approved_at,published_by,published_at').eq('organization_id',t.organizationId).eq('financial_group_id',groupId).eq('financial_format','financial-settlement-1.0').order('consumer_unit_id').limit(501);this.fail(r.error);
  if(!Array.isArray(r.data)||!r.data.length)throw new NotFoundException('Apuração não encontrada nesta organização.');
  if(r.data.length>500)throw new InternalServerErrorException('Grupo financeiro extenso.');
  const first=r.data[0];await this.customer(first.customer_id,t);
  // Fetch the signed customer payload once; metadata still checks every unit.
  let payload=first.financial_payload;
  if(!payload){const body=await this.client().from('monthly_energy_settlements').select('financial_payload').eq('organization_id',t.organizationId).eq('financial_group_id',groupId).eq('consumer_unit_id',first.consumer_unit_id).eq('financial_hash',first.financial_hash).eq('status',first.status).maybeSingle();this.fail(body.error);payload=body.data?.financial_payload;}
  if(!payload||payload.formatVersion!=='financial-settlement-1.0'||payload.sources?.organizationId!==t.organizationId||payload.sources?.customerId!==first.customer_id||payload.sources?.month!==String(first.month).slice(0,7)||reviewDigest(payload)!==first.financial_hash||payload.financial?.status!=='AVAILABLE'||!Array.isArray(payload.financial.units)||payload.financial.units.length!==r.data.length||r.data.some((row:any)=>row.financial_hash!==first.financial_hash||row.status!==first.status||row.customer_id!==first.customer_id||row.version_number!==first.version_number||!payload.financial.units.some((unit:any)=>unit.id===row.consumer_unit_id)))throw new InternalServerErrorException('A integridade da versão financeira não pôde ser confirmada.');
  return {rows:r.data,payload,first};
 }
 async one(groupId:string,t:TenantContext){
  await this.allowed(t,P.ORGANIZATION_CONTRACTS_VIEW);const {rows,payload,first}=await this.load(groupId,t);
  return {...this.summary(first),unitIds:rows.map((row:any)=>row.consumer_unit_id),financial:payload.financial,preparations:payload.preparations,preparedBy:payload.preparedBy,captureConsistency:'SINGLE_DATABASE_STATEMENT',canManage:this.canManage(t)};
 }
 async published(input:PublishedFinancialQueryDto,t:TenantContext,includeTariffBasis=false){
  await this.allowed(t,P.ORGANIZATION_CONTRACTS_VIEW);
  if(!['admin_org','gestor','operacional'].includes(t.role)&&t.accessMode!=='platform_operation')throw new ForbiddenException('O painel financeiro exige acesso de Backoffice.');
  const d=await validateWriteDto(PublishedFinancialQueryDto,input);
  return this.publishedRead(d,t,false,true,null,includeTariffBasis);
 }
 private evaEnabled(portal=false){return process.env.EVA_APPROVED_PUBLICATIONS_ENABLED==='true'&&(!portal||process.env.EVA_APPROVED_PORTAL_ENABLED==='true');}
 private async evaPublications(d:PublishedFinancialQueryDto,t:TenantContext,portal=false){
  if(!this.evaEnabled(portal))return [];
  const r=await this.client().rpc('read_eva_closing_publications',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_portal:portal,p_from:d.from,p_to:d.to,p_customer:d.customerId??null});
  if(r.error?.code==='42501')throw new ForbiddenException('Acesso à publicação indisponível.');this.fail(r.error);
  if(!Array.isArray(r.data)||r.data.length>=20000)throw new InternalServerErrorException('Publicações EVA indisponíveis.');
  if(r.data.some((row:any)=>!['PUBLISHED','WITHDRAWN'].includes(row.state)))throw new InternalServerErrorException('Estado de publicação inválido.');
  return r.data.map((row:any)=>evaPublication(row,t.organizationId,d));
 }
 private async breakevenComponents(d:PublishedFinancialQueryDto,t:TenantContext,publications:any[],portal=false){
  if(!publications.some(p=>p.meta.origin==='EVA_APPROVED'))return [];
  const {data,error}=await this.client().rpc('read_eva_published_components',{
   p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',
   p_portal:portal,p_from:d.from,p_to:d.to,p_customer:d.customerId??null,
  });
  if(error?.code==='42501')throw new ForbiddenException('Acesso aos componentes publicados indisponível.');
  if(error||!Array.isArray(data))return [];
  return data;
 }
 private async portalLegacyIndex(d:PublishedFinancialQueryDto,t:TenantContext){
  let query=this.client().from('monthly_energy_settlements').select('financial_group_id,customer_id,month,version_number,status,validation_status,financial_hash')
   .eq('organization_id',t.organizationId).eq('financial_format','financial-settlement-1.0')
   .eq('status','PUBLISHED').eq('validation_status','VALIDATED').gte('month',d.from+'-01').lte('month',d.to+'-01');
  if(d.customerId)query=query.eq('customer_id',d.customerId);
  const result=this.prepared?.enabled()
   ?await this.client().rpc('portal_prepared_legacy_index',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_from:d.from,p_to:d.to})
   :await query.order('month',{ascending:false}).order('version_number',{ascending:false}).limit(1000);
  this.fail(result.error);
  if(!Array.isArray(result.data)||result.data.length>=1000)throw new BadRequestException('Consulta extensa. Reduza o período ou selecione um cliente; nenhum total parcial foi emitido.');
  return result.data;
 }
 private async legacyIndex(d:PublishedFinancialQueryDto,t:TenantContext,paginate=true){
  const records:any[]=[];
  const pageSize=500;
  for(let offset=0;offset<20000;offset+=pageSize){
   let query=this.client().from('monthly_energy_settlements').select('financial_group_id,customer_id,month,version_number,status,validation_status,financial_hash')
    .eq('organization_id',t.organizationId).eq('financial_format','financial-settlement-1.0')
    .eq('status','PUBLISHED').eq('validation_status','VALIDATED').gte('month',d.from+'-01').lte('month',d.to+'-01');
   if(d.customerId)query=query.eq('customer_id',d.customerId);
   if(!paginate){
    const result=await query.order('month',{ascending:false}).order('version_number',{ascending:false}).limit(1000);
    this.fail(result.error);
    if(!Array.isArray(result.data)||result.data.length>=1000)throw new BadRequestException('Consulta extensa. Reduza o período ou selecione um cliente; nenhum total parcial foi emitido.');
    return result.data;
   }
   const result=await query.order('id').range(offset,offset+pageSize-1);
   this.fail(result.error);
   if(!Array.isArray(result.data))throw new InternalServerErrorException('Histórico publicado indisponível.');
   records.push(...result.data);
   if(result.data.length<pageSize)return records;
  }
  throw new BadRequestException('Consulta extensa. Reduza o período ou selecione um cliente; nenhum total parcial foi emitido.');
 }
 private async publishedRead(d:PublishedFinancialQueryDto,t:TenantContext,portal=false,includeEva=true,unitIds:string[]|null=null,includeTariffBasis=false,loadPublication?:(id:string)=>ReturnType<FinancialSettlementsService['load']>){
  const ordinal=(m:string)=>Number(m.slice(0,4))*12+Number(m.slice(5,7));
  if(d.from>d.to||ordinal(d.to)-ordinal(d.from)>=12)throw new BadRequestException('Selecione um período de até 12 meses, em ordem crescente.');
  if(d.customerId)await this.customer(d.customerId,t);
  const rows=portal?await this.portalLegacyIndex(d,t):await this.legacyIndex(d,t,Boolean(loadPublication));
  const latest=new Map<string,any>();
  for(const row of rows){
   const month=String(row.month).slice(0,7),key=row.customer_id+'|'+month;
   if(row.status!=='PUBLISHED'||row.validation_status!=='VALIDATED'||!row.financial_group_id||!Number.isInteger(row.version_number)||row.version_number<1||month<d.from||month>d.to||(d.customerId&&row.customer_id!==d.customerId))throw new InternalServerErrorException('Publicação fora do escopo solicitado.');
   const prior=latest.get(key);
   if(!prior||row.version_number>prior.version_number)latest.set(key,row);
   else if(row.version_number===prior.version_number&&(row.financial_group_id!==prior.financial_group_id||row.financial_hash!==prior.financial_hash))throw new InternalServerErrorException('Versão publicada ambígua.');
  }
  const publications=[];
  for(const row of latest.values()){
   const loaded=await (loadPublication?loadPublication(row.financial_group_id):this.load(row.financial_group_id,t));
   if(loaded.first.status!=='PUBLISHED'||loaded.rows.some((r:any)=>r.validation_status!=='VALIDATED'||!r.approved_at||!r.published_at||!r.published_by)||loaded.first.customer_id!==row.customer_id||loaded.first.version_number!==row.version_number||loaded.first.financial_hash!==row.financial_hash||String(loaded.first.month)!==String(row.month))throw new InternalServerErrorException('A publicação mudou durante a consulta. Atualize o painel.');
   publications.push({meta:this.summary(loaded.first),financial:loaded.payload.financial,preparations:loaded.payload.preparations,customerName:loaded.payload.sources.tables?.customers?.find((c:any)=>c.id===row.customer_id)?.company_name??row.customer_id,reservations:loaded.payload.reservations});
  }
  const unscoped=includeEva&&this.evaEnabled(portal)?latestPublications([...publications,...await this.evaPublications(d,t,portal)]):publications;
  const visible=portal&&t.portalCustomerScope?unscoped.map(p=>portalPublicationUnits(p,t.portalCustomerScope!.units.map(u=>u.id))).filter(Boolean):unscoped;
  const selected=unitIds?visible.map(p=>portalPublicationUnits(p,unitIds)).filter(Boolean):visible;
  const summary=publishedFinancialSummary(t.organizationId,d,selected);
  const annual=d.from.endsWith('-01')&&d.to===`${d.from.slice(0,4)}-12`;
  const preparedUnitFacts:Record<string,PreparedFinancialUnit[]>|undefined=portal&&t.portalCustomerScope&&!unitIds&&annual&&portalPreparationContext.getStore()
   ?Object.fromEntries(selected.map(p=>[p.meta.id,p.financial.units.map(({id,name,acr,aclBeforeFees,totalFees,aclAfterFees,savingsAfterFees}:PreparedFinancialUnit)=>({id,name,acr,aclBeforeFees,totalFees,aclAfterFees,savingsAfterFees}))])):undefined;
  const [components,tariffRows]=await Promise.all([
   this.breakevenComponents(d,t,selected,portal),
   includeTariffBasis&&!portal&&selected.some(p=>p.meta.origin==='EVA_APPROVED')
    ?this.client().rpc('organization_breakeven_tariff_basis',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,
      p_platform:t.accessMode==='platform_operation',p_from:d.from,p_to:d.to,p_customer:d.customerId??null})
      .then((result:{error:unknown;data:unknown})=>!result.error&&Array.isArray(result.data)?result.data:[])
    :[],
  ]);
  return {...summary,charts:publicFinancialCharts(summary),breakeven:publishedBreakeven(selected,components,undefined,publications,tariffRows),...(preparedUnitFacts?{preparedUnitFacts}:{})};
 }
 private async legacyReports(input:FinancialAnalyticsQueryDto,t:TenantContext,loadPublication:(id:string)=>ReturnType<FinancialSettlementsService['load']>){
  if(!['admin_org','gestor','operacional'].includes(t.role)&&t.accessMode!=='platform_operation')throw new ForbiddenException('O painel financeiro exige acesso de Backoffice.');
  await this.allowed(t,P.DOCUMENTS_REPORTS_VIEW);
  const d=await validateWriteDto(FinancialAnalyticsQueryDto,input);
  if(Boolean(d.compareFrom)!==Boolean(d.compareTo)||(d.compareUnitId&&!d.compareFrom))throw new BadRequestException('Informe início e fim do período comparativo.');
  for(const id of new Set([d.unitId,d.compareUnitId].filter(Boolean))){const unit=await this.unit(id!,t);if(d.customerId&&unit.customer_id!==d.customerId)throw new BadRequestException('A unidade pertence a outro cliente. Confira o filtro.');}
  const capturedPrimary=new Map<string,{id:string;version:number;hash:string}>();
  const read=async(from:string,to:string,unitId?:string,primaryRead=false)=>{
   const q={from,to,...(d.customerId?{customerId:d.customerId}:{})},summary=this.evaEnabled()?await this.publishedRead(q,t,false,false,null,false,loadPublication):await this.published(q,t);
   for(const row of summary.rows){const key=row.customerId+'|'+row.month,old=capturedPrimary.get(key);if(!primaryRead&&old&&(old.id!==row.id||old.version!==row.version||old.hash!==row.payloadHash))throw new ConflictException('As versões mudaram entre os recortes. Consulte novamente.');if(primaryRead)capturedPrimary.set(key,{id:row.id,version:row.version,hash:row.payloadHash});}
   const pubs=[];for(const row of summary.rows){const loaded=await loadPublication(row.id);if(loaded.first.status!=='PUBLISHED'||loaded.first.financial_hash!==row.payloadHash||loaded.first.customer_id!==row.customerId||loaded.first.version_number!==row.version)throw new ConflictException('A publicação mudou. Atualize o relatório.');pubs.push({meta:this.summary(loaded.first),financial:loaded.payload.financial,preparations:loaded.payload.preparations,customerName:row.customerName,reservations:loaded.payload.reservations});}
   return {...financialAnalytics(t.organizationId,q,pubs,unitId),breakeven:publishedBreakeven(pubs,[],unitId)};
  };
  const primary=await read(d.from,d.to,d.unitId,true),comparison=d.compareFrom&&d.compareTo?await read(d.compareFrom,d.compareTo,d.compareUnitId):null;
  const historyRows=await this.legacyIndex(d,t);
  const history=[];for(const id of new Set(historyRows.map((r:any)=>r.financial_group_id))){
   const loaded=await loadPublication(id as string),month=String(loaded.first.month).slice(0,7);
   if(loaded.first.status!=='PUBLISHED'||loaded.rows.some((r:any)=>r.validation_status!=='VALIDATED'||!r.approved_at||!r.published_at)||month<d.from||month>d.to||(d.customerId&&loaded.first.customer_id!==d.customerId))throw new InternalServerErrorException('Histórico publicado fora do escopo.');
   const captured=capturedPrimary.get(loaded.first.customer_id+'|'+month);if(!captured||loaded.first.version_number>captured.version||(loaded.first.version_number===captured.version&&(loaded.first.financial_group_id!==captured.id||loaded.first.financial_hash!==captured.hash)))throw new ConflictException('Histórico mudou durante a consulta. Atualize o relatório.');
   if(d.unitId&&!loaded.payload.financial.units.some((u:any)=>u.id===d.unitId))continue;
   const name=loaded.payload.sources.tables?.customers?.find((c:any)=>c.id===loaded.first.customer_id)?.company_name??loaded.first.customer_id;
   const snapshot=financialAnalytics(t.organizationId,{from:month,to:month},[{meta:this.summary(loaded.first),financial:loaded.payload.financial,preparations:loaded.payload.preparations,customerName:name,reservations:loaded.payload.reservations}],d.unitId);
   history.push({...this.summary(loaded.first),customerName:name,amounts:snapshot.totals,current:primary.publications.some(p=>p.id===id)});
  }
  return {organizationId:t.organizationId,primary,comparison,comparisonResult:comparison?compareFinancialAnalytics(primary,comparison):null,history,mode:'PUBLISHED_REPORTS',updatedAt:new Date().toISOString()};
 }
 async reports(input:FinancialAnalyticsQueryDto,t:TenantContext){
  if(!['admin_org','gestor','operacional'].includes(t.role)&&t.accessMode!=='platform_operation')throw new ForbiddenException('O painel financeiro exige acesso de Backoffice.');
  if(this.backofficePrepared?.enabled()&&this.evaEnabled()){
   const d=await validateWriteDto(FinancialAnalyticsQueryDto,input);
   const year=Number(d.from.slice(0,4));
   const consolidated=d.from===year+'-01'&&d.to.startsWith(year+'-')&&!d.customerId&&!d.unitId&&!d.compareFrom&&!d.compareTo&&!d.compareUnitId;
   await this.allowed(t,P.DOCUMENTS_REPORTS_VIEW);
   const prepared=await this.backofficePrepared.read(t,year,d,consolidated);
   if(prepared&&prepared.publishedMeasurementsVersion===1){
    return prepared as Awaited<ReturnType<FinancialSettlementsService['liveReports']>>;
   }
  }
  return this.liveReports(input,t);
 }
 private async liveReports(input:FinancialAnalyticsQueryDto,t:TenantContext){
  const loaded=new Map<string,ReturnType<FinancialSettlementsService['load']>>();
  const loadPublication=(id:string)=>{
   const current=loaded.get(id);
   if(current)return current;
   const pending=this.load(id,t);
   loaded.set(id,pending);
   return pending;
  };
  const base=await this.legacyReports(input,t,loadPublication);
  if(!this.evaEnabled()){
   base.primary.composition=backofficeFinanceComposition(base.primary.composition);
   if(base.comparison)base.comparison.composition=backofficeFinanceComposition(base.comparison.composition);
   return base;
  }
  const d=await validateWriteDto(FinancialAnalyticsQueryDto,input);
  const build=async(original:any,from:string,to:string,unitId?:string)=>{
   const period={from,to,...(d.customerId?{customerId:d.customerId}:{})},eva=await this.evaPublications(period,t),legacy=[];
   for(const row of original.publications){const p=await loadPublication(row.id);if(p.first.financial_hash!==row.payloadHash||p.first.status!=='PUBLISHED')throw new ConflictException('A publicação mudou durante a consulta.');legacy.push({meta:this.summary(p.first),financial:p.payload.financial,preparations:p.payload.preparations,customerName:row.customerName,reservations:p.payload.reservations});}
   const selected=latestPublications([...legacy,...eva]);
   const data=financialAnalytics(t.organizationId,period,selected,unitId);
   if(selected.some(p=>p.meta.origin==='EVA_APPROVED'&&(!unitId||p.financial.units.some((u:any)=>u.id===unitId)))){
    const facts=await this.client().rpc('read_backoffice_published_measurements',{
     p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',
     p_from:from,p_to:to,p_customer:d.customerId??null,p_unit:unitId??null,
    });
    this.fail(facts.error);
    if(!Array.isArray(facts.data))throw new InternalServerErrorException('Medições publicadas indisponíveis.');
    type PublishedMeasurements={publicationId:string;unitId:string;month:string;sourceHash:string;measurements:Record<string,string>};
    const byPublication=new Map<string,PublishedMeasurements>(facts.data.map((fact:PublishedMeasurements)=>[JSON.stringify([fact.publicationId,fact.unitId]),fact]));
    if(byPublication.size!==facts.data.length)throw new ConflictException('Medições publicadas duplicadas.');
    for(const invoice of data.invoices){
     const fact=byPublication.get(JSON.stringify([invoice.groupId,invoice.unitId]));
     if(!fact||fact.unitId!==invoice.unitId||fact.month!==invoice.month||fact.sourceHash!==invoice.payloadHash)continue;
     invoice.measurements??={id:invoice.groupId,version:invoice.version,source:'Medição do fechamento aprovado e publicado pela EVA',measurements:fact.measurements,billedDemand:null};
    }
   }
   let breakeven;
   if(process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED==='true'&&eva.length){
    const componentRows:any[]=[];
    const customers=[...new Set(data.publications.map((p:any)=>p.customerId))];
    for(let start=0;start<customers.length;start+=4){const batches=await Promise.all(customers.slice(start,start+4).map(async customer=>{const raw=await this.client().rpc('read_portal_financial_components_v2',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_platform:t.accessMode==='platform_operation',p_portal:false,p_from:from,p_to:to,p_customer:customer});this.fail(raw.error);if(!Array.isArray(raw.data)||raw.data.some((r:any)=>r.customerId!==customer))throw new InternalServerErrorException('Componentes publicados indisponíveis.');return raw.data;}));componentRows.push(...batches.flat());}
    const scoped=componentRows.filter((r:any)=>(!unitId||r.unitId===unitId)&&data.publications.some((p:any)=>p.id===r.publicationId&&p.payloadHash===(r.sourceHash??r.legacyHash)&&p.month===r.month&&p.units.some((u:any)=>u.id===r.unitId)));
    const rows=scoped.map((r:any)=>{
     const normalized=normalizePublishedDetail(r,t.organizationId);
     return financialDetail(normalized,clientPublishedInsight(normalized),true);
    });
    const composition=consolidatePublishedComposition(rows);
    const expected=data.unitRows.length;
    if(new Set(scoped.map((r:any)=>r.unitId+'|'+r.month)).size!==scoped.length)throw new ConflictException('Componentes de unidade duplicados.');
    if(composition&&scoped.length===expected&&data.totals&&composition.reduce((n,p)=>n+cents(p.amount,true),0n)===cents(data.totals.aclAfterFees))data.composition=composition;
    breakeven=publishedBreakeven(selected,scoped,unitId,legacy);
   }else{
    breakeven=publishedBreakeven(selected,await this.breakevenComponents(period,t,selected),unitId,legacy);
   }
   return {data:{...data,composition:backofficeFinanceComposition(data.composition),breakeven},eva,period};
  };
  const primary=await build(base.primary,d.from,d.to,d.unitId),comparison=base.comparison&&d.compareFrom&&d.compareTo?await build(base.comparison,d.compareFrom,d.compareTo,d.compareUnitId):null;
  const selected=new Set(primary.data.publications.map((p:any)=>p.id));
  const history=base.history.map(h=>({...h,current:selected.has(h.id)}));
  for(const p of primary.eva){if(d.unitId&&!p.financial.units.some((u:any)=>u.id===d.unitId))continue;const snapshot=financialAnalytics(t.organizationId,primary.period,[p],d.unitId);history.push({...p.meta,customerName:p.customerName,amounts:snapshot.totals,current:selected.has(p.meta.id),reservations:p.reservations} as any);}
  const signature=(items:any[])=>JSON.stringify(items.map(p=>[p.meta.id,p.meta.payloadHash,p.meta.publishedAt,p.meta.status]));
  for(const result of [primary,comparison].filter(Boolean))if(signature(result!.eva)!==signature(await this.evaPublications(result!.period,t)))throw new ConflictException('As publicações mudaram durante a consulta. Atualize o painel.');
  return {...base,primary:primary.data,comparison:comparison?.data??null,comparisonResult:comparison?compareFinancialAnalytics(primary.data,comparison.data):null,history,mode:'PUBLISHED_REPORTS',publishedMeasurementsVersion:1};
 }
 private async portalMember(t:TenantContext){
  if(!t.organizationId||!t.userId)throw new UnauthorizedException('Contexto organizacional ausente.');
  if(t.accessMode||t.role!=='consulta')return null;
  const r=await this.client().from('organization_members').select('organization_id,user_id,role_id,status,affiliation_type,exclusive_customer_id,portal_scope_managed,roles(id,name,scope,organization_id,permissions)').eq('organization_id',t.organizationId).eq('user_id',t.userId).eq('status','active').maybeSingle();this.fail(r.error);
  const member=r.data,role=member?.roles;
  if(!member||member.organization_id!==t.organizationId||member.user_id!==t.userId||member.status!=='active'||member.role_id!==t.roleId||role?.id!==t.roleId||role?.organization_id!==t.organizationId||role?.scope!=='organization'||role?.name!=='consulta')throw new ForbiddenException('Vínculo de consulta indisponível. Atualize seu acesso.');
  if(member.affiliation_type==='external'&&t.portalCustomerScope){const scope=await assertCurrentPortalScope(this.client(),t.portalCustomerScope);return {...member,exclusive_customer_id:scope.customerId};}
  return member.affiliation_type==='external'?member:null;
 }
 async portalAccess(t:TenantContext){
  const member=await this.portalMember(t);
  return {organizationId:t.organizationId,audience:member?.portal_scope_managed||typeof member?.exclusive_customer_id==='string'&&member.exclusive_customer_id?'client':'backoffice'};
 }
 private async portalCustomer(t:TenantContext){
  const member=await this.portalMember(t);
  if(member?.portal_scope_managed&&!t.portalCustomerScope)throw new ForbiddenException('O acesso por cliente e unidade está temporariamente indisponível.');
  if(!member||!t.permissions?.includes(P.DOCUMENTS_REPORTS_VIEW)||!Array.isArray(member.roles.permissions)||!member.roles.permissions.includes(P.DOCUMENTS_REPORTS_VIEW)||typeof member.exclusive_customer_id!=='string'||!member.exclusive_customer_id)throw new ForbiddenException('O portal exige consulta externa, permissão de relatórios e vínculo exclusivo com um cliente. Solicite a conferência à equipe de gestão.');
  await this.licenses.requireEntitlement(t.organizationId,'free_market_management');
  const c=await this.client().from('customers').select('id,organization_id,status').eq('id',member.exclusive_customer_id).eq('organization_id',t.organizationId).is('deleted_at',null).maybeSingle();this.fail(c.error);
  if(!c.data||c.data.id!==member.exclusive_customer_id||c.data.organization_id!==t.organizationId||c.data.status!=='ACTIVE')throw new ForbiddenException('Cliente indisponível para consulta. Solicite a conferência à equipe de gestão.');
  return member.exclusive_customer_id as string;
 }
 async portalApprovedPublications(input:PortalFinancialQueryDto,t:TenantContext){
  if(!this.evaEnabled(true))return [];
  const customerId=await this.portalCustomer(t),d=await validateWriteDto(PortalFinancialQueryDto,input);
  const publications=await this.evaPublications({...d,customerId},t,true);
  if(await this.portalCustomer(t)!==customerId)throw new ForbiddenException('O vínculo mudou durante a consulta.');
  return t.portalCustomerScope?publications.map((p:any)=>portalPublicationUnits(p,t.portalCustomerScope!.units.map(u=>u.id))).filter(Boolean):publications;
 }
 async portalFinancial(input:PortalFinancialQueryDto,t:TenantContext){
  if(!this.prepared?.enabled())return this.portalFinancialLive(input,t);
  await this.licenses.requireEntitlement(t.organizationId,'free_market_management');
  const query=preparedQuery('financial',{...input});
  const {from,to}=query,year=from.slice(0,4);
  const annual={...query,from:`${year}-01`,to:`${year}-12`};
  const scope=t.portalCustomerScope;
  if(scope&&query.unitIds&&to.startsWith(year)){
   const units=selectedPortalUnits(query.unitIds,scope.units.map(({id})=>id))!;
   if(units.length<scope.units.length){
    const fullPeriod={from:annual.from,to:annual.to};
    try{
     const full=await this.prepared.serve(t,'financial',fullPeriod,()=>this.portalFinancialLive(fullPeriod,t)) as Awaited<ReturnType<FinancialSettlementsService['portalFinancialLive']>>;
     if(full.organizationId!==t.organizationId||full.customerId!==scope.customerId||full.period.from!==fullPeriod.from||full.period.to!==fullPeriod.to)throw new ForbiddenException('O vínculo mudou durante a consulta.');
     if(full.preparedUnitFacts)return this.limitPreparedFinancialPeriod(full,from,to,units);
    }catch(error){if(!this.preparedFinancialPending(error))throw error;}
   }
  }
  if(to.startsWith(year)&&(from!==annual.from||to!==annual.to)){
   try{
    // The prepared read checks the current grant for the same unit selection.
    const snapshot=await this.prepared.serve(t,'financial',annual,()=>this.portalFinancialLive(annual,t)) as Awaited<ReturnType<FinancialSettlementsService['portalFinancialLive']>>;
    return this.limitPreparedFinancialPeriod(snapshot,from,to);
   }catch(error){if(!this.preparedFinancialPending(error))throw error;}
  }
  const snapshot=await this.prepared.serve(t,'financial',query,()=>this.portalFinancialLive(input,t)) as Awaited<ReturnType<FinancialSettlementsService['portalFinancialLive']>>;
  const {preparedUnitFacts,...publicView}=snapshot;
  return publicView;
 }
 private preparedFinancialPending(error:unknown){
  if(!(error instanceof ServiceUnavailableException))return false;
  const response=error.getResponse();return typeof response==='object'&&(response as {code?:string}).code==='PORTAL_VIEW_PREPARING';
 }
 private limitPreparedFinancialPeriod(snapshot:Awaited<ReturnType<FinancialSettlementsService['portalFinancialLive']>>,from:string,to:string,selectedUnits?:string[]){
  const inPeriod=({month}:{month:string})=>month>=from&&month<=to;
  const {preparedUnitFacts,...publicView}=snapshot;
  let rows=snapshot.rows.filter(inPeriod),months=snapshot.months.filter(inPeriod);
  let selectionCoverage=snapshot.selectionCoverage;
  if(selectedUnits){
   rows=rows.flatMap(row=>{
    const facts=preparedUnitFacts?.[row.id];
    const factIds=new Set(facts?.map(fact=>fact.id));
    if(!facts||factIds.size!==facts.length||facts.length!==row.units.length||!row.units.every(({id}:{id:string})=>factIds.has(id)))throw new InternalServerErrorException('Valores preparados da unidade indisponíveis.');
    const projection=portalPublicationUnits({financial:{units:facts}},selectedUnits);
    if(!projection)return [];
    const {units,status,...amounts}=projection.financial;
    return [{...row,amounts,units:units.map(({id,name}:PreparedFinancialUnit)=>({id,name}))}];
   });
   months=months.map(month=>{
    const monthly=rows.filter(row=>row.month===month.month);
    return {...month,publicationCount:monthly.length,totals:aggregate(monthly.map(row=>row.amounts))};
   });
   selectionCoverage=this.portalFinancialCoverage(rows,months,selectedUnits);
  }
  const exposed=new Set(rows.flatMap(row=>row.units.map(({id}:{id:string})=>JSON.stringify([row.customerId,row.id,id]))));
  const breakeven=(snapshot.breakeven??[]).flatMap(unit=>{
   const months=unit.months.filter(month=>inPeriod(month)&&exposed.has(JSON.stringify([unit.customerId,month.publicationId,unit.unitId])));
   return months.length?[{...unit,months,...economicReference(months)}]:[];
  });
  return {...publicView,breakeven,
   period:{...snapshot.period,from,to},rows,months,charts:publicFinancialCharts({months}),
   publicationCount:rows.length,customerCount:new Set(rows.map(row=>row.customerId)).size,
   unitMonthCount:rows.reduce((total,row)=>total+row.units.length,0),totals:aggregate(rows.map(row=>row.amounts)),
   ...(selectedUnits?{coverage:'LATEST_PUBLISHED_UNIT_MONTH',disclosure:portalFinancialDisclosure+portalFinancialSelectionDisclosure}:{}),
   ...(selectionCoverage?{selectionCoverage:{...selectionCoverage,months:selectionCoverage.months.filter(inPeriod)}}:{})};
 }
 private portalFinancialCoverage(rows:ReturnType<FinancialSettlementsService['clientProjection']>['rows'],months:{month:string}[],units:string[]):PortalFinancialCoverage{
  return {expectedUnits:units.length,months:months.map(({month})=>({month,coveredUnits:new Set(rows.filter(row=>row.month===month).flatMap(row=>row.units.map(({id}:{id:string})=>id))).size,expectedUnits:units.length}))};
 }
 private async portalFinancialLive(input:PortalFinancialQueryDto,t:TenantContext):Promise<ReturnType<FinancialSettlementsService['clientProjection']>&{preparedUnitFacts?:Record<string,PreparedFinancialUnit[]>;selectionCoverage?:PortalFinancialCoverage}>{
  const customerId=await this.portalCustomer(t),d=await validateWriteDto(PortalFinancialQueryDto,input);
  const unitIds=await resolvePortalUnits(this.client(),t,d.unitIds);
  const {preparedUnitFacts,...result}=await this.publishedRead({...d,customerId},t,true,true,unitIds);
  if(await this.portalCustomer(t)!==customerId)throw new ForbiddenException('O vínculo mudou durante a consulta. Atualize o portal.');
  const projected=this.clientProjection(result,customerId);
  const selectionCoverage=unitIds?this.portalFinancialCoverage(projected.rows,projected.months,unitIds):null;
  if(selectionCoverage)return {...projected,selectionCoverage,disclosure:projected.disclosure+portalFinancialSelectionDisclosure};
  if(t.portalCustomerScope)return {...projected,coverage:'LATEST_PUBLISHED_AUTHORIZED_UNITS',disclosure:projected.disclosure+' Totais e gráficos consideram somente as unidades autorizadas para este acesso.',...(preparedUnitFacts?{preparedUnitFacts}:{})};
  if(portalPreparationContext.getStore()&&d.from.endsWith('-01')&&d.to===`${d.from.slice(0,4)}-12`)return {...projected,preparedUnitFacts:{}};
  return projected;
 }
 async portalPreview(input:PublishedFinancialQueryDto,t:TenantContext){
  if(!['admin_org','gestor'].includes(t.role)&&t.accessMode!=='platform_operation')throw new ForbiddenException('A prévia do portal exige gestor ou administrador.');
  if(!input.customerId)throw new BadRequestException('Selecione um cliente publicado para conferir o portal.');
  await this.allowed(t,P.ORGANIZATION_CONTRACTS_VIEW);const d=await validateWriteDto(PublishedFinancialQueryDto,input);
  const result=await this.publishedRead(d,t,false,this.evaEnabled(true));
  return this.clientProjection(result,input.customerId);
 }
 private clientProjection(result:ReturnType<typeof publishedFinancialSummary>&{breakeven:ReturnType<typeof publishedBreakeven>},customerId:string){
  // Deliberately project published figures only; never expose OCR, captured tables or internal notes.
  return {...result,charts:publicFinancialCharts(result),audience:'client',customerId,disclosure:portalFinancialDisclosure,rows:result.rows.map(row=>({id:row.id,customerId:row.customerId,customerName:row.customerName,month:row.month,version:row.version,publishedAt:row.publishedAt,payloadHash:row.payloadHash,units:row.units,amounts:row.amounts,origin:row.origin,publicationNote:'',reservations:row.reservations.length?[row.origin==='EVA_APPROVED'?'Comparação estimada aprovada e disponibilizada pela equipe de gestão. Consulte a equipe sobre as hipóteses e referências utilizadas.':'Resultado publicado com ressalvas. Consulte sua equipe de gestão para conhecer as condições desta versão.']:[]}))};
 }
 async prepare(input:PrepareFinancialSettlementDto,t:TenantContext){
  await this.allowed(t,P.ORGANIZATION_CONTRACTS_CREATE);const d=await validateWriteDto(PrepareFinancialSettlementDto,input);const u=await this.unit(d.consumerUnitId,t);
  const prior=await this.client().from('monthly_energy_settlements').select('financial_group_id,customer_id,month,created_by,preparation_note').eq('organization_id',t.organizationId).eq('financial_request_id',d.requestId).limit(1);this.fail(prior.error);
  if(prior.data?.length){const old=prior.data[0];if(old.customer_id!==u.customer_id||String(old.month).slice(0,7)!==d.month||old.created_by!==t.userId||old.preparation_note!==d.note.trim())throw new ConflictException('A solicitação já foi usada para outra preparação.');return this.one(old.financial_group_id,t);}
  const captured=await this.client().rpc('capture_financial_sources',{p_org:t.organizationId,p_customer:u.customer_id,p_month:d.month});this.fail(captured.error);
  const sources=captured.data;
  if(sources?.formatVersion!=='financial-sources-1.0'||sources.organizationId!==t.organizationId||sources.customerId!==u.customer_id||sources.month!==d.month||!Array.isArray(sources.tables?.consumer_units))throw new InternalServerErrorException('Captura financeira indisponível.');
  const tables=sources.tables,units=tables.consumer_units;
  const frozenClient=frozenPreparationClient(tables);
  const frozenDb={getClient:()=>frozenClient} as unknown as SupabaseService;
  const engine=new CalculationPreparationService(frozenDb,this.licenses);
  const preparations:Record<string,Awaited<ReturnType<CalculationPreparationService['inspect']>>>={};
  for(let offset=0;offset<units.length;offset+=4){await Promise.all(units.slice(offset,offset+4).map(async(unit:any)=>{
   const result=await engine.inspect({consumerUnitId:unit.id,month:d.month},t.organizationId);
   if(result.counts.blockers!==0)throw new BadRequestException('Resolva os bloqueios da unidade '+(unit.name||unit.id)+' antes de preparar o fechamento.');
   preparations[unit.id]=result;
  }));}
  const financial=customerFinancialPreview(t.organizationId,u.customer_id,d.month,units,units.map((unit:any)=>({unitId:unit.id,month:d.month,composition:preparations[unit.id].operationalComposition,checkedAt:preparations[unit.id].checkedAt})),adjustedContracts(tables.management_contracts,tables.commercial_fee_adjustments,d.month),tables.management_fee_allocations);
  if(financial.status!=='AVAILABLE'||financial.blockers.length)throw new BadRequestException(financial.blockers.join(' ')||'Consolidado financeiro indisponível.');
  const reservations=[...new Set([d.note.trim(),...Object.values(preparations).flatMap(result=>[...result.findings.filter(f=>f.severity==='REVIEW').map(f=>f.message),...(result.operationalComposition.qualifications??[])])])];
  const payload={formatVersion:'financial-settlement-1.0',sources,financial,preparations,reservations,preparedBy:{id:t.userId,role:t.role},preparedAt:new Date().toISOString(),consistency:'SINGLE_DATABASE_STATEMENT',calculationCommit:process.env.RAILWAY_GIT_COMMIT_SHA??null};
  if(Buffer.byteLength(JSON.stringify(payload),'utf8')>8000000)throw new BadRequestException('Captura extensa demais para um fechamento seguro.');
  const records=financial.units.map(unit=>{
   const contract=preparations[unit.id].contractSupplierCost.contract;
   if(!contract?.id)throw new BadRequestException('Contrato fornecedor indisponível para preservar a origem da apuração.');
   const consumptionKwh=preparations[unit.id].measurements.validatedVersion?.measurements.consumptionTotal;
   if(typeof consumptionKwh!=='string')throw new BadRequestException('Consumo validado indisponível para esta versão.');
   return {unitId:unit.id,contractId:contract.id,consumptionKwh,acr:unit.acr,aclBeforeFees:unit.aclBeforeFees,savingsBeforeFees:feeMoney(feeCents(unit.acr!)-feeCents(unit.aclBeforeFees!)),totalFees:unit.totalFees,savingsAfterFees:unit.savingsAfterFees};
  });
  const saved=await this.client().rpc('prepare_financial_settlement',{p_org:t.organizationId,p_customer:u.customer_id,p_month:d.month,p_actor:t.userId,p_request:d.requestId,p_note:d.note.trim(),p_payload:payload,p_hash:reviewDigest(payload),p_reservations:reservations,p_units:records});this.fail(saved.error);
  return this.one(saved.data,t);
 }
 async transition(groupId:string,input:FinancialSettlementTransitionDto,action:'APPROVE'|'PUBLISH',t:TenantContext){
  await this.allowed(t,P.ORGANIZATION_CONTRACTS_UPDATE);
  if(!this.canManage(t))throw new ForbiddenException('A aprovação e publicação exigem Gestor ou Administrador da organização.');
  const d=await validateWriteDto(FinancialSettlementTransitionDto,input);await this.load(groupId,t);
  const r=await this.client().rpc('transition_financial_settlement',{p_org:t.organizationId,p_group:groupId,p_actor:t.userId,p_hash:d.payloadHash,p_action:action,p_note:d.note.trim(),p_ack:d.acknowledgeReservations});this.fail(r.error);
  return this.one(groupId,t);
 }
}
