'use client';
import styles from './report-workspace.module.css';
export type ContractExposure={formulaVersion:string;calculatedAt:string;disclosure:string;rows:{month:string;status:string;predictedMwh:string;baseMwh:string|null;minimumMwh:string|null;maximumMwh:string|null;marginMwh:string|null;excessMwh:string|null;excessPercent:string|null;guidance:string}[]};
export type ContractingScenario={state:string;formulaVersion:string;notice:string;historyFrom?:string;historyTo?:string;historyMonths?:number;qualifications?:string[];rows:{month:string;status:string;predictedMwh:string;baseMwh:string;minimumMwh:string;maximumMwh:string;marginMwh:string;excessMwh:string;excessPercent:string|null;minimumPercent:string;maximumPercent:string}[]};
function HistoricalScenario({scenario:s}:{scenario:ContractingScenario}){return <section aria-label="Assessoria de contratação histórica"><h3>EVA · assessoria de contratação</h3><p>{s.notice}</p>{s.state==='AVAILABLE'?<><p>Histórico: {s.historyFrom} a {s.historyTo} · {s.historyMonths} meses reais com dias documentados.</p><div style={{overflowX:'auto'}}><table className={styles.table}><caption>Consumo projetado e faixa histórica estimada · MWh</caption><thead><tr><th>Competência</th><th>Previsto</th><th>Base histórica</th><th>Mínimo histórico</th><th>Máximo histórico</th><th>Margem</th><th>Excedente previsto</th></tr></thead><tbody>{s.rows.map(r=><tr key={r.month}><td>{r.month}</td><td>{value(r.predictedMwh)}</td><td>{value(r.baseMwh)}</td><td>{value(r.minimumMwh)}<small style={{display:'block'}}>{Number(r.minimumPercent).toLocaleString('pt-BR',{maximumFractionDigits:2})}% da base</small></td><td>{value(r.maximumMwh)}<small style={{display:'block'}}>{Number(r.maximumPercent).toLocaleString('pt-BR',{maximumFractionDigits:2})}% da base</small></td><td>{value(r.marginMwh)}</td><td>{value(r.excessMwh)}{r.excessPercent!==null?<small style={{display:'block'}}>{Number(r.excessPercent).toLocaleString('pt-BR',{maximumFractionDigits:2})}% do máximo</small>:null}</td></tr>)}</tbody></table></div><details><summary>Fórmulas e fontes do cenário de negociação</summary><p>Até 12 meses reais anteriores. Consumo diário = kWh ÷ 1.000 ÷ dias faturados. Base = média diária ponderada por recência × dias do mês futuro; pesos de 1 para o mês mais antigo até N para o mais recente.</p><p>Mínimo e máximo = menor e maior consumo diário observado × dias do mês futuro. Margem = máximo − previsto; valor negativo indica previsão acima da faixa. Excedente previsto = máximo(0, previsto − máximo). A faixa serve para negociar a contratação futura e não substitui os limites de um contrato vigente.</p><ul>{s.qualifications?.map(q=><li key={q}>{q}</li>)}</ul><p>Fórmula {s.formulaVersion}</p></details></>:null}</section>;}
const labels:Record<string,string>={PROJECTED_EXCESS:'Risco de excedente',AT_LIMIT:'Sem margem',WITHIN_LIMIT:'Dentro dos limites',BELOW_MINIMUM:'Abaixo do mínimo',SPOT_PURCHASE:'Compra avulsa',NO_REGULAR_COVERAGE:'Cobertura regular não comprovada',SOURCE_PENDING:'Conferir fontes'};
const value=(v:string|null)=>v===null?'Indisponível':new Intl.NumberFormat('pt-BR',{maximumFractionDigits:6}).format(Number(v));
const documentedCoverage = new Set(['PROJECTED_EXCESS','AT_LIMIT','WITHIN_LIMIT','BELOW_MINIMUM']);

export default function ContractExposurePanel({exposure,scenario}:{exposure?:ContractExposure|null;scenario?:ContractingScenario|null}){
 if(!exposure?.rows.length){
  if(scenario)return <HistoricalScenario scenario={scenario}/>;
  return null;
 }
 const estimates=new Map(scenario?.state==='AVAILABLE'?scenario.rows.map(r=>[r.month,r]):[]);
 const rows=exposure.rows.map(row=>{
  const confirmed=documentedCoverage.has(row.status);
  const candidate=estimates.get(row.month);
  const estimate=!confirmed&&candidate&&Number(candidate.predictedMwh)===Number(row.predictedMwh)?candidate:null;
  return {row,confirmed,estimate,values:estimate??row};
 });
 const hasEstimates=rows.some(r=>r.estimate);
 return <details open={hasEstimates||!scenario}><summary>Cobertura e limites contratuais</summary>
  <section aria-label="Exposição aos limites contratuais">
   <h3>EVA · cobertura e limites contratuais</h3>
   {hasEstimates?<p>As linhas marcadas como <strong>Faixa histórica estimada</strong> usam medições da própria unidade. A margem e o excedente dessas linhas são comparados ao máximo histórico projetado.</p>:null}
   <div style={{overflowX:'auto'}}><table className={styles.table}>
    <caption>Consumo previsto, limites confirmados e referência histórica · MWh</caption>
    <thead><tr><th>Competência</th><th>Situação e fonte</th><th>Previsto</th><th>Base</th><th>Mínimo</th><th>Máximo</th><th>Margem</th><th>Excedente previsto</th></tr></thead>
    <tbody>{rows.map(({row,confirmed,estimate,values})=><tr key={row.month}>
     <td>{row.month}</td><td><strong>{labels[row.status]??'Conferir fontes'}</strong><small style={{display:'block'}}>{confirmed?'Contrato confirmado':estimate?'Faixa histórica estimada':'Histórico ou fonte contratual insuficiente'}</small></td>
     <td>{value(row.predictedMwh)}</td><td>{value(values.baseMwh)}</td><td>{value(values.minimumMwh)}</td><td>{value(values.maximumMwh)}</td><td>{value(values.marginMwh)}</td>
     <td>{value(values.excessMwh)}{values.excessPercent!==null?' · '+value(values.excessPercent)+'% sobre o máximo':''}</td>
    </tr>)}</tbody>
   </table></div>
   <details><summary>Orientações da EVA por competência</summary>
    {rows.map(({row})=><p key={row.month}><strong>{row.month} · </strong>{row.guidance}</p>)}
    <p>{exposure.disclosure}</p>
    <p>Fórmula de cobertura {exposure.formulaVersion} · Calculado em {new Date(exposure.calculatedAt).toLocaleString('pt-BR')}</p>
   </details>
   {scenario?<details><summary>Histórico e metodologia da faixa estimada</summary><HistoricalScenario scenario={scenario}/></details>:null}
  </section>
 </details>;
}
