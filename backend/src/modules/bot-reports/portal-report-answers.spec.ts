import {consumptionSummary,contractSummary,pldSummary,portalQuestion,savingsSummary,wasteSummary} from './portal-report-answers';

const year={from:'2026-01',to:'2026-12'};
const examples=[
 'qual a variação entre os meses setembro e outubro de 2026?',
 'qual a previsão de consumo nos meses restantes do ano dezembro?',
 'qual foi minha média de consumo nos meses janeiro a outubro de 2026?',
 'Qual preço médio do PLD no ano de 2026?',
 'Qual desperdício registrado no ano de 2026? Qual valor médio de desperdício?',
 'Qual sugestão de economia para unidade?',
 'Qual previsão de PLD para dezembro de 2026?',
 'Qual a flexibilidade de meu contrato no ano de 2026 minima e máxima?',
];
const query=(index:number)=>portalQuestion(examples[index],year)!;
const view={state:'AVAILABLE',sourceFingerprint:'prepared',years:[{rows:[
 {month:'2026-01',publishedKwh:'70'},
 {month:'2026-09',publishedKwh:'100'},
 {month:'2026-10',publishedKwh:'130',simulatedKwh:'110',simulatedBy:'WEIGHTED_HISTORY'},
 {month:'2026-12',publishedKwh:null,simulatedKwh:'123',simulatedBy:'FORECAST_ENGINE'},
]}]};
const priceRows=[{month:'2026-01',pld:'100.00'},{month:'2026-02',pld:'150.00'},{month:'2026-12',pld:null}];
const details=[
 {month:'2026-01',indicators:[{kind:'REACTIVE_EXCESS',amount:'10.00'},{kind:'DEMAND_EXCESS',amount:'20.00'}]},
 {month:'2026-02',indicators:[{kind:'REACTIVE_EXCESS',amount:'40.00'}]},
 {month:'2026-03',indicators:[]},
];
describe('Reported customer questions grounded in Portal sources',()=>{
 it.each([
  [0,'variation','2026-09','2026-10'],[1,'forecast','2026-12','2026-12'],[2,'average','2026-01','2026-10'],[3,'pld-average','2026-01','2026-12'],
  [4,'waste','2026-01','2026-12'],[5,'savings','2026-01','2026-12'],[6,'pld-forecast','2026-12','2026-12'],[7,'contract','2026-01','2026-12'],
 ])('understands example %i as %s', (i,metric,from,to)=>{
  expect(query(Number(i))).toMatchObject({metric,period:{from,to},outside:false});
 });
 it('compares the two named months using the first as denominator',()=>{
  expect(consumptionSummary(view,query(0))?.answer).toContain('30 kWh (30%)');
 });
 it('keeps retrospective simulation and published forecast apart',()=>{
  expect(consumptionSummary(view,query(1))?.answer).toContain('123 kWh em dezembro de 2026');
  expect(consumptionSummary(view,{...query(1),period:{from:'2026-10',to:'2026-10'}})).toBeNull();
 });
 it('averages actual monthly consumption and reports holes',()=>{
  const answer=consumptionSummary(view,query(2))?.answer;
  expect(answer).toContain('100 kWh, com 3 de 10 meses');
  expect(answer).toContain('fevereiro de 2026');
 });
 it('averages only available monthly PLD and does not turn observed PLD into a projection',()=>{
  expect(pldSummary(priceRows,query(3))?.answer).toMatch(/125,00.*2 de 12 meses/);
  expect(pldSummary(priceRows,query(6))?.answer).toContain('ainda não tem uma projeção');
 });
 it('sums explicit charges and uses months with identified charges for the mean',()=>{
  const answer=wasteSummary(details,query(4))?.answer;
  expect(answer).toMatch(/70,00.*35,00.*2 meses com cobrança.*3 de 12 meses/);
  expect(wasteSummary(details,{...query(4),chargeKind:'REACTIVE_EXCESS'})?.answer).toMatch(/50,00.*25,00/);
 });
 it('suggests an action based on published economy and scoped charges',()=>{
  const financial={totals:{savingsAfterFees:'200.00',savingsPercent:'20.00'},months:[{totals:{}},{totals:null}]};
  expect(savingsSummary(financial,wasteSummary(details,query(4)),null)?.answer).toMatch(/200,00.*20%.*avaliar as cobranças/);
 });
 it('uses confirmed public contractual bounds and ignores other units and unavailable months',()=>{
  const saved={currentPlanning:[
   {unitId:'mine',forecast:{contractExposure:{rows:[
    {month:'2026-12',baseMwh:'100',minimumMwh:'90',maximumMwh:'115',status:'WITHIN_LIMIT'},
    {month:'2026-11',minimumMwh:null,maximumMwh:null,status:'NO_REGULAR_COVERAGE'},
   ]}}},
   {unitId:'other',forecast:{contractExposure:{rows:[{month:'2026-12',minimumMwh:'300',maximumMwh:'400'}]}}},
  ]};
  const answer=contractSummary(saved,['mine'],query(7)).answer;
  expect(answer).toMatch(/90 a 115 MWh.*90% a 115%.*1 de 12 meses/);
  expect(answer).not.toContain('400');
 });
 it('keeps out-of-range, payment and regulatory questions on their appropriate paths',()=>{
  expect(portalQuestion(examples[0],{from:'2026-01',to:'2026-06'})?.outside).toBe(true);
  expect(portalQuestion('Quanto paguei pelo reativo em 2026?',year)).toBeNull();
  expect(portalQuestion('Qual regra de reativo excedente?',year)).toBeNull();
 });
});

