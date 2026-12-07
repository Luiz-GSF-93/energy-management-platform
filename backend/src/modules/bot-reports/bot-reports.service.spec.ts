import {BotReportsService,reportPeriod} from './bot-reports.service';
import {PERMISSIONS as P} from '../../common/constants/permissions';
const t:any={organizationId:'org',userId:'actor',roleId:'role',role:'consulta',scope:'organization',permissions:[P.INTELLIGENCE_AI_USE,P.DOCUMENTS_REPORTS_VIEW]};
function fixture(forecastEnabled=false){const rpc=jest.fn(async()=>({data:{customerId:'c1',units:[],groups:[]},error:null}));const license={available:jest.fn(async()=>true)},ai={interpret:jest.fn()},reports={one:jest.fn()},financial={reports:jest.fn(),portalApprovedPublications:jest.fn(async()=>[])},rag={retrieve:jest.fn(),retrieveClient:jest.fn()};const forecast={list:jest.fn()};const service=new BotReportsService({getClient:()=>({rpc})} as any,reports as any,financial as any,license as any,rag as any,ai as any,forecast as any,{get:()=>forecastEnabled?'true':false} as any);return {rpc,license,ai,reports,financial,rag,forecast,service};}
describe('Isolated report and client authorization',()=>{
 it('rejects oversized client conversation memory before loading reports or calling a model',async()=>{const old=process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED;process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED='true';try{const f=fixture();await expect(f.service.ask({question:'E por dentro?',unitId:'ea1f0660-a111-4111-8111-111111111111',from:'2026-01',to:'2026-01',kind:'FINANCIAL',memory:Array(9).fill('ICMS?')},t,'client')).rejects.toThrow('oito');expect(f.rpc).not.toHaveBeenCalled();expect(f.ai.interpret).not.toHaveBeenCalled();}finally{if(old===undefined)delete process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED;else process.env.PORTAL_FINANCIAL_DETAIL_V2_ENABLED=old;}});

 it.each([{...t,permissions:[]},{...t,accessMode:'platform_operation'},{...t,role:'gestor'},{...t,scope:'global'}])('rejects invalid portal context before data or AI calls',async ctx=>{const f=fixture();await expect(f.service.clientUnits('2026-01','2026-02',ctx)).rejects.toThrow();expect(f.rpc).not.toHaveBeenCalled();expect(f.ai.interpret).not.toHaveBeenCalled();});
 it('derives customer from live membership, never from request',async()=>{const f=fixture();await f.service.clientUnits('2026-01','2026-02',t);expect(f.rpc).toHaveBeenCalledWith('bot_energy_client_reports',{p_org:'org',p_actor:'actor',p_role:'role',p_from:'2026-01',p_to:'2026-02',p_unit:null});await expect(f.service.ask({question:'Resultados?',unitId:'123',from:'2026-01',to:'2026-02',kind:'FINANCIAL',customerId:'other'},t,'client')).rejects.toThrow();expect(f.ai.interpret).not.toHaveBeenCalled();});
 it('rechecks revoked live membership and licence before subsequent queries',async()=>{const f=fixture();await f.service.clientUnits('2026-01','2026-02',t);f.rpc.mockResolvedValueOnce({data:null,error:{code:'42501'}} as any);await expect(f.service.clientUnits('2026-01','2026-02',t)).rejects.toThrow();f.license.available.mockResolvedValueOnce(false);await expect(f.service.clientUnits('2026-01','2026-02',t)).rejects.toThrow('licença');expect(f.ai.interpret).not.toHaveBeenCalled();});
 it.each([['2026-13','2026-13'],['2026-03','2026-01'],['2025-01','2026-01'],['anything','2026-01']])('rejects invalid or overlong periods %s %s',(from,to)=>expect(()=>reportPeriod(from,to)).toThrow());
 it('does not route a consulta user to backoffice or use draft norms',async()=>{const f=fixture();await expect(f.service.ask({question:'Qual regra?',reportId:'123',kind:'OPERATIONAL'},t,'backoffice')).rejects.toThrow();expect(f.reports.one).not.toHaveBeenCalled();expect(f.ai.interpret).not.toHaveBeenCalled();});
});

