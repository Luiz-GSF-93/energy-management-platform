import {decimal,monthIndex,quantity} from '../energy-forecast/consumption-forecast';
import {questionMonths,questionRegulation,questionText} from '../ocr/bot-energy-question';
import {economicReference,publishedDecimal,type PublishedBreakeven} from '../contracts/services/published-breakeven';
import {planningEvidence} from './consumption-planning-evidence';

type Period={from:string;to:string};
type Metric='variation'|'average'|'forecast'|'pld-average'|'pld-forecast'|'waste'|'savings'|'contract'|'consumption'|'demand'|'definition'|'cost-kwh'|'cost-tonne'|'breakeven';
export type PortalQuestion={metric:Metric;period:Period;outside:boolean;chargeKind?:'REACTIVE_EXCESS'|'DEMAND_EXCESS'; months?:string[]; tonnes?:number; definition?:{demand:boolean;reactive:boolean}};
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
 const definition={demand:/ultrapassagem/.test(q),reactive:/reativ/.test(q)};
 let metric:Metric;
 if(/\bpld\b/.test(q)&&/previs|projec|estim/.test(q))metric='pld-forecast';
 else if(/\bpld\b/.test(q)&&/medi[oa]/.test(q))metric='pld-average';
 else if((definition.demand||definition.reactive)&&/\b(o que (e|significa)|qual (o )?significado|defina)\b/.test(q))metric='definition';
 else if(/\bbreak[\s-]?even\b|ponto de equilibrio/.test(q))metric='breakeven';
 else if(/\b(?:energia|eletricidade)\b/.test(q)&&/por ton(?:elada)?s?\b|\/t\b/.test(q)&&/preco|custo|valor/.test(q))metric='cost-tonne';
 else if(/\bkwh\b/.test(q)&&/preco|custo|valor/.test(q)&&!/fornecedor|contratad|tarifa|liquid|sem tributo|so energia/.test(q))metric='cost-kwh';
 else if(/flexibilidade|limites? contratu|contrato.*minim|contrato.*maxim/.test(q))metric='contract';
 else if(/desperdici|reativ|ultrapassagem/.test(q)&&/registr|medi[oa]|total|valor|cobr|fatur|houve|teve|consumo/.test(q)&&!/por que|porque|como/.test(q))metric='waste';
 else if(/economi/.test(q)&&/sugest|recomend|oportunidad|como melhorar|como .*economiz/.test(q))metric='savings';
 else if(/previs\w*.*consum|consum.*(?:previst|previs|projec)|projec\w*.*consum/.test(q)&&!/por que|porque|como/.test(q))metric='forecast';
 else if(/medi[oa].*consum|consum.*medi[oa]/.test(q)&&!/por dia|diari/.test(q))metric='average';
 else if(/variac|diferenc|compar/.test(q)&&!/economi|custo|financeir|reativ|demanda|ano anterior|pld|simula|previs/.test(q))metric='variation';
 else if(/consum/.test(q)&&/\bponta\b/.test(q)&&!/variac|compar|contrat|tarifa|reativ|preco|custo/.test(q))metric='consumption';
 else if(/demanda/.test(q)&&/registr|medi[ad]|aferid|verific/.test(q)&&!/contrat|fatur|ultrapassagem|reativ|custo|variac|compar/.test(q))metric='demand';
 else return null;
 const years=[...new Set([...q.matchAll(/\b(20\d{2})\b/g)].map(m=>m[1]))];
 const explicit=questionMonths(q),named=[...q.matchAll(new RegExp('\\b('+names.join('|')+')\\b','g'))].map(m=>names.indexOf(m[1])+1);
 const year=years.length===1?years[0]:selected.from.slice(0,4)===selected.to.slice(0,4)?selected.from.slice(0,4):null;
 const months=[...new Set([...explicit,...(year&&years.length<2?named.map(m=>year+'-'+String(m).padStart(2,'0')):[])])].sort();
 if((named.length>0&&!months.length)||metric==='variation'&&months.length!==2)return null;
 const period=months.length?{from:months[0],to:months.at(-1)!}:selected;
 const outside=metric!=='definition'&&(
  months.some(m=>!inPeriod(m,selected)&&(metric!=='forecast'||m.slice(0,4)!==selected.to.slice(0,4)))||
  years.some(y=>y<selected.from.slice(0,4)||y>selected.to.slice(0,4))
 );
 const chargeKind=/reativ/.test(q)&&!/ultrapassagem/.test(q)?'REACTIVE_EXCESS':/ultrapassagem/.test(q)&&!/reativ/.test(q)?'DEMAND_EXCESS':undefined;
 const production=q.match(/\b(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,3}))?\s*(?:toneladas?|tons?|t)\b/);
 const tonnes=production?Number(production[1].replace(/\./g,'')+(production[2]?'.'+production[2]:'')):undefined;
 return {metric,period,outside,chargeKind,months:months.length===2&&!/\bate\b|\bentre\b/.test(q)?months:undefined,tonnes,definition};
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
 const forecasts=rows.filter(r=>(!query.months||query.months.includes(r.month))&&read(r.referenceKwh)!==null&&r.referenceMethod==='FORECAST_ENGINE'&&read(r.realizedKwh)===null);
 return forecastSummary(forecasts.map(r=>({month:r.month,predictedKwh:r.referenceKwh!})),query);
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
 const coverage=' Há fechamentos consultados em '+covered.size+' de '+monthsIn(query.period).length+' meses do recorte.'+(query.chargeKind==='REACTIVE_EXCESS'?' A rubrica informa o valor faturado; a quantidade de energia reativa requer uma medição publicada.':'');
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


