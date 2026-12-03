import {globalFieldEvidence,globalModelConfidence,globalPreparationEvidence,verifiedGlobalPreparation,globalModelLayout,globalAdviceEvidence} from './eva-global-model';
import {extractCpflPaulistaLayout} from './cpfl-paulista-layout';
import {validateInterpretation} from './azure-backoffice-ai.connector';
jest.mock('./cpfl-paulista-layout',()=>({extractCpflPaulistaLayout:jest.fn()}));
function fixture(){
 const raw:any={content:'',stringIndexType:'utf16CodeUnit',pages:[{pageNumber:1,words:[]}]};
 const field=(text:string,confidence:any=0.99)=>{const offset=raw.content.length;raw.content+=text+' ';raw.pages[0].words.push({content:text,confidence:0.98,span:{offset,length:text.length}});return {text,decimal:/^-?\d+(\.\d+)?$/.test(text)?text:null,confidence,pages:[1],spans:[{offset,length:text.length}],issues:confidence===null?['MISSING_CONFIDENCE']:[]};};
 const layout:any={layoutId:'test',reconciliation:{state:'MATCH'},fields:['customerTaxId','unit','reference','classification'].map(name=>({name,source:name,value:field(name==='classification'?'A4_VERDE':'123')})),operations:[]};
 layout.fields[3].value=field('A4 VERDE');raw.pages[0].words=raw.pages[0].words.filter((w:any)=>!w.content.includes(' '));
 const op:any={source:'table.0',role:'CHARGE',component:'TE',issues:[],arithmetic:{state:'MATCH'},fields:{description:field('Energia'),quantity:field('100'),unit:field('kWh'),aneelRate:field('0.5'),amount:field('50.00'),icmsAmount:field('5.00')}};
 layout.operations=[op,{source:'total',role:'TOTAL',fields:{amount:field('50.00')},issues:[]}];
 (extractCpflPaulistaLayout as jest.Mock).mockReturnValue(layout);
 return {raw,layout,field,op};
}
describe('Global model quality V2',()=>{
 it.each([
  ['Adicional Band Amarela Ponta AGO/26','TARIFF_FLAG','PEAK'],
  ['Adicional Band Amarela FPonta AGO/26','TARIFF_FLAG','OFF_PEAK'],
  ['Consumo Reativo Exc Ponta AGO/26','REACTIVE_ENERGY','PEAK'],
  ['Consumo Reativo Exc FPonta AGO/26','REACTIVE_ENERGY','OFF_PEAK'],
 ])('recognizes the verified CPFL charge %s without changing its original evidence', (label,component,period)=>{
  const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
  try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.layoutId='cpfl-paulista-a';x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('AGO/2026');
   const row:any={source:'label-charge',component:'OTHER',role:'UNKNOWN',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field(label),amount:x.field('10.00')}};x.layout.operations.push(row);const before=JSON.stringify({raw:x.raw,row});
   expect(globalModelLayout(x.raw).operations.at(-1)).toMatchObject({component,period,role:'CHARGE',fields:{amount:{decimal:'10.00'}}});expect(JSON.stringify({raw:x.raw,row})).toBe(before);
   row.fields.description=x.field(label.replace('AGO/26','SET/26'));expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('OTHER');
   row.fields.description=x.field(label);row.fields.amount=x.field('-10.00');expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('OTHER');
   row.fields.amount=x.field('10.00');row.fields.description.issues=['UNVERIFIED_SOURCE'];expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('OTHER');
  }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
 });
 it.each(['Uso Sist Distr Ultr [kW] JAN/26','Uso Sist. Distr. Ultr [kW] JAN/26'])('separates the documented excess charge %s without changing OCR evidence',label=>{
  const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
  try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.layoutId='cpfl-paulista-a';x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('JAN/2026');
   const row:any={source:'excess',component:'DEMAND_BILLED',role:'CHARGE',issues:['DEMAND_MEASURED_UNUSED_SPLIT_REQUIRES_CONTEXT'],fields:{description:x.field(label,0.66),unit:x.field('kW'),quantity:x.field('20'),amount:x.field('400.00')}};x.layout.operations.push(row);const before=JSON.stringify({raw:x.raw,row});
   expect(globalModelLayout(x.raw).operations.at(-1)).toMatchObject({component:'DEMAND_EXCESS',fields:{quantity:{decimal:'20'},amount:{decimal:'400.00'},description:{confidence:0.66}}});expect(JSON.stringify({raw:x.raw,row})).toBe(before);
   row.fields.description=x.field('Uso Sist Distr Ultr [kW] FEV/26');expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('DEMAND_BILLED');
   row.fields.description=x.field(label);row.fields.quantity.issues=['UNVERIFIED_SOURCE'];expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('DEMAND_BILLED');
  }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
 });
 it('allows a section below 90 when the global score and coverage are sufficient',()=>{const x=fixture();x.layout.fields[3].value.confidence=0.8;const result=globalModelConfidence(x.raw);expect(result.score).toBeGreaterThan(0.9);expect(result.sections[1].score).toBe(0.8);expect(result).toMatchObject({state:'READY_FOR_REVIEW',complete:true,version:2})});
 it('derives confidence from completely verified words without altering native evidence',()=>{const x=fixture(),f=x.field('1234',null);expect(globalFieldEvidence(x.raw,f)).toMatchObject({method:'VERIFIED_WORDS_WEIGHTED',confidence:0.98,filled:true});expect(f.confidence).toBeNull()});
 it('does not turn a missing value into zero or a high-confidence result',()=>{const x=fixture();x.op.fields.quantity=null;const result=globalModelConfidence(x.raw);expect(result.complete).toBe(false);expect(result.state).toBe('NEEDS_REVISION')});
 it('does not omit unscored evidence from coverage',()=>{const x=fixture();x.op.fields.amount.confidence=null;x.raw.pages[0].words=[];const r=globalModelConfidence(x.raw);expect(r.confidenceCoverage).toBeLessThan(1);expect(r.sections[4].score).toBeLessThan(0.99)});
 it('rejects conflicting identity/profile and unexplained totals regardless of average',()=>{const x=fixture();expect(globalModelConfidence(x.raw,0.9,{tariff_subgroup:'A40',tariff_modality:'GREEN'}).state).toBe('NEEDS_REVISION');x.layout.reconciliation.state='DIFFERENCE';expect(globalModelConfidence(x.raw).consistent).toBe(false)});
 it('does not treat native confidence as evidence when its source span differs',()=>{const x=fixture(),f=x.field('99');f.text='98';expect(globalFieldEvidence(x.raw,f)).toMatchObject({filled:false,confidence:null})});
 it('rejects partial word coverage and page mismatch',()=>{const x=fixture(),f=x.field('1234',null);x.raw.pages[0].words.at(-1).span.length=3;expect(globalFieldEvidence(x.raw,f).confidence).toBeNull();f.pages=[2];expect(globalFieldEvidence(x.raw,f).filled).toBe(false)});
 it('does not weight duplicate projections twice',()=>{const x=fixture();x.layout.operations.push({...x.op});expect(globalModelConfidence(x.raw).sections[3].fields).toHaveLength(2)});
 it('accepts repeated identical identity evidence without counting it as a missing field',()=>{const x=fixture();x.layout.fields.push({...x.layout.fields[1]});expect(globalModelConfidence(x.raw).complete).toBe(true)});
 it('does not choose an identity from conflicting repeated evidence',()=>{const x=fixture();x.layout.fields.push({name:'unit',source:'other',value:x.field('999')});expect(globalModelConfidence(x.raw).complete).toBe(false)});
 it('does not declare a truncated preparation complete',()=>{const x=fixture();for(let i=0;i<40;i++)x.layout.operations.push({...x.op,source:'row.'+i});expect(globalModelConfidence(x.raw)).toMatchObject({truncated:true,complete:false,state:'NEEDS_REVISION',completion:null})});
 it('validates every generated field against its exact field key, value and source',()=>{const x=fixture(),e=globalPreparationEvidence(globalModelConfidence(x.raw));const valid={key:e[0].fieldKey,value:e[0].value,evidenceId:e[0].id};const r=verifiedGlobalPreparation(e,{state:'READY',fields:[valid,{...valid,value:'999999'},{...valid,key:'other.customer'}]});expect(r.rejected).toBe(2);expect(r.fields[0].origin).toBe('OCR_AI_VERIFIED');expect(r.fields.some(f=>f.value==='999999')).toBe(false);expect(r.automaticFinancialApproval).toBe(false)});
 it('preserves deterministic mapped values even if AI is unavailable',()=>{const x=fixture(),e=globalPreparationEvidence(globalModelConfidence(x.raw));expect(verifiedGlobalPreparation(e,{state:'FAILED',fields:[]}).fields).toHaveLength(e.length)});
 it.each(['1.23','-1.23'])('recognizes only scoped monetary correction, preserving amount/sign %s',amount=>{const x=fixture();const row={source:'correction',component:'OTHER',role:'UNKNOWN',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field('Atualização Monetária AGO/26'),amount:x.field(amount)},arithmetic:{state:'NOT_VERIFIABLE'}};x.layout.operations.push(row);const r=globalModelLayout(x.raw).operations.at(-1)!;expect(r.component).toBe('MONETARY_CORRECTION');expect(r.fields.amount.decimal).toBe(amount);expect(r.role).toBe(amount.startsWith('-')?'CREDIT':'CHARGE');expect(row.role).toBe('UNKNOWN');expect(row.issues).toContain('UNMAPPED_COMPONENT');});
 it('does not whitelist another unknown charge or an unverified correction',()=>{const x=fixture(),row:any={source:'unknown',component:'OTHER',role:'UNKNOWN',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field('Outra despesa não classificada'),amount:x.field('1.23')},arithmetic:{state:'NOT_VERIFIABLE'}};x.layout.operations.push(row);expect(globalModelConfidence(x.raw).consistent).toBe(false);expect(globalModelConfidence(x.raw).reviewReasons).toEqual(expect.arrayContaining([expect.objectContaining({label:'Outra despesa não classificada'})]));row.fields.description=x.field('Atualização Monetária AGO/26');row.fields.amount.issues=['UNVERIFIED_SOURCE'];expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');});
 it('keeps a high confidence from masking a divergent total even with a recognized correction',()=>{const x=fixture();x.layout.reconciliation.state='DIVERGENT';expect(globalModelConfidence(x.raw).state).toBe('NEEDS_REVISION')});
 it('uses one bounded summary with formatted numbers and no field-copy instructions',()=>{const x=fixture(),r=globalModelConfidence(x.raw),e=globalAdviceEvidence(r);expect(e).toHaveLength(1);expect(e[0].fieldKey).toBeUndefined();expect(JSON.parse(e[0].value).confidence).toBe('99.0%');expect(JSON.stringify(e)).not.toContain('spans');expect(Buffer.byteLength(JSON.stringify(e))).toBeLessThan(6000)});
 it('keeps 84 prepared fields out of the generation request and grounds formatted percentages',()=>{const x=fixture(),r=globalModelConfidence(x.raw);r.score=0.986;r.fields=Array.from({length:84},(_,i)=>({...r.fields[0],key:'field-'+i,value:'PRIVATE_FACT_NOT_NEEDED'}));const e=globalAdviceEvidence(r);expect(JSON.parse(e[0].value).preparedFields).toBe(84);expect(JSON.stringify(e)).not.toContain('PRIVATE_FACT_NOT_NEEDED');expect(()=>validateInterpretation({supported:true,answer:'Confiança global de 98,6%. Confira as fontes.',citations:['model-quality'],fields:[],doubts:[]},e)).not.toThrow();expect(()=>validateInterpretation({supported:true,answer:'Economia de 999 reais.',citations:['model-quality'],fields:[],doubts:[]},e)).toThrow();});
});

