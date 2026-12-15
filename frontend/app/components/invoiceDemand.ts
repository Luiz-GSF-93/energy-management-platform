import {apiRequest} from '@/app/lib/api/client';

type Post='single'|'peak'|'offPeak';
type Scope={organizationId:string;unitId:string;customerId:string};
type RelatedUnit={organization_id:string;consumer_unit_id:string;customer_id:string};
type Period=RelatedUnit&{
 id:string; start_date:string; end_date:string; supersedes_id:string|null;
 document_id:string; document_hash:string; modality:string;
 single_kw:string|null; peak_kw:string|null; off_peak_kw:string|null;
};
type Periods={periods:Period[];approvals:(RelatedUnit&{period_id:string})[];documents:{id:string}[]};
type Unit={id:string;organization_id:string;customer_id:string;tariff_modality:string;
 contracted_demand:number|string|null;contracted_demand_peak:number|string|null;contracted_demand_off_peak:number|string|null};

const positive=(value:number|string|null|undefined)=>value!=null&&Number.isFinite(Number(value))&&Number(value)>0?String(value):null;
const applies=(modality:string,post:Post)=>post==='single'?modality==='GREEN':modality==='BLUE';

export function registeredContractDemand(unit:Unit|null,post:Post){
 if(!unit||!applies(unit.tariff_modality,post))return null;
 return positive(post==='single'?unit.contracted_demand:post==='peak'?unit.contracted_demand_peak:unit.contracted_demand_off_peak);
}

const publishedDemandKeys={single:'unit:contracted_demand',peak:'unit:contracted_demand_peak',offPeak:'unit:contracted_demand_off_peak'} as const;

export function publishedContractDemand(measurements:Record<string,string|null>|undefined,post:Post){
 return positive(measurements?.[publishedDemandKeys[post]]);
}

export function publishedDemandTolerance(measurements:Record<string,string|null>|undefined,post:Post){
 return positive(measurements?.[publishedDemandKeys[post]+'_tolerance']);
}

export function demandTolerance(contracted:string|null){
 if(contracted===null||!/^\d+(\.\d+)?$/.test(contracted))return null;
 const [whole,decimals='']=contracted.split('.');
 const product=(BigInt(whole+decimals)*BigInt(105)).toString().padStart(decimals.length+3,'0');
 const point=product.length-decimals.length-2;
 return product.slice(0,point)+'.'+product.slice(point);
}

export function contractDemandInMonth(periods:Period[],month:string,post:Post){
 const lastDay=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
 const candidates=periods.filter(period=>period.start_date<=month+'-01'&&period.end_date>=lastDay);
 if(candidates.length!==1||!applies(candidates[0].modality,post))return null;
 const period=candidates[0];
 return positive(post==='single'?period.single_kw:post==='peak'?period.peak_kw:period.off_peak_kw);
}

export async function readInvoiceDemand(scope:Scope,includeHistory:boolean,signal:AbortSignal){
 const url='/api/v1/consumer-units/'+encodeURIComponent(scope.unitId);
 const belongs=(value:{organization_id:string;customer_id:string})=>
  value.organization_id===scope.organizationId&&value.customer_id===scope.customerId;
 const unit=await apiRequest<Unit>(url,{signal,cache:'no-store'});
 if(unit.id!==scope.unitId||!belongs(unit))throw Error('Escopo da unidade mudou.');
 if(!includeHistory||signal.aborted)return {unit,periods:[]};
 const history=await apiRequest<Periods>(url+'/demand-periods',{signal,cache:'no-store'});
 const sameUnit=(value:RelatedUnit)=>belongs(value)&&value.consumer_unit_id===scope.unitId;
 const scoped=history.periods.filter(sameUnit);
 const approved=new Set(history.approvals.filter(sameUnit).map(value=>value.period_id));
 const documents=new Set(history.documents.map(value=>value.id));
 return {unit,periods:scoped.filter(period=>approved.has(period.id)&&period.document_hash&&
  documents.has(period.document_id)&&!scoped.some(other=>approved.has(other.id)&&other.supersedes_id===period.id))};
}
