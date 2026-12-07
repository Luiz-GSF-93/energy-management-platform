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
