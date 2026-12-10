'use client';
import {useId,useState} from 'react';
import {monthValue,type Observation} from './trading-analysis';
import {quoteColors} from '../../lib/trading-quote-comparison';
const referencePrice=(r:Observation)=>{const v=r.opportunity.data.annualReferencePrices?.find((p:any)=>p.year===Math.floor(r.start/12))?.priceBrlMwh;return typeof v==='number'&&Number.isFinite(v)&&v>0?v:null;};
const money=(n:number)=>n.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:4});
/** Separate supplier panels share the same vertical scale; each bar preserves one unit/period price. */
export default function TradingPricePlot({rows,axis}:{rows:Observation[];axis:'received'|'supply'}){
 const tooltipId=useId(),[hover,setHover]=useState<string|null>(null);
 if(!rows.length)return <p>Nenhum preço elegível neste recorte.</p>;
 const peak=Math.max(...rows.map(r=>r.price),...rows.map(r=>referencePrice(r)??0))*1.15,suppliers=Array.from(new Set(rows.map(r=>r.supplier.id)));
 const palette=quoteColors(suppliers);
 return <section aria-label="Gráfico de preços do Trading Hub" style={{display:'grid',gridTemplateColumns:'minmax(0,1fr)',gap:24}}>
 {suppliers.map(id=>{const all=rows.filter(r=>r.supplier.id===id),shown=all.slice(-100),width=Math.max(600,shown.length*85+100),step=(width-110)/shown.length,y=(n:number)=>220-n/peak*175,color=palette.get(id);return <section key={id} aria-label={'Preços de '+all[0].supplier.data.tradeName}>
 <h3>{all[0].supplier.data.tradeName}</h3><div style={{overflowX:'auto'}}><svg viewBox={`0 0 ${width} 310`} role="img" aria-label={`Colunas verticais de preços de ${all[0].supplier.data.tradeName}, em R$/MWh no eixo vertical`} style={{display:'block',width:'100%',minWidth:width}}>
 {[0,1,2,3,4].map(i=>{const v=peak*i/4;return <g key={i}><line x1="75" y1={y(v)} x2={width-25} y2={y(v)} stroke="#466681" strokeDasharray="3 4"/><text x="67" y={y(v)+4} textAnchor="end" fill="currentColor" fontSize="12">{money(v)}</text></g>;})}
 <text x="15" y="22" fill="currentColor" fontSize="12">Preço · R$/MWh</text>
 {shown.map((r,i)=>{const x=80+i*step,period=axis==='supply'?monthValue(r.start):r.proposal.created_at.slice(0,7),label=period.slice(5)+'/'+period.slice(0,4),text=`${r.supplier.data.tradeName} · ${r.opportunity.data.title} · ${label} · R$ ${money(r.price)}/MWh`,key=r.proposal.id;return <g key={key}>
 <rect data-trading-price-bar="true" x={x+step*.18} y={y(r.price)} width={Math.max(8,step*.64)} height={220-y(r.price)} fill={color} tabIndex={0} aria-label={text} aria-describedby={hover?tooltipId:undefined} onMouseEnter={()=>setHover(text)} onMouseLeave={()=>setHover(null)} onFocus={()=>setHover(text)} onBlur={()=>setHover(null)}><title>{text}</title></rect>
 {referencePrice(r)!==null?<line x1={x+step*.1} x2={x+step*.9} y1={y(referencePrice(r)!)} y2={y(referencePrice(r)!)} stroke="#f6d052" strokeWidth="3" strokeDasharray="5 3"><title>Referência desejada · R$ {money(referencePrice(r)!)}/MWh</title></line>:null}
 <circle cx={x+step*.5} cy={y(r.price)} r="3" fill={color} aria-label={text} onMouseEnter={()=>setHover(text)} onMouseLeave={()=>setHover(null)}/>
 <text x={x+step*.5} y={y(r.price)-7} textAnchor="middle" fill="currentColor" fontSize="11">{money(r.price)}</text>
 <text x={x+step*.5} y="242" textAnchor="middle" fill="currentColor" fontSize="12">{label}</text><text x={x+step*.5} y="260" textAnchor="middle" fill="currentColor" fontSize="10">{i+1}</text></g>;})}
 <text x={width/2} y="294" textAnchor="middle" fill="currentColor" fontSize="12">{axis==='supply'?'Fornecimento':'Recebimento'} · mês/ano</text></svg></div>
 <details><summary>Identificação das colunas de {all[0].supplier.data.tradeName}</summary><ol>{shown.map(r=><li key={r.proposal.id}>{r.opportunity.data.title} · {monthValue(r.start)} a {monthValue(r.end)} · R$ {money(r.price)}/MWh</li>)}</ol></details>{all.length>shown.length?<p>Últimas 100 observações deste fornecedor. Refine os filtros para detalhar; a tabela preserva o recorte completo.</p>:null}</section>;})}
 <ul aria-label="Legenda dos fornecedores e referências">{suppliers.map(id=><li key={id}><span aria-hidden="true" style={{color:palette.get(id)}}>● </span>{rows.find(r=>r.supplier.id===id)!.supplier.data.tradeName}</li>)}{rows.some(r=>referencePrice(r)!==null)?<li>Referência desejada ACL por ano de fornecimento · linha amarela</li>:null}</ul>
 <p id={tooltipId} role={hover?"tooltip":"status"} style={{minHeight:24,background:'transparent'}}>{hover??'Passe o mouse ou use Tab nas colunas para conferir a cotação, unidade e preço.'}</p><p>Escala vertical comum a todos os fornecedores. Cada coluna representa uma observação por unidade e período; lacunas não representam preço zero. Histórico não autoriza contratação.</p>
 </section>;
}
