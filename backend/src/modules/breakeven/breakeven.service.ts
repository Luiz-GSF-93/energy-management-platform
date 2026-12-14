import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { SupabaseService } from '../../services/supabase.service';
import { TenantContext } from '../../common/interfaces/tenant-context.interface';
import { PERMISSIONS as P } from '../../common/constants/permissions';
import { LicensesService } from '../licenses/services/licenses.service';
import { FinancialSettlementsService } from '../contracts/services/financial-settlements.service';
import { contractingMonth, contractingTotals, energyVolume, savingsGoal, type OfferTax } from './breakeven.model';

type ManualBasis={acr:string;otherAcl:string;tariffAcr?:string;tariffOtherAcl?:string;source:string};
type ScenarioRow={unitId:string;month:string;volumeMwh:string;offerPrice:string;basis?:ManualBasis};
type Alternate={id:string;name:string;prices:Record<string,string>};
const uuid=/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const month=/^(20|21)\d{2}-(0[1-9]|1[0-2])$/;
const price=/^\d{1,12}(\.\d{1,6})?$/;
const isRecord=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const index=(m:string)=>Number(m.slice(0,4))*12+Number(m.slice(5))-1;
const isoMonth=(i:number)=>Math.floor(i/12)+'-'+String(i%12+1).padStart(2,'0');
const periodDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});
const key=(unit:string,competence:string)=>unit+'|'+competence;

function scenarioInput(input:unknown){
 if(!isRecord(input)||typeof input.customerId!=='string'||!uuid.test(input.customerId)||
    typeof input.savingsGoal!=='string'||!Array.isArray(input.rows)||!input.rows.length||input.rows.length>1200){
  throw new BadRequestException('Informe o cliente, os volumes e a meta da simulação.');
 }
 const goal=savingsGoal(input.savingsGoal);
 if(goal===null)throw new BadRequestException('Informe uma meta de economia entre 0% e 100%.');
 const seen=new Set<string>();
 const rows=input.rows.map((row:unknown):ScenarioRow=>{
  if(!isRecord(row)||typeof row.unitId!=='string'||!uuid.test(row.unitId)||
     typeof row.month!=='string'||!month.test(row.month)||typeof row.volumeMwh!=='string'||energyVolume(row.volumeMwh)===null||
     typeof row.offerPrice!=='string'||row.offerPrice!==''&&!price.test(row.offerPrice)||seen.has(key(row.unitId,row.month))){
   throw new BadRequestException('Informe um volume a contratar por unidade e mês, sem repetir competências.');
  }
  seen.add(key(row.unitId,row.month));
  let basis:ManualBasis|undefined;
  if(row.basis!==undefined){
   const b=row.basis;
   const money=(value:unknown):value is string=>typeof value==='string'&&/^\d{1,12}(\.\d{1,2})?$/.test(value);
   if(!isRecord(b)||!money(b.acr)||Number(b.acr)<=0||!money(b.otherAcl)||typeof b.source!=='string'||b.source.trim().length<10||b.source.length>500||
      ((b.tariffAcr!=null||b.tariffOtherAcl!=null)&&(!money(b.tariffAcr)||Number(b.tariffAcr)<=0||!money(b.tariffOtherAcl)))){
    throw new BadRequestException('Informe as bases documentadas de ACR, ACL sem energia, e a fonte da premissa.');
   }
   basis={acr:b.acr,otherAcl:b.otherAcl,source:b.source.trim(),...(money(b.tariffAcr)&&money(b.tariffOtherAcl)?{tariffAcr:b.tariffAcr,tariffOtherAcl:b.tariffOtherAcl}:{})};
  }
  return {unitId:row.unitId,month:row.month,volumeMwh:row.volumeMwh,offerPrice:row.offerPrice,basis};
 });
 let tax:OfferTax|null=null;
 if(input.tax!=null){
  const rule=input.tax;
  if(!isRecord(rule)||!['INCLUDED','ADD_ON','GROSS_UP'].includes(String(rule.mode))||typeof rule.source!=='string'||
     rule.source.trim().length<3||rule.source.length>500||typeof rule.rate!=='string'){
   throw new BadRequestException('Confira o tratamento dos tributos e informe a referência utilizada.');
  }
  const basisPoints=rule.mode==='INCLUDED'?0n:savingsGoal(rule.rate);
  if(basisPoints===null||basisPoints>=10_000n)throw new BadRequestException('Informe uma alíquota efetiva inferior a 100%.');
  tax={mode:rule.mode as OfferTax['mode'],basisPoints,source:rule.source.trim()};
 }
 if(!tax&&rows.some(row=>row.offerPrice!==''))throw new BadRequestException('Confirme a base tributária para calcular a economia da oferta.');
 const alternatives:Alternate[]=[];
 if(input.alternatives!==undefined){
  if(!tax||!Array.isArray(input.alternatives)||input.alternatives.length>60)
   throw new BadRequestException('Informe a base tributária comum para comparar as ofertas.');
  for(const offer of input.alternatives){
   if(!isRecord(offer)||typeof offer.id!=='string'||offer.id.length>160||typeof offer.name!=='string'||offer.name.length>160||
      !isRecord(offer.prices)||Object.keys(offer.prices).length!==rows.length||
      !rows.every(row=>typeof (offer.prices as Record<string,unknown>)[key(row.unitId,row.month)]==='string'&&
       price.test((offer.prices as Record<string,string>)[key(row.unitId,row.month)]))){
    throw new BadRequestException('As ofertas comparadas devem cobrir as mesmas unidades e competências.');
   }
   alternatives.push({id:offer.id,name:offer.name,prices:offer.prices as Record<string,string>});
  }
 }
 return {customerId:input.customerId,rows,goal,tax,alternatives};
}

