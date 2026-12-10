import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header,
  Injectable, Module, Param, ParseUUIDPipe, Post, Query, ServiceUnavailableException,
} from '@nestjs/common';
import {PERMISSIONS as P} from '../../common/constants/permissions';
import {Tenant} from '../../common/decorators/tenant.decorator';
import type {TenantContext} from '../../common/interfaces/tenant-context.interface';
import {resolvePortalUnits} from '../../common/services/portal-selected-units';
import {SupabaseService} from '../../services/supabase.service';
import {calculateManualHistory,historicalMonth,matchingHistoricalTariffs,moneyFields,quantityFields} from './manual-history-calculation';
import type {ManualTariff,ManualValues,TariffContext} from './manual-history-calculation';

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const unitKey = /^[\w-]{1,100}$/;
const unitsColumns = 'id,customer_id,name,distributor,tariff_group,tariff_subgroup,tariff_modality,consumption_class';
type Unit = TariffContext & {id:string;customer_id:string;name:string};
type Version = {id:string;unit_id:string;month:string;version:number;state:string;input:ManualValues;result:ReturnType<typeof calculateManualHistory>;reviewed_at:string|null};
const publicColumns = 'id,unit_id,month,version,state,input,result,reviewed_at';
const publicReason = 'Fechamento histórico realizado manualmente, sem uso do módulo EVA.';

function note(value:unknown,min:number) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > 1000) {
    throw new BadRequestException(`Informe um texto entre ${min} e 1.000 caracteres.`);
  }
  return value.trim();
}
function validPeriod(year:unknown) {
  if (year !== '2024' && year !== '2025') throw new BadRequestException('Selecione 2024 ou 2025.');
  return year;
}
function checkedFields(raw:unknown):ManualValues {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new BadRequestException('Informe as medições e custos.');
  const values = raw as Record<string,unknown>;
  const {aclTaxesIncluded,wasteIncluded} = values;
  if (typeof aclTaxesIncluded !== 'boolean' || typeof wasteIncluded !== 'boolean' ||
      Object.keys(values).some(key => !['aclTaxesIncluded','wasteIncluded','billedDays',...quantityFields,...moneyFields].includes(key))) {
    throw new BadRequestException('Confira os campos e a composição dos valores.');
  }
  const result:ManualValues = {aclTaxesIncluded,wasteIncluded};
  if (values.billedDays !== undefined) {
    if (typeof values.billedDays !== 'string' || !/^(?:[1-9]|[1-5][0-9]|6[0-2])$/.test(values.billedDays)) {
      throw new BadRequestException('Informe de 1 a 62 dias faturados.');
    }
    result.billedDays = values.billedDays;
  }
  for (const field of [...quantityFields,...moneyFields]) {
    const value = values[field];
    if (value === undefined) continue;
    const digits = (moneyFields as readonly string[]).includes(field) ? 2 : 6;
    if (typeof value !== 'string' || !new RegExp(`^(0|[1-9][0-9]{0,9})(\\.[0-9]{1,${digits}})?$`).test(value)) {
      throw new BadRequestException('Informe números decimais válidos, sem separador de milhar.');
    }
    result[field] = value;
  }
  const required = ['peakKwh','offPeakKwh','tusd','aclEnergy','ccee','fees',
    ...(aclTaxesIncluded ? [] : ['icms','pis','cofins']),...(wasteIncluded ? [] : ['waste'])] as (keyof ManualValues)[];
  if (required.some(key => result[key] === undefined)) throw new BadRequestException('Preencha consumo e custos obrigatórios. Informe zero somente quando comprovado.');
  return result;
}

@Injectable()
class ManualHistoryService {
  constructor(private readonly db:SupabaseService) {}

  private internal(t:TenantContext, permission:string) {
    if (t.accessMode || !['admin_org','gestor','operacional'].includes(t.role) || !t.permissions.includes(permission)) {
      throw new ForbiddenException('Acesso de Backoffice indisponível.');
    }
  }

  private fail(error:{code?:string}|null) {
    if (!error) return;
    if (error.code === '42501') throw new ForbiddenException('Sua permissão ou o vínculo da unidade mudou.');
    if (['23505','40001'].includes(error.code??'')) throw new ConflictException('Já existe um lançamento em conferência ou publicado. Atualize a lista.');
    if (error.code === '22023') throw new BadRequestException('Confira os dados e as confirmações da decisão.');
    throw new ServiceUnavailableException('Histórico manual indisponível. Tente novamente.');
  }

