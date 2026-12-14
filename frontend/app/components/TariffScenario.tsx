'use client';

import {FormEvent,useState} from 'react';
import {Alert,Button,Card,Input} from '@/app/components/ui';
import {apiRequest} from '@/app/lib/api/client';

export type ModuleCatalog={
 name:string; enabled:boolean; available:boolean; historyAvailable:boolean;
 configuration?:{enabled:boolean;starts_on:string;ends_on:string|null;license_reference:string;revision:number}|null;
};
export type ScenarioUnit={id:string;name:string;offer?:string;first?:string;last?:string};
type Totals={volume:number;acr:number;otherAcl:number;tariff:number|null;economic:number;target:number;quotedEconomic:number|null;
 quotedTarget:number|null;acl:number|null;savings:number|null;savingsPercent:number|null;competitiveness:number|null};
type Line={unitId:string;month:string;profile:'SEASONAL'|'AVERAGE'|'MANUAL'|null;estimated:boolean;totals:Totals|null;
 sources:{month:string;publicationId:string;version?:number;tariffMethod?:string;tariffVersion?:string}[]};
type Result={methodology:string;organizationId:string;customerId:string;referencePeriod:{from:string;to:string};goalPercent:number;total:Totals|null;
 tax:{mode:string;rate:number;source:string}|null;
 months:{scope:string;totals:Totals|null}[];years:{scope:string;totals:Totals|null}[];rows:Line[];
 ranking:{id:string;name:string;savings:number;savingsPercent:number|null;competitiveness:number|null;meetsTarget:boolean}[]};
