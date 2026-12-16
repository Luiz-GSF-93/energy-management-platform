import {supplierInvoiceSet,supplierInvoiceSetDraft,supplierInvoiceCopiesAgree} from './supplier-invoice-set';
import {settlementHash} from './documented-supplier-settlement';
export async function collectSupplierInvoiceEvidence(documents:any[],read:(d:any)=>Promise<{kind:string;proposal:any;reviewProposal?:any}>){
 const kept:any[]=[],proposals:any[]=[],reviewProposals:any[]=[],excluded:any[]=[],observations:string[]=[];
 if(documents.length>10)return {documents,proposals,excluded,selected:null,observations:['Há mais de dez documentos candidatos; confira as notas sem selecionar uma lista parcial.']};
 // Two read-only sources at a time; preserve document order and await every
 // result. No OCR submission, write or partial-source selection occurs here.
 for(let offset=0;offset<documents.length;offset+=2){
  const batch=documents.slice(offset,offset+2),results=await Promise.allSettled(batch.map(d=>Promise.resolve().then(()=>read(d))));
  for(let index=0;index<batch.length;index++){
   const d=batch[index],result=results[index];
   if(result.status==='rejected'){kept.push(d);observations.push('Nota do fornecedor: extração local exige revisão; sem nova chamada paga.');continue;}
   const evidence=result.value;if(evidence.kind==='CONTRACT'){excluded.push({id:d.id,name:d.original_filename,reason:'Conteúdo contratual; não é nota fiscal.'});continue;}kept.push(d);if(evidence.proposal)proposals.push(evidence.proposal);if(evidence.reviewProposal)reviewProposals.push(evidence.reviewProposal);
  }
 }
 const previous=kept.length===1&&proposals.length===1?proposals[0]:supplierInvoiceSet(kept,proposals);
 const copies=reviewProposals.filter(p=>p.requiresUnitConfirmation===true&&p.fiscalIdentity?.kind==='NFE_ACCESS_KEY'&&proposals.some(n=>n.fiscalIdentity?.kind==='NFE_ACCESS_KEY'&&n.fiscalIdentity.key===p.fiscalIdentity.key&&supplierInvoiceCopiesAgree(n,p)));
 // A same-CNPJ document alone cannot prove the installation. An identical,
 // verified fiscal note already identified for this unit can prove its copy.
 // The reader supplies review candidates only in the absence of conflicting UC.
 const aliases=copies.map(p=>{const n=proposals.find(n=>n.fiscalIdentity?.key===p.fiscalIdentity.key&&supplierInvoiceCopiesAgree(n,p))!;return {...p,fiscalCopyOf:{documentId:n.documentId,fileHash:n.fileHash,key:n.fiscalIdentity.key}};});
 const combined=[...proposals,...aliases];
 const selected=aliases.length?supplierInvoiceSet(kept,combined):previous;
 if(aliases.length&&selected)selected.fiscalCopies=aliases.map(p=>({documentId:p.documentId,fileHash:p.fileHash,canonicalDocumentId:p.fiscalCopyOf.documentId,canonicalFileHash:p.fiscalCopyOf.fileHash,key:p.fiscalCopyOf.key}));
 if(aliases.length&&selected&&previous?.setVersion&&settlementHash(previous.invoices)===settlementHash(selected.invoices)&&previous.sources.every((s:any)=>selected.sources.some((n:any)=>n.documentId===s.documentId&&n.fileHash===s.fileHash))){
  // Preserve an existing full-set coverage decision only when all economic
  // invoices and every original hash are unchanged. Resolving a proven copy is
  // not a new purchase; source changes and additional invoices still invalidate it.
  selected.coverageCompatibleSetHashes=[previous.setHash];
 }
 return {documents:kept,proposals:combined,reviewProposals,excluded,observations,selected};
}
export type SupplierInvoiceAllocation={customerNetting?:{customerId:string;reason:string};energyCredit?:{kind:'PROINFA';quantityMwh:string;source:string};lossReference?:{percent:string;source:string};installationConfirmation?:{reason:string};documentId:string;fileHash:string;coverage:'FULL'|'WITH_DOCUMENTED_EXTRA';reason:string;invoiceDisposition?:{documentId:string;fileHash:string;kind:'REGULAR'|'EXTRA'|'REPLACEMENT';replacesDocumentId?:string}[];invoiceSetHash?:string;invoiceTaxes?:{documentId:string;fileHash:string;treatment:'NET_DESTINATION_ICMS'|'INCLUDED';reason:string}[];costId?:string;costRevision?:number;costsHash?:string;taxConfirmation?:{treatment:'NET_DESTINATION_ICMS'|'INCLUDED';reason:string}};
export function supplierInvoiceAllocationInput(v:any):SupplierInvoiceAllocation{
 const uuid=(s:any)=>typeof s==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).filter(k=>!['taxConfirmation','invoiceSetHash','invoiceTaxes','installationConfirmation','lossReference','energyCredit','customerNetting','invoiceDisposition'].includes(k)).sort().join(',')!==(v.coverage==='WITH_DOCUMENTED_EXTRA'?'costId,costRevision,costsHash,coverage,documentId,fileHash,reason':'coverage,documentId,fileHash,reason')||!uuid(v.documentId)||!/^[a-f0-9]{64}$/.test(v.fileHash??'')||!['FULL','WITH_DOCUMENTED_EXTRA'].includes(v.coverage)||typeof v.reason!=='string'||v.reason.trim().length<20||v.reason.length>1000||v.coverage==='WITH_DOCUMENTED_EXTRA'&&(!uuid(v.costId)||!Number.isInteger(v.costRevision)||v.costRevision<1||!/^[a-f0-9]{64}$/.test(v.costsHash??'')))throw Error('Confirme a cobertura e as fontes atuais da nota e de eventual compra adicional.');
 if(v.invoiceDisposition!==undefined){const items=v.invoiceDisposition;if(!v.invoiceSetHash||!Array.isArray(items)||!items.length||items.length>10||new Set(items.map((x:any)=>x.documentId)).size!==items.length)throw Error('Confira a finalidade de cada nota do conjunto.');for(const x of items)if(!x||Object.keys(x).sort().join(',')!==(x.kind==='REPLACEMENT'?'documentId,fileHash,kind,replacesDocumentId':'documentId,fileHash,kind')||!uuid(x.documentId)||!/^[a-f0-9]{64}$/.test(x.fileHash??'')||!['REGULAR','EXTRA','REPLACEMENT'].includes(x.kind)||x.kind==='REPLACEMENT'&&(!uuid(x.replacesDocumentId)||x.replacesDocumentId===x.documentId))throw Error('Selecione compra regular, adicional ou a nota substituída.');}
 if(v.customerNetting!==undefined){const x=v.customerNetting;if(!x||Object.keys(x).sort().join(',')!=='customerId,reason'||typeof x.customerId!=='string'||x.customerId.length<1||x.customerId.length>100||typeof x.reason!=='string'||x.reason.trim().length<30||x.reason.length>1000)throw Error('Confirme o cliente e a justificativa da compensação consolidada de energia.');}
 if(v.energyCredit!==undefined){const x=v.energyCredit;if(!x||Object.keys(x).sort().join(',')!=='kind,quantityMwh,source'||x.kind!=='PROINFA'||typeof x.quantityMwh!=='string'||!/^(0|[1-9]\d{0,8})(\.\d{1,12})?$/.test(x.quantityMwh)||typeof x.source!=='string'||x.source.trim().length<20||x.source.length>1000)throw Error('Informe o volume PROINFA alocado e sua fonte; o crédito energético não altera o valor da NF.');}
 if(v.lossReference!==undefined){const x=v.lossReference;if(!x||Object.keys(x).sort().join(',')!=='percent,source'||typeof x.percent!=='string'||!/^(0|[1-9]\d?)(\.\d{1,6})?$/.test(x.percent)||typeof x.source!=='string'||x.source.trim().length<20||x.source.length>1000)throw Error('Informe percentual e fonte comprovada das perdas, sem alterar a quantidade da NF.');}
 if(v.installationConfirmation!==undefined){const x=v.installationConfirmation;if(v.invoiceSetHash||!x||Object.keys(x).join(',')!=='reason'||typeof x.reason!=='string'||x.reason.trim().length<30||x.reason.length>1000)throw Error('Confirme a unidade atendida e justifique a associação específica desta NF.');}
 if(v.invoiceSetHash!==undefined&&(!/^[a-f0-9]{64}$/.test(v.invoiceSetHash)||v.taxConfirmation!==undefined))throw Error('Confirme o conjunto atual, com tributos individuais por nota.');
 if(v.invoiceTaxes!==undefined){if(!v.invoiceSetHash||!Array.isArray(v.invoiceTaxes)||v.invoiceTaxes.length>10||new Set(v.invoiceTaxes.map((x:any)=>x.documentId)).size!==v.invoiceTaxes.length)throw Error('Confirmações fiscais inválidas.');for(const x of v.invoiceTaxes){if(!x||Object.keys(x).sort().join(',')!=='documentId,fileHash,reason,treatment'||!uuid(x.documentId)||!/^[a-f0-9]{64}$/.test(x.fileHash??'')||!['NET_DESTINATION_ICMS','INCLUDED'].includes(x.treatment)||typeof x.reason!=='string'||x.reason.trim().length<20||x.reason.length>1000)throw Error('Confira a fonte fiscal de cada nota.');}}
 if(v.taxConfirmation!==undefined){const x=v.taxConfirmation;if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='reason,treatment'||!['NET_DESTINATION_ICMS','INCLUDED'].includes(x.treatment)||typeof x.reason!=='string'||x.reason.trim().length<20||x.reason.length>1000)throw Error('Confirme o tratamento fiscal da NF e sua fonte, sem presumir isenção.');}
 return {...v,reason:v.reason.trim()};
}
const scaled=(s:string)=>{if(!/^(0|[1-9]\d{0,11})(\.\d{1,12})?$/.test(s))throw Error();const [w,f='']=s.split('.');return BigInt(w)*10n**12n+BigInt(f.padEnd(12,'0'));};
const value=(n:bigint)=>{const a=(n<0n?-n:n).toString().padStart(13,'0');return (n<0n?'-':'')+a.slice(0,-12)+'.'+a.slice(-12);};
/** Actual invoice values take precedence over a projected contract price. No
 * contract, payment, measurement, human attestation or cost record is changed. */
