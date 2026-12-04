import {PortalPreparedService} from './portal-prepared.service';
import {preparedPayload,preparedQuery,PREPARED_FORMAT} from './portal-prepared.model';
import {portalRequestScope} from '../../common/services/portal-customer-context';
import {parse} from 'node:querystring';
const t:any={organizationId:'org',userId:'actor',roleId:'reader',role:'consulta',permissions:[],scope:'organization'};
const scope={enabled:true,organizationId:'org',userId:'actor',roleId:'reader',customerId:'a',revision:'a'.repeat(32),allUnits:true,units:[{id:'u',name:'Unit',number:'1'}],customers:[{id:'a',name:'A'}]};
describe('Prepared Portal responses',()=>{
 const env={...process.env};afterEach(()=>{process.env={...env};});
 it('accepts500 units and refuses501, duplicate and foreign query keys',()=>{
  const units=Array.from({length:500},(_,i)=>'u-'+i);expect(preparedQuery('prices',{year:'2026',unitIds:units.reverse().join(',')}).unitIds).toBe([...units].sort().join(','));
  for(const unitIds of [units.concat('extra').join(','),'u,u','u,,v'])expect(()=>preparedQuery('prices',{year:'2026',unitIds})).toThrow();
  expect(()=>preparedQuery('prices',{year:'2026',customerId:'other'})).toThrow();
 });
 it.each(['financial','composition','usage'] as const)('bounds %s to12 months without filling gaps',kind=>{
  expect(preparedQuery(kind,{from:'2026-01',to:'2026-12'})).toEqual({from:'2026-01',to:'2026-12'});
  expect(()=>preparedQuery(kind,{from:'2026-01',to:'2027-01'})).toThrow();
 });
 it('accepts valid Express query parameters for consumption and demand',()=>{
  const query=parse('from=2026-01&to=2026-12&unitIds=b,a');
  expect(Object.getPrototypeOf(query)).toBeNull();
  expect(preparedQuery('usage',query)).toEqual({from:'2026-01',to:'2026-12',unitIds:'a,b'});
  expect(()=>preparedQuery('usage',parse('from=2026-01&to=2026-12&customerId=other'))).toThrow('Filtros do Portal inválidos.');
  expect(()=>preparedQuery('usage',parse('from=2026-01&from=2026-02&to=2026-12'))).toThrow('Filtros do Portal inválidos.');
 });
 it('removes personal declarations without mutating original result',()=>{
  const value={rows:[{amount:null}],corrections:['personal'],correctionTotal:'10',paymentDeclarations:['private'],paymentNotice:'personal'};
  expect(preparedPayload('composition',value)).toEqual({rows:[{amount:null}]});expect(value.corrections).toEqual(['personal']);
 });
 it('never computes on HTTP hit, miss or access denial',async()=>{
  process.env.PORTAL_PREPARED_VIEWS_ENABLED='true';const rpc=jest.fn().mockResolvedValue({data:{state:'READY',format:PREPARED_FORMAT,revision:3,payload:{value:'1.00'}}}),live=jest.fn();
  const s=new PortalPreparedService({getClient:()=>({rpc})} as any);
  expect(await s.serve(t,'financial',{from:'2026-01',to:'2026-12'},live)).toMatchObject({value:'1.00',preparedView:{revision:3}});
  rpc.mockResolvedValue({data:{state:'PREPARING'}});await expect(s.serve(t,'financial',{from:'2026-01',to:'2026-12'},live)).rejects.toMatchObject({status:503});
  rpc.mockResolvedValue({error:{code:'42501'}});await expect(s.serve(t,'financial',{from:'2026-01',to:'2026-12'},live)).rejects.toMatchObject({status:403});expect(live).not.toHaveBeenCalled();
 });
 it.each([true,false])('builds with real scoped=%s delegate',async scoped=>{
  process.env.PORTAL_PREPARED_VIEWS_ENABLED='true';const job={key:'k',kind:'financial',organizationId:'org',userId:'actor',roleId:'reader',customerId:'a',scope,scoped,permissions:['real'],query:{from:'2026-01',to:'2026-12'},lease:'lease',generation:2};
  const rpc=jest.fn().mockResolvedValueOnce({data:job}).mockResolvedValue({data:{accepted:true}}),s=new PortalPreparedService({getClient:()=>({rpc})} as any);
  const builder=jest.fn(async(tenant:any)=>{expect(tenant.permissions).toEqual(['real']);expect(portalRequestScope.getStore()).toEqual(scoped?scope:undefined);expect(tenant.portalCustomerScope).toEqual(scoped?scope:undefined);return {value:'1.00'};});
  s.register('financial',builder);s.register('financial',async()=>{throw Error('duplicate provider');});await s.runOnce();expect(builder).toHaveBeenCalledTimes(1);expect(rpc.mock.calls[1][1]).toMatchObject({p_lease:'lease',p_generation:2,p_failed:false});
 });
 it('does not seed disabled presentation or forecast features',async()=>{
  process.env.PORTAL_PREPARED_VIEWS_ENABLED='true';delete process.env.PORTAL_CLIENT_WORKSPACE_ENABLED;delete process.env.ENERGY_FORECAST_ENABLED;
  const rpc=jest.fn().mockResolvedValue({data:null}),s=new PortalPreparedService({getClient:()=>({rpc})} as any);await s.runOnce();
  expect(rpc.mock.calls[1]).toEqual(['portal_prepared_seed',{p_kinds:['financial','composition','prices']}]);
 });
 it('never replays builder after uncertain finish',async()=>{
  process.env.PORTAL_PREPARED_VIEWS_ENABLED='true';const rpc=jest.fn().mockResolvedValueOnce({data:{key:'k',kind:'financial',organizationId:'org',userId:'actor',roleId:'reader',customerId:'a',scope,scoped:true,permissions:[],query:{from:'2026-01',to:'2026-12'},lease:'lease',generation:1}}).mockResolvedValueOnce({error:{code:'network'}}).mockResolvedValue({data:{accepted:false}});
  const s=new PortalPreparedService({getClient:()=>({rpc})} as any),builder=jest.fn(async()=>({value:'1'}));s.register('financial',builder);await s.runOnce();expect(builder).toHaveBeenCalledTimes(1);expect(rpc.mock.calls[2][1]).toMatchObject({p_lease:'lease',p_failed:true});
 });
});
