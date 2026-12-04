import {energyPriceDashboard,preparedEnergyPriceFacts} from './energy-price-dashboard';
import {EnergyPriceService} from './energy-price.service';
import {reviewDigest} from '../contracts/services/review-snapshots.service';
const units=[{id:'u1',name:'Unit 1',customerId:'c1',customerName:'Client'},{id:'u2',name:'Unit 2',customerId:'c1',customerName:'Client'}];
const baseline={state:'AVAILABLE',submarket:'SE_CO',annualKwh:'12000',annualGrossTe:'7200.00',annualNetTe:'3600.00',contractNetBrlMwh:'225.50'};
function source(){const preparations=Object.fromEntries(units.map((u,i)=>[u.id,{measurements:{validatedVersion:{measurements:{consumptionPeak:'100',consumptionOffPeak:'900',consumptionTotal:'1000'}}},contractSupplierCost:{status:'READY',month:'2026-01',requirements:[],taxTreatment:'GROSS',totalAmount:i?'400.00':'200.00'},operationalComposition:{scenarios:[{scenario:'ACL',status:'AVAILABLE',supplier:i?'400.00':'200.00'}]}}]));const payload={sources:{organizationId:'o1',customerId:'c1',month:'2026-01'},financial:{status:'AVAILABLE',units},preparations};return {units,customerId:'c1',studies:[],baselines:units.map(u=>({unitId:u.id,payload:baseline})),financial:units.map(u=>({unitId:u.id,month:'2026-01',payload,hash:reviewDigest(payload)})),pld:[{month:'2026-01',submarket:'SE_CO',value:'180.123456'}],canPublish:false};}
describe('scoped price dashboard',()=>{
 it('uses safe prepared unit facts for a new filter and does not reveal the internal snapshot',async()=>{
  const facts=preparedEnergyPriceFacts('o1',source(),true);
  expect(JSON.stringify(facts)).not.toMatch(/preparations|financial_payload|validatedVersion/);
  const serve=jest.fn().mockResolvedValue({...energyPriceDashboard('o1',2026,source(),true),preparedPriceFacts:facts});
  const prepared={enabled:()=>true,register:jest.fn(),serve};
  const pricing=new EnergyPriceService({} as any,{requireEntitlement:jest.fn()} as any,prepared as any);
  const context={organizationId:'o1',role:'consulta',userId:'u',roleId:'reader',portalCustomerScope:{customerId:'c1',units}} as any;
  const response=await pricing.read({year:'2026',unitId:'u2'},context,true);
  expect(response.units).toEqual([units[1]]);expect(response.months[0]).toMatchObject({acl:'400.00',pld:'180.12',totalUnits:1});
  expect(response).not.toHaveProperty('preparedPriceFacts');
  expect(serve).toHaveBeenCalledTimes(1);expect(serve.mock.calls[0][2]).toEqual({year:'2026'});
  await expect(pricing.read({year:'2026',unitId:'foreign'},context,true)).rejects.toMatchObject({status:403});
  expect(serve).toHaveBeenCalledTimes(1);
 });
 it('weights published PLD by modern invoice consumption even without a legacy supplier tax base',()=>{const s:any=source();s.workspaceV2=true;s.baselines=[];s.financial=[];s.submarkets=units.map((u,i)=>({unitId:u.id,month:'2026-01',submarket:i?'S':'SE_CO'}));s.evaDetails=units.map((u,i)=>({unitId:u.id,customerId:'c1',month:'2026-01',prices:{kwh:i?'3000':'1000',acrNet:'400.00',aclNet:null,aclObserved:'200.00'}}));s.pld=[{month:'2026-01',submarket:'SE_CO',value:'100'},{month:'2026-01',submarket:'S',value:'300'}];expect(energyPriceDashboard('o1',2026,s,true).months[0]).toMatchObject({pld:'250.00',acl:'200.00',scorePercent:null});});

 it('shows observed supplier price and official PLD without an annual study, but never a net score without tax evidence',()=>{const s:any=source();s.workspaceV2=true;s.baselines=[];s.submarkets=units.map(u=>({unitId:u.id,month:'2026-01',submarket:'SE_CO'}));s.evaDetails=units.map(u=>({unitId:u.id,customerId:'c1',month:'2026-01',prices:{kwh:'1000',acrNet:'400.00',aclNet:null,aclObserved:'200.00'}}));const r=energyPriceDashboard('o1',2026,s,true);expect(r.months[0]).toMatchObject({acr:'400.00',acl:'200.00',pld:'180.12',scorePercent:null,taxBasis:'UNKNOWN',aclVsPldPercent:'11.04'});expect(r.aclAverage).toBe('200.00');});
 it('uses only matching net TE references from an approved EVA publication for its month',()=>{const s:any=source();s.evaDetails=units.map(u=>({unitId:u.id,customerId:'c1',month:'2026-01',prices:{kwh:'1000',acrNet:'400.00',aclNet:'200.00'}}));const r=energyPriceDashboard('o1',2026,s,true);expect(r.months[0]).toMatchObject({acr:'400.00',acl:'200.00',scorePercent:'50.00',taxBasis:'NET'});});
 it('does not reuse older gross ACL when the new approved version lacks a net supplier base',()=>{const s:any=source();s.evaDetails=units.map(u=>({unitId:u.id,customerId:'c1',month:'2026-01',prices:{kwh:'1000',acrNet:'400.00',aclNet:null,aclGross:'200.00'}}));const r=energyPriceDashboard('o1',2026,s,true);expect(r.months[0]).toMatchObject({acr:'400.00',acl:null,scorePercent:null});});
 it('rejects foreign or duplicated EVA price units',()=>{const s:any=source();s.evaDetails=[{unitId:'foreign',customerId:'c1',month:'2026-01',prices:{}}];expect(()=>energyPriceDashboard('o1',2026,s,true)).toThrow('divergente');});
 it('weights all units, calculates score and leaves missing months empty',()=>{const d=energyPriceDashboard('o1',2026,source(),true);expect(d.acrAverage).toBe('600.00');expect(d.aclAverage).toBe('300.00');expect(d.months[0]).toMatchObject({acl:'300.00',pld:'180.12',scorePercent:'50.00'});expect(d.months[1].acl).toBeNull();expect(d.indicative.value).toBe('225.50');expect(d.indicative.reason).toContain('não compra realizada');});
 it('keeps market spread separate from supplier cost and does not fill missing months',()=>{
 const s=source(),d=energyPriceDashboard('o1',2026,s,true);
 expect(d.months[0]).toMatchObject({acl:'300.00',pld:'180.12',pldSpread5:'189.13',pldSpread10:'198.14',pldSpread15:'207.14'});
 expect(d.months[1]).toMatchObject({pld:null,pldSpread5:null,pldSpread10:null,pldSpread15:null});
 s.pld=[];expect(energyPriceDashboard('o1',2026,s,true).months[0]).toMatchObject({acl:'300.00',pldSpread15:null});
 });
 it('uses the month and submarket and weights different submarkets by consumption',()=>{
 const s:any=source();s.baselines[1].payload={...baseline,submarket:'S'};
 s.pld=[{month:'2026-01',submarket:'SE_CO',value:'100'},{month:'2026-01',submarket:'S',value:'300'}];
 expect(energyPriceDashboard('o1',2026,s,true).months[0]).toMatchObject({pld:'200.00',pldSpread5:'210.00',pldSpread10:'220.00',pldSpread15:'230.00'});
 s.pld[1].month='2026-02';
 expect(energyPriceDashboard('o1',2026,s,true).months[0]).toMatchObject({pld:null,pldSpread15:null});
 });
 it('excludes distributor, demand and management amounts from the ACL profile',()=>{
 const s:any=source();for(const f of s.financial){for(const p of Object.values(f.payload.preparations) as any[]){Object.assign(p.operationalComposition.scenarios[0],{distributor:'99999.00',demand:'50000.00',fees:'12000.00'});}f.hash=reviewDigest(f.payload);}
 expect(energyPriceDashboard('o1',2026,s,true).aclAverage).toBe('300.00');
 });
 it('does not consolidate partial unit coverage',()=>{const s=source();s.financial.pop();const d=energyPriceDashboard('o1',2026,s,true);expect(d.aclAverage).toBeNull();expect(d.months[0].acl).toBeNull();});
 it('rejects cross-client, altered hashes and draft studies in client view',()=>{const s=source();s.units=[{...units[0],customerId:'c2'}];expect(()=>energyPriceDashboard('o1',2026,s,true)).toThrow('outro cliente');const x=source();x.financial[0].hash='f'.repeat(64);expect(()=>energyPriceDashboard('o1',2026,x,true)).toThrow('Integridade');const y:any=source();y.studies=[{body:{}}];expect(()=>energyPriceDashboard('o1',2026,y,true)).toThrow('escopo');});
 it('uses explicit supplier-only tax amounts for net contracts',()=>{const s:any=source();s.units=s.units.slice(0,1);s.baselines=s.baselines.slice(0,1);s.financial=s.financial.slice(0,1);const p=s.financial[0].payload,prep=p.preparations.u1;prep.contractSupplierCost.taxTreatment='NET';prep.operationalTaxBases={lines:[{scenario:'ACL',monetarySource:'SUPPLIER_ENERGY',parameterId:'base'}]};prep.taxMemory={pending:[],lines:[{id:'tax',scenario:'ACL',amount:'43.90',references:[{id:'base'}]}]};prep.operationalComposition.scenarios[0].entries=[{id:'tax',group:'TAX',amount:'43.90'}];s.financial[0].hash=reviewDigest(p);let d=energyPriceDashboard('o1',2026,s,true);expect(d.aclAverage).toBe('243.90');expect(d.indicative.value).toBe('200.00');prep.taxMemory.lines[0].references.push({id:'distributor'});s.financial[0].hash=reviewDigest(p);expect(energyPriceDashboard('o1',2026,s,true).aclAverage).toBeNull();});
 it('never exposes an unpublished baseline to the Portal',()=>{const s=source();s.baselines=[];const d=energyPriceDashboard('o1',2026,s,true);expect(d.acrAverage).toBeNull();expect(d.indicative.value).toBeNull();});
});

