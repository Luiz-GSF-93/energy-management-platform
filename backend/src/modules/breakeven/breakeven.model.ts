import type { EconomicMonth as HistoryMonth } from '../contracts/services/published-breakeven';

export type OfferTax = { mode:'INCLUDED'|'ADD_ON'|'GROSS_UP'; basisPoints:bigint; source:string };
type Budget = { acr: bigint; otherAcl: bigint };
type ManualBasis={acr:string;otherAcl:string;tariffAcr?:string;tariffOtherAcl?:string;source:string};
type Reference = { economic: Budget; tariff: Budget|null; months: number; profile: 'SEASONAL'|'AVERAGE'|'MANUAL'; estimated: boolean; sources:{month:string;publicationId:string;version?:number;tariffMethod?:string;tariffVersion?:string}[] };
type Projection = { acl: bigint; savings: bigint };
export type ContractingMonth = {
 month: string; volume: bigint|null; reference: Reference|null; projection: Projection|null;
};

const volumeScale=1_000_000n;
const cents=(value:unknown)=>{
 if(typeof value!=='string'||! /^-?\d{1,15}(\.\d{1,2})?$/.test(value))return null;
 const [whole,decimal='']=value.replace('-','').split('.');
 return (value.startsWith('-')?-1n:1n)*BigInt(whole+decimal.padEnd(2,'0'));
};

export function energyVolume(value:string){
 if(!/^\d{1,12}(\.\d{1,6})?$/.test(value.trim()))return null;
 const [whole,decimal='']=value.trim().split('.');
 const volume=BigInt(whole+decimal.padEnd(6,'0'));
 return volume>0n?volume:null;
}

export function savingsGoal(value:string){
 const parsed=cents(value.trim());
 return parsed!==null&&parsed>=0n&&parsed<=10_000n?parsed:null;
}

function average(total:bigint,count:number){
 const divisor=BigInt(count);
 return (total+(total<0n?-1n:1n)*(divisor/2n))/divisor;
}

export function contractingReference(history:HistoryMonth[],month:string):Reference|null {
 const end=Number(month.slice(0,4))*12+Number(month.slice(5));
 const usable=history.flatMap(row=>{
  const period=Number(row.month.slice(0,4))*12+Number(row.month.slice(5));
  const acr=cents(row.acr),budget=cents(row.energyBudget);
  if(row.issues?.length||period>=end||acr===null||acr<=0n||budget===null)return [];
  return [{row,acr,otherAcl:acr-budget}];
 });
 if(!usable.length)return null;
 const seasonal=usable.filter(({row})=>row.month.slice(5)===month.slice(5));
 const selected=seasonal.length?seasonal:usable;
 const avg=(read:(row:typeof selected[number])=>bigint)=>average(selected.reduce((total,row)=>total+read(row),0n),selected.length);
 const tariff=selected.map(({row})=>({acr:cents(row.tariffAcr),otherAcl:cents(row.tariffOtherAcl)}));
 return {
  economic:{acr:avg(row=>row.acr),otherAcl:avg(row=>row.otherAcl)},
  tariff:tariff.every(row=>row.acr!==null&&row.otherAcl!==null)
   ?{acr:average(tariff.reduce((total,row)=>total+row.acr!,0n),tariff.length),
     otherAcl:average(tariff.reduce((total,row)=>total+row.otherAcl!,0n),tariff.length)}:null,
  months:selected.length,profile:seasonal.length?'SEASONAL':'AVERAGE',
  estimated:selected.some(({row})=>row.basis!=='COMPLETE'),
  sources:selected.map(({row})=>({month:row.month,publicationId:row.publicationId,version:row.version,tariffMethod:row.tariffMethod,tariffVersion:row.tariffVersion})),
 };
}