export function supplierInvoiceEvidenceDraft(c:any){
 const p=c.supplierInvoiceProposal;
 if(p?.setVersion)return supplierInvoiceSetDraft(c,supplierInvoiceEvidenceDraft,supplierInvoiceAllocationInput);
 if(c.manualOverrides?.supplierSettlement||c.manualOverrides?.supplierPricePerMwh!==undefined||!p||p.month!==c.month||p.format!=='supplier-invoice-proposal-1')return null;
 const requirements:any[]=[],differences:string[]=[],consumedCostSources:any[]=[],confirmedExtraCostSources:any[]=[];
 const need=(code:string,message:string,section='supply')=>requirements.push({code,message,section});
 let taxTreatment=p.taxTreatment;
 const source:any={documentId:p.documentId,fileHash:p.fileHash,kind:'VERIFIED_INVOICE',taxEvidence:p.taxEvidence,...(p.installationIdentity?.matchedBy==='OPERATOR_CONFIRMATION'?{installationConfirmation:p.installationIdentity}: {})};
 let difference:string|null=null;let energyCoverage:any=null;
 try{
  let measured:bigint;try{measured=scaled(c.measurements?.consumptionTotal)/1000n;}catch{need('SUPPLIER_MEASUREMENTS','Consumo total da fatura da distribuidora não demonstrado. A quantidade, o preço e o valor da NF foram lidos e preservados; confira consumo ponta e fora ponta nas medições.','monthly');throw Error('Consumo da distribuidora pendente; não é falha de leitura da NF.');}const quantity=scaled(p.quantityMwh);
  difference=value(measured-quantity);
  const confirmation=c.manualOverrides?.supplierInvoiceAllocation;
  if(confirmation){const v=supplierInvoiceAllocationInput(confirmation);if(v.invoiceSetHash||!c.manualAuthor||v.documentId!==p.documentId||v.fileHash!==p.fileHash)throw Error('A nota mudou depois da confirmação de cobertura; confira a fonte atual.');source.allocation={...v,actor:c.manualAuthor};
   if(v.taxConfirmation){if(p.taxTreatment==='NET_DESTINATION_ICMS'&&v.taxConfirmation.treatment!=='NET_DESTINATION_ICMS'||p.taxTreatment==='INCLUDED'&&p.taxEvidence?.kind==='INVOICE_ICMS_INCLUDED'&&v.taxConfirmation.treatment!=='INCLUDED')throw Error('A confirmação fiscal diverge da cláusula da NF; confira o documento.');taxTreatment=v.taxConfirmation.treatment;source.taxConfirmation={...v.taxConfirmation,actor:c.manualAuthor,documentId:p.documentId,fileHash:p.fileHash};}
  }
  if(confirmation?.lossReference){
   const loss=supplierInvoiceAllocationInput(confirmation).lossReference!,percent=scaled(loss.percent),scale=10n**12n;
   const losses=(measured*percent+50n*scale)/(100n*scale),required=measured+losses,credit=confirmation.energyCredit?scaled(confirmation.energyCredit.quantityMwh):0n,available=quantity+credit,shortfall=required>available?required-available:0n;
   energyCoverage={basis:'BILLED_DISTRIBUTOR_PLUS_DOCUMENTED_LOSSES',consumptionMwh:value(measured),lossPercent:loss.percent,lossMwh:value(losses),requiredMwh:value(required),invoiceMwh:p.quantityMwh,creditMwh:value(credit),creditSource:confirmation.energyCredit?.source??null,availableMwh:value(available),shortfallMwh:value(shortfall),surplusMwh:value(available>required?available-required:0n),source:loss.source,invoiceSource:{documentId:p.documentId,fileHash:p.fileHash},state:shortfall>0n?'SHORTFALL':'COVERED',financialApproval:false};
   differences.push('Cobertura de energia: consumo faturado '+value(measured)+' MWh + perdas de '+loss.percent+'% ('+value(losses)+' MWh) = '+value(required)+' MWh; NF '+p.quantityMwh+' MWh + PROINFA '+value(credit)+' MWh; saldo sem cobertura documental '+value(shortfall)+' MWh. Fonte das perdas: '+loss.source+'.');
   if(shortfall>0n&&confirmation.coverage!=='WITH_DOCUMENTED_EXTRA')need('SUPPLIER_ENERGY_COVERAGE','A NF foi preenchida, mas falta conciliar '+value(shortfall)+' MWh para cobrir consumo mais perdas. Vincule a compra ou liquidação comprovada nos Custos mensais desta competência, ou reconfira a fonte das perdas e do PROINFA. A quantidade e o valor da NF serão preservados.');
  }
  if(measured!==quantity){differences.push('Quantidade faturada '+p.quantityMwh+' MWh; consumo medido '+value(measured)+' MWh; diferença '+difference+' MWh preservada, sem presumir perda ou compra extra.');if(!confirmation)need('SUPPLIER_INVOICE_COVERAGE','A NF já preenche quantidade, preço e valor. Confirme somente se cobre todo o faturamento da competência ou se existe outra nota.');}
  const items=c.cost?.costs?.items??[],supplier=items.filter((i:any)=>['SUPPLIER_INVOICE','SUPPLIER_EXTRA_ENERGY'].includes(i.category)),extra=supplier.filter((i:any)=>i.category==='SUPPLIER_EXTRA_ENERGY'),invoiceItems=supplier.filter((i:any)=>i.category==='SUPPLIER_INVOICE');
  if(confirmation?.coverage==='WITH_DOCUMENTED_EXTRA'&&(!extra.length||c.cost.id!==confirmation.costId||c.cost.revision!==confirmation.costRevision||settlementHash(c.cost.costs)!==confirmation.costsHash))throw Error('A revisão dos custos adicionais mudou; confira as fontes atuais.');
  for(const item of supplier){
   if(item.category==='SUPPLIER_EXTRA_ENERGY'){
    if(confirmation?.coverage==='WITH_DOCUMENTED_EXTRA'&&item.id&&item.scenario==='ACL'&&item.effect==='COST'&&item.taxTreatment==='INCLUDED'&&item.source?.trim()&&scaled(item.amount)>0n)confirmedExtraCostSources.push({id:item.id,costId:c.cost.id,hash:settlementHash(item)});
    else need('EXTRA_ALLOCATION_REVIEW','Existe compra adicional registrada. Confirme NF mais compra adicional e seus valores finais; a diferença de medição não substitui o documento.');
    continue;
   }
   if(invoiceItems.length!==1||item.scenario!=='ACL'||item.effect!=='COST'||!item.source?.includes(p.documentId)||!item.source?.includes(p.fileHash)||scaled(item.amount)!==scaled(p.amount))need('SUPPLIER_INVOICE_COST_CONFLICT','Concilie o lançamento do fornecedor com a NF para evitar dupla contagem.','costs');
   else consumedCostSources.push({id:item.id,costId:c.cost.id,hash:settlementHash(item)});
  }
  const noCosts=c.cost?.status==='VALIDATED'&&c.cost?.costs?.noCosts===true&&items.length===0&&c.cost?.validated_by&&c.cost?.validated_at;
  if(!items.some((i:any)=>i.category==='CCEE'&&i.scenario==='ACL')&&!noCosts&&c.cceeEstimate?.state!=='ESTIMATED')need('CCEE_COVERAGE','CCEE: informe o custo da competência ou uma fonte real anterior elegível para estimativa. Meses posteriores não substituem o histórico.','costs');
 }catch(e){if(!requirements.some(r=>r.code==='SUPPLIER_MEASUREMENTS'))need('SUPPLIER_INVOICE_REVIEW',e instanceof Error&&e.message?e.message:'Confira a quantidade e as fontes atuais da NF.');}
 if(!source.taxConfirmation&&!(p.taxTreatment==='NET_DESTINATION_ICMS'&&p.taxEvidence?.kind==='DESTINATION_ICMS'||p.taxTreatment==='INCLUDED'&&p.taxEvidence?.kind==='INVOICE_ICMS_INCLUDED'))need('SUPPLIER_INVOICE_TAX','Confirme se o valor da NF está sem ICMS (acrescentar por dentro) ou se já é o total final com tributos incluídos. A cobertura da nota já confirmada será preservada.');
 return {...(energyCoverage?{energyCoverage}:{}),format:'supplier-invoice-evidence-1',state:requirements.length?'PENDING':'COMPLETE',requirements,differences,consumedCostSources,confirmedExtraCostSources,source,memory:null,terms:null,requiresHumanAcceptance:requirements.length>0,financialApproval:false,canPublish:false,supplier:{formulaVersion:'supplier-invoice-evidence-1',contract:null,pricePerMwh:p.pricePerMwh,contractedMwh:p.quantityMwh,regularAmount:p.amount,extraAmount:'0.00',totalAmount:p.amount,taxTreatment,volumeDifferenceMwh:difference,requirements:[]}};
}

