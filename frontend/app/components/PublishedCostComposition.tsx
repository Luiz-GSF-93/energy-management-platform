'use client';

import {PieChart} from 'lucide-react';
import {useId,useState} from 'react';
import {financialDisplay} from './PublishedFinancialDashboard';

type Item = {key:string; label:string; amount:string; percent:string; offset:string};
export const compositionColors = ['var(--energyos-acl, #58d6dd)','var(--energyos-success, #7898f8)','var(--energyos-acr, #b29af4)','var(--energyos-warning, #f6bf67)','var(--energyos-danger, #f099a9)','var(--energyos-primary, #7898f8)'];
const publishedLabels:Record<string,string> = {
  distributor:'Distribuidora',
  supplier:'Fornecedor de energia',
  fees:'Honorários de gestão',
};
export const compositionPercentage = (item:Item) => Number(item.amount)<0?'Crédito · arco 0%':item.percent.replace('.',',')+'%';

export function compositionLabel(item:Item,additionalLabel?:string) {
  if (item.key==='additional' && item.label==='Encargos adicionais' && additionalLabel) return additionalLabel;
  return publishedLabels[item.key] ?? item.label;
}

export function CostCompositionMethodology() {
  return <>
    <p>ICMS, PIS/Pasep e COFINS embutidos permanecem nas parcelas da distribuidora ou do fornecedor. Tributos publicados em conjunto permanecem agrupados. A CCEE aparece como parcela própria quando a composição publicada a identifica separadamente.</p>
    <p>Créditos têm arco zero e são deduzidos do total líquido. As despesas positivas somam 100%.</p>
  </>;
}

export default function PublishedCostComposition({items,total,additionalLabel}:{items:Item[]|null;total:string|null;additionalLabel?:string}) {
  const id=useId();
  const [selected,setSelected]=useState<string|null>(null);
  const [hovered,setHovered]=useState<string|null>(null);
  const displayLabel = (item:Item) => compositionLabel(item,additionalLabel);
  const active=items?.find(item=>item.key===(hovered??selected));
  return <figure className="premium-donut" aria-labelledby={id}>
    <figcaption id={id}><PieChart size={19} aria-hidden="true"/> Composição dos custos ACL com honorários</figcaption>
    {!items?.length?<p>Composição indisponível para este recorte.</p>:<div className="premium-donut__layout">
      <div className="premium-donut__visual">
        <svg viewBox="0 0 42 42" aria-hidden="true">
          <circle cx="21" cy="21" r="15.9155" fill="none" stroke="var(--color-border, #25394a)" strokeWidth="5"/>
          {items.map((item,i)=>Number(item.amount)<0||Number(item.percent)<=0?null:<circle key={item.key} cx="21" cy="21" r="15.9155" fill="none"
            stroke={compositionColors[i%compositionColors.length]} strokeWidth={active?.key===item.key?6:5} opacity={active&&active.key!==item.key?0.34:1}
            strokeDasharray={item.percent+' '+String(100-Number(item.percent))} strokeDashoffset={String(25-Number(item.offset))}
            onPointerEnter={()=>setHovered(item.key)} onPointerLeave={()=>setHovered(null)} onClick={()=>setSelected(item.key)}/>)}
        </svg>
        <div className="premium-donut__total" aria-live="polite"><span>{active?displayLabel(active):'Total ACL'}</span><strong>{financialDisplay(active?.amount??total)}</strong>{active?<small>{compositionPercentage(active)}</small>:null}</div>
      </div>
      <ul className="premium-donut__legend" aria-label="Componentes publicados">
        {items.map((item,i)=><li key={item.key}><button type="button" aria-pressed={selected===item.key} data-highlighted={active?.key===item.key}
          onPointerEnter={()=>setHovered(item.key)} onPointerLeave={()=>setHovered(null)}
          onFocus={()=>setSelected(item.key)} onClick={()=>setSelected(item.key)}>
          <i style={{background:compositionColors[i%compositionColors.length]}} aria-hidden="true"/>
          <span title={item.label===displayLabel(item)?undefined:item.label}>{displayLabel(item)}</span><small>{compositionPercentage(item)}</small><strong>{financialDisplay(item.amount)}</strong>
        </button></li>)}
      </ul>
    </div>}
    <details className="premium-donut__note"><summary>Tributos, CCEE e créditos</summary><CostCompositionMethodology/></details>
  </figure>;
}
