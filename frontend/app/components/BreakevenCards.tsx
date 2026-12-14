import {Card} from './ui';

export type UnitBreakeven={
 customerId:string;
 unitId:string;
 unitName:string;
 referenceBrlMwh:string|null;
 comparableMonths:number;
 months:{month:string}[];
};

export const breakevenMoney=(value:number|string)=>new Intl.NumberFormat('pt-BR',{
 style:'currency',currency:'BRL',
}).format(Number(value));

export default function BreakevenCards({units,showUnavailable=false}:{units?:UnitBreakeven[];showUnavailable?:boolean}){
 if(!units?.length&&!showUnavailable)return null;
 return <section aria-label="Ponto de equilíbrio da compra de energia">
  <h3>Breakeven por unidade</h3>
  <p>Preço histórico de referência para igualar o custo do mercado regulado, mantendo os demais custos do mercado livre. Valores em R$/MWh do consumo publicado.</p>
  {!units?.length?<p>Sem base publicada para calcular o breakeven das unidades neste período.</p>:<div className="published-financial__totals">
   {units.map(unit=><Card key={JSON.stringify([unit.customerId,unit.unitId])} title={unit.unitName}>
    <strong>{unit.referenceBrlMwh===null?'Base de cálculo indisponível':breakevenMoney(unit.referenceBrlMwh)+'/MWh'}</strong>
    {unit.referenceBrlMwh!==null&&Number(unit.referenceBrlMwh)<=0?<p>Os demais custos históricos já alcançam ou superam o custo regulado.</p>:null}
    <p>{unit.comparableMonths} de {unit.months.length} competências publicadas com base de cálculo.</p>
   </Card>)}
  </div>}
 </section>;
}
