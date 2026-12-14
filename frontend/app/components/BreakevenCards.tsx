import {Card} from './ui';

type Status='AVAILABLE'|'ACL_ABOVE_ACR'|'REVIEW_BASIS'|'NO_POSITIVE_LIMIT'|'INCONSISTENT'|'NO_BASIS';
type Issue='AMBIGUOUS_SOURCE'|'UNMATCHED_PUBLICATION'|'INVALID_CONSUMPTION'|'INVALID_SUPPLIER_COST';

export type UnitBreakeven={
 customerId:string;
 unitId:string;
 unitName:string;
 referenceBrlMwh:string|null;
 comparableMonths:number;
 months:{month:string;version?:number}[];
 status?:Status;
 estimatedMonths?:string[];
 missingMonths?:string[];
 negativeMonths?:string[];
 issues?:{month:string;code:Issue}[];
 costReductionToZeroBrl?:string|null;
 aclAcrDifferenceBrl?:string|null;
 acrBrl?:string|null;
 aclBrl?:string|null;
 otherAclBrl?:string|null;
 acrBrlMwh?:string|null;
 otherAclBrlMwh?:string|null;
};

const messages:Record<Status,{label:string;explanation:string;next:string}>={
 AVAILABLE:{
  label:'Referência disponível',
  explanation:'Com os custos publicados, esse é o preço de energia que igualaria o custo do mercado regulado no período.',
  next:'Use o valor como referência para comparar propostas de energia com condições equivalentes.',
 },
 ACL_ABOVE_ACR:{
  label:'Custo acima do mercado regulado',
  explanation:'O custo publicado do mercado livre ficou acima do mercado regulado. Ainda existe um preço positivo de energia que igualaria os dois custos no cenário histórico.',
  next:'Peça à equipe de gestão para avaliar o preço da energia, os custos da distribuidora e os demais encargos antes de renovar.',
 },
 REVIEW_BASIS:{
  label:'Custos em conferência',
  explanation:'O resultado histórico ficou desfavorável e parte dos dados foi estimada ou está incompleta. A referência de compra depende da conferência desses custos.',
  next:'A equipe de gestão pode conferir os encargos da CCEE e os demais custos publicados por mês.',
 },
 NO_POSITIVE_LIMIT:{
  label:'Sem preço positivo de equilíbrio',
  explanation:'Os demais custos do mercado livre já igualam ou superam o custo do mercado regulado, mesmo antes da compra de energia.',
  next:'A equipe de gestão pode avaliar como reduzir esses custos antes de usar o indicador em uma negociação.',
 },
 INCONSISTENT:{
  label:'Dados inconsistentes',
  explanation:'Alguns valores ou medições do fechamento precisam ser conferidos juntos. A referência de compra fica indisponível até a revisão.',
  next:'A equipe de gestão pode identificar o mês e corrigir a divergência na publicação.',
 },
 NO_BASIS:{
  label:'Base de cálculo indisponível',
  explanation:'Faltam custos e medições publicados para a mesma unidade e o mesmo mês.',
  next:'A equipe de gestão pode conferir os fechamentos e as medições do período.',
 },
};

const issueLabel:Record<Issue,string>={
 AMBIGUOUS_SOURCE:'Há mais de uma fonte para a mesma unidade e competência.',
 UNMATCHED_PUBLICATION:'A versão ou os valores do componente não coincidem com a publicação financeira.',
 INVALID_CONSUMPTION:'Há medição negativa ou mais de um valor publicado para o mesmo campo.',
 INVALID_SUPPLIER_COST:'O valor publicado do fornecedor tem formato inválido ou está registrado como custo negativo.',
};

export const breakevenMoney=(value:number|string)=>new Intl.NumberFormat('pt-BR',{
 style:'currency',currency:'BRL',
}).format(Number(value));

function statusOf(unit:UnitBreakeven):Status{
 return unit.status??(unit.referenceBrlMwh===null?'NO_BASIS':Number(unit.referenceBrlMwh)<=0?'REVIEW_BASIS':'AVAILABLE');
}

export function comparableBreakeven(unit:UnitBreakeven|undefined):string|null{
 if(!unit||!unit.referenceBrlMwh||Number(unit.referenceBrlMwh)<=0)return null;
 const status=statusOf(unit);
 return status==='AVAILABLE'||status==='ACL_ABOVE_ACR'?unit.referenceBrlMwh:null;
}