export function forecastSummary(future:{month:string;predictedKwh:string}[],query:PortalQuestion){
 const rows=future.filter(r=>inPeriod(r.month,query.period)&&(!query.months||query.months.includes(r.month))&&read(r.predictedKwh)!==null);
 if(!rows.length)return null;
 const missing=(query.months??monthsIn(query.period)).filter(m=>!rows.some(row=>row.month===m));
 return response('A previsão de consumo é de '+rows.map(r=>number(r.predictedKwh)+' kWh em '+monthLabel(r.month)).join(' e ')+'.'+
  (missing.length?' A previsão está disponível para os meses indicados.':''),'forecast','Previsão por competência','Motor de cálculo publicado no Portal',rows);
}

export function definitionSummary(query:PortalQuestion){
 const {demand,reactive}=query.definition!;
 const explanations=[
  demand?'Demanda de ultrapassagem é a cobrança que pode ocorrer quando a potência medida (kW) supera a demanda contratada além da tolerância aplicável.':'',
  reactive?'Energia reativa está associada ao funcionamento de equipamentos como motores e transformadores. Quando fica acima dos limites aplicáveis, a fatura pode trazer uma cobrança de reativo excedente.':'',
 ].filter(Boolean);
 return response(explanations.join(' '),'definitions','Conceitos de demanda e reativo','Glossário EnergyOS',{demand,reactive});
}

type UsageMonth={month:string;expectedUnits:number;available:Record<string,number|null>;coverage:Record<string,number>};
export function usageSummary(months:UsageMonth[],query:PortalQuestion){
 const consumption=query.metric==='consumption';
 const fields=consumption?[['peak','na ponta'],['offPeak','fora de ponta']]:[
  ['demand','demanda única'],['demandPeak','na ponta'],['demandOffPeak','fora de ponta'],
 ];
 const unit=consumption?'kWh':'kW';
 const data=months.filter(m=>inPeriod(m.month,query.period)&&(!query.months||query.months.includes(m.month))).map(m=>({
  month:m.month,
  values:fields.flatMap(([key,label])=>{
   const value=m.available[key],count=m.coverage[key];
   if(typeof value!=='number'||!Number.isFinite(value)||!count)return [];
   return [{label,value,count,expected:m.expectedUnits}];
  }),
 }));
 if(!data.some(m=>m.values.length))return null;
 const lines=data.map(({month,values})=>{
  const quantities=values.map(({label,value,count,expected})=>number(String(value),3)+' '+unit+' '+label+
   (count<expected?' ('+count+' de '+expected+' unidades)':''));
  return 'Em '+monthLabel(month)+(quantities.length?', '+(consumption?'o consumo foi de ':'a demanda medida foi de ')+quantities.join(' e ')+'.':', faltam medições publicadas.');
 });
 return response(lines.join(' ')+(data.some(row=>row.values.some(v=>v.expected>1))&&!consumption?' Valores de várias unidades são somas mensais.':''),
  'usage',consumption?'Consumo por posto horário':'Demanda medida','Medições das versões publicadas',data);
}

