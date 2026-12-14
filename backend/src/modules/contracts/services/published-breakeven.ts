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

export type EconomicMonth={
 month:string;
 publicationId:string;
 kwh:string|null;
 aclAfterFees:string;
 energyBudget:string|null;
};

export type PublishedBreakeven={
 customerId:string;
 unitId:string;
 unitName:string;
 months:EconomicMonth[];
 referenceBrlMwh:string|null;
 comparableMonths:number;
};

export function economicReference(months:EconomicMonth[]){
 let kwh=0n,budget=0n,comparableMonths=0;
 for(const row of months){
  const volume=publishedDecimal(row.kwh,6),amount=publishedDecimal(row.energyBudget,2);
  if(volume===null||volume<=0n||amount===null)continue;
  kwh+=volume;
  budget+=amount;
  comparableMonths++;
 }
 if(!kwh)return {referenceBrlMwh:null,comparableMonths};
 // Round the cap down to whole cents, including when the threshold is negative.
 const numerator=budget*1000n*scale;
 const reference=numerator/kwh-(numerator<0n&&numerator%kwh!==0n?1n:0n);
 return {referenceBrlMwh:feeMoney(reference),comparableMonths};
}

export function publishedBreakeven(publications:any[],components:any[],onlyUnit?:string,verifiedLegacy:any[]=[]):PublishedBreakeven[]{
 const legacyById=new Map(verifiedLegacy.map(publication=>[key(publication.meta.customerId,publication.meta.id,publication.meta.payloadHash),publication.preparations]));
 const sourceByMonth=new Map<string,any>();
 for(const row of components){
  const id=key(row.customerId,row.month,row.unitId);
  // An ambiguous measurement contributes no estimate.
  sourceByMonth.set(id,sourceByMonth.has(id)?null:row);
 }
 const units=new Map<string,Omit<PublishedBreakeven,'referenceBrlMwh'|'comparableMonths'>>();
 for(const publication of publications){
  const {customerId,month,id,payloadHash}=publication.meta;
  for(const unit of publication.financial.units){
   if(onlyUnit&&unit.id!==onlyUnit)continue;
   const source=sourceByMonth.get(key(customerId,month,unit.id));
   const prep=publication.preparations?.[unit.id]??legacyById.get(key(customerId,id,payloadHash))?.[unit.id];
   const legacy=publication.meta.origin!=='EVA_APPROVED';
   const valid=source?.publicationId===id&&source?.sourceHash===payloadHash&&
    source?.financial?.aclAfterFees===unit.aclAfterFees&&source?.financial?.acr===unit.acr;
   const measurement=prep?.measurements?.validatedVersion?.measurements;
   const fields=valid&&Array.isArray(source.fields)?source.fields:[];
   const field=(name:string)=>{
    const matches=fields.filter((entry:any)=>entry.key===name);
    return matches.length===1?matches[0].value:null;
   };
   const total=publishedDecimal(field('consumptionTotal')??(legacy?measurement?.consumptionTotal:null),6);
   const peak=publishedDecimal(field('consumptionPeak')??(legacy?measurement?.consumptionPeak:null),6);
   const offPeak=publishedDecimal(field('consumptionOffPeak')??(legacy?measurement?.consumptionOffPeak:null),6);
   const kwhValue=total??(peak!==null&&peak>=0n&&offPeak!==null&&offPeak>=0n?peak+offPeak:null);
   const kwh=kwhValue!==null&&kwhValue>0n
    ?(kwhValue/scale)+'.'+String(kwhValue%scale).padStart(6,'0'):null;
   const supplier=valid?source.supplier:legacy?prep?.operationalComposition?.scenarios?.find(
    (scenario:any)=>scenario.scenario==='ACL'&&scenario.status==='AVAILABLE',
   )?.supplier:null;
   const supplierCents=publishedDecimal(supplier,2),acl=publishedDecimal(unit.aclAfterFees,2),acr=publishedDecimal(unit.acr,2);
   const energyBudget=supplierCents!==null&&supplierCents>=0n&&acl!==null&&acr!==null&&supplierCents<=acl
    ?feeMoney(acr-(acl-supplierCents)):null;
   const unitId=unitKey(customerId,unit.id);
   let entry=units.get(unitId);
   if(!entry){
    entry={customerId,unitId:unit.id,unitName:unit.name,months:[]};
    units.set(unitId,entry);
   }
   entry.months.push({month,publicationId:id,kwh,aclAfterFees:unit.aclAfterFees,energyBudget});
  }
 }
 return Array.from(units.values(),unit=>{
  unit.months.sort((a,b)=>a.month.localeCompare(b.month));
  return {...unit,...economicReference(unit.months)};
 });
}