const roundedPrice=(text:string)=>{
 if(!/^\d{1,12}(\.\d{1,6})?$/.test(text.trim()))return null;
 const [whole,decimal='']=text.trim().split('.');
 return BigInt(whole+decimal.padEnd(6,'0'));
};
export function contractingMonth(month:string,history:HistoryMonth[],volumeText:string,offerPrice:string,tax:OfferTax|null,manual?:ManualBasis):ContractingMonth{
 const tariffAcr=cents(manual?.tariffAcr),tariffOtherAcl=cents(manual?.tariffOtherAcl);
 const reference:Reference|null=manual?{
  economic:{acr:cents(manual.acr)!,otherAcl:cents(manual.otherAcl)!},
  tariff:tariffAcr!==null&&tariffOtherAcl!==null?{acr:tariffAcr,otherAcl:tariffOtherAcl}:null,
  months:1,profile:'MANUAL',estimated:true,sources:[],
 }:contractingReference(history,month);
 const volume=energyVolume(volumeText),price=roundedPrice(offerPrice);
 if(!reference||volume===null||price===null||!tax)return {month,reference,volume,projection:null};
 // Both inputs have six decimal places. Convert the product to whole cents.
 const energy=offerEnergyCost(price,volume,tax);
 const acl=reference.economic.otherAcl+energy;
 return {month,reference,volume,projection:{acl,savings:reference.economic.acr-acl}};
}

function offerEnergyCost(price:bigint,volume:bigint,tax:OfferTax){
 const basis=10_000n;
 const base=price*volume;
 const numerator=tax.mode==='ADD_ON'?base*(basis+tax.basisPoints):base*basis;
 const divider=(tax.mode==='GROSS_UP'?basis-tax.basisPoints:basis)*10_000_000_000n;
 return (numerator+divider/2n)/divider;
}

function quotedCeiling(budget:Budget,volume:bigint,goal:bigint,tax:OfferTax){
 if(tax.mode==='INCLUDED')return ceiling(budget,volume,goal);
 const budgetCents=(budget.acr*(10_000n-goal)-budget.otherAcl*10_000n);
 if(budgetCents<0n)return null;
 // Compare costs in cents at candidate commercial prices. Monotone tax
 // treatments allow future calculators to use this same price search.
 const costAt=(priceInCents:bigint)=>offerEnergyCost(priceInCents*10_000n,volume,tax)*10_000n;
 let low=0n,high=1n;
 while(costAt(high)<=budgetCents)high*=2n;
 while(high-low>1n){
  const mid=(low+high)/2n;
  if(costAt(mid)<=budgetCents)low=mid;else high=mid;
 }
 return Number(low)/100;
}

function ceiling(budget:Budget,volume:bigint,goal=0n){
 // Floor the ceiling so that the displayed cent never overstates the target.
 const numerator=(budget.acr*(10_000n-goal)-budget.otherAcl*10_000n)*volumeScale;
 const denominator=volume*10_000n;
 return Number(numerator/denominator-(numerator<0n&&numerator%denominator!==0n?1n:0n))/100;
}

export function contractingTotals(rows:ContractingMonth[],goal:bigint,tax:OfferTax|null){
 if(!rows.length||rows.some(row=>!row.reference||row.volume===null))return null;
 const volume=rows.reduce((sum,row)=>sum+row.volume!,0n);
 const budget=(basis:'economic'|'tariff')=>rows.reduce((total,row)=>({
  acr:total.acr+row.reference![basis]!.acr,otherAcl:total.otherAcl+row.reference![basis]!.otherAcl,
 }),{acr:0n,otherAcl:0n});
 const economic=budget('economic');
 const projection=rows.every(row=>row.projection)
  ?rows.reduce((total,row)=>({acl:total.acl+row.projection!.acl,savings:total.savings+row.projection!.savings}),{acl:0n,savings:0n}):null;
 return {
  volume:Number(volume)/Number(volumeScale),acr:Number(economic.acr)/100,otherAcl:Number(economic.otherAcl)/100,
  tariff:rows.every(row=>row.reference?.tariff)?ceiling(budget('tariff'),volume):null,
  economic:ceiling(economic,volume),target:ceiling(economic,volume,goal),
  quotedEconomic:tax?quotedCeiling(economic,volume,0n,tax):null,
  quotedTarget:tax?quotedCeiling(economic,volume,goal,tax):null,
  acl:projection?Number(projection.acl)/100:null,savings:projection?Number(projection.savings)/100:null,
  savingsPercent:projection?Number(projection.savings)/Number(economic.acr)*100:null,
  competitiveness:projection&&economic.acr>economic.otherAcl
   ?(Number(projection.savings)/Number(economic.acr-economic.otherAcl))*100:null,
 };
}