@Injectable()
export class BreakevenService{
 constructor(private readonly financial:FinancialSettlementsService,private readonly db:SupabaseService,private readonly licenses:LicensesService){}

 private async backofficeScope(tenant: TenantContext): Promise<string | null> {
  if (tenant.portalCustomerScope || !tenant.permissions.includes(P.ORGANIZATION_CONSUMER_UNITS_VIEW)) {
   throw new ForbiddenException('A Inteligência Tarifária exige acesso ao Backoffice.');
  }
  if (tenant.accessMode === 'platform_operation') return null;
  if (!['admin_org', 'gestor', 'operacional'].includes(tenant.role)) {
   throw new ForbiddenException('A Inteligência Tarifária exige acesso ao Backoffice.');
  }
  const { data, error } = await this.db.getClient().from('organization_members')
   .select('exclusive_customer_id').eq('organization_id', tenant.organizationId)
   .eq('user_id', tenant.userId).eq('role_id', tenant.roleId).eq('status', 'active')
   .eq('affiliation_type', 'internal').maybeSingle();
  if (error || !data) throw new ForbiddenException('O vínculo interno da organização não foi confirmado.');
  return data.exclusive_customer_id ?? null;
 }

 async catalog(tenant:TenantContext){
  await this.backofficeScope(tenant);
  return this.entitlement(tenant);
 }

 private async entitlement(tenant:TenantContext){
  const license=await this.licenses.resolveEffectiveLicense(tenant.organizationId);
  const {data,error}=await this.db.getClient().from('tariff_intelligence_entitlements')
   .select('license_reference, enabled, starts_on, ends_on, revision, unit_limit').eq('organization_id',tenant.organizationId).maybeSingle();
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
  const active=!error&&!!license&&data?.enabled===true&&data.starts_on<=day&&(!data.ends_on||data.ends_on>=day);
  return {id:'tariff_intelligence',name:'Inteligência Tarifária',capabilities:['ACR_ACL','CONTRACTING','SCENARIOS','TRADING_COMPARISON'],
   independent:true,enabled:active,available:!error,unitLimit:active?data?.unit_limit??null:null,historyAvailable:active&&license!.free_market_management===true&&tenant.permissions.includes(P.ORGANIZATION_CONTRACTS_VIEW),
   ...(tenant.accessMode==='platform_operation'&&tenant.permissions.includes(P.ORGANIZATION_LICENSES_UPDATE)
    ?{configuration:data??null}:{})};
 }

 async saveEntitlement(body:unknown,tenant:TenantContext){
  if(tenant.accessMode!=='platform_operation'||!tenant.permissions.includes(P.ORGANIZATION_LICENSES_UPDATE)){
   throw new ForbiddenException('A liberação comercial exige administração da plataforma.');
  }
  if(!isRecord(body)||typeof body.enabled!=='boolean'||typeof body.startsOn!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(body.startsOn)||
     !(body.endsOn===null||typeof body.endsOn==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(body.endsOn))||
     typeof body.reference!=='string'||body.reference.trim().length<5||body.reference.length>300||
     !Number.isSafeInteger(body.revision)||Number(body.revision)<0){
   throw new BadRequestException('Confira vigência, referência comercial e revisão da habilitação.');
  }
  const result=await this.db.getClient().rpc('save_tariff_intelligence_entitlement',{
   p_org:tenant.organizationId,p_actor:tenant.userId,p_enabled:body.enabled,p_start:body.startsOn,
   p_end:body.endsOn,p_reference:body.reference.trim(),p_revision:body.revision,
  });
  if(result.error?.code==='42501')throw new ForbiddenException('A permissão de liberação não foi confirmada.');
  if(result.error||!result.data)throw new BadRequestException('A habilitação não foi salva. Confira a vigência e atualize a licença.');
  return result.data;
 }

