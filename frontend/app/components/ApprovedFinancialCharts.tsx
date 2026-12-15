'use client';

import {BarChart3} from 'lucide-react';
import {useId, useState} from 'react';
import styles from './ApprovedFinancialCharts.module.css';

export type FinancialChartMonth = {
  month: string;
  acr: string | null;
  acl: string | null;
  savings: string | null;
  cumulative: string | null;
  widths: {acr: string | null; acl: string | null; savings: string | null; cumulative: string | null};
};

const series = {
  acr: {label:'ACR · Regulado', color:'var(--energyos-acr, #b29af4)'},
  acl: {label:'ACL com honorários', color:'var(--energyos-acl, #58d6dd)'},
  savings: {label:'Economia mensal', color:'var(--energyos-acl, #58d6dd)'},
  cumulative: {label:'Economia acumulada', color:'var(--energyos-success, #64debc)'},
  acrRate: {label:'TE ACR', color:'var(--energyos-acr, #b29af4)'},
  aclRate: {label:'TE ACL', color:'var(--energyos-acl, #58d6dd)'},
  pld: {label:'PLD', color:'var(--energyos-warning, #fbbf24)'},
  demandContracted:{label:'Contratada',color:'var(--energyos-acr, #A78BFA)'},
  demandTolerance:{label:'Tolerância +5%',color:'var(--energyos-acr, #A78BFA)'},
  demandMeasured:{label:'Registrada',color:'var(--energyos-cyan, #22D3EE)'},
  demandBilled:{label:'Faturada · ACL',color:'var(--energyos-primary, #2563EB)'},
  consumption:{label:'Consumo validado',color:'var(--energyos-cyan, #22D3EE)'},
};
type Key = keyof typeof series;
type ChartMonth = {month:string; note?:string} & Partial<Record<Key,string|null>>;
const currency = (value: string | null | undefined) => {
  if (value == null) return 'Não disponível';
  const [units, decimals = ''] = value.split('.');
  return 'R$ ' + units.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + decimals.padEnd(2, '0');
};
const monthsShort=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const coordinate = (value: string | null | undefined) => value != null && Number.isFinite(Number(value)) ? Number(value) : null;

function linePath(values: (number | null)[], x: (i: number) => number, y: (v: number) => number, isolatedWidth=0) {
  return values.map((v,i)=>{
    if(v===null)return '';
    const previous=values[i-1]!=null;
    if(isolatedWidth&&!previous&&values[i+1]==null){
      return 'M'+(x(i)-isolatedWidth/2)+','+y(v)+'L'+(x(i)+isolatedWidth/2)+','+y(v);
    }
    return (previous?'L':'M')+x(i)+','+y(v);
  }).join(' ');
}

export function PublishedSavingsTrend({values}: {values:(string|null)[]}) {
  const points = values.map(coordinate);
  const available = points.filter((v): v is number => v !== null);
  if (available.length < 2) return null;
  const low = Math.min(...available), range = Math.max(...available) - low || 1;
  const x = (i:number) => 5 + 190 * i / (points.length - 1);
  const y = (n:number) => 51 - 44 * (n - low) / range;
  return <svg className={styles.sparkline} viewBox="0 0 200 56" preserveAspectRatio="none" role="img" aria-label="Evolução da economia acumulada">
    <path d={linePath(points,x,y)} fill="none" stroke={series.cumulative.color} strokeWidth="2.5"/>
    {points.map((v,i)=>v===null?null:<circle key={i} cx={x(i)} cy={y(v)} r="2.8" fill={series.cumulative.color}/>)}
  </svg>;
}