/** Explicit operator decision for one same-CNPJ/month invoice without an installation code. */
export function confirmedSupplierInstallation(c:any,evidence:any){
 const a=c.manualOverrides?.supplierInvoiceAllocation,p=evidence.reviewProposals?.length===1&&evidence.documents?.length===1?evidence.reviewProposals[0]:null,u=c.unit;
 if(!a?.installationConfirmation||!c.manualAuthor||!p||p.requiresUnitConfirmation!==true||p.month!==c.month||p.documentId!==a.documentId||p.fileHash!==a.fileHash||evidence.documents[0].id!==p.documentId||evidence.documents[0].file_hash!==p.fileHash||p.installationReview?.organizationId!==u.organization_id||p.installationReview?.customerId!==u.customer_id||p.installationReview?.unitId!==u.id)return null;
 supplierInvoiceAllocationInput(a);
 return {...p,installationIdentity:{matched:true,matchedBy:'OPERATOR_CONFIRMATION',unitMatch:false,addressMatch:false,conflict:false,taxIdentity:{accepted:true,relation:'EXACT'},actor:c.manualAuthor,reason:a.installationConfirmation.reason,documentId:p.documentId,fileHash:p.fileHash,unitId:u.id}};
}

/** Keep a saved coverage decision auditable when its current invoice cannot be
 * verified. This is a reviewable source gap, never permission to reuse a price. */
