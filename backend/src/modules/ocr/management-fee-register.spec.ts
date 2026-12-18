import {registeredManagementFee} from './calculation-autofill.model';
import {registeredClosingSources} from './registered-closing-sources';

const contract=()=>({id:'registered-fee',organization_id:'org',customer_id:'customer',status:'ACTIVE',start_date:'2026-01-01',end_date:'2027-12-31',remuneration_model:'HYBRID',fixed_fee_monthly:'1031.69',savings_percentage:'9'});
const context=(management:any[]= [contract()])=>({unit:{id:'unit',organization_id:'org',customer_id:'customer'},month:'2026-01',captured:{management,adjustments:[],feeRules:[]}});

describe('EVA honorários do cadastro vigente',()=>{
 it('loads the registered fixed and variable amounts without a monthly allocation',()=>{
  const c=context(),before=JSON.stringify(c),m=registeredManagementFee(c);
  expect(m.contract).toMatchObject({fixed_fee_monthly:'1031.69',savings_percentage:'9'});
  expect(JSON.stringify(c)).toBe(before);
 });
 it('uses changed registered amounts rather than customer-specific constants',()=>{
  const c=context([{...contract(),fixed_fee_monthly:'725.43',savings_percentage:'7.5'}]);
  expect(registeredManagementFee(c).contract!).toMatchObject({fixed_fee_monthly:'725.43',savings_percentage:'7.5'});
 });
 it('accepts an indefinite contract and preserves the complete monthly validity boundary',()=>{
  expect(registeredManagementFee(context([{...contract(),end_date:null}]))).toMatchObject({contract:expect.any(Object)});
  expect(registeredManagementFee(context([{...contract(),end_date:'2026-01-30'}]))).toMatchObject({contract:null});
  expect(registeredManagementFee(context([{...contract(),start_date:'2026-01-02'}]))).toMatchObject({contract:null});
 });
 it.each([{organization_id:'another-org'},{customer_id:'another-customer'},{status:'CANCELLED'},{start_date:'invalid'},{end_date:'invalid'},{end_date:'2025-12-31'}])('rejects an ineligible register %j',patch=>{
  expect(registeredManagementFee(context([{...contract(),...patch}]))).toMatchObject({contract:null});
 });
 it('preserves ambiguity instead of picking one overlapping contract',()=>{
  expect(registeredManagementFee(context([contract(),{...contract(),id:'overlap'}]))).toMatchObject({contract:null,issue:expect.stringContaining("sobrepostas")});
 });
 it('charges the identical monthly fixed fee only once across the November transition',()=>{
  const first={...contract(),id:'previous',start_date:'2026-01-01',end_date:'2026-11-05',remuneration_model:'FIXED',savings_percentage:'0',fixed_fee_monthly:'1576.69'};
  const second={...first,id:'renewal',start_date:'2026-11-06',end_date:'2027-04-30',fixed_fee_monthly:1576.69};
  const c={...context([second,first]),month:'2026-11'};
  expect(registeredManagementFee(c)).toMatchObject({contract:{id:'previous'},segments:[{id:'previous'},{id:'renewal'}]});
  expect(registeredClosingSources(c.unit,c.month,{financial:{tables:{management_contracts:[first,second]}}}).operational.fixedFee)
   .toMatchObject({amount:'1576.69',source:expect.stringMatching(/previous.*renewal/)});
  expect(registeredManagementFee({...c,captured:{...c.captured,management:[first,{...second,start_date:'2026-11-07'}]}}).contract).toBeNull();
  expect(registeredManagementFee({...c,captured:{...c.captured,management:[first,{...second,fixed_fee_monthly:1600}]}}).contract).toBeNull();
 });
 it('applies the registered effective adjustment without altering the variable percentage',()=>{
  const c:any=context();c.month='2026-02';c.captured.adjustments=[{id:'adjustment',kind:'management',organization_id:'org',contract_id:'registered-fee',effective_date:'2026-02-01',version:1,next_value:'1080.00'}];
  expect(registeredManagementFee(c).contract!).toMatchObject({fixed_fee_monthly:'1080.00',savings_percentage:'9',fee_adjustment:{id:'adjustment'}});
  c.month='2026-01';expect(registeredManagementFee(c).contract!.fixed_fee_monthly).toBe('1031.69');
 });
});