it('classifies only explicit verified zero CDE Covid without changing raw OCR or its confidence',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();
  const row:any={source:'covid',component:'OTHER',role:'UNKNOWN',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field('CDE-COVID Fora Ponta'),amount:x.field('0.00')},arithmetic:{state:'MATCH'}};x.layout.operations.push(row);
  const before=JSON.stringify({raw:x.raw,row});expect(globalModelLayout(x.raw).operations.at(-1)).toMatchObject({component:'CDE_COVID',role:'CHARGE'});expect(JSON.stringify({raw:x.raw,row})).toBe(before);
  row.fields.amount=x.field('1.00');expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');
  row.fields.amount=x.field('0.00');row.fields.amount.issues=['UNVERIFIED_SOURCE'];expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});

it('V3 preserves a proven earlier-period CPFL TUSD complement as a monetary adjustment',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.layoutId='cpfl-paulista-a';x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('ABR/2026');
  const adjustment:any={source:'historical',component:'TUSD_ENERGY',role:'CHARGE',issues:[],fields:{description:x.field('Compl TUSD JAN26'),amount:x.field('24.15')},arithmetic:{state:'NOT_VERIFIABLE'}};x.layout.operations.push(adjustment);
  const before=JSON.stringify(adjustment);expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_BILLING_ADJUSTMENT');expect(JSON.stringify(adjustment)).toBe(before);
  adjustment.fields.description=x.field('Compl TUSD ABR26');expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_ENERGY');
  adjustment.fields.description=x.field('Compl TUSD MAI26');expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_ENERGY');
  adjustment.fields.description=x.field('Compl TUSD JAN26');adjustment.fields.amount.issues=['UNVERIFIED_SOURCE'];expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_ENERGY');
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});
it('reconciles mixed unlabelled adjustments only after the common layout verifies the earlier TUSD reference',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.layoutId='cpfl-paulista-a';x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('ABR/2026');
  const row=(component:string,amount:string,role:string,label=component)=>({source:'',row:0,period:'ALL',component,role,issues:[],arithmetic:{state:'NOT_VERIFIABLE'},fields:{description:x.field(label),amount:x.field(amount)}});
  x.layout.operations=[row('TUSD_ENERGY','37620.91','CHARGE'),row('SUBTOTAL','37620.91','TOTAL'),row('TOTAL_DISTRIBUIDORA','37620.91','TOTAL'),row('TUSD_ENERGY','9.47','CHARGE','Compl.TUSD Mês JAN/26'),row('ACL_ENERGY_DISCOUNT','-2365.87','CREDIT'),row('ACL_ENERGY_DISCOUNT','-13637.63','CREDIT'),row('OTHER','-15994.03','UNKNOWN',''),row('SUBSIDY_CREDIT','-4776.55','CREDIT'),row('TOTAL_A_PAGAR','16850.33','TOTAL')].map((r,i)=>({...r,row:i,source:`tables[3].row[${i}]`}));
  const before=JSON.stringify({raw:x.raw,layout:x.layout}),result=globalModelLayout(x.raw);
  expect(result.reconciliation.state).toBe('MATCH');expect(result.creditSubtotalProof?.billingAdjustmentSources).toEqual(['tables[3].row[3]']);expect(JSON.stringify({raw:x.raw,layout:x.layout})).toBe(before);
  x.layout.operations[3].fields.description=x.field('Compl.TUSD Mês MAI/26');expect(globalModelLayout(x.raw).creditSubtotalProof).toBeUndefined();
  x.layout.operations[3].fields.description=x.field('Compl.TUSD Mês JAN/26');x.layout.operations[3].fields.amount=x.field('9.47',0.8);expect(globalModelLayout(x.raw).creditSubtotalProof).toBeUndefined();
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});
it('V3 tax coverage accounts for normalized zero charge rows without inventing their blank taxes',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.operations.push({source:'covid',component:'OTHER',role:'UNKNOWN',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field('CDE-COVID Fora Ponta'),amount:x.field('0.00')},arithmetic:{state:'NOT_VERIFIABLE'}});
  const r=globalModelLayout(x.raw);expect(r.taxReconciliation.checks.find((c:any)=>c.key==='icmsAmount')).toMatchObject({count:1,expected:2,partial:true});expect(r.operations.at(-1)?.fields.icmsAmount).toBeUndefined();
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});

