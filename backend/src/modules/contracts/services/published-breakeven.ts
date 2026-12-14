import {feeMoney} from './management-fee';

const unitKey=(customer:string,unit:string)=>JSON.stringify([customer,unit]);
const key=(customer:string,month:string,unit:string)=>JSON.stringify([customer,month,unit]);
const scale=1000000n;

export function publishedDecimal(value:unknown,places:number):bigint|null {
 if(typeof value!=='string'||! /^-?(0|[1-9]\d{0,14})(\.\d{1,6})?$/.test(value))return null;
 const negative=value.startsWith('-'),[whole,fraction='']=value.replace(/^-/,'').split('.');
 if(fraction.length>places)return null;
 const magnitude=BigInt(whole+fraction.padEnd(places,'0'));
 return negative?-magnitude:magnitude;
}

type Issue='AMBIGUOUS_SOURCE'|'UNMATCHED_PUBLICATION'|'INVALID_CONSUMPTION'|'INVALID_SUPPLIER_COST';
type Basis='COMPLETE'|'ESTIMATED'|'UNKNOWN';
type BreakevenStatus='AVAILABLE'|'ACL_ABOVE_ACR'|'REVIEW_BASIS'|'NO_POSITIVE_LIMIT'|'INCONSISTENT'|'NO_BASIS';

export type EconomicMonth={
 month:string;
 publicationId:string;
 version?:number;
 kwh:string|null;
 aclAfterFees:string;
 energyBudget:string|null;
 acr?:string;
 tariffAcr?:string;
 tariffOtherAcl?:string;
 tariffMethod?:string;
 tariffVersion?:string;
 basis?:Basis;
 issues?:Issue[];
};

export type PublishedBreakeven={
 customerId:string;
 unitId:string;
 unitName:string;
 months:EconomicMonth[];
}&ReturnType<typeof economicReference>;

export function economicReference(months:EconomicMonth[]){
 let kwh=0n,budget=0n,acr=0n,acl=0n,priced=0;
 const comparable:string[]=[],estimatedMonths:string[]=[],negativeMonths:string[]=[];
 const issues=months.flatMap(row=>(row.issues??[]).map(code=>({month:row.month,code})));
 for(const row of months){
  const volume=publishedDecimal(row.kwh,6),amount=publishedDecimal(row.energyBudget,2);
  if(volume===null||volume<=0n||amount===null||row.issues?.length)continue;
  kwh+=volume;
  budget+=amount;
  comparable.push(row.month);
  if(row.basis!=='COMPLETE')estimatedMonths.push(row.month);
  if(amount<0n)negativeMonths.push(row.month);
  const regulated=publishedDecimal(row.acr,2),free=publishedDecimal(row.aclAfterFees,2);
  if(regulated!==null&&free!==null){acr+=regulated;acl+=free;priced++;}
 }
 const comparableMonths=comparable.length,missingMonths=months.filter(row=>!comparable.includes(row.month)).map(row=>row.month);
 const financialComplete=comparableMonths>0&&priced===comparableMonths;
 const aclAboveAcr=financialComplete&&acl>acr;
 // Round down to whole cents so the displayed cap never exceeds the calculated threshold.
 const numerator=budget*1000n*scale;
 const reference=kwh?numerator/kwh-(numerator<0n&&numerator%kwh!==0n?1n:0n):null;
 const costPerMwh=(cents:bigint)=>feeMoney((cents*1000n*scale+(cents<0n?-1n:1n)*(kwh/2n))/kwh);
 let status:BreakevenStatus='AVAILABLE';
 if(issues.length)status='INCONSISTENT';
 else if(reference===null)status='NO_BASIS';
 else if((reference<=0n||aclAboveAcr)&&(estimatedMonths.length||missingMonths.length))status='REVIEW_BASIS';
 else if(reference<=0n)status='NO_POSITIVE_LIMIT';
 else if(aclAboveAcr)status='ACL_ABOVE_ACR';
 return {
  referenceBrlMwh:reference===null?null:feeMoney(reference),
  comparableMonths,status,estimatedMonths,missingMonths,negativeMonths,issues,
  costReductionToZeroBrl:budget<0n?feeMoney(-budget):null,
  aclAcrDifferenceBrl:financialComplete?feeMoney(acl-acr):null,
  acrBrl:financialComplete?feeMoney(acr):null,
  aclBrl:financialComplete?feeMoney(acl):null,
  otherAclBrl:financialComplete?feeMoney(acr-budget):null,
  acrBrlMwh:financialComplete?costPerMwh(acr):null,
  otherAclBrlMwh:financialComplete?costPerMwh(acr-budget):null,
 };
}