  async units(t:TenantContext) {
    this.internal(t,P.ORGANIZATION_CONTRACTS_VIEW);
    const db = this.db.getClient();
    const [units,customers] = await Promise.all([
      db.from('consumer_units').select(unitsColumns).eq('organization_id',t.organizationId).eq('status','ACTIVE').order('name'),
      db.from('customers').select('id,company_name').eq('organization_id',t.organizationId).eq('status','ACTIVE').is('deleted_at',null).order('company_name'),
    ]);
    this.fail(units.error); this.fail(customers.error);
    const names = new Map((customers.data as {id:string;company_name:string}[]??[]).map(c=>[c.id,c.company_name]));
    return (units.data as Unit[]??[]).filter(u=>names.has(u.customer_id)).map(u=>({...u,company:names.get(u.customer_id)}));
  }

  private async unit(t:TenantContext,id:string) {
    if (!unitKey.test(id??'')) throw new BadRequestException('Selecione a unidade.');
    const result = await this.db.getClient().from('consumer_units').select(unitsColumns)
      .eq('organization_id',t.organizationId).eq('status','ACTIVE').eq('id',id).maybeSingle();
    this.fail(result.error);
    if (!result.data) throw new ForbiddenException('Unidade indisponível.');
    return result.data as Unit;
  }

  async list(t:TenantContext,id:string,year:unknown) {
    this.internal(t,P.ORGANIZATION_CONTRACTS_VIEW);
    const y = validPeriod(year),unit = await this.unit(t,id);
    const result = await this.db.getClient().from('manual_retroactive_history').select('*')
      .eq('organization_id',t.organizationId).eq('customer_id',unit.customer_id).eq('unit_id',unit.id)
      .gte('month',y+'-01').lte('month',y+'-12').order('month',{ascending:false}).order('version',{ascending:false}).limit(120);
    this.fail(result.error);
    return result.data??[];
  }

  async queue(t:TenantContext) {
    this.internal(t,P.ORGANIZATION_CONTRACTS_VIEW);
    if (!['admin_org','gestor'].includes(t.role)) throw new ForbiddenException('A fila exige Gestor ou Administrador.');
    const result = await this.db.getClient().from('manual_retroactive_history')
      .select('id,unit_id,month,version').eq('organization_id',t.organizationId).eq('state','REVIEW')
      .order('created_at').limit(100);
    this.fail(result.error);
    return result.data??[];
  }

  private async tariffs(t:TenantContext,unit:Unit,month:string) {
    if (!historicalMonth.test(month??'')) throw new BadRequestException('Informe uma competência de 2024 ou 2025.');
    const result = await this.db.getClient().from('tariff_library_versions').select('id,root_id,version,profile')
      .eq('organization_id',t.organizationId).filter('profile->>startDate','lte',month+'-01').filter('profile->>endDate','gte',month+'-01');
    this.fail(result.error);
    return matchingHistoricalTariffs((result.data??[]) as ManualTariff[],unit,month);
  }

  async listTariffs(t:TenantContext,id:string,month:string) {
    this.internal(t,P.ORGANIZATION_CONTRACTS_VIEW);
    return (await this.tariffs(t,await this.unit(t,id),month)).map(({id,version,profile})=>({
      id,version,source:profile.source,treatment:profile.taxTreatment,
    }));
  }

  async submit(t:TenantContext,body:Record<string,unknown>) {
    const permission=t.role==='operacional'&&!t.permissions.includes(P.ORGANIZATION_CONTRACTS_CREATE)
      ? P.ORGANIZATION_CONTRACTS_UPDATE : P.ORGANIZATION_CONTRACTS_CREATE;
    this.internal(t,permission);
    if (!body || typeof body.unitId !== 'string' || typeof body.month !== 'string' || !historicalMonth.test(body.month) ||
        typeof body.requestId !== 'string' || !uuid.test(body.requestId) ||
        (body.tariffId !== null && (typeof body.tariffId !== 'string' || !uuid.test(body.tariffId)))) {
      throw new BadRequestException('Confira a competência e a tabela ACR selecionada.');
    }
    const unit = await this.unit(t,body.unitId);
    const choices = await this.tariffs(t,unit,body.month);
    const tariff = choices.find(row=>row.id===body.tariffId);
    if (body.tariffId !== null && !tariff) throw new ConflictException('A tabela da competência mudou. Consulte novamente.');
    const input = checkedFields(body.values);
    const result = calculateManualHistory(input,unit.tariff_modality,tariff);
    return this.write(t,body.requestId,'submit',{unitId:unit.id,month:body.month,input,result,
      sourceReference:note(body.sourceReference,5),justification:note(body.justification,20)});
  }