describe('Direct answers from scoped prepared consumption',()=>{
 const unitId='ea1f0660-a111-4111-8111-111111111111';
 const view={state:'AVAILABLE',years:[{rows:[{month:'2026-10',previousKwh:'100',publishedKwh:'125',simulatedKwh:'120',difference:{kwh:'25',percent:'25'},simulatedBy:'FORECAST_ENGINE'}]}]};
 const base={unitId,from:'2026-01',to:'2026-12',kind:'OPERATIONAL'};
 it.each([
  ['Qual foi o consumo em outubro de 2026?','125 kWh'],
  ['Qual a previsão de consumo para outubro?','120 kWh'],
  ['Qual foi a variação percentual de consumo em 10/2026?','25%'],
 ])('answers %s from the prepared row without reports or AI',async(question,value)=>{
  const f=fixture(true);f.forecast.list.mockResolvedValue({preparedView:{},currentPlanning:[{unitId,annualComparison:view}]});
  const result=await f.service.ask({...base,question},t,'client');
  expect(result).toMatchObject({state:'READY',answer:expect.stringContaining(value)});expect(f.forecast.list).toHaveBeenCalledWith(t,unitId);
  expect(f.rpc).not.toHaveBeenCalled();expect(f.ai.interpret).not.toHaveBeenCalled();expect(f.rag.retrieveClient).not.toHaveBeenCalled();
 });
 it('answers two named months before loading live reports and rejects a unit outside the portal binding',async()=>{
  const f=fixture(true),question='Qual a variação entre os meses setembro e outubro de 2026?';
  const comparison={state:'AVAILABLE',years:[{rows:[{month:'2026-09',publishedKwh:'100'},{month:'2026-10',publishedKwh:'125'}]}]};
  f.forecast.list.mockResolvedValue({preparedView:{},currentPlanning:[{unitId,annualComparison:comparison}]});
  f.rpc.mockResolvedValueOnce({data:{organizationId:'org',customerId:'customer',units:[{id:unitId}]},error:null} as any);
  await expect(f.service.ask({...base,question},t,'client')).resolves.toMatchObject({state:'READY',answer:expect.stringContaining('25 kWh (25%)')});
  expect(f.rpc.mock.calls).toHaveLength(1);
  expect(f.ai.interpret).not.toHaveBeenCalled();
  f.rpc.mockResolvedValueOnce({data:{organizationId:'org',customerId:'customer',units:[]},error:null} as any);
  await expect(f.service.ask({...base,question},t,'client')).rejects.toThrow('fora do acesso autorizado');
  expect(f.forecast.list).toHaveBeenCalledTimes(1);
 });
 it('never uses a prepared comparison for a different unit',async()=>{
  const f=fixture(true);f.forecast.list.mockResolvedValue({preparedView:{},currentPlanning:[{unitId:'other-unit',annualComparison:view}]});
  f.rpc.mockResolvedValueOnce({data:null,error:{code:'42501'}} as any);
  await expect(f.service.ask({...base,question:'Qual foi o consumo em outubro de 2026?'},t,'client')).rejects.toThrow('Vínculo');
  expect(f.ai.interpret).not.toHaveBeenCalled();
 });
});