function ReviewDetail({unit,status}:{unit:UnitBreakeven;status:Status}){
 const revisions=(months:string[])=>months.map(month=>{
  const version=unit.months.find(row=>row.month===month)?.version;
  return version?month+' (v'+version+')':month;
 }).join(', ');
 return <>
  <h4>Memória e revisão do cálculo</h4>
  <p>O motor divide o saldo entre o custo ACR e o ACL sem a energia do fornecedor pelos MWh medidos nas mesmas competências. O ACL preserva os honorários do fechamento.</p>
  {unit.acrBrl!=null&&unit.aclBrl!=null&&unit.otherAclBrl!=null?<dl>
   <dt>ACR no recorte comparável</dt><dd>{breakevenMoney(unit.acrBrl)}</dd>
   <dt>ACL com honorários</dt><dd>{breakevenMoney(unit.aclBrl)}</dd>
   <dt>ACL sem a energia do fornecedor</dt><dd>{breakevenMoney(unit.otherAclBrl)}</dd>
  </dl>:null}
  {unit.referenceBrlMwh!==null?<p>Resultado na memória de cálculo {breakevenMoney(unit.referenceBrlMwh)}/MWh.</p>:null}
  {unit.negativeMonths?.length?<p>Competências em que os demais custos atingiram déficit frente ao ACR {revisions(unit.negativeMonths)}.</p>:null}
  {unit.estimatedMonths?.length?<p>Competências com estimativa ou sem confirmação da base {revisions(unit.estimatedMonths)}.</p>:null}
  {unit.missingMonths?.length?<p>Competências publicadas sem base comparável {revisions(unit.missingMonths)}.</p>:null}
  {unit.issues?.length?<ul>{unit.issues.map(({month,code},index)=><li key={month+code+index}>{revisions([month])} — {issueLabel[code]}</li>)}</ul>:null}
  {status==='REVIEW_BASIS'||status==='INCONSISTENT'?<p>Confira, por unidade e competência, a memória do ACR na biblioteca tarifária, a fatura da distribuidora (TUSD e demanda), a nota do fornecedor, o DRI da CCEE, os tributos e o rateio de honorários. Verifique duplicidades, créditos e a alocação entre unidades antes de revisar o fechamento.</p>:null}
  {status==='NO_POSITIVE_LIMIT'||status==='ACL_ABOVE_ACR'?<p>Priorize as competências com maior déficit. Avalie demanda contratada e medida, encargos CCEE, tributos, honorários e o preço de compra na mesma base fiscal antes de analisar a renovação.</p>:null}
 </>;
}

export default function BreakevenCards({units,showUnavailable=false,audience='client'}:{
 units?:UnitBreakeven[];
 showUnavailable?:boolean;
 audience?:'client'|'backoffice';
}){
 if(!units?.length&&!showUnavailable)return null;
 return <section aria-label="Ponto de equilíbrio da compra de energia">
  <h3>Breakeven por unidade</h3>
  {!units?.length?<p>Sem base publicada para calcular o breakeven das unidades neste período.</p>:<div className="published-financial__totals">
   {units.map(unit=>{
    const status=statusOf(unit),message=messages[status],price=comparableBreakeven(unit);
    return <Card key={JSON.stringify([unit.customerId,unit.unitId])} title={unit.unitName}>
     <strong>{price!==null?breakevenMoney(price)+'/MWh':message.label}</strong>
     {status==='ACL_ABOVE_ACR'?<p>{message.label}.</p>:null}
     <p>{unit.comparableMonths} de {unit.months.length} competências publicadas com base de cálculo.</p>
     <details>
      <summary><span aria-hidden="true">! </span>Entenda<span className="sr-only"> o breakeven de {unit.unitName}</span></summary>
      <p>Breakeven é o preço da energia que faz o custo do mercado livre se igualar ao do mercado regulado, mantendo os demais custos do período. Ele ajuda a comparar propostas de compra e renovação na mesma base.</p>
      <p>{message.explanation}</p>
      {unit.aclAcrDifferenceBrl!=null&&Number(unit.aclAcrDifferenceBrl)>0?<p>No recorte comparável, o custo publicado do mercado livre foi {breakevenMoney(unit.aclAcrDifferenceBrl)} maior.</p>:null}
      {unit.costReductionToZeroBrl!=null&&status!=='INCONSISTENT'?<p>Pela base disponível, os demais custos excederam o mercado regulado em {breakevenMoney(unit.costReductionToZeroBrl)}.</p>:null}
      <p>{message.next}</p>
      {audience==='backoffice'?<ReviewDetail unit={unit} status={status}/>:null}
     </details>
    </Card>;
   })}
  </div>}
 </section>;
}
