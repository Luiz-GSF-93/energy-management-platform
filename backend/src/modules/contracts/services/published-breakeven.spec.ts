import {economicReference,publishedBreakeven} from './published-breakeven';

const verified={
 meta:{customerId:'client',month:'2026-01',id:'new-version',payloadHash:'new-hash',origin:'EVA_APPROVED'},
 financial:{units:[{id:'u',name:'Unit',acr:'13000.00',aclAfterFees:'11000.00'}]},
};
const detail={
 customerId:'client',month:'2026-01',unitId:'u',publicationId:'new-version',sourceHash:'new-hash',
 financial:{acr:'13000.00',aclAfterFees:'11000.00'},supplier:'4000.00',
 fields:[{key:'consumptionTotal',value:'20000'}],
};

describe('Published purchase breakeven',()=>{
 it('isolates immutable publications, competence, customer and unit',()=>{
  const other={...detail,customerId:'other',supplier:'9999.00'};
  expect(publishedBreakeven([verified],[other,detail])[0]).toMatchObject({referenceBrlMwh:'300.00',acrBrlMwh:'650.00',otherAclBrlMwh:'350.00',comparableMonths:1});
  expect(publishedBreakeven([verified],[{...detail,publicationId:'old-version'}])[0]).toMatchObject({referenceBrlMwh:null,comparableMonths:0});
  expect(publishedBreakeven([verified],[detail,detail])[0]).toMatchObject({referenceBrlMwh:null,status:'INCONSISTENT',issues:[{month:'2026-01',code:'AMBIGUOUS_SOURCE'}]});
  expect(publishedBreakeven([verified],[detail],'other-unit')).toEqual([]);
 });
 it('uses a scoped legacy publication without including measurements from other units',()=>{
  const projection={...verified,meta:{...verified.meta,origin:'FINANCIAL_SETTLEMENT'},preparations:{}};
  const preparation={measurements:{validatedVersion:{measurements:{consumptionPeak:'2000',consumptionOffPeak:'18000'}}},
   operationalComposition:{scenarios:[{scenario:'ACL',status:'AVAILABLE',supplier:'4000.00'}]}};
  const full={...projection,preparations:{u:preparation,other:preparation}};
  const result=publishedBreakeven([projection],[],undefined,[full]);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({unitId:'u',referenceBrlMwh:'300.00'});
  expect(publishedBreakeven([projection],[],undefined,[{...full,meta:{...full.meta,payloadHash:'different'}}])[0].referenceBrlMwh).toBeNull();
 });
 it('uses a volume-weighted aggregate and preserves a signed threshold',()=>{
  const row={month:'2026-01',publicationId:'p',aclAfterFees:'100.00'};
  expect(economicReference([{...row,kwh:'1000',energyBudget:'100.00'},{...row,kwh:'3000',energyBudget:'900.00'}]).referenceBrlMwh).toBe('250.00');
  expect(economicReference([{...row,kwh:'3000',energyBudget:'-100.00'}]).referenceBrlMwh).toBe('-33.34');
 });
 it('distinguishes estimated and confirmed negative results and limits the diagnosis to published months',()=>{
  const row={month:'2026-04',publicationId:'p',kwh:'10000',acr:'1000.00',aclAfterFees:'1300.00',energyBudget:'-100.00'};
  expect(economicReference([{...row,basis:'ESTIMATED'}])).toMatchObject({
   status:'REVIEW_BASIS',estimatedMonths:['2026-04'],negativeMonths:['2026-04'],referenceBrlMwh:'-10.00',
   costReductionToZeroBrl:'100.00',aclAcrDifferenceBrl:'300.00',otherAclBrl:'1100.00',
  });
  expect(economicReference([{...row,basis:'COMPLETE'}]).status).toBe('NO_POSITIVE_LIMIT');
  expect(economicReference([{...row,basis:'COMPLETE',energyBudget:'100.00'}]).status).toBe('ACL_ABOVE_ACR');
  expect(economicReference([{...row,basis:'COMPLETE',energyBudget:null}]).status).toBe('NO_BASIS');
  expect(economicReference([{...row,basis:'COMPLETE',issues:['INVALID_CONSUMPTION']}]).status).toBe('INCONSISTENT');
 });
});