function PeriodChart({title,description,months,keys,lines=[],hiddenPanel=false,compact=false,unit="R$", referenceMonth, print=false}:{
  title:string; description:string; months:ChartMonth[]; keys:Key[]; lines?:Key[]; hiddenPanel?:boolean; compact?:boolean; unit?:string; referenceMonth?:string; print?:boolean;
}) {
  const id = useId();
  const [hidden,setHidden] = useState<Key[]>([]);
  const [selected,setSelected] = useState<string|null>(null);
  const [hovered,setHovered] = useState<string|null>(null);
  const visible = keys.filter(key => !hidden.includes(key));
  const values = months.flatMap(month => visible.map(key=>coordinate(month[key]))).filter(v=>v!==null);
  const hasData = months.some(month => keys.some(key => coordinate(month[key]) !== null));
  const low = Math.min(0,...values);
  const high = Math.max(0,...values);
  const span = high - low || 1;
  const width = print?680:Math.max(360, months.length * (compact?38:49) + 78), height = print?253:compact?188:228;
  const left = print?84:60, right = width - 8, top = 14, bottom = height - (print?25:20);
  const step = (right - left) / Math.max(1,months.length);
  const x = (i:number) => left + step * (i + .5);
  const y = (n:number) => bottom - (n - low) * (bottom - top) / span;
  const zero = y(0);
  const bars = keys.filter(key=>!lines.includes(key));
  const barWidth = Math.min(24, step / (bars.length + 1));
  const active = months.find(month=>month.month===(hovered??selected));
  const ticks = values.length ? Array.from(new Set([low,low+span/4,low+span/2,low+3*span/4,high,0])).filter(n=>n>=low&&n<=high) : [];
  const formatted = (value:string|null|undefined) => {
    if(unit==='R$')return currency(value);
    if(unit==='R$/MWh')return value==null?currency(value):currency(value)+'/MWh';
    if(value==null)return 'Indisponível';
    return Number(value).toLocaleString('pt-BR',{maximumFractionDigits:6})+' '+unit;
  };
  const compactNumber = new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1});
  return <figure data-print-chart={print||undefined} data-invoice-trend={referenceMonth!==undefined?true:undefined} data-tariff-chart={unit==='R$/MWh'?true:undefined} className={compact?`${styles.chart} ${styles.compact}`:styles.chart} aria-labelledby={id} hidden={hiddenPanel}>
    <figcaption id={id}>{compact?<BarChart3 size={19} aria-hidden="true"/>:null}{title}</figcaption>
    <p>{description}</p>
    {hasData ? <>
      <div className={styles.legend} role={print?undefined:"group"} aria-label={print?"Legenda":"Séries visíveis"}>
        {keys.map(key=>print?<span key={key}><i aria-hidden="true" style={{background:series[key].color}}/>{series[key].label}</span>:<button key={key} type="button" aria-pressed={!hidden.includes(key)}
          onClick={()=>setHidden(current=>current.includes(key)?current.filter(item=>item!==key):[...current,key])}>
          <i aria-hidden="true" style={{background:series[key].color}}/>{series[key].label}
        </button>)}
        <small>{unit}</small>
      </div>
      <div className={styles.scroll}>
        <div className={styles.plotFrame} style={{minWidth:compact||print?undefined:width}}>
          <svg className={styles.plot} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={compact?"none":undefined} role="img" aria-label={print?title:title+". Valores disponíveis nos botões por competência."}>
            {ticks.map(tick=><g key={tick}><line x1={left} x2={right} y1={y(tick)} y2={y(tick)} className={tick===0?styles.zero:styles.gridline}/>
              <text x={left-8} y={y(tick)+4} textAnchor="end">{compactNumber.format(tick)}</text></g>)}
            {months.map((month,i)=><g key={month.month}>
              {print?<text x={x(i)} y={height-6} textAnchor="middle">{month.month.slice(5)+'/'+month.month.slice(2,4)}</text>:null}
              {month===active||month.month===referenceMonth?<rect className={styles.active} x={left+step*i} width={step} y={top} height={bottom-top} rx="4"/>:null}
              {bars.map((key,j)=>{
                const value=coordinate(month[key]);
                if (!visible.includes(key)||value===null) return null;
                const h=Math.abs(y(value)-zero);
                return <rect key={key} x={x(i)+(j-bars.length/2)*barWidth+1} y={Math.min(y(value),zero)-(h===0?1:0)}
                  width={barWidth-2} height={Math.max(h,1)} rx="2" data-series={key} data-negative={value<0} fill={value<0?'var(--energyos-danger, #f099a9)':series[key].color}/>;
              })}
            </g>)}
            {lines.filter(line=>visible.includes(line)).map(line=><g key={line} data-line={line}>
              <path d={linePath(months.map(month=>coordinate(month[line])),x,y,line==='demandContracted'||line==='demandTolerance'?step*.8:0)} fill="none" stroke={series[line].color} strokeWidth="2.5"
                strokeDasharray={line==='demandTolerance'?'2 5':undefined} strokeLinecap={line==='demandTolerance'?'round':undefined}/>
              {months.map((month,i)=>{
                const value=coordinate(month[line]);
                return value===null||line==='demandTolerance'?null:<circle key={month.month} cx={x(i)} cy={y(value)} r={month===active?5:3} fill={series[line].color}/>;
              })}
            </g>)}
            {print?null:months.map((month,i)=><rect key={month.month} x={left+step*i} y={top} width={step} height={bottom-top}
              fill="transparent" onPointerEnter={()=>setHovered(month.month)} onPointerLeave={()=>setHovered(null)}
              onClick={()=>setSelected(month.month)}/>)}
          </svg>
          {compact&&hovered&&active&&visible.length?<div className={styles.hoverTooltip} aria-hidden="true"
            style={{left:`${Math.min(77,Math.max(26,x(months.indexOf(active))/width*100))}%`}}>
            <strong>{active.month}</strong>{visible.map(key=><span key={key}>{series[key].label}: <b>{formatted(active[key])}</b></span>)}
          </div>:null}
          {!print?<div className={styles.months} role="group" aria-label="Consultar competência" style={{marginInlineStart:`${left/width*100}%`,marginInlineEnd:`${(width-right)/width*100}%`}}>
            {months.map(month=><button type="button" key={month.month} aria-label={'Valores de '+month.month}
              aria-current={month.month===referenceMonth?'date':undefined} aria-pressed={selected===month.month} onClick={()=>setSelected(month.month)}
              onFocus={()=>setSelected(month.month)}>{compact&&months.length<=12?monthsShort[Number(month.month.slice(5))-1]:month.month.slice(5)+'/'+month.month.slice(2,4)}</button>)}
          </div>:null}
        </div>
      </div>
      {!print?<div className={styles.tooltip} aria-live="polite">
        {!visible.length?'Selecione uma série para visualizar.':active?<><strong>{active.month}</strong>{visible.map(key=><span key={key}>{series[key].label}: <b>{formatted(active[key])}</b></span>)}{active.note?<span>{active.note}</span>:null}</>:'Passe o cursor ou selecione uma competência para consultar os valores.'}
      </div>:null}
    </>:<p className={styles.empty}>Sem resultado disponibilizado neste recorte.</p>}
  </figure>;
}

