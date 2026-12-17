import {reconcileCpflOperations} from './cpfl-reconciliation';
import {reconcileCpflTaxes} from './cpfl-tax-reconciliation';
import {globalFieldEvidence} from './eva-global-model';
import {cpflReference} from './cpfl-measurements';
// Quantities are corrected in monthly measurements, with their own version.
// This editor cannot silently change already validated consumption/demand.
const keys=['amount','grossRate','icmsAmount','pisAmount','cofinsAmount'];
export type InvoiceFieldReview={documentId:string;sourceHash:string;reason:string;confirmed:true;patches:{source:string;field:string;before:string|null;value:string}[]};
export function invoiceFieldReviewInput(v:any):InvoiceFieldReview{
 if(!v||Object.keys(v).sort().join(',')!=='confirmed,documentId,patches,reason,sourceHash'||typeof v.documentId!=='string'||!v.documentId||!/^[a-f0-9]{64}$/.test(v.sourceHash??'')||v.confirmed!==true||typeof v.reason!=='string'||v.reason.trim().length<30||v.reason.length>2000||!Array.isArray(v.patches)||!v.patches.length||v.patches.length>50)throw Error('Confira os campos corrigidos e justifique com pelo menos 30 caracteres.');
 const seen=new Set<string>();
 for(const p of v.patches){if(!p||Object.keys(p).sort().join(',')!=='before,field,source,value'||typeof p.source!=='string'||!p.source||p.source.length>300||!keys.includes(p.field)||!(p.before===null||typeof p.before==='string')||typeof p.value!=='string'||!/^(-?(0|[1-9]\d{0,11}))(\.\d{1,9})?$/.test(p.value)||['amount','icmsAmount','pisAmount','cofinsAmount'].includes(p.field)&&(p.value.split('.')[1]?.length??0)>2||seen.has(p.source+':'+p.field))throw Error('Correção de campo inválida ou repetida.');if(p.field!=='amount'&&p.value.startsWith('-'))throw Error('Para registrar um desconto ou crédito negativo, selecione Valor da rubrica e informe o valor individual impresso no PDF. A tarifa e os tributos têm campos próprios.');seen.add(p.source+':'+p.field);}
 return {...v,reason:v.reason.trim(),patches:v.patches.map((p:any)=>({...p}))};
}
const editableRoles=new Set(['CHARGE','CREDIT','TOTAL','UNKNOWN']);
const ambiguousRowIssues=new Set(['MERGED_OR_DUPLICATE_CELL','UNMAPPED_COLUMN','UNVERIFIED_SOURCE']);
const isTaxField=(key:string)=>key==='icmsAmount'||key==='pisAmount'||key==='cofinsAmount';

function hasEditableSource(row:any,key:string){
 const field=row?.fields?.[key];
 return Boolean(field)&&!row.issues.some((issue:string)=>ambiguousRowIssues.has(issue))
  &&!field.issues?.includes('UNVERIFIED_SOURCE');
}

