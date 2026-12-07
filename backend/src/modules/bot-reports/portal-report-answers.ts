import {decimal,monthIndex,quantity} from '../energy-forecast/consumption-forecast';
import {questionMonths,questionRegulation,questionText} from '../ocr/bot-energy-question';
import {planningEvidence} from './consumption-planning-evidence';

type Period={from:string;to:string};
type Metric='variation'|'average'|'forecast'|'pld-average'|'pld-forecast'|'waste'|'savings'|'contract';
export type PortalQuestion={metric:Metric;period:Period;outside:boolean;chargeKind?:'REACTIVE_EXCESS'|'DEMAND_EXCESS'};
const names='janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
const labels=names.map(name=>name==='marco'?'março':name);
const monthsIn=(period:Period)=>Array.from({length:monthIndex(period.to)-monthIndex(period.from)+1},(_,i)=>{
 const index=monthIndex(period.from)+i;
 return String(Math.floor(index/12))+'-'+String(index%12+1).padStart(2,'0');
});
const monthLabel=(month:string)=>labels[Number(month.slice(5))-1]+' de '+month.slice(0,4);
const inPeriod=(month:string,period:Period)=>month>=period.from&&month<=period.to;

export function portalQuestion(question:string,selected:Period):PortalQuestion|null{
 const q=questionText(question);
 if(questionRegulation(question)||/\b(?:pagamento|quitacao|quitado|paguei|pagar|pago|paga)\b/.test(q))return null;
 let metric:Metric;
 if(/\bpld\b/.test(q)&&/previs|projec|estim/.test(q))metric='pld-forecast';
 else if(/\bpld\b/.test(q)&&/medi[oa]/.test(q))metric='pld-average';
 else if(/flexibilidade|limites? contratu|contrato.*minim|contrato.*maxim/.test(q))metric='contract';
 else if(/desperdici|reativ|ultrapassagem/.test(q)&&/registr|medi[oa]|total|valor|cobr|fatur/.test(q)&&!/por que|porque|como/.test(q))metric='waste';
 else if(/economi/.test(q)&&/sugest|recomend|oportunidad|como melhorar|como .*economiz/.test(q))metric='savings';
 else if(/previsao de consumo|consumo previsto/.test(q)&&/restantes?|ate dezembro|resto do ano|meses?/.test(q)&&!/por que|porque|como/.test(q))metric='forecast';
 else if(/medi[oa].*consum|consum.*medi[oa]/.test(q)&&!/por dia|diari/.test(q))metric='average';
 else if(/variac|diferenc|compar/.test(q)&&!/economi|custo|financeir|reativ|demanda|ano anterior|pld|simula|previs/.test(q))metric='variation';
 else return null;
 const years=[...new Set([...q.matchAll(/\b(20\d{2})\b/g)].map(m=>m[1]))];
 const explicit=questionMonths(q),named=[...q.matchAll(new RegExp('\\b('+names.join('|')+')\\b','g'))].map(m=>names.indexOf(m[1])+1);
 const year=years.length===1?years[0]:selected.from.slice(0,4)===selected.to.slice(0,4)?selected.from.slice(0,4):null;
 const months=[...new Set([...explicit,...(year&&years.length<2?named.map(m=>year+'-'+String(m).padStart(2,'0')):[])])].sort();
 if((named.length>0&&!months.length)||metric==='variation'&&months.length!==2)return null;
 const period=months.length?{from:months[0],to:months.at(-1)!}:selected;
 const outside=months.some(m=>!inPeriod(m,selected))||years.some(y=>y<selected.from.slice(0,4)||y>selected.to.slice(0,4));
 const chargeKind=/reativ/.test(q)&&!/ultrapassagem/.test(q)?'REACTIVE_EXCESS':/ultrapassagem/.test(q)&&!/reativ/.test(q)?'DEMAND_EXCESS':undefined;
 return {metric,period,outside,chargeKind};
}

const number=(v:string,places=2)=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:places}).format(Number(v));
const read=(v:unknown):bigint|null=>{
 if(typeof v!=='string'||! /^-?(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(v))return null;
 return v.startsWith('-')?-quantity(v.slice(1)):quantity(v);
};
const mean=(value:bigint,count:number)=>decimal((value+BigInt(count)/2n)/BigInt(count));
const brl=(value:string)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value));
const response=(answer:string,id:string,label:string,source:string,value:unknown)=>({state:'READY' as const,answer,evidence:[{id,label,source,value:JSON.stringify(value)}]});