export function publishedBreakeven(publications:any[],components:any[],onlyUnit?:string,verifiedLegacy:any[]=[],tariffRows:any[]=[]):PublishedBreakeven[]{
 const tariffBySource=new Map<string,any>();
 for(const row of tariffRows){
  const id=JSON.stringify([row.customerId,row.publicationId,row.sourceHash,row.unitId]);
  tariffBySource.set(id,tariffBySource.has(id)?null:row);
 }
 const legacyById=new Map(verifiedLegacy.map(publication=>[key(publication.meta.customerId,publication.meta.id,publication.meta.payloadHash),publication.preparations]));
 const sourceByMonth=new Map<string,any>();
 for(const row of components){
  const id=key(row.customerId,row.month,row.unitId);
  // An ambiguous measurement contributes no estimate.
  sourceByMonth.set(id,sourceByMonth.has(id)?null:row);
 }
 const units=new Map<string,Pick<PublishedBreakeven,'customerId'|'unitId'|'unitName'|'months'>>();
 for(const publication of publications){
  const {customerId,month,id,payloadHash}=publication.meta;
  for(const unit of publication.financial.units){
   if(onlyUnit&&unit.id!==onlyUnit)continue;
   const source=sourceByMonth.get(key(customerId,month,unit.id));
   const issues:Issue[]=[];
   if(source===null)issues.push('AMBIGUOUS_SOURCE');
   const prep=publication.preparations?.[unit.id]??legacyById.get(key(customerId,id,payloadHash))?.[unit.id];
   const legacy=publication.meta.origin!=='EVA_APPROVED';
   const valid=source?.publicationId===id&&source?.sourceHash===payloadHash&&
    source?.financial?.aclAfterFees===unit.aclAfterFees&&source?.financial?.acr===unit.acr;
   // A newer published component can arrive in a separate read. Reject that
   // month for this calculation instead of mixing versions.
   if(source&&(!valid))issues.push('UNMATCHED_PUBLICATION');
   const measurement=prep?.measurements?.validatedVersion?.measurements;
   const fields=valid&&Array.isArray(source.fields)?source.fields:[];
   const field=(name:string)=>{
    const matches=fields.filter((entry:any)=>entry.key===name);
    if(matches.length>1&&!issues.includes('INVALID_CONSUMPTION'))issues.push('INVALID_CONSUMPTION');
    return matches.length===1?matches[0].value:null;
   };
   const total=publishedDecimal(field('consumptionTotal')??(legacy?measurement?.consumptionTotal:null),6);
   const peak=publishedDecimal(field('consumptionPeak')??(legacy?measurement?.consumptionPeak:null),6);
   const offPeak=publishedDecimal(field('consumptionOffPeak')??(legacy?measurement?.consumptionOffPeak:null),6);
   if([total,peak,offPeak].some(value=>value!==null&&value<0n)&&!issues.includes('INVALID_CONSUMPTION'))issues.push('INVALID_CONSUMPTION');
   const kwhValue=total??(peak!==null&&peak>=0n&&offPeak!==null&&offPeak>=0n?peak+offPeak:null);
   const kwh=kwhValue!==null&&kwhValue>0n
    ?(kwhValue/scale)+'.'+String(kwhValue%scale).padStart(6,'0'):null;
   const supplier=valid?source.supplier:legacy?prep?.operationalComposition?.scenarios?.find(
    (scenario:any)=>scenario.scenario==='ACL'&&scenario.status==='AVAILABLE',
   )?.supplier:null;
   const supplierCents=publishedDecimal(supplier,2),acl=publishedDecimal(unit.aclAfterFees,2),acr=publishedDecimal(unit.acr,2);
   if(supplier!=null&&(supplierCents===null||supplierCents<0n))issues.push('INVALID_SUPPLIER_COST');
   const energyBudget=supplierCents!==null&&supplierCents>=0n&&acl!==null&&acr!==null&&supplierCents<=acl
    ?feeMoney(acr-(acl-supplierCents)):null;
   const unitId=unitKey(customerId,unit.id);
   let entry=units.get(unitId);
   if(!entry){
    entry={customerId,unitId:unit.id,unitName:unit.name,months:[]};
    units.set(unitId,entry);
   }
   const basis:Basis=legacy?'UNKNOWN':publication.meta.estimated===true?'ESTIMATED':publication.meta.estimated===false?'COMPLETE':'UNKNOWN';
   const tariff=tariffBySource.get(JSON.stringify([customerId,id,payloadHash,unit.id]));
   const tariffAcr=publishedDecimal(tariff?.acr,2),tariffOtherAcl=publishedDecimal(tariff?.acl,2);
   entry.months.push({month,publicationId:id,version:publication.meta.version,kwh,acr:unit.acr,aclAfterFees:unit.aclAfterFees,energyBudget,basis,issues,
    ...(tariff?.month===month&&tariffAcr!==null&&tariffAcr>0n&&tariffOtherAcl!==null&&tariffOtherAcl>=0n
     ?{tariffAcr:feeMoney(tariffAcr),tariffOtherAcl:feeMoney(tariffOtherAcl),
      ...(typeof tariff.method==='string'?{tariffMethod:tariff.method}:{}),
      ...(typeof tariff.libraryVersion==='string'?{tariffVersion:tariff.libraryVersion}:{})}:{})});
  }
 }
 return Array.from(units.values(),unit=>{
  unit.months.sort((a,b)=>a.month.localeCompare(b.month));
  return {...unit,...economicReference(unit.months)};
 });
}
