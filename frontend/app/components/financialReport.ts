import {apiRequest} from '@/app/lib/api/client';
import {type UnitBreakeven} from './BreakevenCards';

export type Amounts={acr:string;aclBeforeFees:string;totalFees:string;aclAfterFees:string;savingsBeforeFees:string;savingsAfterFees:string;savingsPercent:string|null};
export type Invoice={groupId:string;payloadHash:string;version:number;month:string;unitId:string;unitName:string;customerName:string;measurements:null|{id:string;version:number;source:string;measurements:Record<string,string|null>;billedDemand:null|Record<string,{source:string;used?:string;unused?:string;single?:string;peak?:string;offPeak?:string}|null>};scenarios:null|{scenario:string;subtotal:string;distributor:string;supplier:string;additional:string;taxes:string;invoiceReconciliation:null|{documentId:string;fileHash:string;total:string};entries:{id:string;revision:number;label:string;group:string;amount:string;source:string}[]}[];findings:{code:string;message:string}[];warnings:string[];reservations:string[]};
export type Analytics={breakeven?:UnitBreakeven[];organizationId:string;period:{from:string;to:string;customerId:string|null;unitId:string|null};totals:Amounts|null;publicationCount:number;months:{month:string;totals:Amounts|null;cumulative:string|null;widths:null|{acr:string;acl:string;savings:string;cumulative:string}}[];units:{id:string;name:string;customerId:string}[];byUnit:null|{id:string;name:string;amounts:Amounts|null}[];unitRows:{unitName:string;month:string;amounts:Amounts}[];invoices:Invoice[];composition:null|{key:string;label:string;amount:string;percent:string;offset:string}[];publications:{id:string;customerId:string;customerName:string;month:string;version:number;payloadHash:string;publicationNote:string;reservations:string[]}[];coverage:{publishedMonths:number;requestedMonths:number;missingMonths:string[];unitBreakdownAvailable:boolean};unavailable:string[];disclosure:string};
export type Result={organizationId:string;primary:Analytics;comparison:Analytics|null;comparisonResult:null|{delta:Omit<Amounts,'savingsPercent'>|null;direction:string;sameDuration:boolean;sameUnits:boolean;completeCoverage:boolean;warning:string};history:{id:string;customerId?:string;month:string;version:number;customerName:string;status:string;payloadHash:string;publishedAt:string;amounts:Amounts|null;current:boolean;reservations:string[];publicationNote:string}[];updatedAt:string;mode:string};

export type ReportRequest = {from:string;to:string;customerId:string;unitId:string;compareFrom?:string;compareTo?:string;compareUnitId?:string};
export async function readFinancialReport(organizationId:string, request:ReportRequest, signal:AbortSignal){
 const {from,to,customerId,unitId,compareFrom,compareTo,compareUnitId}=request;
 const query=new URLSearchParams({from,to});
 if(customerId)query.set('customerId',customerId);
 if(unitId)query.set('unitId',unitId);
 if(compareFrom&&compareTo){
  query.set('compareFrom',compareFrom);
  query.set('compareTo',compareTo);
  if(compareUnitId)query.set('compareUnitId',compareUnitId);
 }
 const result=await apiRequest<Result>('/api/v1/financial-settlements/reports?'+query,{cache:'no-store',signal});
 const matches=(report:Analytics,start:string,end:string,unit:string)=>report.organizationId===organizationId&&
  report.period.from===start&&report.period.to===end&&report.period.customerId===(customerId||null)&&report.period.unitId===(unit||null);
 const comparisonMatches=compareFrom&&compareTo
  ? Boolean(result.comparison&&matches(result.comparison,compareFrom,compareTo,compareUnitId??''))
  : result.comparison===null;
 if(result.organizationId!==organizationId||result.mode!=='PUBLISHED_REPORTS'||!matches(result.primary,from,to,unitId)||!comparisonMatches){
  throw Error('O escopo do relatório mudou. Consulte novamente.');
 }
 return result;
}

export function publishedAdditionalLabel(invoices:Invoice[]){
 const labels=new Set<string>();
 for(const invoice of invoices){
  const acl=invoice.scenarios?.find(scenario=>scenario.scenario==='ACL');
  if(!acl)return undefined;
  const entries=acl.entries.filter(entry=>entry.group==='ADDITIONAL'&&Number(entry.amount)!==0);
  if(!entries.length&&Number(acl.additional)!==0)return undefined;
  for(const entry of entries){
   const label=entry.label.trim();
   if(!label)return undefined;
   labels.add(label);
  }
 }
 return labels.size===1?labels.values().next().value:undefined;
}
