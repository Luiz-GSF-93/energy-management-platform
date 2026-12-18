import {feeCents} from './management-fee';
import {coverage,monthPeriod} from './preparation';

type FeeContract = {
 id:string;
 organization_id:string;
 customer_id:string;
 status:string;
 start_date:string;
 end_date?:string|null;
 remuneration_model:string;
 fixed_fee_monthly:unknown;
 savings_percentage:unknown;
 fee_adjustment_pending?:boolean;
 fee_adjustment?:{id:string;effective_date:string};
};
type FeeRule = {organization_id:string;customer_id:string;contract_id:string;month:string};
type Segment = {id:string;start:string;end:string};
type FeePeriod = {contract:FeeContract|null;segments:Segment[];issue:string|null};

export function managementFeePeriod(unit:{organization_id:string;customer_id:string},month:string,contracts:FeeContract[],rules:FeeRule[]=[]):FeePeriod {
 const period=monthPeriod(month);
 const candidates=contracts.filter(contract=>contract.organization_id===unit.organization_id
  &&contract.customer_id===unit.customer_id&&contract.status==='ACTIVE')
  .map(contract=>({contract,start:String(contract.start_date??'').slice(0,10),end:String(contract.end_date??period.end).slice(0,10)}))
  .filter(({start,end})=>/^\d{4}-\d{2}-\d{2}$/.test(start)&&/^\d{4}-\d{2}-\d{2}$/.test(end)&&start<=period.end&&end>=period.start)
  .sort((left,right)=>left.start.localeCompare(right.start));
 const segments=candidates.map(({contract,start,end})=>({id:contract.id,start,end}));
 if(!segments.length)return {contract:null,segments,issue:null};
 const periodCoverage=coverage(period,segments);
 if(periodCoverage.overlap)return {contract:null,segments,issue:'Há vigências de honorários sobrepostas nesta competência. Confira os períodos cadastrados.'};
 if(periodCoverage.segments!==segments.length||periodCoverage.gaps.length)return {contract:null,segments,issue:'As vigências de honorários deixam dias sem cobertura nesta competência. Confira a fonte contratual para esses dias.'};
 const first=candidates[0].contract;
 if(segments.length===1)return {contract:first,segments,issue:null};
 const contractIds=new Set(segments.map(segment=>segment.id));
 const monthlyRule=rules.some(rule=>rule.organization_id===unit.organization_id&&rule.customer_id===unit.customer_id
  &&rule.month===month&&contractIds.has(rule.contract_id));
 const sameFixedFee=candidates.every(({contract})=>{
  if(contract.remuneration_model!=='FIXED'||!/^0(?:\.0+)?$/.test(String(contract.savings_percentage))
   ||contract.fee_adjustment_pending||contract.fee_adjustment?.effective_date?.slice(0,7)===month)return false;
  try{return feeCents(contract.fixed_fee_monthly)===feeCents(first.fixed_fee_monthly);}catch{return false;}
 });
 if(contractIds.size===segments.length&&sameFixedFee&&!monthlyRule)return {contract:first,segments,issue:null};
 return {contract:null,segments,issue:'As vigências mudam as condições de honorários nesta competência. Confirme a regra do mês no contrato antes de calcular.'};
}

export function managementFeeSource(period:FeePeriod):string {
 const contract=period.contract;
 if(!contract)return '';
 if(period.segments.length===1)return 'Contrato de gestão '+contract.id+(contract.fee_adjustment?' · reajuste '+contract.fee_adjustment.id:'');
 return 'Honorário fixo mensal único por unidade · vigências consecutivas: '+period.segments
  .map(segment=>segment.id+' ('+segment.start+' a '+segment.end+')').join(' · ');
}