export function consumptionSummary(view:any,query:PortalQuestion){
 const evidence=planningEvidence(view,query.period);
 if(!evidence)return null;
 const {rows}=JSON.parse(evidence.value) as {rows:{month:string;realizedKwh:string|null;referenceKwh:string|null;referenceMethod:string|null}[]};
 const requested=monthsIn(query.period);
 const actual=rows.flatMap(r=>{const value=read(r.realizedKwh);return value===null?[]:[{month:r.month,kwh:r.realizedKwh!,value}];});
 const coverage=actual.length+' de '+requested.length+' meses com consumo apurado';
 if(query.metric==='average'){
  if(!actual.length)return null;
  const average=mean(actual.reduce((sum,row)=>sum+row.value,0n),actual.length);
  const missing=requested.filter(m=>!actual.some(a=>a.month===m));
  return response('O consumo médio mensal foi de '+number(average)+' kWh, com '+coverage+'.'+(missing.length?' Faltam leituras publicadas em '+missing.map(monthLabel).join(', ')+'.':''),evidence.id,'Média mensal do consumo apurado',evidence.source,{averageKwh:average,months:actual.map(({month,kwh})=>({month,kwh})),missing});
 }
 if(query.metric==='variation'){
  const before=actual.find(r=>r.month===query.period.from),after=actual.find(r=>r.month===query.period.to);
  if(!before||!after)return response('Falta consumo apurado para '+[query.period.from,query.period.to].filter(m=>!actual.some(r=>r.month===m)).map(monthLabel).join(' e ')+'.',evidence.id,evidence.label,evidence.source,actual.map(({month,kwh})=>({month,kwh})));
  const delta=after.value-before.value,percent=before.value>0n?decimal(delta*100000000n/before.value):null;
  return response('O consumo passou de '+number(before.kwh)+' kWh em '+monthLabel(before.month)+' para '+number(after.kwh)+' kWh em '+monthLabel(after.month)+'. A diferença foi de '+number(decimal(delta))+' kWh'+(percent?' ('+number(percent)+'%).':'. A base inicial é zero, então o percentual fica indisponível.'),evidence.id,'Comparação de consumo entre competências',evidence.source,{fromKwh:before.kwh,toKwh:after.kwh,deltaKwh:decimal(delta),percent});
 }
 const forecasts=rows.filter(r=>read(r.referenceKwh)!==null&&r.referenceMethod==='FORECAST_ENGINE'&&read(r.realizedKwh)===null);
 if(!forecasts.length)return null;
 return response('A previsão de consumo é de '+forecasts.map(r=>number(r.referenceKwh!)+' kWh em '+monthLabel(r.month)).join(', ')+'.',evidence.id,'Previsão do motor por competência',evidence.source,forecasts);
}

export function pldSummary(priceRows:{month:string;pld:string|null}[],query:PortalQuestion){
 const rows=priceRows.filter(r=>inPeriod(r.month,query.period)&&read(r.pld)!==null);
 if(query.metric==='pld-forecast'){
  const observed=rows.length===1&&query.period.from===query.period.to?rows[0]:null;
  return response('O Portal ainda não tem uma projeção de PLD publicada para esse recorte.'+(observed?' Para '+monthLabel(observed.month)+', a referência de PLD disponível é '+brl(observed.pld!)+'/MWh.':''),'pld','Referência de PLD do submercado autorizado','Painel de preços do Portal · CCEE',rows);
 }
 if(!rows.length)return null;
 const average=mean(rows.reduce((sum,r)=>sum+read(r.pld)!,0n),rows.length);
 return response('A média simples do PLD disponível foi de '+brl(average)+'/MWh, com '+rows.length+' de '+monthsIn(query.period).length+' meses no recorte.','pld','PLD mensal disponível','Painel de preços do Portal · CCEE',{average,rows});
}

export function wasteSummary(details:any[],query:PortalQuestion){
 const rows=details.filter(r=>inPeriod(r.month,query.period));
 const covered=new Set(rows.map(r=>r.month)),totals=new Map<string,bigint>();
 for(const r of rows)for(const indicator of r.indicators??[]){
  const k=indicator.kind,amount=read(indicator.amount);
  if(!['REACTIVE_EXCESS','DEMAND_EXCESS'].includes(k)||query.chargeKind&&k!==query.chargeKind||amount===null||amount<=0n)continue;
  totals.set(r.month,(totals.get(r.month)??0n)+amount);
 }
 if(!covered.size)return null;
 const source='Rubricas de reativo excedente e ultrapassagem de demanda dos fechamentos publicados';
 const charges=query.chargeKind==='REACTIVE_EXCESS'?'reativo excedente':query.chargeKind==='DEMAND_EXCESS'?'ultrapassagem de demanda':'reativo excedente ou ultrapassagem de demanda';
 const coverage=' Há fechamentos consultados em '+covered.size+' de '+monthsIn(query.period).length+' meses do recorte.';
 if(!totals.size)return response('Os fechamentos consultados não identificam cobranças explícitas de '+charges+'.'+coverage,'waste','Cobranças publicadas',source,{covered:[...covered]});
 const total=[...totals.values()].reduce((sum,v)=>sum+v,0n),average=mean(total,totals.size);
 return response('Foram identificados '+brl(decimal(total))+' em cobranças de '+charges+'. A média foi de '+brl(average)+' nos '+totals.size+' meses com cobrança identificada.'+coverage,'waste','Desperdício faturado identificado',source,{months:[...totals].map(([month,value])=>({month,amount:decimal(value)})),total:decimal(total),average,covered:[...covered]});
}