describe('Published backoffice report integration',()=>{
 const id='ea1f0660-a111-4111-8111-111111111111';
 const backoffice={...t,role:'operacional',permissions:[...t.permissions,P.ORGANIZATION_CONTRACTS_VIEW]};
 function reportFixture(){const f=fixture();const publication={id:'g1',payloadHash:'hash1',version:1};f.reports.one.mockResolvedValue({body:{header:{customerId:'c1',unitId:'u1',unitName:'Minha unidade'},period:{from:'2026-01',to:'2026-01'},publications:[publication],annualProjection:null}});f.financial.reports.mockResolvedValue({primary:{period:{from:'2026-01',to:'2026-01'},coverage:{publishedMonths:1,requestedMonths:1,missingMonths:[]},publications:[publication],months:[],totals:null,invoices:[{unitId:'u1',month:'2026-01',groupId:'g1',version:1,payloadHash:'hash1',measurements:{measurements:{consumptionTotal:'50',demandPeak:'10'}}}],unitRows:[]}});f.ai.interpret.mockResolvedValue({state:'READY',answer:'Consumo publicado'});return f;}
 it('links the three report views to scoped current publication evidence',async()=>{for(const kind of ['OPERATIONAL','FINANCIAL','EXECUTIVE']){const f=reportFixture();const r=await f.service.ask({question:'Qual meu consumo?',reportId:id,kind},backoffice,'backoffice');expect(r.state).toBe('READY');expect(f.financial.reports).toHaveBeenCalledWith({from:'2026-01',to:'2026-01',customerId:'c1',unitId:'u1'},backoffice);expect(f.ai.interpret.mock.calls[0][2].some((e:any)=>e.id==='measurement-2026-01-consumptionTotal')).toBe(true);expect(f.rag.retrieve).not.toHaveBeenCalled();}}
 );
 it('abstains on unreleased norms and never sends draft normative content to AI',async()=>{const f=reportFixture();f.rag.retrieve.mockResolvedValue({state:'NO_EVIDENCE',evidence:[],sources:[]});const r=await f.service.ask({question:'Como corrigir o fator de potência?',reportId:id,kind:'OPERATIONAL'},backoffice,'backoffice');expect(r.state).toBe('NO_EVIDENCE');expect(f.ai.interpret).not.toHaveBeenCalled();});
 it('does not replace a historical report with newer publications or answer for another period',async()=>{let f=reportFixture();f.financial.reports.mockResolvedValue({primary:{publications:[{id:'g2',payloadHash:'hash2',version:2}]}});await expect(f.service.ask({question:'Consumo?',reportId:id,kind:'OPERATIONAL'},backoffice,'backoffice')).rejects.toThrow('recente');expect(f.ai.interpret).not.toHaveBeenCalled();f=reportFixture();expect((await f.service.ask({question:'Qual maior consumo no ano 2026?',reportId:id,kind:'OPERATIONAL'},backoffice,'backoffice')).state).toBe('CONTEXT_REQUIRED');expect(f.ai.interpret).not.toHaveBeenCalled();});
 it('rechecks publication before and after interpretation, blocking a revoked answer',async()=>{
  const f=reportFixture(),revalidate=jest.fn(async()=>{});revalidate.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('Publication revoked'));
  Object.assign(f.rag,{revalidate});f.rag.retrieve.mockResolvedValue({state:'READY',evidence:[{id:'regulation-test',label:'Norma',value:'Regra',source:'CCEE'}],sources:[],publicationProofs:[{publicationId:'test',eventId:'test'}]});
  await expect(f.service.ask({question:'Como corrigir o fator de potência?',reportId:id,kind:'OPERATIONAL'},backoffice,'backoffice')).rejects.toThrow('Publication revoked');expect(revalidate).toHaveBeenCalledTimes(2);expect(f.ai.interpret).toHaveBeenCalledTimes(1);
 }); it('suppresses a normative report answer without a cited official source',async()=>{
  const f=reportFixture();Object.assign(f.rag,{revalidate:async()=>{}});f.rag.retrieve.mockResolvedValue({state:'READY',evidence:[{id:'regulation-test',label:'Norma',value:'Regra',source:'CCEE'}],sources:[{id:'regulation-test',title:'PdC',section:'3.1',url:'https://www.ccee.org.br/test.pdf',version:'1',validFrom:'2025-01-01',validTo:null,page:1}],publicationProofs:[{publicationId:'test',eventId:'test'}]});
  const r=await f.service.ask({question:'Como corrigir o fator de potência?',reportId:id,kind:'OPERATIONAL'},backoffice,'backoffice');expect(r.state).toBe('NO_EVIDENCE');expect(r).not.toHaveProperty('answer');
 });});
