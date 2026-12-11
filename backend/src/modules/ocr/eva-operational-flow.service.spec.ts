import {EvaOperationalFlowService} from './eva-operational-flow.service';
import {CCEE_DATA_PERMISSIONS} from '../ccee/ccee-data.model';
import {BadRequestException,ConflictException} from '@nestjs/common';
describe('EVA operational worker receipts',()=>{
 const env={...process.env};afterEach(()=>{process.env=env});
 function fixture(){
  process.env={...env,EVA_CCEE_ORCHESTRATION_ENABLED:'true'};
  const run={id:'run',lease_id:'lease',organization_id:'org_default',customer_id:'customer',consumer_unit_id:'unit',month:'2026-01',kind:'CLOSING',claimed_generation:1};
  const document={id:'invoice',fileHash:'a'.repeat(64),ocrReady:true};
  const context:any={run,policy:{organization_id:'org_default',prepare_sources:false,calendar_rules:[]},document,unit:{id:'unit',organization_id:'org_default',customer_id:'customer'},binding:null,discovery:{state:'REPRESENTATION_PENDING'},delegate:{userId:'actor',role:'admin_org',roleId:'role',permissions:[]}};
  const row=(id='saved')=>({id,organization_id:run.organization_id,customer_id:run.customer_id,consumer_unit_id:run.consumer_unit_id,month:run.month,state:'INCOMPLETE',report:{scope:{kind:'UNIT'},unitIds:['unit'],units:[{id:'unit',documentId:document.id,sourceHash:document.fileHash}],approvalEligible:false}});
  const finishes:any[]=[],rpc=jest.fn(async(_name,b):Promise<any>=>{if(b.p_action==='claim')return{data:{run}};if(b.p_action==='context')return{data:context};if(b.p_action==='finish')finishes.push(b.p_body);return{data:{}}});
  const closing={prepare:jest.fn(async(b)=>({row:row(b.requestId)})),history:jest.fn(async()=>({rows:[]}))},ccee={applyCalendar:jest.fn(async()=>({id:'task'}))},costs={prepare:jest.fn(),prepareEqualSplit:jest.fn()};
  const autofill={history:jest.fn(),closingSnapshot:jest.fn()};
  const service=new EvaOperationalFlowService({getClient:()=>({rpc})} as any,closing as any,ccee as any,costs as any,autofill as any);
  return{service,context,run,document,closing,ccee,costs,rpc,finishes,row,autofill};
 }
 function withCcee(difference=false,rule=true,shared=false,incomplete=false){
  const f=fixture();
  const b={id:'binding',organization_id:'org_default',customer_id:'customer',consumer_unit_id:'unit',status:'APPROVED',valid_from:'2025-01-01',valid_to:null,service_scope:['DRI_READ'],dri_tax_id:'11111111000111'};
  f.context.binding=b;
  f.context.delegate.permissions=[CCEE_DATA_PERMISSIONS.view];
  f.context.policy.prepare_sources=true;
  f.context.policy.financial_rules=rule?[{bindingId:b.id,rubrics:['MCP'],sourceReference:'Termo confirmado para alocação integral da rubrica na unidade.'}]:[];
  const job=(id:string,reportId:string,frameId:string,column:string,signed:string)=>({
   id,authorization_id:b.id,kind:'DRI_RESULTS',state:'SUCCEEDED',month:f.run.month+'-01',
   result:{complete:true,data:{month:f.run.month,reportId,frameId,eventCode:id,participantTaxId:b.dri_tax_id,sourceHash:'b'.repeat(64),rows:[{reportId,frameId,columns:['CNPJ DO AGENTE',column],cells:[b.dri_tax_id,signed]}]}}
  });
  const jobs=[
   job('summary','114','451','VALOR A LIQUIDAR PELO AGENTE - V_TOT_LIQUI A,M - (R$)','-20.00'),
   job('detail','56','264','VALOR A LIQUIDAR (R$)',difference?'-21.00':'-20')
  ];
  const original=f.rpc.getMockImplementation()!;
  f.rpc.mockImplementation(async(name,body)=>{
   if(name==='ccee_closing_sources')return {data:{organizationId:b.organization_id,binding:b,jobs,allocationAmbiguous:shared}};
   if(name==='ccee_data_action')return incomplete&&body.p_id==='summary'
    ?{error:{code:'42501'}}
    :{data:{job:jobs.find(j=>j.id===body.p_id),binding:b}};
   return original(name,body);
  });
  return f;
 }
 it('uses the MCP liquidation once when SUM001 and LFN001 agree, before preparing the EVA proposal',async()=>{
  const f=withCcee();
  await f.service.runOnce();
  expect(f.costs.prepare).toHaveBeenCalledTimes(1);
  expect(f.costs.prepare).toHaveBeenCalledWith(expect.anything(),'detail',expect.objectContaining({effect:'COST',confirmed:true,reason:expect.stringContaining('Termo confirmado')}));
  expect(f.costs.prepare.mock.invocationCallOrder[0]).toBeLessThan(f.closing.prepare.mock.invocationCallOrder[0]);
  expect(f.finishes.at(-1).result.notice).toContain('CCEE DRI em rascunho: MCP');
 });
 it.each([
  ['fontes divergentes',true,true,false,false],
  ['regra ausente',false,false,false,false],
  ['alocação compartilhada',false,true,true,false],
  ['fonte local incompleta',false,true,false,true],
 ] as const)('continua a preparação documental com %s',async(_name,difference,rule,shared,incomplete)=>{
  const f=withCcee(difference,rule,shared,incomplete);
  await f.service.runOnce();
  expect(f.costs.prepare).not.toHaveBeenCalled();
  expect(f.closing.prepare).toHaveBeenCalledTimes(1);
  expect(f.finishes.at(-1).result.notice).toContain(incomplete?'todos os resultados locais':'requer conferência');
 });
 it('routes a consolidated rubric only to the atomic equal-share preparation',async()=>{
  const f=withCcee(false,true,true);
  f.context.policy.financial_rules[0].allocationMethod='EQUAL_SPLIT';
  f.costs.prepareEqualSplit.mockResolvedValue({allocated:true,unitCount:2});
  await f.service.runOnce();
  expect(f.costs.prepareEqualSplit).toHaveBeenCalledWith(expect.anything(),'detail',f.run.month,'b'.repeat(64));
  expect(f.costs.prepare).not.toHaveBeenCalled();
  expect(f.closing.prepare).toHaveBeenCalledTimes(1);
 });
 it('continues documentary preparation if one recipient unit lacks authorization',async()=>{
  const f=withCcee(false,true,true);
  f.context.policy.financial_rules[0].allocationMethod='EQUAL_SPLIT';
  f.costs.prepareEqualSplit.mockRejectedValue(new ConflictException());
  await f.service.runOnce();
  expect(f.costs.prepare).not.toHaveBeenCalled();
  expect(f.closing.prepare).toHaveBeenCalledTimes(1);
  expect(f.finishes.at(-1).result.notice).toContain('requer conferência');
 });
 it('preserves existing costs and continues the proposal after a known conflict',async()=>{
  const f=withCcee();
  f.costs.prepare.mockRejectedValue(new ConflictException());
  await f.service.runOnce();
  expect(f.closing.prepare).toHaveBeenCalledTimes(1);
  expect(f.finishes.at(-1).result.notice).toContain('custo já existente');
 });
 it('rejects a malformed submission before refreshing or writing any financial source',async()=>{const f=fixture();const t:any={organizationId:'org_default',userId:'actor',role:'operacional'};await expect(f.service.action(t,'submit',{consumerUnitId:'bad',month:'2026-01',requestId:'bad',reason:'Confirmed review of current source',confirmed:true})).rejects.toBeInstanceOf(BadRequestException);expect(f.closing.prepare).not.toHaveBeenCalled();expect(f.rpc).not.toHaveBeenCalled();});
 it('rejects an unconfirmed cost coverage before any write',async()=>{const f=fixture();const t:any={organizationId:'org_default',userId:'actor',role:'admin_org'};const id='11111111-1111-4111-8111-111111111111';await expect(f.service.action(t,'ack_costs',{consumerUnitId:id,month:'2026-01',requestId:id,costId:id,revision:1,reason:'Current cost source confirmed by reviewer',confirmed:false})).rejects.toBeInstanceOf(BadRequestException);expect(f.rpc).not.toHaveBeenCalled();});
 it('does not let an operator reconcile interrupted financial sources',async()=>{const f=fixture(),id='11111111-1111-4111-8111-111111111111';await expect(f.service.action({organizationId:'org_default',userId:'operator',role:'operacional'} as any,'reconcile',{consumerUnitId:id,month:'2026-01',flowId:id,requestId:id,reason:'Confirmed original source before recovery',confirmed:true})).rejects.toThrow('administrador');expect(f.rpc).not.toHaveBeenCalled();});
 it('does not reconcile when the freshly inspected source differs from the interrupted reservation',async()=>{const f=fixture(),id='11111111-1111-4111-8111-111111111111';f.rpc.mockImplementation(async()=>({data:{runs:[{id,consumer_unit_id:id,month:'2026-01',state:'UNKNOWN',kind:'CLOSING'}]}}) as any);f.autofill.history.mockResolvedValue({rows:[{id:'prior',state:'RUNNING',source_basis:'a'.repeat(64),source_hash:'c'.repeat(64)}]});f.autofill.closingSnapshot.mockResolvedValue({available:true,basis:'b'.repeat(64),sourceHash:'c'.repeat(64)});await expect(f.service.action({organizationId:'org_default',userId:'admin',role:'admin_org'} as any,'reconcile',{consumerUnitId:id,month:'2026-01',flowId:id,requestId:id,reason:'Confirmed original source before recovery',confirmed:true})).rejects.toThrow('origem mudou');expect(f.rpc.mock.calls.some(([name])=>name==='eva_flow_reconcile_interrupted')).toBe(false);expect(f.closing.prepare).not.toHaveBeenCalled();});
 it('does nothing while the feature is disabled',async()=>{const f=fixture();process.env.EVA_CCEE_ORCHESTRATION_ENABLED='false';await f.service.runOnce();expect(f.rpc).not.toHaveBeenCalled();});
 it('does not block documentary preparation for a missing private CCEE binding',async()=>{const f=fixture();await f.service.runOnce();expect(f.closing.prepare).toHaveBeenCalledTimes(1);expect(f.finishes.at(-1)).toMatchObject({state:'SUCCEEDED',result:{needsReview:true,binding:{state:'REPRESENTATION_PENDING'}}});expect(f.ccee.applyCalendar).not.toHaveBeenCalled();expect(f.costs.prepare).not.toHaveBeenCalled();});
 it('waits for the existing OCR, without a provider dependency or paid retry',async()=>{const f=fixture();f.document.ocrReady=false;await f.service.runOnce();expect(f.closing.prepare).not.toHaveBeenCalled();expect(f.finishes.at(-1).state).toBe('WAITING');});
 it('does not race an active intake preparation',async()=>{const f=fixture();f.context.intakeActive=true;await f.service.runOnce();expect(f.closing.prepare).not.toHaveBeenCalled();expect(f.finishes.at(-1).state).toBe('WAITING');});
 it('reconciles a timed-out write through the exact persisted request',async()=>{const f=fixture();f.closing.prepare.mockImplementation(async(b)=>{f.closing.history.mockResolvedValue({rows:[f.row(b.requestId)]} as any);throw Error('TIMEOUT')});await f.service.runOnce();expect(f.closing.prepare).toHaveBeenCalledTimes(1);expect(f.finishes.at(-1).state).toBe('SUCCEEDED');});
 it('does not use a different old closing as a timeout receipt',async()=>{const f=fixture();f.closing.prepare.mockRejectedValue(Error('TIMEOUT'));f.closing.history.mockResolvedValue({rows:[f.row('unrelated')]} as any);await f.service.runOnce();expect(f.finishes.at(-1).state).toBe('UNKNOWN');expect(f.closing.prepare).toHaveBeenCalledTimes(1);});
 it('keeps a known source validation in waiting rather than calling it an uncertain write',async()=>{const f=fixture();f.closing.prepare.mockRejectedValue(new BadRequestException('Source requires review'));await f.service.runOnce();expect(f.finishes.at(-1).state).toBe('WAITING');});
 it('stops a foreign unit before any draft writes',async()=>{const f=fixture();f.context.unit.organization_id='foreign';await f.service.runOnce();expect(f.closing.prepare).not.toHaveBeenCalled();expect(f.finishes.at(-1)).toMatchObject({state:'WAITING',error:'FLOW_SCOPE_CHANGED'});});
 it('associates approved calendar rules through the existing guarded service only',async()=>{const f=fixture();f.run.kind='UNIT_SYNC';f.context.binding={id:'binding',organization_id:'org_default',customer_id:'customer',consumer_unit_id:'unit',status:'APPROVED',valid_from:'2025-01-01',valid_to:null,service_scope:['AGENDA']};f.context.policy.calendar_rules=[{bindingId:'binding',codes:['one','two'],responsibleId:'owner',sourceReference:'Reviewed applicability source'}];f.context.calendarItems=[{id:'1',versionId:'calendar',code:'one',month:'2026-01'},{id:'2',versionId:'calendar',code:'two',month:'2026-01'},{id:'3',versionId:'calendar',code:'unapproved',month:'2026-01'}];await f.service.runOnce();expect(f.ccee.applyCalendar).toHaveBeenCalledTimes(2);expect(f.rpc.mock.calls.filter(([,b])=>b.p_action==='begin_write')).toHaveLength(1);expect(f.closing.prepare).not.toHaveBeenCalled();});
});