export default function ApprovedFinancialCharts({months,selected}:{months:FinancialChartMonth[];selected?:'costs'|'savings'}) {
  return <section className={styles.grid} aria-label="Gráficos dos resultados disponibilizados">
    <PeriodChart title="Mercado regulado × Mercado livre" description="Custos por competência. O ACL inclui os honorários." months={months} keys={['acr','acl']} hiddenPanel={selected==='savings'} compact={selected!==undefined}/>
    <PeriodChart title="Economia mensal e acumulada" description="Somente competências publicadas. Lacunas representam valores indisponíveis." months={months} keys={['savings','cumulative']} lines={['cumulative']} hiddenPanel={selected==='costs'} compact={selected!==undefined}/>
  </section>;
}

export function PrintedFinancialCharts({months}:{months:FinancialChartMonth[]}) {
  const groups = Array.from({length:Math.ceil(months.length/12)},(_,i)=>months.slice(i*12,i*12+12));
  return <>{groups.map((group,i)=><div key={group[0].month}>
    {groups.length>1?<h3>Recorte {i+1} · {group[0].month} a {group[group.length-1].month}</h3>:null}
    <PeriodChart title="Mercado regulado × Mercado livre" description="Custos publicados por competência. O custo ACL inclui os honorários de gestão." months={group} keys={['acr','acl']} print/>
    <PeriodChart title="Economia mensal e acumulada" description="A linha mantém o acumulado do recorte. Lacunas indicam competências sem resultado publicado." months={group} keys={['savings','cumulative']} lines={['cumulative']} print/>
  </div>)}</>;
}

export function FinancialTariffChart({months}:{months:ChartMonth[]}){
 return <PeriodChart title="Tarifas · TE ACR × TE ACL × PLD" description="Referências publicadas em R$/MWh. Lacunas indicam indisponibilidade. PLD é uma referência de mercado." months={months} keys={['acrRate','aclRate','pld']} lines={['acrRate','aclRate','pld']} unit="R$/MWh" compact/>;
}

export function InvoiceTrend({title,description,unit,months,referenceMonth,demand=false}:{
 title:string;description:string;unit:string;months:ChartMonth[];referenceMonth:string;demand?:boolean;
}){
 const available=(key:Key)=>months.some(month=>month[key]!=null);
 const keys:Key[]=demand?(['demandMeasured','demandContracted','demandTolerance','demandBilled'] as const).filter(available):['consumption'];
 return <PeriodChart title={title} description={description} months={months} keys={keys}
  lines={demand?['demandContracted','demandTolerance','demandBilled']:[]} unit={unit} referenceMonth={referenceMonth} compact/>;
}
