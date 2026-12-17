import {applyInvoiceFieldReview,invoiceFieldReviewInput,invoiceReviewFields,reviewedInvoiceProposalReady} from './invoice-field-review';
import {commercialProposal} from './calculation-autofill-manual';
const hash='a'.repeat(64);
function fixture(){
 const f=(text:string,decimal=text)=>({text,decimal,confidence:0.7,issues:[],spans:[{offset:1,length:2}],pages:[1]});
 const row=(component:string,amount:string,role='TOTAL')=>({source:component,component,role,issues:[],fields:{description:f(component),amount:f(amount)},arithmetic:{state:'NOT_VERIFIABLE'}});
 const c:any={document:{id:'doc',file_hash:hash},originalIdentity:{state:'MATCH',fileHash:hash},layout:{operations:[row('TE','10.01','CHARGE'),row('SUBTOTAL','10.00'),row('TOTAL_DISTRIBUIDORA','10.00'),row('REFUND','-1.00','CREDIT'),row('ADJUSTMENTS_SUBTOTAL','-1.00'),row('TOTAL_A_PAGAR','9.00')],blocks:[]}};
 const review:any={documentId:'doc',sourceHash:hash,reason:'Valor conferido no PDF original desta unidade e competência.',confirmed:true,patches:[{source:'TE',field:'amount',before:'10.01',value:'10.00'}]};return {c,review};
}
describe('audited invoice field correction',()=>{
 it('continues with exactly reconciled values, keeping original OCR and confidence intact',()=>{const {c,review}=fixture(),before=JSON.stringify(c),r=applyInvoiceFieldReview(c,review,'operator');expect(r.layout.reconciliation.state).toBe('MATCH');expect(r.layout.operations[0].fields.amount).toMatchObject({text:'10.01',decimal:'10.00',confidence:0.7});expect(r.invoiceFieldReview).toMatchObject({actor:'operator',financialApproval:false,changes:[{source:'TE',before:'10.01',value:'10.00',originalText:'10.01',originalConfidence:0.7}]});expect(JSON.stringify(c)).toBe(before);expect(commercialProposal({invoiceReview:review}).invoiceReview).toEqual(review);});
 it('keeps an actual mismatch pending instead of balancing the remainder',()=>{const {c,review}=fixture();review.patches[0].value='10.02';expect(applyInvoiceFieldReview(c,review,'operator').layout.reconciliation.state).toBe('DIVERGENT');});
 it.each(['hash','document','identity','before','ambiguous','unverified'])('rejects stale or unproven source %s',kind=>{const {c,review}=fixture();if(kind==='hash')review.sourceHash='b'.repeat(64);if(kind==='document')review.documentId='other';if(kind==='identity')c.originalIdentity.state='MISMATCH';if(kind==='before')review.patches[0].before='9.99';if(kind==='ambiguous')c.layout.operations.push(c.layout.operations[0]);if(kind==='unverified')c.layout.operations[0].fields.amount.issues=['UNVERIFIED_SOURCE'];expect(()=>applyInvoiceFieldReview(c,review,'operator')).toThrow();});
 it.each(['confirmed','reason','field','precision','duplicate','extra'])('rejects invalid review %s',kind=>{const {review}=fixture();if(kind==='confirmed')review.confirmed=false;if(kind==='reason')review.reason='ok';if(kind==='field')review.patches[0].field='customerTaxId';if(kind==='precision')review.patches[0].value='10.001';if(kind==='duplicate')review.patches.push(review.patches[0]);if(kind==='extra')review.approve=true;expect(()=>invoiceFieldReviewInput(review)).toThrow();});
 it('excludes the tax summary from operation totals and hides fields without verified sources',()=>{
  const {c,review}=fixture();
  const [charge,,,,,total]=c.layout.operations;
  charge.fields.icmsAmount={...charge.fields.amount,decimal:'1.00'};
  charge.fields.pisAmount={...charge.fields.amount,issues:['UNVERIFIED_SOURCE']};
  total.fields.icmsAmount={...total.fields.amount,text:'',decimal:null,issues:['UNVERIFIED_SOURCE']};
  const fields=invoiceReviewFields(c.layout);
  expect(fields).toContainEqual(expect.objectContaining({source:'TE',field:'icmsAmount'}));
  expect(fields).not.toContainEqual(expect.objectContaining({field:'pisAmount'}));
  expect(fields).not.toContainEqual(expect.objectContaining({source:'TOTAL_A_PAGAR',field:'icmsAmount'}));
  expect(fields).toContainEqual(expect.objectContaining({source:'TOTAL_A_PAGAR',field:'amount'}));
  review.patches=[{source:total.source,field:'icmsAmount',before:null,value:'5176.35'}];
  expect(()=>applyInvoiceFieldReview(c,review,'operator')).toThrow('quadro de tributos da fatura');
 });
 it('offers fields individually without changing their original source',()=>{const {c}=fixture();expect(invoiceReviewFields(c.layout)[0]).toMatchObject({source:'TE',field:'amount',text:'10.01',before:'10.01'});});
});

describe('human field evidence is separate from OCR confidence',()=>{
 function ready(){const {c,review}=fixture();c.month='2026-08';c.unit={status:'ACTIVE',free_market:true,tariff_group:'A',tariff_modality:'GREEN'};c.source={raw:{content:'',pages:[{pageNumber:1}]}};c.layout.layoutId='cpfl-paulista-a';c.layout.fields=[{name:'reference',value:{text:'AGO/2026'}}];for(const row of c.layout.operations)for(const f of Object.values(row.fields) as any[]){const offset=c.source.raw.content.length;c.source.raw.content+=f.text;Object.assign(f,{confidence:0.99,spans:[{offset,length:f.text.length}]});}c.layout.operations[0].fields.amount.confidence=0.2;return {original:c,corrected:applyInvoiceFieldReview(c,review,'operator')};}
 it('accepts the explicitly checked field without raising its OCR confidence',()=>{const x=ready();expect(reviewedInvoiceProposalReady(x.corrected)).toBe(true);expect(x.corrected.layout.operations[0].fields.amount.confidence).toBe(0.2);expect(x.original.layout.operations[0].fields.amount.decimal).toBe('10.01');});
 it.each(['unreviewed','identity','period','arithmetic'])('keeps unrelated missing evidence blocked: %s',kind=>{const {corrected:c}=ready();if(kind==='unreviewed')c.layout.operations[1].fields.amount.confidence=0.2;if(kind==='identity')c.originalIdentity.state='MISMATCH';if(kind==='period')c.month='2026-09';if(kind==='arithmetic')c.layout.operations[0].arithmetic.state='DIVERGENT';expect(reviewedInvoiceProposalReady(c)).toBe(false);});
});