export type ComparisonOffer={id:string;name:string;prices:Record<string,string>};
type UnitInput={volume:string;monthly:Record<string,string>;acr:string;otherAcl:string;tariffAcr:string;tariffOtherAcl:string;source:string;price:string};
const monthsIndex=(value:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value)?Number(value.slice(0,4))*12+Number(value.slice(5))-1:NaN;
const monthsText=(value:number)=>Math.floor(value/12)+'-'+String(value%12+1).padStart(2,'0');
const iso=(d:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(d);
const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const numeral=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
const money=(value:number|null|undefined)=>value==null?'Indisponível':currency.format(value);
const rate=(value:number|null|undefined)=>value==null?'Indisponível':value<=0?'Sem preço positivo':money(value)+'/MWh';
const percentage=(value:number|null|undefined)=>value==null?'Indisponível':numeral.format(value)+'%';
const empty:UnitInput={volume:'',monthly:{},acr:'',otherAcl:'',tariffAcr:'',tariffOtherAcl:'',source:'',price:''};
const scenarioNames=['Conservador','Provável','Otimista'];
const labels={SEASONAL:'Mesmo mês do histórico',AVERAGE:'Média dos fechamentos disponíveis',MANUAL:'Base informada no cenário'};
const metricTitles=['Tarifário','Econômico ACR × ACL','Preço-alvo','ACL projetado','Economia projetada','MCO'];

function Report({result,name,units}:{result:Result;name:string;units:ScenarioUnit[]}){
 const [expanded,setExpanded]=useState(false);
 const total=result.total;
 const metrics=(t:Totals)=>[rate(t.tariff),rate(t.economic),rate(t.target),money(t.acl),money(t.savings)+' · '+percentage(t.savingsPercent),percentage(t.competitiveness)];
 function download(){
  const values=(t:Totals|null)=>t?[t.volume,t.acr,t.otherAcl,t.tariff,t.economic,t.target,t.acl,t.savings,t.savingsPercent,t.competitiveness]:[];
  const csv=(value:unknown)=>'"'+String(value??'').replace(/^[\s]*[=+@-]/,"'$&").replace(/"/g,'""')+'"';
  const rows=[['Recorte','Volume MWh','ACR R$','ACL sem energia R$','Tarifário R$/MWh','Econômico R$/MWh','Preço-alvo R$/MWh','ACL estimado R$','Economia R$','Economia %','MCO %'],
   ...result.months.map(({scope,totals})=>[scope,...values(totals)]),
   ...result.years.map(({scope,totals})=>[scope,...values(totals)]),
  ];
  const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.map(csv).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download='energyos-inteligencia-tarifaria.csv';link.click();URL.revokeObjectURL(url);
 }
 return <section aria-label={'Resultado '+name}>
  <h3>Estudo de viabilidade · {name}</h3>
  <p>Meta {percentage(result.goalPercent)} · metodologia {result.methodology} · histórico consultado de {result.referencePeriod.from} a {result.referencePeriod.to}.</p>
  {!total?<Alert>Faltam bases econômicas em uma ou mais unidades ou competências. Confira as fontes por unidade antes de usar o consolidado.</Alert>:<>
   <dl className="tariff-intelligence-metrics">
    <div><dt>Volume a contratar</dt><dd>{numeral.format(total.volume)} MWh</dd></div><div><dt>Custo ACR equivalente</dt><dd>{money(total.acr)}</dd></div><div><dt>ACL sem energia</dt><dd>{money(total.otherAcl)}</dd></div>
    {metrics(total).map((value,i)=><div key={metricTitles[i]}><dt>{metricTitles[i]}</dt><dd>{value}</dd></div>)}
   </dl>
   {result.tax&&result.tax.mode!=='INCLUDED'?<p>Teto no preço da oferta antes dos tributos {rate(total.quotedTarget)}.</p>:null}
   {total.savingsPercent!==null?<p role="status">{total.savingsPercent<0?'O ACL projetado supera o custo do ACR.':total.savingsPercent<result.goalPercent?'A oferta fica abaixo da meta de economia.':'A oferta atinge a meta de economia simulada.'}</p>:null}
  </>}
  <p>A MCO mede a distância entre o preço da oferta com tributos e o equilíbrio da energia. A economia percentual usa o custo total do ACR.</p>
  <div className="tariff-intelligence-table"><table><thead><tr><th>Período</th>{metricTitles.map(title=><th key={title}>{title}</th>)}</tr></thead><tbody>
   {result.months.map(({scope,totals})=><tr key={scope}><th scope="row">{scope}</th>{totals?metrics(totals).map((value,i)=><td key={i}>{value}</td>):<td colSpan={metricTitles.length}>Base incompleta</td>}</tr>)}
   {result.years.map(({scope,totals})=><tr key={scope}><th scope="row">{scope} · período simulado</th>{totals?metrics(totals).map((value,i)=><td key={i}>{value}</td>):<td colSpan={metricTitles.length}>Base incompleta</td>}</tr>)}
  </tbody></table></div>
  {result.ranking.length?<><h4>Ofertas com condições equivalentes</h4><ol>{result.ranking.map(offer=><li key={offer.id}>{offer.name} · economia {money(offer.savings)} ({percentage(offer.savingsPercent)}) · MCO {percentage(offer.competitiveness)} · {offer.meetsTarget?'Atinge a meta':'Abaixo da meta'}</li>)}</ol></>:null}
  <Button variant="secondary" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>Fontes e resultados por unidade</Button>{' '}
  <Button variant="secondary" onClick={download}>Exportar CSV</Button>
  {expanded?<ul>{result.rows.map(row=><li key={row.unitId+row.month}>{row.month} · {units.find(unit=>unit.id===row.unitId)?.name??row.unitId} · {row.profile?labels[row.profile]:'Base indisponível'}{row.estimated?' · estimado':''} · {row.totals?rate(row.totals.economic):'Sem cálculo'}
   {row.sources.length?<ul>{row.sources.map(s=><li key={s.publicationId}>{s.month} · publicação {s.publicationId} · versão {s.version??'indisponível'}{s.tariffVersion?' · referência tarifária '+s.tariffVersion:''}{s.tariffMethod?' · '+s.tariffMethod:''}</li>)}</ul>:null}
  </li>)}</ul>:null}
 </section>;
}

export default function TariffScenario({organizationId,customerId,units,initialFrom,initialTo,historyAvailable,alternatives=[]}:{
 organizationId:string;customerId:string;units:ScenarioUnit[];initialFrom?:string;initialTo?:string;historyAvailable:boolean;alternatives?:ComparisonOffer[];
}){
 const current=iso(new Date()).slice(0,7);
 const [from,setFrom]=useState(initialFrom??current),[to,setTo]=useState(initialTo??initialFrom??current);
 const [selected,setSelected]=useState(units.slice(0,1).map(u=>u.id)),[scenarios,setScenarios]=useState<Record<string,Record<string,UnitInput>>>({});
 const [name,setName]=useState('Provável'),[goal,setGoal]=useState('15'),[basisMode,setBasisMode]=useState(historyAvailable?'HISTORY':'MANUAL');
 const [taxMode,setTaxMode]=useState(''),[taxRate,setTaxRate]=useState(''),[taxSource,setTaxSource]=useState('');
 const [compare,setCompare]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[results,setResults]=useState<Record<string,Result>>({});
 const input=scenarios[name]??{};
 const first=monthsIndex(from),last=monthsIndex(to);
 const targetMonths=Number.isInteger(first)&&Number.isInteger(last)&&last>=first&&last-first<12?Array.from({length:last-first+1},(_,i)=>monthsText(first+i)):[];
 const result=results[name];
 function update(id:string,field:keyof UnitInput,value:string|Record<string,string>){
  setScenarios(prior=>({...prior,[name]:{...prior[name],[id]:{...empty,...prior[name]?.[id],[field]:value}}}));
 }
 function toggle(id:string){
  setSelected(prior=>prior.includes(id)?prior.filter(value=>value!==id):[...prior,id]);
 }
 async function simulate(event:FormEvent){
  event.preventDefault();if(busy)return;
  setBusy(true);setError('');
  try{
   if(!targetMonths.length||!selected.length)throw Error('Selecione unidades e um intervalo de até 12 meses.');
   const rows=units.filter(u=>selected.includes(u.id)).flatMap(u=>{
    const state=input[u.id]??empty;
    return targetMonths.filter(m=>(!u.first||m>=u.first)&&(!u.last||m<=u.last)).map(month=>({
     unitId:u.id,month,volumeMwh:state.monthly[month]||state.volume,offerPrice:taxMode?(state.price||u.offer||''):'',
     ...(basisMode==='MANUAL'?{basis:{acr:state.acr,otherAcl:state.otherAcl,source:state.source,
      tariffAcr:state.tariffAcr||undefined,tariffOtherAcl:state.tariffOtherAcl||undefined}}:{}),
    }));
   });
   if(!rows.length||selected.some(id=>!rows.some(row=>row.unitId===id)))throw Error('A vigência precisa incluir cada unidade escolhida.');
   const comparable=compare&&taxMode&&rows.every(row=>!input[row.unitId]?.price)
    ?alternatives.filter(a=>rows.every(row=>a.prices[row.unitId]!=null)).map(a=>({
     id:a.id,name:a.name,prices:Object.fromEntries(rows.map(row=>[row.unitId+'|'+row.month,a.prices[row.unitId]])),
    })):undefined;
   const pending=await apiRequest<Result>('/api/v1/breakeven/scenarios',{method:'POST',body:{
    customerId,savingsGoal:goal,rows,tax:taxMode?{mode:taxMode,rate:taxMode==='INCLUDED'?'0':taxRate,source:taxSource}:null,
    ...(comparable?.length?{alternatives:comparable}:{}),
   }});
   if(pending.organizationId!==organizationId||pending.customerId!==customerId||
      pending.rows.some(row=>!rows.some(expected=>expected.unitId===row.unitId&&expected.month===row.month)))throw Error('O retorno ficou fora do escopo do cliente.');
   setResults(prior=>({...prior,[name]:pending}));
  }catch(e){setError(e instanceof Error?e.message:'Não foi possível calcular a simulação.');}finally{setBusy(false);}
 }
 return <section className="tariff-intelligence">
  <style>{'.tariff-intelligence-fields,.tariff-intelligence-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px}.tariff-intelligence-metrics dd{margin:4px 0;font-weight:650}.tariff-intelligence-table{overflow:auto;margin-block:12px}.tariff-intelligence-table table{width:100%;border-collapse:collapse}.tariff-intelligence-table :is(th,td){text-align:left;padding:9px;border-bottom:1px solid #71809677}.tariff-intelligence fieldset{margin-block:12px}.tariff-intelligence label{display:block}.tariff-intelligence details{margin-block:9px}'}</style>
  <form onSubmit={simulate}>
   {error?<Alert variant="error">{error}</Alert>:null}
   <div className="tariff-intelligence-fields">
    <label>Cenário<select className="ds-input" value={name} disabled={busy} onChange={e=>setName(e.target.value)}>{scenarioNames.map(n=><option key={n}>{n}</option>)}</select></label>
    <Input label="De" type="month" required value={from} onChange={e=>setFrom(e.target.value)} disabled={busy}/>
    <Input label="Até" type="month" required value={to} onChange={e=>setTo(e.target.value)} disabled={busy}/>
    <Input label="Meta de economia (%)" type="number" min="0" max="100" step="0.01" required value={goal} onChange={e=>setGoal(e.target.value)} disabled={busy}/>
    <label>Base de custos<select className="ds-input" value={basisMode} disabled={busy} onChange={e=>setBasisMode(e.target.value)}>
     {historyAvailable?<option value="HISTORY">Fechamentos publicados</option>:null}<option value="MANUAL">Premissas documentadas</option>
    </select></label>
   </div>
   {basisMode==='HISTORY'?<p>O cenário reutiliza custos e tarifas dos fechamentos anteriores, respeitando as versões publicadas. Usa o mesmo mês do histórico quando disponível. A média dos meses disponíveis é identificada separadamente.</p>:<p>Use custos mensais da mesma unidade e da mesma base tributária. Inclua cada encargo uma vez e informe a referência tarifária ou a memória aprovada.</p>}
   <fieldset disabled={busy}><legend>Unidades desta contratação</legend>{units.map(u=><label key={u.id}>
    <input type="checkbox" checked={selected.includes(u.id)} onChange={()=>toggle(u.id)}/> {u.name}
   </label>)}</fieldset>
   {units.filter(u=>selected.includes(u.id)).map(u=>{
    const data=input[u.id]??empty;
    return <fieldset key={u.id} disabled={busy}><legend>{u.name}</legend>
     <div className="tariff-intelligence-fields">
      <Input label="Volume base do mês (MWh)" type="number" min="0.000001" step="0.000001" value={data.volume} onChange={e=>update(u.id,'volume',e.target.value)}/>
      <Input label="Preço de energia da oferta (R$/MWh)" placeholder={u.offer||'Opcional'} type="number" min="0" step="0.000001" value={data.price} onChange={e=>update(u.id,'price',e.target.value)}/>
      {basisMode==='MANUAL'?<>
       <Input label="ACR total mensal (R$)" type="number" min="0.01" step="0.01" required value={data.acr} onChange={e=>update(u.id,'acr',e.target.value)}/>
       <Input label="ACL sem energia mensal (R$)" type="number" min="0" step="0.01" required value={data.otherAcl} onChange={e=>update(u.id,'otherAcl',e.target.value)}/>
       <Input label="ACR tarifário mensal (R$)" type="number" min="0.01" step="0.01" value={data.tariffAcr} onChange={e=>update(u.id,'tariffAcr',e.target.value)}/>
       <Input label="ACL tarifário sem energia mensal (R$)" type="number" min="0" step="0.01" value={data.tariffOtherAcl} onChange={e=>update(u.id,'tariffOtherAcl',e.target.value)}/>
       <Input label="Fonte e versão das premissas" minLength={10} maxLength={500} required value={data.source} onChange={e=>update(u.id,'source',e.target.value)}/>
      </>:null}
     </div>
     {targetMonths.length?<details><summary>Volumes sazonais por mês</summary><div className="tariff-intelligence-fields">{targetMonths.filter(m=>(!u.first||m>=u.first)&&(!u.last||m<=u.last)).map(m=><Input key={m} label={m+' (MWh)'} type="number" min="0.000001" step="0.000001" placeholder={data.volume||'Volume do mês'} value={data.monthly[m]??''} onChange={e=>update(u.id,'monthly',{...data.monthly,[m]:e.target.value})}/>)}</div></details>:null}
    </fieldset>;
   })}
   <fieldset disabled={busy}><legend>Base tributária da oferta</legend><div className="tariff-intelligence-fields">
    <label>Tratamento do preço<select value={taxMode} className="ds-input" onChange={e=>setTaxMode(e.target.value)}>
     <option value="">Calcular apenas o equilíbrio e o preço-alvo</option><option value="INCLUDED">Oferta com tributos incluídos</option><option value="ADD_ON">Tributo calculado por fora</option><option value="GROSS_UP">Tributo calculado por dentro</option>
    </select></label>
    {taxMode&&taxMode!=='INCLUDED'?<Input label="Alíquota efetiva (%)" required type="number" step="0.01" min="0" max="99.99" value={taxRate} onChange={e=>setTaxRate(e.target.value)}/>:null}
    {taxMode?<Input label="Referência tributária da oferta" required minLength={3} maxLength={500} value={taxSource} onChange={e=>setTaxSource(e.target.value)}/>:null}
   </div>{alternatives.length>1&&taxMode?<label><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/> As ofertas comparáveis usam a mesma base fiscal, perdas e condições comerciais</label>:null}</fieldset>
   <Button type="submit" disabled={busy||!selected.length}>{busy?'Calculando…':'Calcular cenário'}</Button>
  </form>
  {result?<Report result={result} name={name} units={units}/>:null}
  {Object.keys(results).length>1?<Card title="Comparação de cenários"><ul>{Object.entries(results).map(([scenario,item])=><li key={scenario}>{scenario} · {rate(item.total?.economic)} · preço-alvo {rate(item.total?.target)} · economia {money(item.total?.savings)}</li>)}</ul></Card>:null}
 </section>;
}