export function withSupplierInvoiceContinuation(c:any,invoiceDraft:any){
 const allocation=c.manualOverrides?.supplierInvoiceAllocation;
 if(allocation&&!invoiceDraft?.source?.allocation&&!c.supplierInvoiceProposal?.setVersion){
  const matchesSavedInvoice=invoiceDraft?.source?.kind==='VERIFIED_INVOICE'
   &&invoiceDraft.source.documentId===allocation.documentId
   &&invoiceDraft.source.fileHash===allocation.fileHash;
  if(matchesSavedInvoice&&invoiceDraft.requirements?.some((r:any)=>r.code==='SUPPLIER_MEASUREMENTS')){
   return {...c,contractDraft:invoiceDraft};
  }
  const message=invoiceDraft?.requirements?.find((r:any)=>r.code==='SUPPLIER_INVOICE_REVIEW')?.message??'A confirmação de cobertura foi preservada, mas não foi possível identificar uma NF única verificada nesta competência. Confira o vínculo e a fonte da nota.';
  return {...c,contractDraft:invoiceDraft??null,supplierInvoiceAllocationReview:{code:'SUPPLIER_INVOICE_REVIEW',message,documentId:allocation.documentId,fileHash:allocation.fileHash,financialApproval:false}};
 }
 return invoiceDraft?{...c,contractDraft:invoiceDraft}:c;
}