it.each(['CDE-COVID Ponta [kWh] MAR/26','CDE-COVID Fora Ponta [kWh] ABR/26'])('V3 recognizes dated zero row %s with exact source evidence',label=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();
  const row:any={source:'covid-dated',component:'OTHER',role:'UNKNOWN',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field(label),amount:x.field('0.00')},arithmetic:{state:'NOT_VERIFIABLE'}};x.layout.operations.push(row);
  const before=JSON.stringify({raw:x.raw,row});expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('CDE_COVID');expect(JSON.stringify({raw:x.raw,row})).toBe(before);
  process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='false';expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');
  process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';row.fields.amount=x.field('0.01');expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');
  row.fields.amount=x.field('0.00');row.fields.description=x.field(label+' SERVICO NOVO');expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});
it.each(['Compl.TUSD Mês JAN/26','Compl.TUSD Mês DEZ/25'])('V3 keeps historic monetary complement %s out of current quantity requirements',label=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.layoutId='cpfl-paulista-a';x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('ABR/2026');
  const row:any={source:'historical-dated',component:'TUSD_ENERGY',role:'CHARGE',issues:[],fields:{description:x.field(label),amount:x.field('24.15')},arithmetic:{state:'NOT_VERIFIABLE'}};x.layout.operations.push(row);
  expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_BILLING_ADJUSTMENT');expect(globalModelConfidence(x.raw)).toMatchObject({complete:true,consistent:true,state:'READY_FOR_REVIEW'});
  row.fields.description=x.field('Compl.TUSD Mês ABR/26');expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_ENERGY');
  row.fields.description=x.field('Compl.TUSD Mês MAI/26');expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_ENERGY');
  row.fields.description=x.field(label);row.fields.description.issues=['UNVERIFIED_SOURCE'];expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('TUSD_ENERGY');
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});