  async decide(t:TenantContext,id:string,body:Record<string,unknown>) {
    this.internal(t,P.ORGANIZATION_CONTRACTS_UPDATE);
    if (!['admin_org','gestor'].includes(t.role)) throw new ForbiddenException('A decisão exige Gestor ou Administrador.');
    if (!body || (body.action!=='publish' && body.action!=='return')) throw new BadRequestException('Selecione uma decisão.');
    return this.write(t,id,body.action,{reason:note(body.reason,20),confirmed:body.confirmed===true,confirmMissingSavings:body.confirmMissingSavings===true});
  }

  private async write(t:TenantContext,id:string,action:string,payload:object) {
    const response = await this.db.getClient().rpc('manual_history_write',{
      p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_id:id,p_action:action,p_payload:payload,
    });
    this.fail(response.error);
    return response.data;
  }

  async published(t:TenantContext,year:unknown,unitIds:unknown) {
    if (t.role!=='consulta' || t.accessMode) throw new ForbiddenException('Use o Portal do cliente.');
    const y = validPeriod(year),db = this.db.getClient();
    const [binding,ids] = await Promise.all([
      db.rpc('client_portal_entitlement',{p_org:t.organizationId,p_actor:t.userId,p_role:t.roleId,p_module:'reports'}),
      resolvePortalUnits(db,t,unitIds),
    ]);
    const customer = binding.data?.customerId;
    if (binding.error || binding.data?.enabled!==true || binding.data?.organizationId!==t.organizationId ||
        !customer || !ids?.length) throw new ForbiddenException('Licença ou unidades do Portal indisponíveis.');
    const groups=Array.from({length:Math.ceil(ids.length/75)},(_,i)=>ids.slice(i*75,(i+1)*75));
    const pages=await Promise.all(groups.map(group=>db.from('manual_retroactive_history').select(publicColumns)
      .eq('organization_id',t.organizationId).eq('customer_id',customer).eq('state','PUBLISHED').in('unit_id',group)
      .gte('month',y+'-01').lte('month',y+'-12').order('month').order('unit_id')));
    const rows=pages.flatMap(page=>{this.fail(page.error);return (page.data??[]) as Version[];});
    rows.sort((a,b)=>a.month.localeCompare(b.month)||a.unit_id.localeCompare(b.unit_id));
    return {organizationId:t.organizationId,customerId:customer,year:y,rows:rows.map(row=>{
      const {tariff,lines,issues,...totals} = row.result;
      return {...row,result:totals,justification:publicReason};
    })};
  }
}

@Controller('manual-history')
class ManualHistoryController {
  constructor(private readonly service:ManualHistoryService) {}
  @Get('units') @Header('Cache-Control','private, no-store') units(@Tenant() t:TenantContext) { return this.service.units(t); }
  @Get('tariffs') @Header('Cache-Control','private, no-store') tariffs(@Tenant() t:TenantContext,@Query('unitId') id:string,@Query('month') month:string) { return this.service.listTariffs(t,id,month); }
  @Get('queue') @Header('Cache-Control','private, no-store') queue(@Tenant() t:TenantContext) { return this.service.queue(t); }
  @Get() @Header('Cache-Control','private, no-store') list(@Tenant() t:TenantContext,@Query('unitId') id:string,@Query('year') year:string) { return this.service.list(t,id,year); }
  @Post() submit(@Tenant() t:TenantContext,@Body() body:Record<string,unknown>) { return this.service.submit(t,body); }
  @Post(':id/decision') decide(@Tenant() t:TenantContext,@Param('id',ParseUUIDPipe) id:string,@Body() body:Record<string,unknown>) { return this.service.decide(t,id,body); }
}

@Controller('portal/manual-history')
class PortalManualHistoryController {
  constructor(private readonly service:ManualHistoryService) {}
  @Get() @Header('Cache-Control','private, no-store')
  published(@Tenant() t:TenantContext,@Query('year') year:string,@Query('unitIds') unitIds:string) { return this.service.published(t,year,unitIds); }
}

@Module({providers:[SupabaseService,ManualHistoryService],controllers:[ManualHistoryController,PortalManualHistoryController]})
export class ManualHistoryModule {}
