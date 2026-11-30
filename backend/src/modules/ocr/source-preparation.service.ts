import {supplierUnitCodes,SupplierUnitIdentity} from './supplier-unit-identity';
import {nativeInvoiceCredits} from './native-invoice-credits';
import {readFiscalXml,xmlSupplierProposal} from './fiscal-xml';
import {supplierDocumentKind,supplierInvoiceProposal} from './supplier-invoice-proposal';
import {documentedSettlementEnabled} from './documented-tariff-period';
import {Injectable,ServiceUnavailableException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {SupabaseService} from '../../services/supabase.service';
import {extractPdfText} from './eva-pdf-text.extractor';
import {contractAnnexEvidence,sourcePreparationEnabled,sameContractDecimal,contractPartyMatches} from './source-preparation-v3';
import {invoiceIdentityPreflight,invoiceIdentityText} from './invoice-identity-preflight';
import {invoiceIdentityWithHistory} from './invoice-identity-with-history';
import {structuredSpotMonth} from './monthly-supplier-mode';

/** Read-only local extraction. Caller has already checked backoffice permissions,
 * entitlements and the selected tenant/unit. No provider, OCR or financial write. */
@Injectable()
export class SourcePreparationService{
 constructor(private readonly db:SupabaseService){}
 private readonly supplierBytes=new Map<string,{until:number;bytes:Buffer}>();
 private readonly identityReads=new Map<string,Promise<Awaited<ReturnType<typeof invoiceIdentityPreflight>>>>();
 private readonly identities=new Map<string,{until:number;value:Awaited<ReturnType<typeof invoiceIdentityPreflight>>}>();
 private readonly extracted=new Map<string,{until:number;value:Awaited<ReturnType<typeof extractPdfText>>}>();
 private async text(d:any){
  const org=d.organization_id,unit=d.consumer_unit_id;
  if(d.file_verified!==true||d.storage_bucket!=='energy-documents-private'||!d.file_path?.startsWith(org+'/'+unit+'/')||d.file_path.split('/').some((p:string)=>!p||p==='.'||p==='..')||!/^[a-f0-9]{64}$/.test(d.file_hash??'')||!Number.isSafeInteger(d.file_size_bytes)||d.file_size_bytes<20||d.file_size_bytes>15*1024*1024)throw new ServiceUnavailableException('Documento sem metadados íntegros.');
  const file=await this.db.getClient().storage.from(d.storage_bucket).download(d.file_path);
  if(file.error||!file.data||file.data.size!==d.file_size_bytes)throw new ServiceUnavailableException('Documento indisponível; nenhuma referência parcial.');
  const bytes=Buffer.from(await file.data.arrayBuffer());
  if(createHash('sha256').update(bytes).digest('hex')!==d.file_hash)throw new ServiceUnavailableException('O documento mudou. Reconfira a fonte.');
  return bytes;
 }
 async invoiceIdentity(org:string,customer:string,unit:string,document:string,registration:any){
  if(!sourcePreparationEnabled())return null;
  const r=await this.db.getClient().from('documents').select('*').eq('organization_id',org).eq('customer_id',customer).eq('consumer_unit_id',unit).eq('id',document).eq('document_type','INVOICE_DISTRIBUTOR').maybeSingle();
  if(r.error||!r.data||r.data.organization_id!==org||r.data.customer_id!==customer||r.data.consumer_unit_id!==unit)throw new ServiceUnavailableException('Não foi possível conferir a identidade no original.');
  const bytes=await this.text(r.data);
  // Aliases are loaded only from the tenant's immutable audit, never from request data.
  registration=Object.fromEntries(['customerName','taxId','unitNumber','address','month'].map(k=>[k,registration[k]]));
  const key=createHash('sha256').update(JSON.stringify([org,customer,unit,document,r.data.file_hash,registration])).digest('hex'),cached=this.identities.get(key);
  if(cached&&cached.until>Date.now())return structuredClone(cached.value);
  // Concurrent source captures share a bounded extraction, never an approval.
  // Every caller still checks the scoped metadata and downloaded bytes above.
  const active=this.identityReads.get(key);if(active)return structuredClone(await active);
  if(this.identityReads.size>=16)throw new ServiceUnavailableException('Conferência local ocupada. As fontes foram preservadas.');
  const pending=(async()=>{
   let native:Promise<Awaited<ReturnType<typeof extractPdfText>>>|undefined;
   const read=()=>native??=extractPdfText(bytes,20000);
   let proof=await invoiceIdentityWithHistory(this.db.getClient(),bytes,r.data.mime_type??'application/pdf',registration,r.data.file_hash,{org,customer,unit,document},20000,read);
   const nativeMatch=proof.state==='MATCH';
   if(!nativeMatch&&process.env.EVA_AUTOMATIC_INTAKE_ENABLED==='true'){
    const stored=await this.db.getClient().rpc('eva_intake_identity_text',{p_org:org,p_customer:customer,p_unit:unit,p_document:document,p_hash:r.data.file_hash});
    if(stored.error)throw new ServiceUnavailableException('Não foi possível conferir a leitura original preservada.');
    const evidence=stored.data;
    if(typeof evidence?.text==='string'&&evidence.text.length<=2097152){
     const current=await this.db.getClient().rpc('ocr_identity_native_lineage',{p_org:org,p_customer:customer,p_unit:unit,p_document:document,p_hash:r.data.file_hash});
     if(current.error)throw new ServiceUnavailableException('Correspondência auditada indisponível.');
     const lineage=current.data??evidence.lineage,audited=Array.isArray(lineage?.codes)&&(lineage?.editIds?.length||lineage?.aliasIds?.length||lineage?.reviewIds?.length),reg=audited?{...registration,auditedUnitNumbers:lineage.codes,...(lineage?.reviewIds?.length&&lineage?.auditedAddresses?.length?{auditedAddresses:lineage.auditedAddresses}:{})}:registration;
     const checks=invoiceIdentityText(evidence.text,reg);
     if(checks.state==='MATCH')proof={version:'invoice-identity-preflight-v1',fileHash:r.data.file_hash,registration:reg,...checks,sourcePages:evidence.pages,...(lineage?.editIds?.length?{registrationEditIds:lineage.editIds}:{}),...(lineage?.aliasIds?.length?{registrationAliasIds:lineage.aliasIds}:{}),...(lineage?.reviewIds?.length?{registrationReviewIds:lineage.reviewIds}:{})} as any;
    }
   }
   if(proof.state==='MATCH'){
    if(nativeMatch&&r.data.mime_type!=='application/xml')(proof as any).nativeInvoiceCredits=nativeInvoiceCredits(await read(),r.data.id,r.data.file_hash);
    if(this.identities.size>=16)this.identities.delete(this.identities.keys().next().value!);this.identities.set(key,{until:Date.now()+60000,value:structuredClone(proof)});}
   return proof;
  })();
  this.identityReads.set(key,pending);
  try{return structuredClone(await pending);}finally{if(this.identityReads.get(key)===pending)this.identityReads.delete(key);}
 }
 private async supplierDocument(c:any,id:string,fileHash:string){
  const r=await this.db.getClient().from('documents').select('*').eq('organization_id',c.unit.organization_id).eq('customer_id',c.unit.customer_id).eq('consumer_unit_id',c.unit.id).eq('document_type','INVOICE_SUPPLIER').eq('id',id).maybeSingle();
  if(r.error||!r.data||r.data.id!==id||r.data.organization_id!==c.unit.organization_id||r.data.customer_id!==c.unit.customer_id||r.data.consumer_unit_id!==c.unit.id||r.data.document_type!=='INVOICE_SUPPLIER'||String(r.data.reference_month).slice(0,7)!==c.month||r.data.file_hash!==fileHash||r.data.file_verified!==true)throw new ServiceUnavailableException('Nota do fornecedor fora da competência ou fonte alterada.');
  return r.data;
 }
 private async supplierOriginal(d:any){
  const key=JSON.stringify([d.organization_id,d.customer_id,d.consumer_unit_id,d.id,d.file_hash,d.file_path,d.storage_bucket,d.file_size_bytes,d.mime_type,d.file_verified]),cached=this.supplierBytes.get(key);
  if(cached&&cached.until>Date.now())return cached.bytes;
  const bytes=await this.text(d);
  // At most four originals (60 MB), for sixty seconds. Metadata is rechecked
  // before every reuse; no identity decision or financial proposal is cached.
  if(this.supplierBytes.size>=4)this.supplierBytes.delete(this.supplierBytes.keys().next().value!);
  this.supplierBytes.set(key,{until:Date.now()+60000,bytes});return bytes;
 }
 async verifiedSupplierInvoice(c:any,id:string,fileHash:string){
  const d=await this.supplierDocument(c,id,fileHash);await this.supplierOriginal(d);
  return {...Object.fromEntries(['id','organization_id','customer_id','consumer_unit_id','document_type','file_hash','reference_month','file_verified','original_filename'].map(k=>[k,d[k]])),bytesVerified:true};
 }
 async supplierProposal(c:any,id:string,fileHash:string){
  return (await this.supplierEvidence(c,id,fileHash)).proposal;
 }
 async supplierEvidence(c:any,id:string,fileHash:string){
  const d=await this.supplierDocument(c,id,fileHash),bytes=await this.supplierOriginal(d);
  let identity:SupplierUnitIdentity={unitNumber:c.unit.consumer_unit_number,address:c.unit.address,aliases:[] as string[],auditedAddresses:[] as string[]};
  if(process.env.EVA_AUTOMATIC_INTAKE_ENABLED==='true'){
   const lineage=await this.db.getClient().rpc('eva_supplier_identity_lineage',{p_org:c.unit.organization_id,p_customer:c.unit.customer_id,p_unit:c.unit.id,p_document:id,p_hash:fileHash});
   if(lineage.error||!Array.isArray(lineage.data?.codes))throw new ServiceUnavailableException('Histórico auditado da unidade indisponível.');
   if(lineage.data.auditedAddresses!==undefined&&(!Array.isArray(lineage.data.auditedAddresses)||lineage.data.auditedAddresses.length>100||lineage.data.auditedAddresses.some((v:unknown)=>typeof v!=='string'||v.length>2000)))throw new ServiceUnavailableException('Confirmação auditada do endereço indisponível.');
   identity={...identity,aliases:lineage.data.codes.filter((code:unknown):code is string=>typeof code==='string'),auditedAddresses:lineage.data.auditedAddresses??[],...(lineage.data.periodAttestation?{periodAttestation:lineage.data.periodAttestation}:{})};
  }
  const inspectText=(text:string)=>{const taxId=c.originalIdentity?.registration?.taxId??'',source={documentId:id,fileHash},proposal=supplierInvoiceProposal(text,c.month,taxId,source,identity);const candidate=!proposal&&supplierUnitCodes(text).length===0?supplierInvoiceProposal(text,c.month,taxId,source):null;return {kind:supplierDocumentKind(text),proposal,...(candidate?{reviewProposal:{...candidate,requiresUnitConfirmation:true,installationReview:{organizationId:c.unit.organization_id,customerId:c.unit.customer_id,unitId:c.unit.id}}}:{})};};
  if(d.mime_type==='application/xml')return {kind:'INVOICE' as const,proposal:xmlSupplierProposal(readFiscalXml(bytes),c.month,c.originalIdentity?.registration?.taxId??'',{documentId:id,fileHash},identity)};
  if(process.env.EVA_AUTOMATIC_INTAKE_ENABLED==='true'){
   const stored=await this.db.getClient().rpc('eva_intake_supplier_text',{p_org:c.unit.organization_id,p_customer:c.unit.customer_id,p_unit:c.unit.id,p_document:id,p_hash:fileHash});
   if(stored.error)throw new ServiceUnavailableException('Não foi possível conferir a leitura preservada da nota.');
   if(typeof stored.data==='string'&&stored.data.length<=2097152)return inspectText(stored.data);
  }
  const key=['supplier',c.unit.organization_id,c.unit.id,id,fileHash].join(':'),cached=this.extracted.get(key);
  // Metadata and the verified-bytes check above still run on every request.
  // Do not download the same hashed PDF again merely to reuse its local text.
  const extracted=cached&&cached.until>Date.now()?cached.value:await extractPdfText(bytes,8000);
  if(!cached||cached.until<=Date.now()){if(this.extracted.size>=8)this.extracted.delete(this.extracted.keys().next().value!);this.extracted.set(key,{until:Date.now()+60000,value:extracted});}
  if(extracted.ocrRequired)return {kind:'UNKNOWN' as const,proposal:null};
  const text=extracted.sections.map(s=>s.text).join('\n');
  return inspectText(text);
 }
 async inspect(c:any){
  if(!sourcePreparationEnabled())return null;
  const invoiceIdentity=c.originalIdentity?{state:c.originalIdentity.state,checks:c.originalIdentity.checks,reservations:c.originalIdentity.reservations??[],taxIdentity:c.originalIdentity.taxIdentity??null,fileHash:c.originalIdentity.fileHash,sourcePages:c.originalIdentity.sourcePages??[],nativeCorrections:c.layout?.nativeCorrections??[]}:null;
  if(structuredSpotMonth(c)||documentedSettlementEnabled()&&c.manualOverrides?.supplierSettlement?.mode==='SPOT')return {version:3,invoiceIdentity,state:'REVIEW',documents:[],observations:['Compra avulsa estruturada nesta competência. A fonte mensal do fornecedor deve ser conciliada; preço, reajuste e flexibilidade do anexo regular não são aplicados.'],automaticFinancialApproval:false};
  const org=c.unit.organization_id,customer=c.unit.customer_id,unit=c.unit.id;
  const contracts=(c.captured.contracts??[]).filter((r:any)=>r.organization_id===org&&r.customer_id===customer&&r.consumer_unit_id===unit&&r.contract_type==='ENERGY_PURCHASE'&&['ACTIVE','APPROVED'].includes(r.status)&&String(r.start_date).slice(0,10)<=c.period.start&&String(r.end_date??'9999-12-31').slice(0,10)>=c.period.end);
  if(contracts.length!==1)return {version:3,invoiceIdentity,state:'REVIEW',observations:['Contrato vigente único não identificado para consultar o anexo.'],documents:[]};
  const db=this.db.getClient(),r=await db.from('documents').select('id,organization_id,customer_id,consumer_unit_id,energy_contract_id,document_type,original_filename,file_verified,file_hash,file_size_bytes,storage_bucket,file_path').eq('organization_id',org).eq('customer_id',customer).eq('consumer_unit_id',unit).eq('file_verified',true).or('document_type.eq.CONTRACT_ENERGY,original_filename.ilike.*contrat*,original_filename.ilike.*minuta*,original_filename.ilike.*anexo*').limit(101);
  if(r.error||!Array.isArray(r.data)||r.data.length>100)throw new ServiceUnavailableException('Não foi possível conferir os anexos contratuais completos.');
  // Some historic contract PDFs were registered as supplier invoices. Their name
  // only discovers candidates; it never proves a contractual link or a price.
  const discovered=r.data.filter((d:any)=>(!d.energy_contract_id||d.energy_contract_id===contracts[0].id)&&(d.document_type==='CONTRACT_ENERGY'||/\b(contrat|minuta|anexo)/i.test(d.original_filename??''))&&/\.pdf$/i.test(d.original_filename??''));
  const linked=discovered.filter((d:any)=>d.energy_contract_id===contracts[0].id),docs=linked.length?linked:discovered;
  if(docs.length>4)return {version:3,invoiceIdentity,state:'REVIEW',observations:['Mais de quatro candidatos contratuais; conferir o vínculo antes da extração.'],documents:[]};
  const evidence:any[]=[],deadline=Date.now()+12000;
  for(const d of docs){
   if(d.organization_id!==org||d.customer_id!==customer||d.consumer_unit_id!==unit||d.file_verified!==true||d.storage_bucket!=='energy-documents-private'||!d.file_path?.startsWith(org+'/'+unit+'/')||d.file_path.split('/').some((p:string)=>!p||p==='.'||p==='..')||!/^[a-f0-9]{64}$/.test(d.file_hash??'')||!Number.isSafeInteger(d.file_size_bytes)||d.file_size_bytes<20||d.file_size_bytes>15*1024*1024)throw new ServiceUnavailableException('Anexo contratual sem metadados íntegros.');
   if(Date.now()+1000>deadline){evidence.push({documentId:d.id,sourceHash:d.file_hash,contractId:contracts[0].id,link:'CANDIDATE_REQUIRES_REVIEW',annex:{state:'REVIEW',reason:'Limite de tempo da extração local atingido; sem chamada paga automática.'},conflicts:[]});continue;}
   const file=await db.storage.from(d.storage_bucket).download(d.file_path);
   if(file.error||!file.data||file.data.size!==d.file_size_bytes)throw new ServiceUnavailableException('Anexo contratual indisponível; nenhuma referência parcial.');
   const bytes=Buffer.from(await file.data.arrayBuffer());
   if(createHash('sha256').update(bytes).digest('hex')!==d.file_hash)throw new ServiceUnavailableException('O anexo contratual mudou. Reconfira a fonte.');
   try{
    const key=[org,customer,unit,d.id,d.file_hash].join(':'),cached=this.extracted.get(key);
    const extracted=cached&&cached.until>Date.now()?cached.value:await extractPdfText(bytes,Math.max(1000,Math.min(8000,deadline-Date.now()))),annex=contractPartyMatches(extracted.sections,c.originalIdentity?.registration?.taxId)?contractAnnexEvidence(extracted.sections,c.month):{state:'REVIEW' as const,reason:'CNPJ do cliente não comprovado no texto do contrato/anexo. Conferir o vínculo documental.',sources:[]};
    if(!cached||cached.until<=Date.now()){if(this.extracted.size>=8)this.extracted.delete(this.extracted.keys().next().value!);this.extracted.set(key,{until:Date.now()+60000,value:extracted});}
    const conflicts:string[]=[];const terms='volumeTerms' in annex?annex.volumeTerms:null,contract=contracts[0];
    if(terms&&!sameContractDecimal(contract.contracted_volume_mwh,terms.contractedMwh))conflicts.push('Volume cadastrado diverge da conversão MW médio × horas da competência.');
    if(terms&&!sameContractDecimal(contract.flexibility_max_percent,terms.maxPercent))conflicts.push('Limite superior informativo cadastrado diverge do percentual total do anexo (fator × 100).');
    const billing=(c.captured.billingRules??[]).filter((r:any)=>r.organization_id===org&&r.customer_id===customer&&r.consumer_unit_id===unit&&r.contract_id===contract.id&&String(r.start_date).slice(0,10)<=c.period.start&&String(r.end_date).slice(0,10)>=c.period.end).sort((a:any,b:any)=>b.version-a.version)[0];
    if(terms&&billing&&(!sameContractDecimal(billing.min_percent,terms.minPercent)||!sameContractDecimal(billing.max_tolerance_percent,terms.maxTolerancePercent)))conflicts.push('Condição de faturamento diverge dos limites normalizados: mínimo sobre o volume e tolerância adicionada a 100%.');
    if('modulation' in annex&&annex.modulation==='FLAT'&&contract.modulation!=='FLAT')conflicts.push('Modulação cadastrada diverge de Flat no anexo.');
    evidence.push({documentId:d.id,sourceHash:d.file_hash,contractId:contract.id,link:d.energy_contract_id===contract.id?'REGISTERED_CONTRACT_DOCUMENT':'CANDIDATE_REQUIRES_REVIEW',annex,conflicts});
   }catch{evidence.push({documentId:d.id,sourceHash:d.file_hash,contractId:contracts[0].id,link:'CANDIDATE_REQUIRES_REVIEW',annex:{state:'REVIEW',reason:'Extração local indisponível; sem chamada paga automática.'},conflicts:[]});}
  }
  return {version:3,invoiceIdentity,state:'REVIEW',documents:evidence,observations:['Anexos consultados sem alterar o contrato. Preço-base não substitui preço reajustado, vínculo confirmado ou nota fiscal.'],automaticFinancialApproval:false};
 }
}