export function economicSummary(units:Pick<PublishedBreakeven,'unitName'|'months'>[],query:PortalQuestion,expectedUnits:number){
 const requested=query.months??monthsIn(query.period);
 if(query.metric==='breakeven'){
  if(expectedUnits!==1)return response('Selecione uma unidade para consultar o ponto de equilíbrio da compra de energia.','breakeven','Ponto de equilíbrio por unidade','Fechamentos publicados',[]);
  const unit=units[0];
  const rows=unit?.months.filter(m=>requested.includes(m.month))??[];
  const value=economicReference(rows);
  if(value.status==='NO_BASIS')return null;
  let explanation:string;
  if(value.status==='INCONSISTENT')explanation='Os dados do fechamento precisam de conferência antes de calcular o ponto de equilíbrio.';
  else if(value.status==='REVIEW_BASIS')explanation='Os custos históricos ficaram desfavoráveis e há estimativas ou lacunas na base. Peça à equipe de gestão para conferir os encargos CCEE e os demais custos do período antes de usar a referência na compra.';
  else if(value.status==='NO_POSITIVE_LIMIT')explanation='Os demais custos da unidade já igualam ou superam o mercado regulado, mesmo antes da compra da energia. Nesse cenário, não há preço positivo de equilíbrio.';
  else explanation='O preço de equilíbrio de '+unit.unitName+' é '+brl(value.referenceBrlMwh!)+'/MWh, com '+value.comparableMonths+
   ' de '+requested.length+' meses do recorte. Esse é o preço de referência para igualar o custo do mercado regulado, mantendo os demais custos históricos.'+
   (value.status==='ACL_ABOVE_ACR'?' O custo publicado do mercado livre ficou acima do regulado no período.':'');
  if(value.costReductionToZeroBrl&&value.status!=='INCONSISTENT')explanation+=' Na base disponível, os demais custos ficaram '+brl(value.costReductionToZeroBrl)+' acima do custo regulado.';
  const proof={status:value.status,months:rows.map(({month,publicationId})=>({month,publicationId})),referenceBrlMwh:['AVAILABLE','ACL_ABOVE_ACR'].includes(value.status)?value.referenceBrlMwh:null};
  return response(explanation,'breakeven','Ponto de equilíbrio da compra de energia','Fechamentos publicados da unidade',proof);
 }
 if(query.metric==='cost-tonne'&&(!query.tonnes||!Number.isFinite(query.tonnes)||query.tonnes>1e9)){
  return response('Informe sua produção mensal em toneladas para eu calcular o custo de energia por tonelada.','cost-tonne','Produção informada','Produção declarada na conversa',[]);
 }
 const covered=requested.flatMap(month=>{
  const rows=units.flatMap(unit=>unit.months.filter(row=>row.month===month));
  if(rows.length!==expectedUnits||rows.some(row=>query.metric==='cost-kwh'&&!(Number(row.kwh)>0)))return [];
  if(rows.some(row=>publishedDecimal(row.aclAfterFees,2)===null))return [];
  return [{month,rows}];
 });
 if(!covered.length)return null;
 const total=covered.flatMap(row=>row.rows).reduce((sum,row)=>sum+publishedDecimal(row.aclAfterFees,2)!,0n);
 const kwh=covered.flatMap(row=>row.rows).reduce((sum,row)=>sum+(publishedDecimal(row.kwh,6)??0n),0n);
 const coverage=' Usei '+covered.length+' de '+requested.length+' meses do recorte, com custo do mercado livre incluindo honorários.';
 if(query.metric==='cost-tonne'){
  const tons=query.tonnes!*covered.length;
  return response('Com '+number(String(query.tonnes),3)+' toneladas por mês, o custo foi de '+brl(String(Number(total)/100/tons))+' por tonelada.'+coverage,
   'cost-tonne','Custo de energia por tonelada','Custos publicados e produção declarada na conversa',{tonnesPerMonth:query.tonnes,months:covered.map(m=>m.month)});
 }
 const rate=Number(total)*10000/Number(kwh);
 return response('O custo médio foi de R$ '+number(String(rate),4)+' por kWh.'+coverage,
  'cost-kwh','Custo médio ponderado por kWh','Custos e consumo da mesma publicação',{rate,months:covered.map(m=>m.month)});
}
