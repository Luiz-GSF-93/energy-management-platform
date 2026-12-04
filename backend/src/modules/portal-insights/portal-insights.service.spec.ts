import {PortalInsightsService} from './portal-insights.module';
describe('published client insight authorization',()=>{
 const tenant:any={organizationId:'org',userId:'user',roleId:'role',role:'consulta'};
 function fixture(binding:any={enabled:true,organizationId:'org',customerId:'client'},rows:any[]=[]){
  const rpc=jest.fn().mockResolvedValueOnce({data:binding,error:null}).mockResolvedValueOnce({data:rows,error:null}).mockResolvedValueOnce({data:[],error:null});
  return {rpc,service:new PortalInsightsService({getClient:()=>({rpc})} as any)};
 }
 it('rejects internal and platform callers before reading any data',async()=>{
  const {rpc,service}=fixture();
  await expect(service.read({...tenant,role:'admin_org'},'2026-09','2026-09')).rejects.toThrow();
  await expect(service.read({...tenant,accessMode:'platform'},'2026-09','2026-09')).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
 });
 it('does not read components after entitlement revocation',async()=>{
  const {rpc,service}=fixture({enabled:false});
  await expect(service.read(tenant,'2026-09','2026-09')).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
 });
 it('derives customer from the current entitlement and binds the private RPC',async()=>{
  const {rpc,service}=fixture();
  expect(await service.read(tenant,'2026-09','2026-09')).toMatchObject({customerId:'client',rows:[]});
  expect(rpc.mock.calls[1]).toEqual(['read_eva_published_components',{p_org:'org',p_actor:'user',p_role:'role',p_platform:false,p_portal:true,p_from:'2026-09',p_to:'2026-09',p_customer:'client'}]);
 });
 it('rejects a foreign publication instead of returning any partial data',async()=>{
  const {service}=fixture(undefined,[{customerId:'other',month:'2026-09',unitId:'unit'}]);
  await expect(service.read(tenant,'2026-09','2026-09')).rejects.toThrow();
 });
 it('rejects an excessive or malformed period before accessing the database',async()=>{
  const {service,rpc}=fixture();
  await expect(service.read(tenant,'2025-01','2026-09')).rejects.toThrow();
  await expect(service.read(tenant,'2026-13','2026-13')).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
 });
 it('binds customer declarations to the same authorized period and unit and fails closed on evidence failure',async()=>{
  const before=process.env.PORTAL_PAYMENT_DECLARATIONS_ENABLED;process.env.PORTAL_PAYMENT_DECLARATIONS_ENABLED='true';
  try{
   const {rpc,service}=fixture();rpc.mockResolvedValueOnce({data:[{id:'receipt',unitId:'unit',month:'2026-03',basis:'CLIENT_DECLARATION_NOT_BANK_CONFIRMATION'}],error:null});
   const result=await service.read(tenant,'2026-03','2026-04','unit');expect(result.paymentDeclarations).toHaveLength(1);
   expect(rpc.mock.calls[3]).toEqual(['portal_presentation_action',{p_org:'org',p_actor:'user',p_role:'role',p_action:'payment_evidence',p_id:null,p_body:{from:'2026-03',to:'2026-04',unitId:'unit'}}]);
   const failed=fixture();failed.rpc.mockResolvedValueOnce({data:null,error:{code:'42501'}});await expect(failed.service.read(tenant,'2026-03','2026-04','unit')).rejects.toThrow('Declarações do cliente indisponíveis');
  }finally{if(before===undefined)delete process.env.PORTAL_PAYMENT_DECLARATIONS_ENABLED;else process.env.PORTAL_PAYMENT_DECLARATIONS_ENABLED=before;}
 });
});

describe('published composition month selection',()=>{
 const tenant:any={organizationId:'org',userId:'user',roleId:'role',role:'consulta'};
 it('filters a ready annual response without queueing a unit-month response',async()=>{
  const scope={customerId:'client',units:[{id:'a'},{id:'b'}]};
  const t={...tenant,portalCustomerScope:scope},from='2026-01',to='2026-12';
  const rows=[{unitId:'a',month:'2026-01'},{unitId:'b',month:'2026-01'},{unitId:'a',month:'2026-02'}].map(row=>({...row,composition:[{key:'fees',label:'Honorários',amount:'10.00'}]}));
  const serve=jest.fn().mockResolvedValue({organizationId:'org',customerId:'client',from,to,rows,availableMonths:['2026-01','2026-02'],availableUnits:scope.units});
  const service=new PortalInsightsService({getClient:()=>({rpc:jest.fn().mockResolvedValue({data:[]})})} as any,{register:jest.fn(),enabled:()=>true,serve} as any);
  const result=await service.read(t,'2026-01','2026-02','a','2026-02');
  expect(result.rows).toEqual([rows[2]]);
  expect(result.consolidated).toMatchObject([{amount:'10.00'}]);
  expect(serve).toHaveBeenCalledTimes(1);expect(serve.mock.calls[0][2]).toEqual({from,to});
  await expect(service.read(t,from,to,'outside')).rejects.toMatchObject({status:403});
  expect(serve).toHaveBeenCalledTimes(1);
 });
 it('filters nonconsecutive months on the server and scopes corrections to visible publications',async()=>{
  const rows=['2026-03','2026-04','2026-09'].map((month,i)=>({customerId:'client',month,unitId:'unit',publicationId:'p'+i,sourceHash:'a'.repeat(64),name:'Unit',invoice:'100.00',supplier:'40.00',financial:{aclAfterFees:'150.00',fees:'10.00'}}));
  const rpc=jest.fn().mockResolvedValueOnce({data:{enabled:true,organizationId:'org',customerId:'client'}}).mockResolvedValueOnce({data:rows}).mockResolvedValueOnce({data:[]});
  const result=await new PortalInsightsService({getClient:()=>({rpc})} as any).read(tenant,'2026-01','2026-12','unit',undefined,'2026-03,2026-09');
  expect(result.rows.map((r:any)=>r.month)).toEqual(['2026-03','2026-09']);expect(result.consolidated?.find(p=>p.key==='distributor')?.amount).toBe('200.00');expect(result.availableMonths).toEqual(['2026-03','2026-04','2026-09']);
 });
 it.each(['2026-03,2026-03','2025-12','2026-13',''])('rejects invalid or out-of-period month sets: %s',async months=>{
  const rpc=jest.fn();await expect(new PortalInsightsService({getClient:()=>({rpc})} as any).read(tenant,'2026-01','2026-12',undefined,undefined,months)).rejects.toThrow();expect(rpc).not.toHaveBeenCalled();
 });
});