 async simulate(input:unknown,tenant:TenantContext){
  const scopedCustomer = await this.backofficeScope(tenant);
  const capability=await this.entitlement(tenant);
  if(!capability.enabled)throw new ForbiddenException('O módulo Inteligência Tarifária está indisponível para esta licença.');
  const {customerId,rows,goal,tax,alternatives}=scenarioInput(input);
  if (scopedCustomer && scopedCustomer !== customerId) {
   throw new ForbiddenException('O vínculo da organização não autoriza este cliente.');
  }
  const dates=rows.map(row=>index(row.month)), first=Math.min(...dates);
  if(Math.max(...dates)-first>=12)throw new BadRequestException('Selecione um período de até 12 meses por simulação.');
  const parts=periodDate.formatToParts(new Date());
  const current=Number(parts.find(p=>p.type==='year')?.value)*12+Number(parts.find(p=>p.type==='month')?.value)-1;
  const cutoff=Math.min(first-1,current);
  const from=isoMonth(cutoff-11),to=isoMonth(cutoff);
  const ids=[...new Set(rows.map(row=>row.unitId))];
  if (capability.unitLimit !== null) {
   const { count, error } = await this.db.getClient().from('consumer_units').select('id',{count:'exact',head:true})
    .eq('organization_id',tenant.organizationId).eq('status','ACTIVE');
   if (error || typeof count !== 'number' || count > capability.unitLimit) {
    throw new ForbiddenException('A quantidade de unidades ativas supera a capacidade contratada. Confira a licença da Inteligência Tarifária.');
   }
  }
  const scoped=await this.db.getClient().from('consumer_units').select('id').eq('organization_id',tenant.organizationId)
   .eq('customer_id',customerId).eq('status','ACTIVE').in('id',ids);
  if(scoped.error||!Array.isArray(scoped.data)||scoped.data.length!==ids.length){
   throw new ForbiddenException('Selecione somente unidades do cliente autorizado.');
  }
  const published=capability.historyAvailable&&rows.some(row=>!row.basis)
   ?await this.financial.published({customerId,from,to},tenant,true):null;
  const references=new Map(published?.breakeven.map(unit=>[unit.unitId,unit.months])??[]);
  const history=(unitId:string)=>references.get(unitId)??[];
  const build=(row:ScenarioRow,offerPrice:string)=>contractingMonth(row.month,history(row.unitId),row.volumeMwh,offerPrice,tax,row.basis);
  const simulated=rows.map(row=>build(row,row.offerPrice));
  const groups=(by:(row:ScenarioRow)=>string)=>{
   const selected=new Map<string,typeof simulated>();
   for(const [i,row] of rows.entries()){
    const group=by(row);
    const list=selected.get(group)??[];
    list.push(simulated[i]);
    selected.set(group,list);
   }
   return Array.from(selected,([scope,values])=>({scope,totals:contractingTotals(values,goal,tax)}));
  };
  const ranking=alternatives.flatMap(offer=>{
   const results=rows.map(row=>build(row,offer.prices[key(row.unitId,row.month)]));
   const totals=contractingTotals(results,goal,tax);
   return totals?.savings==null?[]:[{id:offer.id,name:offer.name,savings:totals.savings,savingsPercent:totals.savingsPercent,
    competitiveness:totals.competitiveness,meetsTarget:totals.savingsPercent!>=Number(goal)/100}];
  }).sort((a,b)=>b.savings-a.savings);
  return {
   methodology:'energyos-breakeven/1',organizationId:tenant.organizationId,customerId,referencePeriod:{from,to},
   inputs:rows,goalPercent:Number(goal)/100,tax:tax?{mode:tax.mode,rate:Number(tax.basisPoints)/100,source:tax.source}:null,
   rows:rows.map((row,i)=>({unitId:row.unitId,month:row.month,profile:simulated[i].reference?.profile??null,
    sources:simulated[i].reference?.sources??[],estimated:simulated[i].reference?.estimated??false,
    totals:contractingTotals([simulated[i]],goal,tax)})),
   months:groups(row=>row.month),years:groups(row=>row.month.slice(0,4)),units:groups(row=>row.unitId),ranking,
   total:contractingTotals(simulated,goal,tax),
  };
 }
}