it('limits documented amount-only billing to the verified current CPFL Green profile',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;
 try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.layoutId='cpfl-paulista-a';x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('JUL/2026');
 const row:any={source:'tables[1].row[2]',row:2,component:'OTHER',role:'UNKNOWN',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field('Dem Dif Contrato USD [KW] 49.69% JUL/26'),amount:x.field('120.00')},arithmetic:{state:'NOT_VERIFIABLE'}};x.layout.operations.push(row);const before=JSON.stringify({raw:x.raw,layout:x.layout});
 expect(globalModelLayout(x.raw).amountOnlyBillingProofs).toHaveLength(1);expect(globalModelLayout(x.raw).operations.at(-1)?.component).toBe('DEMAND_CONTRACT_DIFFERENCE');expect(row.fields.quantity).toBeUndefined();expect(JSON.stringify({raw:x.raw,layout:x.layout})).toBe(before);
 x.layout.layoutId='other-layout';expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');x.layout.layoutId='cpfl-paulista-a';
 x.layout.fields.find((f:any)=>f.name==='classification').value=x.field('A4 AZUL');expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');x.layout.fields.find((f:any)=>f.name==='classification').value=x.field('A4 VERDE');
 x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('AGO/2026');expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('JUL/2026');
 row.fields.amount.confidence=0.85;expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');row.fields.amount.confidence=0.99;
 process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='false';expect(globalModelLayout(x.raw).operations.at(-1)?.role).toBe('UNKNOWN');
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});

