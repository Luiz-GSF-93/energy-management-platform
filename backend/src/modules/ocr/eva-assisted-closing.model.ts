import {documentedSettlementEnabled} from './documented-tariff-period';
import {contractClosingDraftEnabled} from './contract-closing-draft';
import {indexMemoryHash} from '../contracts/services/contract-index-memory.model';
import {sourcePreparationEnabled} from './source-preparation-v3';
import type {InvoiceComparison} from './eva-tariff-workbench.model';
import {feeMoney,allocateFee,allocationUnits} from '../contracts/services/management-fee';
import {tariffProduct} from '../contracts/services/tariff-preview';
import {clientPublishedInsight} from '../portal-insights/portal-insights.model';
import {canContinueWithReservation,isPreparationReservation,preparationPolicy} from './eva-preparation-policy';
export type ClosingEntry={unitId:string;name:string;plan?:any;context?:any;comparative?:InvoiceComparison;unavailable?:string;scopeRequirement?:string};
const money=(value:unknown)=>{const v=typeof value==='number'&&Number.isFinite(value)?String(value):value;if(typeof v!=='string'||!/^-?(0|[1-9][0-9]{0,11})(\.\d{1,2})?$/.test(v))throw Error('Valor monet�rio sem base');const [w,f='']=v.replace('-','').split('.');return (BigInt(w)*100n+BigInt(f.padEnd(2,'0')))*(v.startsWith('-')?-1n:1n);};
const scale=(v:unknown,p=6)=>{if(typeof v!=='string'||!new RegExp('^-?(0|[1-9][0-9]{0,11})(\\.\\d{1,'+p+'})?$').test(v))throw Error('Decimal sem base');const [w,f='']=v.replace('-','').split('.');return (BigInt(w)*10n**BigInt(p)+BigInt(f.padEnd(p,'0')))*(v.startsWith('-')?-1n:1n);};
const fixed=(v:bigint,p:number)=>{const s=(v<0n?-v:v).toString().padStart(p+1,'0');return (v<0n?'-':'')+s.slice(0,-p)+'.'+s.slice(-p);};
const rounded=(n:bigint,d:bigint)=>{if(d<=0n)throw Error();return (n<0n?-1n:1n)*(((n<0n?-n:n)+d/2n)/d);};
const fmt=feeMoney;
const field=(p:any,key:string)=>p?.fields?.find((f:any)=>f.key===key&&f.state==='FILLED');
function acrTotal(entry:ClosingEntry,missing:string[]){
 let blocked=false;const missingTaxes:string[]=[];
 const p=entry.plan,o=p?.operational,rates=(p?.fields??[]).filter((f:any)=>f.key.startsWith('ACR:')&&!f.key.includes(':tax:')&&f.key!=='ACR:library');
 if(!p?.library||!rates.length||rates.some((f:any)=>f.state!=='FILLED'||!o?.acr?.lines?.some((l:any)=>l.key===f.key))){missing.push('ACR: existem rubricas sem tarifa da biblioteca ou quantidade fatur�vel demonstrada.');blocked=true;}
 if((p.fields??[]).some((f:any)=>f.key.startsWith('reactive')&&f.state==='FILLED'&&typeof f.value==='string'&&scale(f.value)>0n)&&!rates.some((f:any)=>f.key.startsWith('ACR:REACTIVE:'))){missing.push('ACR: o reativo da fatura n�o possui rubrica correspondente na biblioteca.');blocked=true;}
 const lines=o?.acr?.lines??[];let total=lines.reduce((sum:bigint,l:any)=>sum+money(l.amount),0n);const params=entry.context?.captured?.parameters??[];
 for(const code of ['ICMS','PIS','COFINS']){
  const value=field(p,'ACR:tax:'+code)?.value;
  if(!value||!['EXEMPT','NOT_APPLICABLE','INSIDE','OUTSIDE'].includes(value.treatment)){missingTaxes.push(code);blocked=true;continue;}
  if(['EXEMPT','NOT_APPLICABLE'].includes(value.treatment))continue;
  try{
   const rate=scale(value.rate);if(rate<0n||rate>=100000000n||value.basis?.version!==1||value.basis?.interaction!=='INDEPENDENT'||!Array.isArray(value.basis.items)||!value.basis.items.length||new Set(value.basis.items.map((i:any)=>i.parameterId)).size!==value.basis.items.length)throw Error();
   let base=0n;const included=new Set<string>();
   for(const item of value.basis.items){
    const refs=params.filter((x:any)=>x.id===item.parameterId&&x.scenario==='ACR'&&x.kind==='TARIFF'&&x.revision===item.revision&&x.treatment==='NET'&&['DRAFT','APPROVED'].includes(x.status));if(refs.length!==1||!['INCLUDE','EXCLUDE'].includes(item.operation))throw Error();
    const ref=refs[0],key='ACR:'+ref.component_code+':'+ref.time_band,ls=lines.filter((l:any)=>l.key===key&&l.rate===ref.amount_text&&l.measure===ref.measure);if(ls.length!==1)throw Error();included.add(key);
    if(item.operation==='INCLUDE')base+=scale(tariffProduct(ls[0].quantity,ls[0].rate,ls[0].measure==='BRL_MWH').exact,18);
   }
   if(included.size!==lines.length)throw Error();
   total+=rounded(base*rate*100n,10n**18n*(value.treatment==='INSIDE'?100000000n-rate:100000000n));
  }catch{missing.push('ACR: base estruturada de '+code+' incompleta ou intera��o tribut�ria ainda n�o demonstrada.');blocked=true;}
 }
 if(missingTaxes.length)missing.push('ACR: base e tratamento de '+missingTaxes.join(', ')+' n�o demonstrados; n�o foi presumida isen��o.');
 return blocked?null:total;
}
export function historicalDifference(label:string,current:unknown,previous:unknown,basis:string){
 try{const a=scale(current),b=scale(previous),d=a-b;return {label,basis,current:String(current),previous:String(previous),difference:fixed(d,6),percent:b===0n?null:fixed(rounded(d*10000n,b<0n?-b:b),2),comparable:true};}catch{return {label,basis,current:current??null,previous:previous??null,difference:null,percent:null,comparable:false};}
}
/** Private financial candidate, never a published settlement or a human attestation. */
export function assistedClosingReport(org:string,customer:string,month:string,entries:ClosingEntry[]){
 const observations:string[]=[],recommendations:string[]=[],units:any[]=[],missing:string[]=[],pendingActions:any[]=[];
 const estimateReviews=new Set<string>(),policyReservations:any[]=[];
 const add=(s:string)=>{if(!observations.includes(s))observations.push(s);};
 let estimated=false;
 for(const e of entries){
  const p=e.plan,c=e.context,ownMissing:string[]=e.scopeRequirement?[e.scopeRequirement]:[],o=p?.operational;
  const draft=contractClosingDraftEnabled()&&p?.contractDraft&&c?.contractDraft&&indexMemoryHash(p.contractDraft)===indexMemoryHash(c.contractDraft)?p.contractDraft:null;
  if(draft)pendingActions.push(...draft.requirements.map((r:any)=>({...r,unitId:e.unitId})));
  if(contractClosingDraftEnabled()&&e.comparative?.missing.length){
   const messages=[...new Set(e.comparative.missing)],supplier=messages.filter(m=>m==='Valor do fornecedor ausente.'),library=messages.filter(m=>m!=='Valor do fornecedor ausente.');
   if(supplier.length)pendingActions.push({code:'SUPPLIER_VALUE',unitId:e.unitId,section:'supply',message:supplier.join(' ')});
   if(library.length)pendingActions.push({code:'ACR_COMPARISON',unitId:e.unitId,section:'library',message:library.join(' ')});
  }
  if(!field(p,'fee:fixed'))ownMissing.push('Honor�rios: n�o h� valor fixo com fonte vigente nesta compet�ncia. Confira o contrato de gest�o; n�o foi presumido zero.');
  const row:any={id:e.unitId,name:e.name,documentId:c?.document?.id??null,sourceHash:c?.document?.file_hash??null,fields:p?.fields??[],sources:{...(c?.closingDemandSource?{demand:c.closingDemandSource}:{}),...(p?.sourcePreparation?{sourcePreparation:p.sourcePreparation}:{}),...(draft?{contractDraft:draft}:{}),library:p?.library??null,reference:p?.reference??null},acr:null,aclBeforeFees:null,fixedFee:null,feePercentage:field(p,'fee:percentage')?.value??null,variableFee:null,totalFees:null,aclAfterFees:null,savings:null,comparison:null,prepared:{ccee:p?.cceeEstimate??null,invoice:o?.invoice??null,supplier:o?.supplier??null,acr:o?.acr??null,fixedFee:o?.fixedFee??null},missing:ownMissing};units.push(row);
  // Share the portal's existing classification. Indicators are a presentation
  // of charges already in the invoice, never another input to financial sums.
  row.wasteIndicators=clientPublishedInsight({financial:{},retained:e.comparative?.retained??[]}).indicators;
  row.sources.identityState=c?.originalIdentity?.state??null;
  if(c?.supplierInvoiceAllocationReview)row.sources.supplierInvoiceReview=c.supplierInvoiceAllocationReview;
  if(c?.documentedFinancialEvidence?.ready&&(c.documentedFinancialEvidence.corroboratedCredits?.length||c.documentedFinancialEvidence.unusedRateReservations?.length))row.sources.documentedFinancialEvidence=c.documentedFinancialEvidence;
  if(c?.originalIdentity?.reservations?.length){row.sources.identityReservations=c.originalIdentity.reservations;for(const reason of c.originalIdentity.reservations){add(reason);policyReservations.push({unitId:e.unitId,code:'SAME_CNPJ_ROOT',message:reason});}}
  if(p?.cceeEstimate?.state==='ESTIMATED'){estimated=true;const message='CCEE: estimativa preenchida. Confira o valor, a justificativa e as fontes antes de aprovar.';ownMissing.push(message);estimateReviews.add(e.name+': '+message);pendingActions.push({code:'CCEE_ESTIMATE_REVIEW',unitId:e.unitId,section:'costs',message});row.sources.cceeEstimate=p.cceeEstimate;}
  if(p?.supplierInvoiceProposal){row.sources.supplierInvoiceProposal=p.supplierInvoiceProposal;add('Fornecedor: NF integral proposta, volume comprado preservado separadamente da medi��o. Conferir composi��o tribut�ria.');}
  if(sourcePreparationEnabled()&&!draft){
   const supplier=c?.diagnosis?.contractSupplierCost;
   if(supplier?.contract&&supplier.formulaVersion!=='spot-supplier-1.0'&&supplier.maxMwh!=null&&c?.measurements?.consumptionTotal!=null)try{
    if(scale(c.measurements.consumptionTotal,12)/1000n>scale(supplier.maxMwh,12)&&supplier.extraAmount==null)ownMissing.push('Fornecedor: o consumo proposto excede o limite contratual. O custo e a fonte da compra extra precisam ser demonstrados; a parcela regular n�o representa o custo completo.');
   }catch{ownMissing.push('Fornecedor: n�o foi poss�vel conferir o limite de volume contra o consumo proposto.');}
  }
  if(sourcePreparationEnabled()&&!draft)for(const requirement of c?.diagnosis?.contractSupplierCost?.requirements??[])if(['EXTRA_PURCHASE','EXTRA_TAX','UNEXPECTED_EXTRA','EXTRA_CREDIT','INVOICE_DIFFERENCE','INVOICE_TAX','CONDITIONS','PARTIAL_RULE'].includes(requirement.code))ownMissing.push('Fornecedor: '+requirement.message);
  if(sourcePreparationEnabled()&&!draft)for(const doc of p?.sourcePreparation?.documents??[])for(const conflict of doc.conflicts??[])ownMissing.push('Contrato/anexo: '+conflict);
  const fiscalProposal=e.comparative?.supplierIcms;
  const documentedFiscalReview=draft?.format==='supplier-invoice-evidence-1'&&draft.source?.kind==='VERIFIED_INVOICE'&&draft.source?.taxEvidence?.kind==='ORIGIN_NON_INCIDENCE_REVIEW'&&/^[a-f0-9]{64}$/.test(draft.source?.fileHash??'')&&c?.originalIdentity?.state==='MATCH'&&c.originalIdentity.fileHash===c.document?.file_hash&&e.comparative?.method==='COMPONENT_TAXES_V3'&&e.comparative.invoiceProof?.documentId===c.document?.id&&e.comparative.invoiceProof?.sourceHash===c.document?.file_hash&&e.comparative.invoiceProof?.amount===o?.invoice?.amount&&e.comparative.amount!==null&&!e.comparative.missing.length&&fiscalProposal?.additional===true&&fiscalProposal.method==='ICMS_INSIDE'&&fiscalProposal.base===o?.supplier?.amount&&!!fiscalProposal.source&&typeof fiscalProposal.rate==='string'&&/^\d+(?:\.\d+)?$/.test(fiscalProposal.rate)&&Number(fiscalProposal.rate)>0&&Number(fiscalProposal.rate)<100;
  if(draft){for(const r of draft.requirements){ownMissing.push(r.message);if(draft.format==='supplier-invoice-evidence-1'&&(r.code==='SUPPLIER_INVOICE_COVERAGE'||draft.setVersion===1&&r.code==='SUPPLIER_INVOICE_IDENTITY'||r.code==='SUPPLIER_INVOICE_TAX'&&documentedFiscalReview)&&draft.source?.kind==='VERIFIED_INVOICE'&&draft.source.documentId&&draft.source.fileHash)estimateReviews.add(e.name+': '+r.message);}if(draft.state!=='COMPLETE'&&!draft.requirements.length)ownMissing.push('Proposta contratual sem composi��o integral comprovada.');for(const conflict of draft.differences)add('Diferen�a contratual para confer�ncia: '+conflict);}
  if(sourcePreparationEnabled()&&o?.fixedFee?.source)try{const known=money(o.fixedFee.amount);if(known>=0n)row.fixedFee=fmt(known);}catch{/* independent known card remains unavailable */}
  if(e.unavailable||!p||o?.state==='UNAVAILABLE'){if(e.unavailable)ownMissing.push(e.unavailable);else if(e.comparative?.missing.length)ownMissing.push(...e.comparative.missing);else ownMissing.push(...(o?.observations?.length?o.observations:['V�nculo ou fonte da fatura indispon�vel.']));continue;}
  try{
   const acr=e.comparative?(e.comparative.amount===null?null:money(e.comparative.amount)):acrTotal(e,ownMissing);
   if(e.comparative){estimated=true;row.methodology=e.comparative;ownMissing.push(...e.comparative.missing);for(const n of e.comparative.observations)add(n);}if(acr!==null)row.acr=fmt(acr);
   const supplierProof=e.comparative?.supplierIcms;
   const invoice=money(o.invoice.amount),supplier=money(supplierProof?.amount??o.supplier.amount);if(invoice<0n||supplier<0n)throw Error();
   if(supplierProof?.additional){
    if(money(supplierProof.base)!==money(o.supplier.amount)||money(supplierProof.base)+money(supplierProof.icmsAmount)!==supplier)throw Error();
    row.prepared.supplier={...o.supplier,amount:supplierProof.amount,netAmount:supplierProof.base,icmsAmount:supplierProof.icmsAmount,taxMemory:supplierProof};
    row.sources.supplierIcms=supplierProof;
    row.fields=row.fields.map((f:any)=>f.key==='supplier:tax'?{...f,state:'FILLED',value:{...supplierProof,policy:'COMPONENT_TAXES_V3'},source:supplierProof.source,observation:supplierProof.note}:f);
    add('Fornecedor: ICMS por dentro destacado na mem�ria, inclu�do uma �nica vez no custo ACL.');
   }
   // The reference is an explicitly estimated energy price, never an assertion of a current contract.
   if(p.referenceUsed||Object.keys(p.manualOverrides??{}).length){estimated=true;add('Pre�o/condi��o de refer�ncia ou valor comercial do operador usado na compet�ncia atual; sem prorrogar contrato.');}
   const supplierTax=field(p,'supplier:tax')?.value;
   const documentedTax=documentedSettlementEnabled()&&draft?.format==='documented-supplier-settlement-1'&&draft.state==='COMPLETE'&&supplierTax==='COMPONENTS_CONFIRMED';
   if(!documentedTax&&!['GROSS','INCLUDED','EXEMPT','NOT_APPLICABLE'].includes(supplierTax)&&!e.comparative){ownMissing.push('Fornecedor: o pre�o de energia est� proposto, mas a composi��o final de tributos/encargos n�o est� demonstrada.');}
   if(e.comparative&&!supplierProof&&!documentedTax&&!['GROSS','INCLUDED','EXEMPT','NOT_APPLICABLE'].includes(supplierTax)){estimated=true;add('Fornecedor: pre�o usado como refer�ncia comparativa, com composi��o fiscal n�o demonstrada. N�o representa isen��o ou tributos inclu�dos confirmados.');}
   let extraAcl=0n,extraAcr=0n,supplierExtras=0n;
   const costs=field(p,'costs:monthly')?.value,rawCosts=p.fields?.find((f:any)=>f.key==='costs:monthly'),proof=e.comparative?.invoiceProof;
   const invoiceOnly=proof!==undefined&&['SAME_INVOICE_AMOUNTS_V2','COMPONENT_TAXES_V3'].includes(e.comparative?.method??'')&&e.comparative!.amount!==null&&!e.comparative!.missing.length&&proof.documentId===c?.document?.id&&/^[a-f0-9]{64}$/.test(proof.sourceHash)&&proof.sourceHash===c?.document?.file_hash&&money(proof.amount)===invoice&&c.cost==null&&(!rawCosts||rawCosts.state==='PENDING'&&rawCosts.value===null&&!rawCosts.source);
   if(invoiceOnly){
    row.costCoverage={scope:'RECONCILED_INVOICE_ONLY',documentId:proof!.documentId,sourceHash:proof!.sourceHash,amount:proof!.amount};
    const observation='Despesas e cr�ditos conciliados da fatura inclu�dos uma �nica vez. Despesas externas n�o informadas ficam fora desta estimativa; n�o foi registrada declara��o de aus�ncia de custos.';
    add(e.name+': '+observation);recommendations.push('Confira despesas externas ao documento antes de aprovar a estimativa.');
    row.fields=row.fields.map((f:any)=>f.key==='costs:monthly'?{...f,state:'FILLED',value:row.costCoverage,source:'Fatura '+proof!.documentId+' � SHA-256 '+proof!.sourceHash,observation}:f);
   }
   else if(!costs||!Array.isArray(costs.items)||typeof costs.noCosts!=='boolean'||costs.noCosts&&costs.items.length)ownMissing.push('Custos adicionais: revis�o da compet�ncia n�o demonstrada.');
   else for(const item of costs.items){
    if((draft?.format==='supplier-invoice-evidence-1'||draft?.state==='COMPLETE'||draft?.setVersion===1)&&draft.consumedCostSources.some((proof:any)=>proof.id===item.id&&proof.costId===c.cost?.id&&proof.hash===indexMemoryHash(item)))continue;
    if((item.scenario==='ACL'||e.comparative)&&item.source?.includes(c.document.id))continue;
    const confirmedInvoiceExtra=draft?.format==='supplier-invoice-evidence-1'&&draft.state==='COMPLETE'&&item.category==='SUPPLIER_EXTRA_ENERGY'&&draft.confirmedExtraCostSources.some((proof:any)=>proof.id===item.id&&proof.costId===c.cost?.id&&proof.hash===indexMemoryHash(item));
    if(['SUPPLIER_INVOICE','SUPPLIER_EXTRA_ENERGY'].includes(item.category)&&!confirmedInvoiceExtra){ownMissing.push('Conciliar compra/nota do fornecedor para evitar dupla contagem.');continue;}
    const confirmedFinal=documentedTax&&(draft.confirmedFinalCostSources??[]).some((proof:any)=>proof.id===item.id&&proof.costId===c.cost?.id&&proof.hash===indexMemoryHash(item));
    if(!item.source?.trim()||!['COST','CREDIT'].includes(item.effect)||!['ACL','ACR'].includes(item.scenario)){ownMissing.push('Custo adicional sem fonte, natureza ou cen�rio demonstrado.');continue;}
    // An explicit monthly amount is usable in the assisted comparative proposal.
    // Missing tax metadata is a disclosed reservation, never inferred exemption,
    // zero tax or permission to gross up the operator's documented amount.
    const nominalReservation=!confirmedFinal&&['UNSPECIFIED','EXCLUDED'].includes(item.taxTreatment);
    if(!confirmedFinal&&!nominalReservation&&!['INCLUDED','NOT_APPLICABLE'].includes(item.taxTreatment)){ownMissing.push('Custo adicional com tratamento tribut�rio inv�lido.');continue;}
    if(nominalReservation){
     estimated=true;
     const reservation={id:item.id,label:item.label||item.category,category:item.category,amount:item.amount,effect:item.effect,scenario:item.scenario,source:item.source,taxTreatment:item.taxTreatment,method:'PRESERVED_DECLARED_AMOUNT_NO_TAX_INFERENCE'};
     row.sources.costReservations=[...(row.sources.costReservations??[]),reservation];
     add(e.name+': '+(item.label||item.category||'Custo adicional')+' inclu�do pelo valor informado de R$ '+item.amount+' ('+item.source+'), com ressalva tribut�ria '+item.taxTreatment+'. Nenhum tributo adicional foi presumido ou recalculado; a ressalva n�o impede a prepara��o para decis�o do respons�vel.');
    }
    // Accepting an operator estimate for this month never turns it into an
    // actual CCEE statement. Preserve disclosure in the approved projection.
    if(item.category==='CCEE'&&item.scenario==='ACL'&&/^ESTIMATIVA CCEE revisada � EVA [a-f0-9-]{36} � [a-f0-9]{64}/i.test(item.source)){
     estimated=true;
     row.sources.estimatedCceeCosts=[...(row.sources.estimatedCceeCosts??[]),{id:item.id,amount:item.amount,effect:item.effect,source:item.source,costId:c.cost?.id,revision:c.cost?.revision,notes:c.cost?.notes??null}];
     add(e.name+': CCEE inclu�da por estimativa informada e conferida para esta compet�ncia; n�o comprova extrato ou liquida��o. Substituir pela fonte real quando dispon�vel.');
    }
    const amount=money(item.amount);if(amount<0n)throw Error();if(confirmedInvoiceExtra)supplierExtras+=amount;if(item.scenario==='ACL')extraAcl+=item.effect==='CREDIT'?-amount:amount;else extraAcr+=item.effect==='CREDIT'?-amount:amount;
   }
   if(p?.cceeEstimate?.state==='ESTIMATED'){if((costs?.items??[]).some((i:any)=>i.category==='CCEE'&&i.scenario==='ACL'))ownMissing.push('CCEE: registro atual e estimativa concorrentes; reconferir fontes.');else extraAcl+=money(p.cceeEstimate.total);}
   if(supplierExtras>0n)row.prepared.supplier={...row.prepared.supplier,regularAmount:fmt(supplier),extraAmount:fmt(supplierExtras),amount:fmt(supplier+supplierExtras),extraSources:draft.confirmedExtraCostSources};
   row.aclBeforeFees=fmt(invoice+supplier+extraAcl);if(acr!==null)row.acr=fmt(acr+extraAcr);
   row.fixedFee=fmt(money(field(p,'fee:fixed')?.value));if(money(row.fixedFee)<0n)throw Error();
   // The report displays the evidence used by this method, without editing legacy parameters.
   if(e.comparative&&['SAME_INVOICE_AMOUNTS_V2','COMPONENT_TAXES_V3'].includes(e.comparative.method)&&acr!==null&&!e.comparative.missing.length){
    const comparison=e.comparative,lib=comparison.library;
    row.sources={...row.sources,library:lib};
    row.prepared={...row.prepared,acr:{identifiedAmount:fmt(comparison.lines.reduce((total:bigint,l:any)=>total+money(l.amount),0n)),lines:comparison.lines.map(l=>({...l,key:'ACR:'+l.component+':'+l.band,rate:l.value})),source:'Biblioteca '+lib.id+' v'+lib.version,method:comparison.method}};
    row.fields=row.fields.filter((f:any)=>!f.key.startsWith('ACR:')&&!/^(ACL|ACR):tax:/.test(f.key));
    row.fields.push({key:'ACR:library',label:'Biblioteca ACR selecionada',state:'FILLED',value:lib.id,unit:'',scenario:'ACR',source:'Biblioteca '+lib.id+' v'+lib.version+' � '+lib.source,observation:'Tarifas l�quidas eleg�veis para a metodologia comparativa.'});
    for(const l of comparison.lines)row.fields.push({key:'ACR:'+l.component+':'+l.band,label:l.label,state:'FILLED',value:l.value,unit:l.measure,scenario:'ACR',source:l.source,observation:'Quantidade aplicada: '+l.quantity+' � '+l.quantitySource});
    for(const scenario of ['ACL','ACR'])for(const t of scenario==='ACR'&&comparison.acrTaxes?comparison.acrTaxes:comparison.taxes??[])row.fields.push({key:scenario+':tax:'+({icmsAmount:'ICMS',pisAmount:'PIS',cofinsAmount:'COFINS'} as any)[t.code],label:t.code,state:'FILLED',value:{amount:t.amount,printedRate:t.printedRate??null,method:t.method},unit:'BRL',scenario,source:t.summarySource,observation:t.note});
   }
  }catch{const missingAmounts=[['Distribuidora: total conciliado da fatura',o?.invoice?.amount],['Fornecedor: energia regular, reajuste e eventual compra excedente',o?.supplier?.amount]].filter(([,v])=>{try{return money(v)<0n;}catch{return true;}}).map(([label])=>label+' ainda sem valor e fonte suficientes.');ownMissing.push(...(missingAmounts.length?missingAmounts:ownMissing.some(m=>m.startsWith('Honor�rios:'))?[]:['Uma parcela monet�ria essencial est� ausente ou inconsistente. Confira custos e honor�rios nas fontes desta compet�ncia.']));}
  const legacyTariffConflict=(c?.rates??[]).some((r:any)=>r.state==='CONFLICT');
  let reconciledInvoiceComparison=false;
  try{const comparison=e.comparative,proof=comparison?.invoiceProof;reconciledInvoiceComparison=comparison?.method==='COMPONENT_TAXES_V3'&&comparison.amount!==null&&money(comparison.amount)>=0n&&!comparison.missing.length&&c?.originalIdentity?.state==='MATCH'&&c.originalIdentity.fileHash===c.document?.file_hash&&proof?.documentId===c.document?.id&&/^[a-f0-9]{64}$/.test(proof?.sourceHash??'')&&proof?.sourceHash===c.document?.file_hash&&money(proof!.amount)===money(o?.invoice?.amount);}catch{/* incomplete or foreign proof remains blocking */}
  if(legacyTariffConflict){if(reconciledInvoiceComparison)add('Par�metros legados ACL exigem revis�o cadastral. Neste fechamento, o total e os tributos ACL v�m da fatura original reconciliada; par�metros antigos n�o foram usados para recalcular a cobran�a. Cadastros e fontes anteriores preservados.');else ownMissing.push('H� diverg�ncia material entre a fatura e o rascunho existente; confira a fonte antes da decis�o.');}
  if(c?.input?.status==='DRAFT'&&c?.monthlyChanges?.length)ownMissing.push('H� diverg�ncia material entre a fatura e o rascunho existente; confira a fonte antes da decis�o.');
  const prior=c?.reference;
  if(prior?.comparison){
   const old=prior.comparison;
   row.comparison={month:prior.month,version:prior.version,hash:prior.hash,id:prior.id,consecutive:(Number(month.slice(0,4))*12+Number(month.slice(5)))-(Number(prior.month.slice(0,4))*12+Number(prior.month.slice(5)))===1,metrics:[
    historicalDifference('Consumo total',field(p,'consumptionTotal')?.value,old.measurements?.consumptionTotal,'kWh'),
    historicalDifference('Consumo ponta',field(p,'consumptionPeak')?.value,old.measurements?.consumptionPeak,'kWh'),
    historicalDifference('Consumo fora ponta',field(p,'consumptionOffPeak')?.value,old.measurements?.consumptionOffPeak,'kWh'),
    historicalDifference('Demanda medida',field(p,'demandSingle')?.value,old.measurements?.demandSingle,'kW'),
    historicalDifference('Pre�o do fornecedor',field(p,'supplier:price')?.value,old.supplierPrice,'BRL/MWh'),
    historicalDifference('Honor�rio fixo',row.fixedFee,old.unit?.fixedFee,'BRL'),
    historicalDifference('Distribuidora',o?.invoice?.amount,typeof old.distributor==='string'?old.distributor:old.distributor?.amount??old.distributor?.total,'BRL � somente totais conciliados'),
    historicalDifference('Custo ACR',row.acr,old.unit?.acr,'BRL � totais compar�veis somente com cobertura integral atual'),
    historicalDifference('Custo ACL antes dos honor�rios',ownMissing.length?null:row.aclBeforeFees,old.unit?.aclBeforeFees,'BRL')
   ],tariffChanges:(p.fields??[]).filter((f:any)=>f.key.startsWith('ACR:')&&!f.key.includes(':tax:')).map((f:any)=>{const [,component,band]=f.key.split(':'),oldRate=(old.tariffs??[]).filter((t:any)=>t.component===component&&t.band===band&&t.measure===f.unit);return {label:f.label,current:f.value,previous:oldRate.length===1?oldRate[0].rate:null,measure:f.unit,comparable:oldRate.length===1&&oldRate[0].treatment==='NET'};})};
   for(const d of row.comparison.metrics.filter((d:any)=>d.comparable&&scale(d.difference)!==0n))add(e.name+': '+d.label+' variou de '+d.previous+' para '+d.current+' '+d.basis+'. Diferen�a observada; nenhuma causa n�o comprovada foi atribu�da.');
   if(!row.comparison.consecutive)add('A refer�ncia de '+e.name+' � '+prior.month+'; n�o � o m�s imediatamente anterior.');
  }else add('N�o h� fechamento anterior �ntegro e eleg�vel para comparar '+e.name+'.');
  if(canContinueWithReservation(row,e)){
   const reviews=[...(draft?.requirements??[]),...(p?.cceeEstimate?.state==='ESTIMATED'?[{code:'CCEE_ESTIMATE_REVIEW',message:'CCEE: estimativa preenchida. Confira o valor, a justificativa e as fontes antes de aprovar.'}]:[])].filter(r=>isPreparationReservation(r.code));
   for(const review of reviews){const index=ownMissing.indexOf(review.message);if(index<0)continue;ownMissing.splice(index,1);estimated=true;policyReservations.push({...review,unitId:e.unitId});add(e.name+': '+review.message+' Ressalva registrada automaticamente; valores comprovados preparados para decis�o humana.');for(let i=pendingActions.length-1;i>=0;i--)if(pendingActions[i].unitId===e.unitId&&pendingActions[i].code===review.code)pendingActions.splice(i,1);}
  }
  for(const note of p.observations??[])add(note);
  if(p.referenceUsed)recommendations.push('Atualize o cadastro e mantenha o contrato/pre�o vigente para as pr�ximas compet�ncias.');
 }
 for(const u of units)for(const m of u.missing)if(!missing.includes(u.name+': '+m))missing.push(u.name+': '+m);
 let knownAcr:string|null=null;try{if(units.length&&units.length===entries.length&&new Set(units.map(u=>u.id)).size===units.length)knownAcr=fmt(units.reduce((sum:bigint,u:any)=>sum+money(u.acr),0n));}catch{/* Partial tariff subtotals never become a complete ACR preview. */}
 const comparisonPreview={state:knownAcr===null?'PENDING':'AVAILABLE',acr:knownAcr,financialApproval:false};
 const financial:any={status:'INCOMPLETE',acr:null,aclBeforeFees:null,fixedFee:null,variableFee:null,totalFees:null,aclAfterFees:null,savings:null,savingsPercent:null};
 if(!entries.length||new Set(entries.map(e=>e.unitId)).size!==entries.length)missing.push('O conjunto de unidades est� ausente ou duplicado.');
 const estimateReviewOnly=missing.length>0&&missing.every(m=>estimateReviews.has(m));
 if(!missing.length||estimateReviewOnly){try{
  const hybrids=entries.map(e=>(e.plan.fields??[]).some((f:any)=>f.key==='fee:percentage'));
  if(new Set(hybrids).size!==1)throw Error('Os modelos de honor�rios das unidades n�o s�o compat�veis.');
  const acr:bigint=units.reduce((n:bigint,u:any)=>n+money(u.acr),0n),acl:bigint=units.reduce((n:bigint,u:any)=>n+money(u.aclBeforeFees),0n),fixedFee:bigint=units.reduce((n:bigint,u:any)=>n+money(u.fixedFee),0n),base=acr-acl;
  let variable=0n,shares=units.map(u=>({consumerUnitId:u.id,amount:'0.00'}));
  if(hybrids[0]){
   const percentages=entries.map(e=>field(e.plan,'fee:percentage')?.value);if(new Set(percentages).size!==1)throw Error('Honor�rio percentual divergente entre unidades.');const percent=scale(percentages[0]);if(percent<0n||percent>100000000n)throw Error('Honor�rio percentual inv�lido.');
   const bases=entries.map(e=>field(e.plan,'fee:basis')?.value??'CONSOLIDATED');if(new Set(bases).size!==1||!['PER_UNIT','CONSOLIDATED'].includes(bases[0]))throw Error('Base do honor�rio vari�vel divergente entre unidades.');
   if(bases[0]==='PER_UNIT'){
    shares=units.map(u=>{const ownBase=money(u.acr)-money(u.aclBeforeFees);return {consumerUnitId:u.id,amount:fmt(ownBase>0n?rounded(ownBase*percent,100000000n):0n)};});variable=shares.reduce((n,s)=>n+money(s.amount),0n);add('Honor�rio vari�vel calculado sobre a economia positiva de cada unidade, antes dos honor�rios; sem rateio consolidado ou compensa��o entre unidades.');
   }else{
   const allocations=entries.map(e=>field(e.plan,'fee:allocation')?.value);
   const canonical=(value:any)=>Array.isArray(value)?value.map(x=>({consumerUnitId:x.consumerUnitId,percentage:allocationUnits(String(x.percentage)).toString()})).sort((a,b)=>String(a.consumerUnitId).localeCompare(String(b.consumerUnitId))):value;
   if(!allocations.every(a=>JSON.stringify(canonical(a))===JSON.stringify(canonical(allocations[0]))))throw Error('Rateio mensal divergente entre unidades.');const a=allocations[0];if(!Array.isArray(a)||a.length!==units.length||a.some(x=>!units.some(u=>u.id===x.consumerUnitId)))throw Error('Rateio n�o cobre todas as unidades do cliente. Os valores fixo e percentual j� foram carregados das fontes de honor�rios; falta definir somente a distribui��o do vari�vel entre as unidades, sem recadastrar o contrato.');
   variable=base>0n?rounded(base*percent,100000000n):0n;shares=allocateFee(fmt(variable),a);
   }
  }
  const fees=fixedFee+variable,after=acl+fees,savings=acr-after;
  Object.assign(financial,{status:'AVAILABLE',acr:fmt(acr),aclBeforeFees:fmt(acl),fixedFee:fmt(fixedFee),variableFee:fmt(variable),totalFees:fmt(fees),aclAfterFees:fmt(after),savings:fmt(savings),savingsPercent:acr>0n?fixed(rounded(savings*10000n,acr),2):null});
  for(const u of units){const share=shares.find(x=>x.consumerUnitId===u.id)!;u.variableFee=share.amount;u.totalFees=fmt(money(u.fixedFee)+money(share.amount));u.aclAfterFees=fmt(money(u.aclBeforeFees)+money(u.totalFees));u.savings=fmt(money(u.acr)-money(u.aclAfterFees));}
 }catch(e){for(const key of Object.keys(financial))financial[key]=key==='status'?'INCOMPLETE':null;missing.push(e instanceof Error?e.message:'Consolidado indispon�vel.');}}
 for(let i=0;i<units.length;i++){const u=units[i],old=entries[i]?.context?.reference?.comparison?.unit;if(u.comparison&&old){for(const [label,key,previous] of [['Honor�rio vari�vel','variableFee',old.variableFee],['Honor�rios totais','totalFees',old.totalFees],['ACL com honor�rios','aclAfterFees',old.aclAfterFees],['Economia','savings',old.savingsAfterFees]])u.comparison.metrics.push(historicalDifference(label,missing.length?null:u[key],previous,'BRL'));}}
 let proposalFinancial:any=null;
 if(estimateReviewOnly&&financial.status==='AVAILABLE'){
  proposalFinancial={...financial,status:'ESTIMATED_REVIEW_REQUIRED',reviewRequired:true};
  for(const key of Object.keys(financial))financial[key]=key==='status'?'INCOMPLETE':null;
 }
 const completeness=missing.length?'INCOMPLETE':estimated?'ESTIMATED':'COMPLETE';
 const policy=preparationPolicy({units,missing,financial},[...policyReservations,...units.flatMap(u=>(u.sources.costReservations??[]).map((r:any)=>({unitId:u.id,code:'COST_TAX_RESERVATION',message:'Custo nominal preservado com ressalva tribut�ria: '+r.label,source:r.source})))]);
 return {comparisonPreview,preparationPolicy:policy,...(proposalFinancial?{proposalFinancial,preparation:{state:'COMPLETE_REVIEW_REQUIRED',percent:100}}:{}),formatVersion:'eva-assisted-closing-1.0',methodology:entries.find(e=>e.comparative)?.comparative?.method??'SOURCE_BILLING_V1',organizationId:org,customerId:customer,month,unitIds:entries.map(e=>e.unitId).sort(),completeness,approvalEligible:!missing.length,financial,units,missing:[...new Set(missing)],pendingActions,observations:[...new Set(observations)],recommendations:[...new Set(recommendations)],justification:proposalFinancial?'Preenchimento da proposta conclu�do pela EVA. Cobertura da nota, tratamento tribut�rio proposto, valores estimados e totais provis�rios aguardam revis�o do backoffice antes da aprova��o.':missing.length?'A EVA preencheu as fontes dispon�veis. O fechamento permanece incompleto pelas evid�ncias relacionadas no resumo; nenhum total parcial foi convertido em resultado final.':estimated?'Fechamento preparado com refer�ncias identificadas e mem�ria preservada. Confira as condi��es e diferen�as antes da decis�o.':'Fechamento preparado com fontes da compet�ncia e c�lculos preservados para decis�o.',publicationAllowed:false,automaticApproval:false};
}

