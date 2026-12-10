'use client';
import styles from './PortalClientWorkspace.module.css';

export const quantityLabels = {
  peakKwh:'Consumo ponta (kWh)',offPeakKwh:'Consumo fora ponta (kWh)',
  measuredKw:'Demanda registrada (kW)',contractedKw:'Demanda contratada (kW)',
  usedKw:'Demanda faturável utilizada (kW)',unusedKw:'Demanda faturável não utilizada (kW)',
  measuredPeakKw:'Demanda registrada ponta (kW)',contractedPeakKw:'Demanda contratada ponta (kW)',
  usedPeakKw:'Demanda faturável utilizada ponta (kW)',unusedPeakKw:'Demanda faturável não utilizada ponta (kW)',
  measuredOffPeakKw:'Demanda registrada fora ponta (kW)',contractedOffPeakKw:'Demanda contratada fora ponta (kW)',
  usedOffPeakKw:'Demanda faturável utilizada fora ponta (kW)',unusedOffPeakKw:'Demanda faturável não utilizada fora ponta (kW)',
};
export const costLabels = {
  tusd:'TUSD paga',aclEnergy:'Nota fiscal de energia ACL (TE)',ccee:'Custo CCEE',
  icms:'ICMS pago',pis:'PIS pago',cofins:'COFINS pago',fees:'Honorários',
  waste:'Desperdícios registrados',acrTaxes:'Tributos do cenário ACR',
};
export type HistoryValues = Partial<Record<keyof typeof quantityLabels|keyof typeof costLabels,string>> & {
  aclTaxesIncluded:boolean;wasteIncluded:boolean;billedDays?:string;
};
export type ManualHistoryRow = {
  id:string; unit_id:string; month:string; version:number; state:'REVIEW'|'RETURNED'|'PUBLISHED';
  input:HistoryValues; justification:string; source_reference?:string; review_note?:string; reviewed_at?:string;
  result:{
    acr:string|null;aclBeforeFees:string;aclAfterFees:string;savings:string|null;savingsPercent:string|null;
    utilization:string|null;utilizationPeak:string|null;utilizationOffPeak:string|null;waste:string|null;
    issues?:string[];tariff?:{id:string;version:number;source:string}|null;
    lines?:{label:string;component:string;band:string;quantity:string;unit:string;rate:string;amount:string}[];
  };
};
const numeric = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:6});
const brl = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const amount = (v:string|null|undefined) => v==null?'Indisponível':brl.format(Number(v));
const value = (v:string|null|undefined,suffix='') => v==null?'Indisponível':numeric.format(Number(v))+suffix;

export default function ManualHistoryResult({row,unitName,internal=false}:{row:ManualHistoryRow;unitName:string;internal?:boolean}) {
  const result = row.result;
  return <article className={styles.panel}>
    <h3>{row.month} · {unitName} · versão {row.version}</h3>
    <p>{internal?'Fechamento histórico realizado manualmente, sem uso do módulo EVA.':row.justification}</p>
    <div className={styles.metricCards}>
      <div className={styles.card}><h4>ACR estimado</h4><strong>{amount(result.acr)}</strong></div>
      <div className={styles.card}><h4>ACL com honorários</h4><strong>{amount(result.aclAfterFees)}</strong></div>
      <div className={styles.card}><h4>Economia estimada</h4><strong>{amount(result.savings)}</strong><p>{value(result.savingsPercent,'%')}</p></div>
      <div className={styles.card}><h4>Desperdícios registrados</h4><strong>{amount(result.waste)}</strong></div>
    </div>
    {result.acr===null?<p>O custo ACL informado está disponível. A estimativa de economia depende de uma base ACR comparável.</p>:null}
    <details><summary>Consumo, demanda e composição dos custos</summary>
      <dl className={styles.unitDetails}>
        {row.input.billedDays?<div><dt>Dias faturados</dt><dd>{row.input.billedDays}</dd></div>:null}
        {Object.entries(quantityLabels).filter(([key])=>row.input[key as keyof HistoryValues]!==undefined).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{value(row.input[key as keyof typeof quantityLabels])}</dd></div>)}
        <div><dt>Utilização do contrato</dt><dd>{value(result.utilization,'%')}</dd></div>
        {result.utilizationPeak!==null?<div><dt>Utilização ponta</dt><dd>{value(result.utilizationPeak,'%')}</dd></div>:null}
        {result.utilizationOffPeak!==null?<div><dt>Utilização fora ponta</dt><dd>{value(result.utilizationOffPeak,'%')}</dd></div>:null}
        {Object.entries(costLabels).filter(([key])=>row.input[key as keyof HistoryValues]!==undefined).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{amount(row.input[key as keyof typeof costLabels])}</dd></div>)}
        <div><dt>ACL antes de honorários</dt><dd>{amount(result.aclBeforeFees)}</dd></div>
      </dl>
      <p>{row.input.aclTaxesIncluded?'Tributos já incluídos na TUSD e na nota ACL.':'Tributos acrescentados ao custo ACL.'} {row.input.wasteIncluded?'Desperdícios informados já compõem os custos registrados.':'Desperdícios informados acrescentados ao custo ACL.'}</p>
    </details>
    {internal?<details><summary>Fonte e memória para conferência</summary>
      <p>Fonte do lançamento · {row.source_reference}</p><p>{row.justification}</p>
      {result.tariff?<p>Tabela ACR v{result.tariff.version} · {result.tariff.source}</p>:null}
      {result.lines?.length?<ul>{result.lines.map(line=><li key={line.component+line.band}>{line.label} · {line.band} · {value(line.quantity)} × {value(line.rate)} · {amount(line.amount)}</li>)}</ul>:null}
      {result.issues?.length?<ul>{result.issues.map(issue=><li key={issue}>{issue}</li>)}</ul>:null}
      {row.review_note?<p>Parecer · {row.review_note}</p>:null}
    </details>:null}
  </article>;
}