it('refreshes a stale subtotal check after exact source-backed monetary classification',()=>{
 const prior=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;try{process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';const x=fixture();x.layout.layoutId='cpfl-paulista-a';x.layout.fields.find((f:any)=>f.name==='reference').value=x.field('ABR/2026');
 const row=(component:string,amount:string,role:string,label=component)=>({source:'',component,role,issues:[],fields:{description:x.field(label),amount:x.field(amount)}});
 x.layout.operations=[row('TUSD_ENERGY','100.00','CHARGE'),row('SUBTOTAL','100.00','TOTAL'),row('TOTAL_DISTRIBUIDORA','100.00','TOTAL'),row('ACL_ENERGY_DISCOUNT','-30.00','CREDIT'),row('OTHER','5.00','UNKNOWN','Atualização Monetária MAR/26'),row('ADJUSTMENTS_SUBTOTAL','25.00','TOTAL','Devolução'),row('SUBSIDY_CREDIT','-5.00','CREDIT'),row('TOTAL_A_PAGAR','70.00','TOTAL')].map((r,i)=>({...r,source:'tables[3].row['+i+']'}));x.layout.reconciliation={state:'DIVERGENT'};
 const before=JSON.stringify(x),result=globalModelLayout(x.raw);expect(result.reconciliation.state).toBe('MATCH');expect(result.operations[4].component).toBe('MONETARY_CORRECTION');expect(JSON.stringify(x)).toBe(before);
 x.layout.operations[7].fields.amount=x.field('70.01');expect(globalModelLayout(x.raw).reconciliation.state).toBe('DIVERGENT');
 }finally{if(prior===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=prior;}
});


it.each(['-12.00','12.00'])('identifies only a verified, explicitly negative DISE refund: %s',amount=>{const previous=process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;process.env.EVA_SOURCE_PREPARATION_V3_ENABLED='true';try{const x=fixture();x.layout.layoutId='cpfl-paulista-a';const row={source:'refund',role:'UNKNOWN',component:'OTHER',issues:['UNMAPPED_COMPONENT'],fields:{description:x.field('Ressarcimento DISE'),amount:x.field(amount)},arithmetic:{state:'NOT_VERIFIABLE'}};x.layout.operations.push(row);const r=globalModelLayout(x.raw).operations.at(-1)!;expect(r.role).toBe(amount.startsWith('-')?'CREDIT':'UNKNOWN');expect(row.role).toBe('UNKNOWN');}finally{if(previous===undefined)delete process.env.EVA_SOURCE_PREPARATION_V3_ENABLED;else process.env.EVA_SOURCE_PREPARATION_V3_ENABLED=previous;}});