export function contractSummary(saved:any,unitIds:string[],query:PortalQuestion){
 if(unitIds.length!==1)return response('Selecione uma unidade para consultar os limites do seu contrato de energia.','contract','Limites por unidade','Planejamento preparado do Portal',[]);
 const unitId=unitIds[0],current=saved.currentPlanning?.find((row:any)=>row.unitId===unitId);
 const snapshots=(saved.rows??[]).filter((r:any)=>r.unitId===unitId).sort((a:any,b:any)=>b.asOfMonth.localeCompare(a.asOfMonth)||b.version-a.version);
 const byMonth=new Map<string,any>();
 for(const record of [current?.forecast,...snapshots])for(const row of record?.contractExposure?.rows??[]){
  if(inPeriod(row.month,query.period)&&!byMonth.has(row.month))byMonth.set(row.month,{month:row.month,status:row.status,baseMwh:row.baseMwh,minimumMwh:row.minimumMwh,maximumMwh:row.maximumMwh});
 }
 const limits=[...byMonth.values()].filter(row=>read(row.minimumMwh)!==null&&read(row.maximumMwh)!==null).sort((a,b)=>a.month.localeCompare(b.month));
 const requested=monthsIn(query.period),missing=requested.filter(month=>!limits.some(row=>row.month===month));
 const percentages=(row:any)=>{
  const base=read(row.baseMwh);
  return base&&base>0n?' ('+number(decimal(read(row.minimumMwh)!*100000000n/base))+'% a '+number(decimal(read(row.maximumMwh)!*100000000n/base))+'% do volume-base)':'';
 };
 const noCoverage=[...byMonth.values()].filter(row=>row.status==='NO_REGULAR_COVERAGE'||row.status==='SPOT_PURCHASE').map(row=>row.month).sort();
 const coverageNote=noCoverage.length?' Cobertura regular sem comprovação em '+noCoverage.map(monthLabel).join(', ')+'.':'';
 const answer=limits.length?'Limites contratuais publicados: '+limits.map(r=>monthLabel(r.month)+', de '+number(r.minimumMwh)+' a '+number(r.maximumMwh)+' MWh'+percentages(r)).join(' · ')+'.':'O Portal ainda não tem limites contratuais confirmados para esse recorte.';
 return response(answer+(limits.length&&missing.length?' Limites disponíveis em '+limits.length+' de '+requested.length+' meses.':'')+coverageNote,'contract','Limites contratuais por competência','Cobertura contratual publicada no Portal',[...byMonth.values()]);
}

export function savingsSummary(financial:any,waste:ReturnType<typeof wasteSummary>,contract:ReturnType<typeof contractSummary>|null){
 const totals=financial.totals,savings=read(totals?.savingsAfterFees);
 if(savings===null)return null;
 const coverage=financial.months?.filter((m:any)=>m.totals!=null).length??null;
 const percentage=read(totals.savingsPercent);
 const partial=financial.selectionCoverage?.months?.some((m:any)=>m.coveredUnits<m.expectedUnits&&m.coveredUnits>0);
 const steps=[];
 if(waste?.evidence[0].value.includes('"total":'))steps.push('Peça ao consultor para avaliar as cobranças de reativo ou ultrapassagem na composição publicada.');
 if(contract&&contract.evidence[0].value.includes('"NO_REGULAR_COVERAGE"'))steps.push('Confira com o consultor os meses com cobertura regular sem comprovação antes de planejar compras.');
 if(!steps.length)steps.push('Compare os meses de menor economia e confira os maiores componentes da fatura com o consultor.');
 const answer=(savings>=0n?'A economia após honorários foi de '+brl(decimal(savings))+(percentage===null?'':' ('+number(decimal(percentage))+'%)'):'O custo ACL após honorários superou a referência ACR em '+brl(decimal(-savings)))+(coverage?' nos '+coverage+' meses publicados.':'.')+(partial?' Alguns fechamentos cobrem apenas parte das unidades selecionadas.':'')+' '+steps.join(' ');
 const result=response(answer,'savings','Resultado financeiro publicado','Fechamentos da seleção autorizada',{savingsAfterFees:totals.savingsAfterFees,coverage});
 return {...result,evidence:[...result.evidence,...(waste?.evidence??[]),...(contract?.evidence??[])]};
}

