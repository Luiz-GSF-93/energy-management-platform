import type {AiEvidence} from '../ocr/azure-backoffice-ai.connector';
import {questionMonths,questionText} from '../ocr/bot-energy-question';

type Period={from:string;to:string};
const monthPattern=/^20\d{2}-(0[1-9]|1[0-2])$/;

export function planningEvidence(view:any,period:Period):AiEvidence|null{
 if(view?.state!=='AVAILABLE'||!Array.isArray(view.years))return null;
 const rows=view.years.flatMap((year:any)=>Array.isArray(year.rows)?year.rows:[])
  .filter((r:any)=>monthPattern.test(r.month)&&r.month>=period.from&&r.month<=period.to)
  .slice(0,12).map((r:any)=>({
   month:r.month,previousKwh:r.previousKwh,previousOrigin:r.previousOrigin,realizedKwh:r.publishedKwh,
   realizedOrigin:r.origin,referenceKwh:r.simulatedKwh,referenceMethod:r.simulatedBy,
   differenceKwh:r.difference?.kwh??null,differencePercent:r.difference?.percent??null,
   versusReferenceKwh:r.versusSimulation?.kwh??null,versusReferencePercent:r.versusSimulation?.percent??null,
   currentDailyKwh:r.currentDailyKwh,previousDailyKwh:r.previousDailyKwh,dailyDifferencePercent:r.dailyDifference?.percent??null,
  }));
 if(!rows.some((r:any)=>[r.previousKwh,r.realizedKwh,r.referenceKwh].some(v=>v!=null)))return null;
 return {id:'client-consumption-planning',label:'Consumo, histórico da fatura, projeção e diferença percentual por mês',
  value:JSON.stringify({cutoff:view.cutoff,rows,notice:'Referência anterior: mesma competência do ano anterior. A diferença percentual histórica usa essa base; quando faltar ou for zero, o percentual fica indisponível. A diferença frente à simulação é outra comparação. Uma projeção não é consumo apurado. Valores nulos não são zero.'}),
  source:'Visão preparada do motor de consumo da unidade autorizada · '+view.sourceFingerprint};
}

export function allowsPreviousYearComparison(question:string,period:Period){
 const q=questionText(question),years=[...q.matchAll(/\b(20\d{2})\b/g)].map(m=>Number(m[1]));
 if(!/consum|energia|kwh|variac|diferenca|anterior/.test(q)||!/compara|diferenca|variac|anterior|\bvs\b/.test(q))return false;
 const start=Number(period.from.slice(0,4)),end=Number(period.to.slice(0,4));
 return years.every(year=>year>=start-1&&year<=end)&&questionMonths(question).every(month=>{
  if(month>=period.from&&month<=period.to)return true;
  const corresponding=String(Number(month.slice(0,4))+1)+month.slice(4);
  return corresponding>=period.from&&corresponding<=period.to;
 });
}


type DirectMetric='realized'|'forecast'|'variation';
type DirectConsumption={month:string;metric:DirectMetric};
const monthNames='janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ');
const namedMonth=monthNames.map(questionText);
const monthPhrase=new RegExp(' (?:em|para|de|no mes de) ('+namedMonth.join('|')+')(?: (?:de )?(20[0-9]{2}))?$');
const numericMonth=/ (?:em|para|de|no mes de) (20[0-9]{2}-(?:0[1-9]|1[0-2])|(?:0?[1-9]|1[0-2])\/20[0-9]{2})$/;
const metrics:Record<DirectMetric,RegExp>={
 realized:/^(?:(?:qual (?:(?:foi|e) )?(?:o|meu) )?consumo(?: de energia| apurado| realizado| publicado)?|quanto (?:eu )?consumi|quanto (?:a unidade )?consumiu)$/,
 forecast:/^(?:(?:qual (?:(?:foi|e) )?a )?previsao(?: de consumo)?|(?:qual (?:(?:foi|e) )?(?:o|meu) )?consumo previsto|quanto (?:eu )?vou consumir)$/,
 variation:/^(?:(?:qual (?:(?:foi|e) )?a )?(?:diferenca|variacao)(?: percentual)? (?:de|no) consumo)(?: (?:em relacao ao|comparad[ao] com o) ano anterior)?$/,
};

/** Recognize one metric and one month. Follow-up questions use the conversation. */
export function directConsumption(question:string,period:Period):DirectConsumption|null{
 const q=questionText(question).trim().replace(/[?!.]+$/,'').replace(/\s+/g,' ');
 const date=q.match(monthPhrase)??q.match(numericMonth);
 const subject=date?q.slice(0,date.index):q;
 const metric=(Object.keys(metrics) as DirectMetric[]).find(key=>metrics[key].test(subject));
 if(!metric)return null;
 const [explicit]=questionMonths(q);
 const named=date?namedMonth.indexOf(date[1]):-1;
 let month=explicit??null;
 if(named>=0&&period.from.slice(0,4)===period.to.slice(0,4))month??=period.from.slice(0,4)+'-'+String(named+1).padStart(2,'0');
 if(!date&&period.from===period.to)month=period.from;
 return month&&month>=period.from&&month<=period.to?{month,metric}:null;
}

const displayNumber=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3});
const amount=(input:unknown,suffix:string)=>{
 if(typeof input!=='string'||!/^[-+]?\d+(?:\.\d+)?$/.test(input)||!Number.isFinite(Number(input)))return null;
 return displayNumber.format(Number(input))+suffix;
};

export function directConsumptionAnswer(view:any,query:DirectConsumption){
 const evidence=planningEvidence(view,{from:query.month,to:query.month});
 if(!evidence)return null;
 const {rows:[row]}=JSON.parse(evidence.value);
 const period=monthNames[Number(query.month.slice(5))-1]+' de '+query.month.slice(0,4);
 const realized=amount(row.realizedKwh,' kWh'),reference=amount(row.referenceKwh,' kWh');
 let answer:string;
 switch(query.metric){
  case 'realized':
   answer=realized?'Em '+period+', o consumo apurado foi de '+realized+'.':'O consumo apurado de '+period+' aguarda medição ou fechamento publicado.';
   break;
  case 'forecast':
   answer=reference?'A '+(row.referenceMethod==='FORECAST_ENGINE'?'previsão':'simulação')+' de consumo para '+period+' é de '+reference+'.':'A referência de consumo para '+period+' ainda está indisponível.';
   break;
  case 'variation': {
   const percent=amount(row.differencePercent,'%'),difference=amount(row.differenceKwh,' kWh');
   const previous=amount(row.previousKwh,' kWh');
   const missing=!realized?'o consumo apurado':!previous?'o histórico do mesmo mês do ano anterior':'uma base histórica acima de zero';
   answer=percent&&difference?'Em '+period+', a variação foi de '+percent+' ('+difference+') em relação ao mesmo mês do ano anterior.':'A variação percentual de '+period+' depende de '+missing+'.';
   break;
  }
 }
 return {state:'READY' as const,answer,evidence:[evidence]};
}
