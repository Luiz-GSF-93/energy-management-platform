/** Chooses an existing audited decision; never changes the printed evidence. */
export function identityContinuation(review:any,role:string):'UC'|'ADDRESS'|null{
 const d=review?.diagnostic;
 if(d?.action==='CONTINUE_JUSTIFIED')return 'UC';
 const fields=d?.fields;
 if(!['admin_org','gestor','operacional'].includes(role)||!['INVOICE_SUPPLIER','INVOICE_DISTRIBUTOR'].includes(d?.documentType)||!Array.isArray(fields)||fields.length!==4)return null;
 const field=(key:string)=>fields.find((f:any)=>f.key===key);
 // OCR confidence can require human review even when every printed field matches.
 // Reuse the source-bound attestation; never authorize an unresolved field here.
 if(['taxId','address','unit','period'].every(key=>field(key)?.status==='MATCH'))return 'ADDRESS';
 const address=field('address');
 const supplierWithoutUc=d.documentType==='INVOICE_SUPPLIER'&&field('unit')?.status==='INCONCLUSIVE'&&Array.isArray(field('unit')?.found)&&field('unit').found.length===0;
 const addresses=Array.isArray(address?.found)?address.found:[];
 const unique=new Set(addresses.map((v:unknown)=>typeof v==='string'?v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,''):''));
 if(d.documentType==='INVOICE_DISTRIBUTOR'&&field('unit')?.status!=='MATCH')return null;
 return field('taxId')?.status==='MATCH'&&field('period')?.status==='MATCH'&&field('unit')?.status!=='MISMATCH'&&(['MISMATCH','INCONCLUSIVE'].includes(address?.status)||supplierWithoutUc&&address?.status==='MATCH')&&unique.size===1&&!unique.has('')&&typeof addresses[0]==='string'&&addresses[0].length>=12?'ADDRESS':null;
}

/** An accepted source-bound decision resolves identity confidence only; amounts
 * and financial approval retain their independent checks downstream. */
export function acceptedIdentityContinuation(review:any,diagnostic:any){
 if(review?.accepted!==true||!Array.isArray(diagnostic?.fields))return false;
 const field=(key:string)=>diagnostic.fields.find((f:any)=>f.key===key);
 if(review.periodAttestation)return field('taxId')?.status==='MATCH'&&field('period')?.status==='INCONCLUSIVE'&&review.periodAttestation.fileHash===diagnostic.fileHash&&review.periodAttestation.month===diagnostic.registration?.month&&review.registration?.unitId===diagnostic.registration?.unitId&&review.address===field('address')?.found?.[0];
 if(!['taxId','period'].every(key=>field(key)?.status==='MATCH'))return false;
 const unit=field('unit');
 if(review.unitCode){const compact=(v:string)=>v.replace(/[^0-9A-Z]/gi,'').toUpperCase();return field('address')?.status==='MATCH'&&['MATCH','MISMATCH'].includes(unit?.status)&&unit?.found?.some((v:string)=>compact(v)===compact(review.unitCode));}
 return !!review.address&&(unit?.status==='MATCH'||diagnostic.documentType==='INVOICE_SUPPLIER'&&unit?.status==='INCONCLUSIVE');
}
