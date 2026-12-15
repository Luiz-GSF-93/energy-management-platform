import {cpflAdjustmentContinuation} from './cpfl-adjustment-continuation';
import {cpflReactiveDemand} from './cpfl-reactive-demand';
import {cpflCreditMagnitudes} from './cpfl-credit-magnitudes';
import {cpflCreditSubtotal} from './cpfl-credit-subtotal';
import {cpflAmountOnlyBilling} from './cpfl-amount-only-billing';
import {reconcileCpflOperations} from './cpfl-reconciliation';
import {cpflReference} from './cpfl-measurements';
import {reconcileCpflTaxes} from './cpfl-tax-reconciliation';
import {sourcePreparationEnabled} from './source-preparation-v3';
import {extractCpflPaulistaLayout} from './cpfl-paulista-layout';
import {transcriptionEvidence} from './transcription-evidence';
import {AiEvidence} from './azure-backoffice-ai.connector';

const list=(v:any):any[]=>Array.isArray(v)?v:[];
const valid=(v:any):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
const normalize=(v:any)=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const useful=(v:string)=>v.replace(/\s/g,'').length;
/** A separate derived transcription metric; never overwrites native OCR confidence. */
export function globalFieldEvidence(raw:any,f:any){
 const text=String(f?.text??'');
 const content=String(raw?.content??'');const spans=list(f?.spans);
 const verified=!!text.trim()&&spans.length>0&&list(f?.pages).length>0&&spans.every(s=>Number.isSafeInteger(s.offset)&&s.offset>=0&&Number.isSafeInteger(s.length)&&s.length>0&&s.offset+s.length<=content.length)&&spans.map(s=>content.slice(s.offset,s.offset+s.length)).join(' ').replace(/\s/g,'')===text.replace(/\s/g,'')&&list(f?.pages).every(n=>list(raw?.pages).some(p=>p.pageNumber===n))&&!list(f?.issues).some(x=>['UNVERIFIED_SOURCE','INVALID_DECIMAL','MISSING_VALUE','NON_BRL_CURRENCY'].includes(x));
 if(!verified)return {confidence:null,method:'UNAVAILABLE',filled:false,weight:Math.max(1,useful(text))};
 if(valid(f.confidence))return {confidence:f.confidence,method:'PROVIDER_FIELD',filled:true,weight:Math.max(1,useful(text))};
 const input={content:text,spans:f.spans,boundingRegions:f.pages.map((pageNumber:number)=>({pageNumber}))};
 if(transcriptionEvidence(raw,input).state!=='VERIFIED_WORDS')return {confidence:null,method:'UNAVAILABLE',filled:true,weight:Math.max(1,useful(text))};
 const words=list(raw.pages).filter(p=>f.pages.includes(p.pageNumber)).flatMap(p=>list(p.words)).filter(w=>list(f.spans).some(s=>w.span.offset>=s.offset&&w.span.offset+w.span.length<=s.offset+s.length));
 const total=words.reduce((n,w)=>n+useful(w.content),0);
 return {confidence:total?words.reduce((n,w)=>n+w.confidence*useful(w.content),0)/total:null,method:'VERIFIED_WORDS_WEIGHTED',filled:true,weight:Math.max(1,useful(text))};
}
const labels=['Identificação e período','Enquadramento','Consumo e demanda','Tarifas e rubricas','Totais e tributos'];
const fieldLabels:Record<string,string>={customerTaxId:'CNPJ do cliente',unit:'Unidade/instalação',reference:'Competência',classification:'Classificação tarifária',description:'Descrição da rubrica',quantity:'Quantidade faturada',rate:'Tarifa',amount:'Valor da rubrica',invoiceTotal:'Total da fatura',total:'Total',icmsAmount:'ICMS',pisAmount:'PIS',cofinsAmount:'Cofins'};
/** Scoped V2 projection: never mutates the shared OCR parser or its historical result. */
export function globalModelLayout(raw:any){
 const layout=extractCpflPaulistaLayout(raw),sourceEnabled=sourcePreparationEnabled();
 const references=sourceEnabled?[...new Set(layout.fields.filter(f=>f.name==='reference'&&globalFieldEvidence(raw,f.value).filled).map(f=>cpflReference(f.value.text)).filter(Boolean))]:[];
 const operations=layout.operations.map(row=>{
  const label=String(row.fields.description?.text??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
  const amount=row.fields.amount?.decimal;
  if(sourceEnabled&&layout.layoutId==='cpfl-paulista-a'&&row.role==='UNKNOWN'&&row.component==='OTHER'&&label==='RESSARCIMENTO DISE'&&typeof amount==='string'&&/^-\d+(?:\.\d{1,2})?$/.test(amount)&&[row.fields.description,row.fields.amount].every(f=>globalFieldEvidence(raw,f).filled))return {...row,component:'REFUND',role:'CREDIT' as const,issues:row.issues.filter(i=>i!=='UNMAPPED_COMPONENT')};
  // CPFL also prints these charge labels without the historical USD prefix.
  // Classify only a verified, positive charge for this exact competence.
  const labelCharge=/^(?:ADICIONAL BAND(?:EIRA)? (AMARELA|VERMELHA(?: [12])?)|CONSUMO REATIVO EXC) (PONTA|FPONTA) ((?:JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\/\d{2}(?:\d{2})?)$/.exec(label);
  const chargeMonth=labelCharge?cpflReference(labelCharge[3].replace(/\/(\d{2})$/,(_,year)=>'/'+String(references[0]).slice(0,2)+year)):null;
  if(sourceEnabled&&layout.layoutId==='cpfl-paulista-a'&&references.length===1&&labelCharge&&row.role==='UNKNOWN'&&row.component==='OTHER'&&typeof amount==='string'&&/^\d+(?:\.\d{1,2})?$/.test(amount)&&[row.fields.description,row.fields.amount].every(f=>globalFieldEvidence(raw,f).filled)&&chargeMonth===references[0])return {...row,component:labelCharge[1]?'TARIFF_FLAG':'REACTIVE_ENERGY',period:labelCharge[2]==='FPONTA'?'OFF_PEAK':'PEAK',role:'CHARGE' as const,issues:row.issues.filter(i=>i!=='UNMAPPED_COMPONENT')};
  // "Uso Sist Distr Ultr" is the separately billed demand-excess charge,
  // not a second used/unused demand share. Preserve its original amount and
  // transcription confidence; only the derived financial classification changes.
  const excess=/^USO\s+SIST\.?\s+DISTR\.?\s+ULTR(?:APASSAGEM)?(?:\s+\[KW\])?\s+(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\/(\d{2}|20\d{2})$/.exec(label);
  if(sourceEnabled&&layout.layoutId==='cpfl-paulista-a'&&references.length===1&&excess&&row.component==='DEMAND_BILLED'&&row.role==='CHARGE'&&normalize(row.fields.unit?.text)==='KW'&&typeof amount==='string'&&/^\d+(?:\.\d{1,2})?$/.test(amount)&&[row.fields.description,row.fields.quantity,row.fields.amount].every(f=>globalFieldEvidence(raw,f).filled)){
   const month=(excess[2].length===2?'20':'')+excess[2]+'-'+String(['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'].indexOf(excess[1])+1).padStart(2,'0');
   if(month===references[0])return {...row,component:'DEMAND_EXCESS',issues:[...row.issues.filter(i=>i!=='DEMAND_MEASURED_UNUSED_SPLIT_REQUIRES_CONTEXT'),'DOCUMENTED_DEMAND_EXCESS']};
  }
  const adjustment=/^COMPL(?:EMENTO)?(?:\.\s*|\s+)(?:DE\s+)?TUSD\s+(?:MES\s+)?(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\s*\/?\s*(\d{2}|20\d{2})$/.exec(label);
  if(sourceEnabled&&layout.layoutId==='cpfl-paulista-a'&&references.length===1&&adjustment&&row.component==='TUSD_ENERGY'&&row.role==='CHARGE'&&typeof amount==='string'&&/^\d+(?:\.\d{1,2})?$/.test(amount)&&globalFieldEvidence(raw,row.fields.description).filled&&globalFieldEvidence(raw,row.fields.amount).filled){
   const month=(adjustment[2].length===2?'20':'')+adjustment[2]+'-'+String(['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'].indexOf(adjustment[1])+1).padStart(2,'0');
   if(month<references[0]!)return {...row,component:'TUSD_BILLING_ADJUSTMENT'};
  }
  if(sourcePreparationEnabled()&&row.role==='UNKNOWN'&&row.component==='OTHER'&&/^CDE[ -]COVID(?:\s+(?:PONTA|FORA PONTA|F PONTA))?(?:\s+\[KWH\])?(?:\s+(?:JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\/(?:20\d{2}|\d{2}))?$/.test(label)&&typeof amount==='string'&&/^0(?:\.0{1,9})?$/.test(amount)&&globalFieldEvidence(raw,row.fields.description).filled&&globalFieldEvidence(raw,row.fields.amount).filled)return {...row,component:'CDE_COVID',role:'CHARGE' as const,issues:row.issues.filter(i=>i!=='UNMAPPED_COMPONENT')};
  if(row.role!=='UNKNOWN'||row.component!=='OTHER'||!/^ATUALIZACAO MONETARIA(?:\s+(?:JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)\/\d{2}(?:\d{2})?)?$/.test(label)||typeof amount!=='string'||! /^-?\d+(?:\.\d{1,2})?$/.test(amount)||!globalFieldEvidence(raw,row.fields.description).filled||!globalFieldEvidence(raw,row.fields.amount).filled)return row;
  return {...row,component:'MONETARY_CORRECTION',role:(amount.startsWith('-')?'CREDIT':'CHARGE') as typeof row.role,issues:row.issues.filter(i=>i!=='UNMAPPED_COMPONENT')};
 });
 const eligible=sourceEnabled&&layout.layoutId==='cpfl-paulista-a'&&references.length===1;
 const green=layout.fields.some(f=>f.name==='classification'&&/\bVERDE\b/.test(String(f.value.text).toUpperCase())&&globalFieldEvidence(raw,f.value).filled);
 const reactive=eligible?cpflReactiveDemand(operations,references[0]!,field=>!!field&&globalFieldEvidence(raw,field).filled):operations;
 const documented=eligible&&green?cpflAmountOnlyBilling(reactive,references[0]!,field=>{const e=globalFieldEvidence(raw,field);return e.filled&&e.confidence!==null&&e.confidence>0.85;}):{operations:reactive,proofs:[]};
 const continued=eligible?cpflAdjustmentContinuation(raw,documented.operations,references[0]!,field=>{
  const evidence=globalFieldEvidence(raw,field);
  return evidence.filled&&evidence.confidence!==null&&evidence.confidence>0.85;
 }):documented.operations;
 const subtotal=eligible?cpflCreditSubtotal(continued,(row,amountOnly)=>{const amount=globalFieldEvidence(raw,row.fields.amount);return amount.filled&&amount.confidence!==null&&amount.confidence>0.85&&(amountOnly===true||globalFieldEvidence(raw,row.fields.description).filled);}):{operations,proof:null};
 const interpreted=eligible?cpflCreditMagnitudes(subtotal.operations,row=>globalFieldEvidence(raw,row.fields.description).filled&&globalFieldEvidence(raw,row.fields.amount).filled):{operations:subtotal.operations,proof:null};
 const refreshedReconciliation=eligible&&layout.reconciliation.state!=='MATCH'&&(continued!==documented.operations||operations.some((row,index)=>row!==layout.operations[index]))?reconcileCpflOperations(interpreted.operations):null;
 return {...layout,operations:interpreted.operations,...(documented.proofs.length?{amountOnlyBillingProofs:documented.proofs}:{}),...(subtotal.proof?{creditSubtotalProof:subtotal.proof}:{}),...(interpreted.proof?{creditSignProof:interpreted.proof}:{}),...(subtotal.proof||interpreted.proof||refreshedReconciliation?.state==='MATCH'||refreshedReconciliation?.state==='DIVERGENT'?{reconciliation:refreshedReconciliation??reconcileCpflOperations(interpreted.operations)}:{}),...(sourceEnabled?{taxReconciliation:reconcileCpflTaxes(interpreted.operations,layout.blocks??[])}:{})};
}
/** V2 aggregates five equally weighted sections. Coverage is never hidden by a high average. */
export function globalModelConfidence(raw:any,threshold=0.9,profile?:any,verifiedLayout?:ReturnType<typeof globalModelLayout>){
 const layout=verifiedLayout??globalModelLayout(raw),sections=labels.map((label,index)=>({key:index,label,fields:[] as any[]}));let count=0,truncated=false;
 const add=(section:number,key:string,f:any,source:string,numeric=false)=>{
  if(count++>=200){truncated=true;return;}
  const suffix=key.split('.').pop()!;
  const row=layout.operations.find(r=>r.source===source);
  const item={key,label:(fieldLabels[suffix]??suffix)+(row?.fields.description?.text?' — '+row.fields.description.text:''),value:numeric?f?.decimal??null:f?.text??null,source,pages:list(f?.pages),spans:list(f?.spans),issues:list(f?.issues),...globalFieldEvidence(raw,f)};
  if(numeric&&typeof f?.decimal!=='string'){item.filled=false;item.confidence=null;}
  sections[section].fields.push(item);
 };
 for(const [key,section] of [['customerTaxId',0],['unit',0],['reference',0],['classification',1]] as const){
  const candidates=layout.fields.filter(f=>f.name===key),unique=[...new Set(candidates.map(f=>normalize(f.value.text)))];
  const found=unique.length===1?candidates.find(f=>globalFieldEvidence(raw,f.value).confidence!==null)??candidates[0]:null;
  add(section,key,found?.value,found?.source??'Não localizada');
 }
 const rows=layout.operations.filter(r=>r.role==='CHARGE'||r.role==='CREDIT');
 for(const row of rows){
  add(3,row.source+'.description',row.fields.description,row.source);
  add(4,row.source+'.amount',row.fields.amount,row.source,true);
  if(['TE','TUSD_ENERGY','DEMAND_BILLED','DEMAND_UNUSED','REACTIVE_ENERGY'].includes(row.component)){
   add(2,row.source+'.quantity',row.fields.quantity,row.source,true);
   add(3,row.source+'.rate',row.fields.aneelRate?.decimal?row.fields.aneelRate:row.fields.grossRate,row.source,true);
   add(2,row.source+'.unit',row.fields.unit,row.source);
  }
  for(const key of ['icmsAmount','pisAmount','cofinsAmount'])if(row.fields[key]?.text?.trim())add(4,row.source+'.'+key,row.fields[key],row.source,true);
 }
 const totals=layout.operations.filter(r=>r.role==='TOTAL'&&r.fields.amount?.decimal);
 if(totals.length)for(const row of totals)add(4,row.source+'.total',row.fields.amount,row.source,true);
 else add(4,'invoiceTotal',null,'Não localizada',true);
 for(const section of sections)if(!section.fields.length)add(section.key,'section-'+section.key,null,'Não localizada');
 const summaries=sections.map(section=>{
  // Repeated projection of the same source must not increase its influence.
  const seen=new Set<string>();const fields=section.fields.filter(f=>{const id=JSON.stringify([f.spans.length?f.spans:f.source,f.value]);if(seen.has(id))return false;seen.add(id);return true});
  const weight=fields.reduce((n,f)=>n+f.weight,0),known=fields.filter(f=>f.confidence!==null);
  const filled=fields.filter(f=>f.filled).length;
  return {...section,fields,score:known.length?fields.reduce((n,f)=>n+(f.confidence??0)*f.weight,0)/weight:null,confidenceCoverage:known.length/fields.length,filled,total:fields.length,complete:filled===fields.length};
 });
 const fields=summaries.flatMap(s=>s.fields),known=fields.filter(f=>f.confidence!==null).length;
 const score=known?summaries.reduce((n,s)=>n+(s.score??0),0)/summaries.length:null;
 const classification=layout.fields.filter(f=>f.name==='classification').map(f=>normalize(f.value.text));
 const modality=({GREEN:'VERDE',BLUE:'AZUL',WHITE:'BRANCA',CONVENTIONAL:'CONVENCIONAL'} as any)[profile?.tariff_modality];
 const profileMatches=!profile||layout.fields.filter(f=>f.name==='classification').some(f=>{const tokens=String(f.value.text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().split(/[^A-Z0-9]+/);return !!profile.tariff_subgroup&&tokens.includes(normalize(profile.tariff_subgroup))&&!!modality&&tokens.includes(modality)});
 const consistent=profileMatches&&!!layout.layoutId&&layout.reconciliation.state==='MATCH'&&rows.length>0&&!rows.some(r=>r.role==='UNKNOWN'||r.arithmetic?.state==='DIFFERENCE'||r.arithmetic?.state==='DIVERGENT'||r.issues.some(x=>['MERGED_OR_DUPLICATE_CELL','UNMAPPED_COLUMN','UNMAPPED_COMPONENT','UNVERIFIED_SOURCE'].includes(x)))&&!layout.operations.some(r=>r.role==='UNKNOWN');
 const complete=!truncated&&summaries.every(s=>s.complete);
 const reviewReasons=[...(!profileMatches?['Enquadramento diferente do cadastro.']:[]),...(layout.reconciliation.state!=='MATCH'?['Totais da fatura não conciliados.']:[]),...layout.operations.filter(r=>r.role==='UNKNOWN'||r.arithmetic?.state==='DIFFERENCE'||r.arithmetic?.state==='DIVERGENT'||r.issues.some(x=>['MERGED_OR_DUPLICATE_CELL','UNMAPPED_COLUMN','UNMAPPED_COMPONENT','UNVERIFIED_SOURCE'].includes(x))).map(r=>({source:r.source,label:r.fields.description?.text??'Rubrica não identificada',reason:r.role==='UNKNOWN'?'Rubrica não classificada':'Fonte ou cálculo da rubrica requer conferência'}))];
 const monetaryCorrections=layout.operations.filter(r=>r.component==='MONETARY_CORRECTION').map(r=>({source:r.source,label:r.fields.description.text,amount:r.fields.amount.decimal,role:r.role}));
 return {version:2,method:'EQUAL_SECTION_WEIGHTED_EVIDENCE_V2',threshold,score,profileMatches,consistent,complete,truncated,completion:truncated?null:fields.filter(f=>f.filled).length/fields.length,confidenceCoverage:known/fields.length,sections:summaries,fields,reviewReasons,monetaryCorrections,layout:layout.layoutId,aiScore:null,state:score!==null&&score>=threshold&&consistent&&complete?'READY_FOR_REVIEW':'NEEDS_REVISION',message:truncated?'Documento excede o limite de evidências desta preparação. Nenhuma homologação integral; revisar cobertura.':'Confiança global da leitura, com cinco seções de mesmo peso. Seções não exigem 90% individual. Preenchimento e consistência são conferidos separadamente; referências não elevam a confiança OCR.'};
}
/** The values are already prepared. Ask for a short interpretation, not a copy of every field. */
export function globalAdviceEvidence(e:ReturnType<typeof globalModelConfidence>):AiEvidence[]{
 const pct=(n:number|null)=>n===null?'Não disponível':(n*100).toFixed(1)+'%';
 return [{id:'model-quality',label:'Resultado calculado da preparação',source:'Motor V2 do backend; não é aprovação financeira',value:JSON.stringify({confidence:pct(e.score),criterion:pct(e.threshold),completion:pct(e.completion),coverage:pct(e.confidenceCoverage),preparedFields:e.fields.filter(f=>f.filled).length,state:e.state,consistent:e.consistent,sections:e.sections.map(s=>({label:s.label,score:pct(s.score),filled:s.filled,total:s.total})),reviewReasons:e.reviewReasons.slice(0,8),monetaryCorrections:e.monetaryCorrections.slice(0,8)})}];
}
/** Only individually scoped facts are sent, never the PDF or arbitrary source URLs. */
export function globalPreparationEvidence(evaluation:ReturnType<typeof globalModelConfidence>,limit=140):AiEvidence[]{
 return evaluation.fields.filter(f=>f.filled&&typeof f.value==='string').slice(0,Math.min(200,limit)).map((f,i)=>({id:'value-'+i,fieldKey:f.key,label:f.label,value:f.value,source:f.source}));
}
/** Every generated field is checked again against its exact source and key. No arithmetic by LLM. */
export function verifiedGlobalPreparation(evidence:AiEvidence[],advice:any){
 const seen=new Set<string>();const proposed=list(advice?.state==='READY'?advice.fields:[]);
 const fields=proposed.filter(f=>{const source=evidence.find(e=>e.id===f.evidenceId&&e.fieldKey===f.key&&e.value===f.value);if(!source||seen.has(f.key))return false;seen.add(f.key);return true}).map(f=>({...f,label:evidence.find(e=>e.id===f.evidenceId)!.label,origin:'OCR_AI_VERIFIED',source:evidence.find(e=>e.id===f.evidenceId)!.source}));
 // Already mapped values do not depend on a generative response to remain available.
 for(const e of evidence)if(e.fieldKey&&!seen.has(e.fieldKey)){seen.add(e.fieldKey);fields.push({key:e.fieldKey,label:e.label,value:e.value,evidenceId:e.id,origin:'OCR_MAPPED',source:e.source});}
 return {version:2,state:fields.length?'PREPARED':'NO_EVIDENCE',fields,rejected:proposed.length-fields.filter(f=>f.origin==='OCR_AI_VERIFIED').length,automaticFinancialApproval:false};
}

/** A draft may use independent original identity plus fully reconciled financial
 * transcription when generic OCR identity fields are absent. This never approves
 * a financial record, edits OCR confidence, or accepts an uncertain amount. */
export function documentedInvoiceProposalEvidence(raw:any,layout:any,identity:any){
 const denied=()=>({ready:false,corroboratedCredits:[] as any[],unusedRateReservations:[] as any[],observations:[] as string[]});
 if(!sourcePreparationEnabled()||identity?.state!=='MATCH'||!/^[a-f0-9]{64}$/.test(identity.fileHash??'')||layout?.reconciliation?.state!=='MATCH')return denied();
 const taxes=layout.taxReconciliation?.checks;
 if(!Array.isArray(taxes)||['icmsAmount','pisAmount','cofinsAmount'].some(key=>taxes.filter(t=>t.key===key&&t.state==='MATCH_EXTRACTED'&&t.declared!==null&&t.declared===t.extracted).length!==1))return denied();
 const operations=list(layout.operations),rows=operations.filter(r=>['CHARGE','CREDIT'].includes(r.role));
 if(!rows.length||rows.length>80||operations.some(r=>r.role==='UNKNOWN')||new Set(rows.map(r=>r.source)).size!==rows.length)return denied();
 const verified=(f:any)=>{const p=globalFieldEvidence(raw,f);return p.filled&&p.confidence!==null&&p.confidence>0.85;};
 const totals=operations.filter(r=>r.component==='TOTAL_A_PAGAR'),decimal=(v:any)=>typeof v==='string'&&/^-?(0|[1-9][0-9]{0,11})(\.\d{1,2})?$/.test(v);
 if(totals.length!==1||!verified(totals[0].fields.amount)||!decimal(totals[0].fields.amount.decimal)||totals[0].fields.amount.decimal.startsWith('-'))return denied();
 const cents=(v:string)=>{const [w,f='']=v.replace('-','').split('.');return (BigInt(w)*100n+BigInt(f.padEnd(2,'0')))*(v.startsWith('-')?-1n:1n);};
 if(rows.some(r=>!r.source||list(r.issues).some(i=>['UNVERIFIED_SOURCE','MERGED_OR_DUPLICATE_CELL','UNMAPPED_COMPONENT','UNMAPPED_COLUMN'].includes(i))||['DIVERGENT','DIFFERENCE'].includes(r.arithmetic?.state)||!verified(r.fields.description)||!decimal(r.fields.amount?.decimal)||r.role==='CHARGE'&&r.fields.amount.decimal.startsWith('-')||r.role==='CREDIT'&&!r.fields.amount.decimal.startsWith('-')))return denied();
 const low=rows.filter(r=>!verified(r.fields.amount)),corroboratedCredits:any[]=[],unusedRateReservations:any[]=[];
 if(low.length){
  // One already-read credit can be corroborated by independent verified operands
  // and the exact final total. Never solve for, edit or round an absent amount.
  if(low.length!==1||low[0].role!=='CREDIT')return denied();
  const evidence=globalFieldEvidence(raw,low[0].fields.amount);
  if(!evidence.filled||evidence.confidence===null||evidence.confidence<=0||rows.reduce((n,r)=>n+cents(r.fields.amount.decimal),0n)!==cents(totals[0].fields.amount.decimal))return denied();
  corroboratedCredits.push({method:'SINGLE_READ_CREDIT_EXACT_RECONCILIATION',fileHash:identity.fileHash,source:low[0].source,amount:low[0].fields.amount.decimal,originalConfidence:evidence.confidence,totalSource:totals[0].source,total:totals[0].fields.amount.decimal,operandSources:rows.filter(r=>r!==low[0]).map(r=>r.source),financialApproval:false});
 }
 for(const r of rows)for(const key of ['quantity','unit','aneelRate','grossRate','icmsAmount','pisAmount','cofinsAmount']){
  const f=r.fields[key];if(!f?.text?.trim()||verified(f))continue;
  const evidence=globalFieldEvidence(raw,f);
  // The invoice's gross rate is not used to reprice ACR. A source-bound rate
  // with exact billed arithmetic may remain a disclosed transcription concern.
  if(key!=='grossRate'||!evidence.filled||!verified(r.fields.amount)||!verified(r.fields.quantity)||!['MATCH','MATCH_WITHIN_ONE_CENT'].includes(r.arithmetic?.state)||r.arithmetic?.differenceCents!=='0')return denied();
  unusedRateReservations.push({source:r.source,field:key,originalConfidence:evidence.confidence,method:'PRESERVED_BILLED_AMOUNT_ACR_USES_LIBRARY_RATE',financialApproval:false});
 }
 const observations:string[]=[];
 if(corroboratedCredits.length)observations.push('Crédito lido com confiança OCR abaixo do limiar corroborado pela soma exata das demais rubricas e pelo total verificado da mesma fatura. Valor, transcrição e confiança originais preservados; conferir a ressalva antes de aprovar. Fonte: '+corroboratedCredits[0].source+'.');
 if(unusedRateReservations.length)observations.push('Tarifa bruta da fatura com ressalva de transcrição preservada. O valor faturado foi conciliado; no comparativo ACR são utilizadas as tarifas da biblioteca vigente. Fonte: '+unusedRateReservations.map(x=>x.source).join('; ')+'.');
 return {ready:true,corroboratedCredits,unusedRateReservations,observations};
}
export function documentedInvoiceProposalReady(raw:any,layout:any,identity:any){return documentedInvoiceProposalEvidence(raw,layout,identity).ready;}

