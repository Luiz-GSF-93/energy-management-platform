import {reconcileCpflOperations} from './cpfl-reconciliation';
import type {CpflOperation} from './cpfl-paulista-layout';
function sample(){const row=(component:string,value:string,role:CpflOperation['role']='CHARGE')=>({component,role,fields:{amount:{decimal:value},description:{text:component}}} as unknown as CpflOperation);return [row('TUSD_ENERGY','100.00'),row('SUBTOTAL','100.00','TOTAL'),row('TOTAL_DISTRIBUIDORA','100.00','TOTAL'),row('REFUND','-25.00','CREDIT'),row('PUBLIC_LIGHTING','5.00'),row('ADJUSTMENTS_SUBTOTAL','20.00','TOTAL'),row('SUBSIDY_CREDIT','-10.00','CREDIT'),row('TOTAL_A_PAGAR','70.00','TOTAL')];}
describe('CPFL unsigned refund subtotal',()=>{
 it('reconciles only with matching signed details and invoice total, preserving source',()=>{const rows=sample(),before=JSON.stringify(rows);expect(reconcileCpflOperations(rows)).toMatchObject({state:'MATCH',interpretation:'CREDIT_SUBTOTAL_PRINTED_AS_MAGNITUDE'});expect(JSON.stringify(rows)).toBe(before);});
 it('keeps a signed subtotal supported',()=>{const rows=sample();rows[5].fields.amount.decimal='-20.00';expect(reconcileCpflOperations(rows)).toMatchObject({state:'MATCH',interpretation:'SIGNED_SUBTOTAL'});});
 it('rejects inconsistent final total',()=>{const rows=sample();rows[7].fields.amount.decimal='71.00';expect(reconcileCpflOperations(rows).state).toBe('DIVERGENT');});
 it('rejects inconsistent details',()=>{const rows=sample();rows[3].fields.amount.decimal='-24.00';expect(reconcileCpflOperations(rows).state).toBe('DIVERGENT');});
 it('does not infer missing amounts',()=>{const rows=sample();rows[3].fields.amount.decimal=null;expect(reconcileCpflOperations(rows).state).not.toBe('MATCH');});
 it('does not interpret unknown components',()=>{const rows=sample();rows[3].role='UNKNOWN';expect(reconcileCpflOperations(rows).state).not.toBe('MATCH');});
 it('does not reinterpret positive debit subtotals',()=>{const rows=sample();rows[3].fields.amount.decimal='15.00';rows[7].fields.amount.decimal='110.00';expect(reconcileCpflOperations(rows)).toMatchObject({state:'MATCH',interpretation:'SIGNED_SUBTOTAL'});});
});

it('ignores printed information outside the charge sequence without hiding unknown billable rows',()=>{
 const rows=sample();rows[5].fields.amount.decimal='-20.00';
 const info={component:'UNLABELLED_TOTAL_REPEAT',role:'INFORMATION',fields:{description:{text:''},amount:{decimal:'70.00'}}} as unknown as CpflOperation;
 expect(reconcileCpflOperations([info,...rows]).state).toBe('MATCH');
 expect(reconcileCpflOperations([{...info,role:'UNKNOWN'},...rows]).state).not.toBe('MATCH');
 expect(reconcileCpflOperations([info,...rows.slice(0,7),{...rows[7],fields:{...rows[7].fields,amount:{...rows[7].fields.amount,decimal:'71.00'}}}]).state).toBe('DIVERGENT');
});

describe('signed adjustments between subtotal and distributor total',()=>{
 const fixture=()=>{const rows=sample();rows.splice(2,0,{source:'bridge',component:'REFUND',role:'CREDIT',issues:[],fields:{description:{text:'Devol Pagamento Indevido'},amount:{decimal:'-5.00'}}} as any);rows[3].fields.amount.decimal='95.00';rows[8].fields.amount.decimal='65.00';return rows;};
 it('includes the explicit credit without changing the source or double counting',()=>{const rows=fixture(),before=JSON.stringify(rows);expect(reconcileCpflOperations(rows).state).toBe('MATCH');expect(JSON.stringify(rows)).toBe(before);});
 it.each(['UNKNOWN','TOTAL','INFORMATION'])('does not use a %s adjustment as a signed term',role=>{const rows=fixture();rows[2].role=role as any;expect(reconcileCpflOperations(rows).state).not.toBe('MATCH');});
 it('keeps an actual one-cent difference blocked',()=>{const rows=fixture();rows[3].fields.amount.decimal='95.01';expect(reconcileCpflOperations(rows).state).toBe('DIVERGENT');});
});

describe('provided operations without a separate adjustments subtotal',()=>{
 const scenario=()=>sample().filter(r=>r.component!=='ADJUSTMENTS_SUBTOTAL').map((r,index)=>({...r,source:'synthetic:'+index}));
 it('accepts a statement without an intermediate subtotal only when the signed details fully reconcile',()=>{
  expect(reconcileCpflOperations(scenario())).toMatchObject({state:'MATCH'});
 });
 it('reports the unresolved difference without inferring an adjustment',()=>{
  const rows=scenario();
  rows.pop();
  const total={...sample().at(-1)!,source:'header'};
  total.fields.amount.decimal='71.00';
  expect(reconcileCpflOperations([...rows,total])).toMatchObject({state:'DIVERGENT',checks:expect.arrayContaining([
   {label:'Rubricas identificadas versus total a pagar',state:'DIVERGENT',differenceCents:'-100'}
  ])});
 });
 it('blocks ambiguous or unsupported lines',()=>{
  const rows=scenario();
  rows[3].source=rows[4].source;
  expect(reconcileCpflOperations(rows).state).toBe('NOT_VERIFIABLE');
  rows[3].source='separate';
  rows[3].fields.amount.decimal='25.00';
  expect(reconcileCpflOperations(rows).state).toBe('NOT_VERIFIABLE');
 });
});