export function invoiceReviewFields(layout:any){
 const operations=layout?.operations??[];
 const sourceCounts=new Map<string,number>();
 for(const row of operations)sourceCounts.set(row.source,(sourceCounts.get(row.source)??0)+1);
 return operations.filter((row:any)=>editableRoles.has(row.role)&&sourceCounts.get(row.source)===1)
  .flatMap((row:any)=>keys.filter(key=>!(row.role==='TOTAL'&&isTaxField(key))&&hasEditableSource(row,key))
   .map(key=>({source:row.source,field:key,label:row.fields.description?.text??row.component,before:row.fields[key].decimal??null,text:row.fields[key].text??'',component:row.component})));
}
export function reviewedInvoiceProposalReady(c:any){
 const proof=c.invoiceFieldReview,layout=c.layout;
 if(!proof||proof.financialApproval!==false||proof.sourceHash!==c.document?.file_hash||c.originalIdentity?.state!=='MATCH'||c.originalIdentity.fileHash!==proof.sourceHash||!c.source?.raw||layout?.layoutId!=='cpfl-paulista-a'||layout.reconciliation?.state!=='MATCH'||c.unit?.status!=='ACTIVE'||c.unit.free_market!==true||c.unit.tariff_group!=='A'||c.unit.tariff_modality!=='GREEN')return false;
 const refs=[...new Set(layout.fields.filter((f:any)=>f.name==='reference').map((f:any)=>cpflReference(f.value.text)))];
 if(refs.length!==1||refs[0]!==c.month)return false;
 const rows=layout.operations.filter((r:any)=>r.role!=='INFORMATION');
 if(!rows.length||rows.filter((r:any)=>r.component==='TOTAL_A_PAGAR').length!==1)return false;
 return rows.every((r:any)=>r.role!=='UNKNOWN'&&!['DIVERGENT','DIFFERENCE'].includes(r.arithmetic?.state)&&!r.issues.some((i:string)=>['UNVERIFIED_SOURCE','UNMAPPED_COMPONENT','UNMAPPED_COLUMN','MERGED_OR_DUPLICATE_CELL'].includes(i))&&!!r.fields.amount?.decimal&&Object.entries(r.fields).every(([key,f]:[string,any])=>{
  if(proof.changes.some((p:any)=>p.source===r.source&&p.field===key))return true;
  if(!f.text?.trim())return true;
  const e=globalFieldEvidence(c.source.raw,f);return e.filled&&e.confidence!==null&&e.confidence>0.85;
 }));
}
/** Explicit field corrections are a separate audited interpretation, never OCR replacement. */
export function applyInvoiceFieldReview(c:any,review:InvoiceFieldReview,actor:string){
 const v=invoiceFieldReviewInput(review);
 if(!actor||v.documentId!==c.document?.id||v.sourceHash!==c.document?.file_hash||c.originalIdentity?.state!=='MATCH'||c.originalIdentity.fileHash!==v.sourceHash)throw Error('A origem ou identidade da fatura mudou. Reconfira antes de corrigir.');
 const layout=JSON.parse(JSON.stringify(c.layout));
 const changes=[];
 for(const p of v.patches){
  const rows=layout.operations.filter((r:any)=>r.source===p.source),row=rows[0],field=row?.fields?.[p.field];
  if(rows.length===1&&row.role==='TOTAL'&&isTaxField(p.field)&&!hasEditableSource(row,p.field)){
   throw Error('O imposto total deve ser lido no quadro de tributos da fatura. Retire esta correção e reconfira as fontes pela EVA.');
  }
  if(rows.length!==1||!hasEditableSource(row,p.field)||(field.decimal??null)!==p.before)throw Error('O campo da fatura mudou ou sua origem é ambígua. Atualize a conferência.');
  changes.push({...p,originalText:field.text,originalConfidence:field.confidence??null});
  field.decimal=p.value;field.issues=field.issues.filter((i:string)=>!['INVALID_DECIMAL','MISSING_VALUE'].includes(i));
 }
 for(const row of layout.operations){
  if(!v.patches.some(p=>p.source===row.source))continue;
  const parse=(s:string)=>{const [w,f='']=s.split('.');return {n:BigInt(w+f),scale:10n**BigInt(f.length)};};
  const q=row.fields.quantity?.decimal,t=row.fields.grossRate?.decimal,a=row.fields.amount?.decimal;
  if(q&&t&&a){const x=parse(q),y=parse(t),z=parse(a),d=x.scale*y.scale,n=x.n*y.n*100n,rounded=(n<0n?-1n:1n)*(((n<0n?-n:n)+d/2n)/d),diff=rounded-z.n*100n/z.scale;row.arithmetic={state:diff>=-1n&&diff<=1n?'MATCH_WITHIN_ONE_CENT':'DIVERGENT',differenceCents:String(diff)};}
 }
 layout.reconciliation=reconcileCpflOperations(layout.operations);
 layout.taxReconciliation=reconcileCpflTaxes(layout.operations,layout.blocks??[]);
 const proof={format:'invoice-field-review-1',documentId:v.documentId,sourceHash:v.sourceHash,actor,reason:v.reason,changes,financialApproval:false};
 return {...c,layout,invoiceFieldReview:proof};
}