it('updates the indicative price from comparable modern published references without requiring an old annual study',()=>{
 const s:any=source();s.workspaceV2=true;s.baselines=[];s.financial=[];s.evaDetails=units.map(u=>({unitId:u.id,customerId:'c1',month:'2026-01',prices:{kwh:'1000',acrNet:'400.00',aclNet:'200.00',aclObserved:'243.90'}}));
 expect(energyPriceDashboard('o1',2026,s,true).indicative.value).toBe('200.00');s.evaDetails[0].prices.aclNet=null;expect(energyPriceDashboard('o1',2026,s,true).indicative.value).toBeNull();
});

describe('official PLD in published spot-purchase months',()=>{
 it('covers every published month using the same unit registered market, without extending the contract',()=>{const s:any=source();s.workspaceV2=true;s.baselines=[];s.financial=[];s.submarkets=units.map(u=>({unitId:u.id,month:'2026-03',submarket:'SE_CO'}));const periods=['2026-01','2026-03','2026-04','2026-05','2026-08','2026-09'];s.evaDetails=periods.flatMap(month=>units.map(u=>({unitId:u.id,customerId:'c1',month,prices:{kwh:'1000',acrNet:'288.04',aclNet:null,aclObserved:'317.31'}})));s.pld=periods.map(month=>({month,submarket:'SE_CO',value:'220.05'}));const before=JSON.stringify(s),r=energyPriceDashboard('o1',2026,s,true);for(const month of periods)expect(r.months.find(m=>m.month===month)).toMatchObject({pld:'220.05',pldSpread5:'231.05',pldSpread10:'242.06',pldSpread15:'253.06',scorePercent:null});expect(r.months[4].pldSubmarketSources[0]).toMatchObject({basis:'UNIT_REGISTERED_REFERENCE',sourceMonths:['2026-03']});expect(r.months[4].comparisons.find(c=>c.key==='pld')?.percent).toBe('44.20');expect(JSON.stringify(s)).toBe(before);});
 it('does not guess a missing month when the same unit has conflicting registered markets',()=>{const s:any=source();s.workspaceV2=true;s.baselines=[];s.financial=[];s.submarkets=units.flatMap(u=>[{unitId:u.id,month:'2026-03',submarket:'SE_CO'},{unitId:u.id,month:'2026-04',submarket:'S'}]);s.pld=[{month:'2026-05',submarket:'SE_CO',value:'220.05'}];expect(energyPriceDashboard('o1',2026,s,true).months[4]).toMatchObject({pld:null,pldSpread5:null});});
 it('never borrows a submarket from a different unit or prices from a different month',()=>{const s:any=source();s.workspaceV2=true;s.baselines=[];s.financial=[];s.submarkets=[{unitId:'foreign',month:'2026-03',submarket:'SE_CO'}];s.pld=[{month:'2026-05',submarket:'SE_CO',value:'220.05'}];expect(energyPriceDashboard('o1',2026,s,true).months[4].pld).toBeNull();s.submarkets=units.map(u=>({unitId:u.id,month:'2026-03',submarket:'SE_CO'}));s.pld[0].month='2026-04';expect(energyPriceDashboard('o1',2026,s,true).months[4].pld).toBeNull();});
});

it('shows scoped partial modern prices separately, without a complete score or zero-filled units',()=>{const s:any=source();s.workspaceV2=true;s.financial=[];s.baselines=[];s.evaDetails=[{unitId:'u1',customerId:'c1',month:'2026-03',prices:{kwh:'1000',acrNet:'300.00',aclObserved:'200.00',aclNet:'160.00'}}];const r=energyPriceDashboard('o1',2026,s,true);expect(r.months[2]).toMatchObject({acr:null,acl:null,scorePercent:null,availablePrices:{acr:'300.00',acl:'200.00',coveredUnits:1,expectedUnits:2}});expect(r.months[1].availablePrices?.coveredUnits).toBe(0);});
