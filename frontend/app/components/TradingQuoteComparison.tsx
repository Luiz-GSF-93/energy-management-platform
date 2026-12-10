'use client';
import {useId,useMemo,useState} from 'react';
import {Card} from '@/app/components/ui';
import {energyLabels,quoteColors,quoteSummary,type QuotePoint} from '@/app/lib/trading-quote-comparison';

const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:4});
const number=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
const date=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
const month=new Intl.DateTimeFormat('pt-BR',{month:'2-digit',year:'numeric',timeZone:'UTC'});
const pageSize=15;
const ticks=[0,.25,.5,.75,1];
const bounds={left:80,right:830,top:24,bottom:248};
type Range=[number,number];
const condition=(code:string)=>energyLabels[code]??(code||'Não informada');
const renderDate=(value:string)=>Number.isFinite(Date.parse(value))?date.format(Date.parse(value)):'Não informado';

export function TradingQuoteMetrics({points,now=Date.now()}:{points:QuotePoint[];now?:number}){
 const {spread,percent,latest,interval}=quoteSummary(points);
 return <dl aria-label="Indicadores das cotações" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12,marginBlock:12}}>
   <div><dt>Variação nominal entre menor e maior</dt><dd style={{margin:0,fontWeight:700}}>{spread===null||percent===null?'Indisponível':`${brl.format(spread)}/MWh · ${number.format(percent)}%`}</dd></div>
   <div><dt>Intervalo entre as duas últimas</dt><dd style={{margin:0,fontWeight:700}}>{interval===null?'Indisponível':number.format(interval)+' min'}</dd></div>
   <div><dt>Última cotação recebida</dt><dd style={{margin:0,fontWeight:700}}>{latest===null?'Indisponível':`${date.format(latest)} · há ${number.format(Math.max(0,(now-latest)/60_000))} min`}</dd></div>
 </dl>;
}

export default function TradingQuoteComparison({points,axis='received',now,metrics=true}:{points:QuotePoint[];axis?:'received'|'supply';now?:number;metrics?:boolean}){
 const [supplier,setSupplier]=useState(''),[energy,setEnergy]=useState(''),[search,setSearch]=useState('');
 const [sort,setSort]=useState('recent'),[page,setPage]=useState(0),[active,setActive]=useState(''),[hover,setHover]=useState('');
 const [zoom,setZoom]=useState<{axis:string;range:Range}|null>(null);
 const tooltipId=useId();
 const palette=useMemo(()=>quoteColors(points.map(p=>p.supplierKey)),[points]);
 const suppliers=useMemo(()=>Array.from(new Map(points.map(p=>[p.supplierKey,p.supplier])).entries()).sort((a,b)=>a[1].localeCompare(b[1])),[points]);
 const categories=useMemo(()=>Array.from(new Set(points.map(p=>p.energy))).sort(),[points]);
 const position=(p:QuotePoint)=>axis==='supply'?p.supplyAt??NaN:Date.parse(p.receivedAt);
 const matched=points.filter(p=>(!supplier||p.supplierKey===supplier)&&(!energy||p.energy===energy)&&
   (!search||[p.supplier,p.title,p.supply,p.terms].filter(Boolean).join(' ').toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR'))));
 const times=matched.map(position).filter(Number.isFinite);
 const lowTime=times.length?Math.min(...times):0,highTime=times.length?Math.max(...times):0;
 const pad=axis==='supply'?15*86400000:60000;
 const full:Range=lowTime===highTime?[lowTime-pad,highTime+pad]:[lowTime,highTime];
 const selectedRange=zoom?.axis===axis?zoom.range:null;
 const selected=matched.filter(p=>!selectedRange||position(p)>=selectedRange[0]&&position(p)<=selectedRange[1]);
 const ordered=[...selected].sort((a,b)=>(sort==='low'?a.price-b.price:sort==='high'?b.price-a.price:
   (Date.parse(b.receivedAt)||0)-(Date.parse(a.receivedAt)||0))||a.id.localeCompare(b.id));
 const rendered=selected.filter(p=>Number.isFinite(position(p)));
 const xRange=selectedRange??full;
 const minPrice=rendered.length?Math.min(...rendered.map(p=>p.price)):0,maxPrice=rendered.length?Math.max(...rendered.map(p=>p.price)):1;
 const padding=Math.max(.01,(maxPrice-minPrice)*.12,maxPrice*.01),yMin=Math.max(0,minPrice-padding),yMax=maxPrice+padding;
 const x=(value:number)=>bounds.left+(value-xRange[0])/Math.max(1,xRange[1]-xRange[0])*(bounds.right-bounds.left);
 const y=(value:number)=>bounds.bottom-(value-yMin)/(yMax-yMin)*(bounds.bottom-bounds.top);
 const shownPage=Math.min(page,Math.max(0,Math.ceil(ordered.length/pageSize)-1));
 const onPage=ordered.slice(shownPage*pageSize,(shownPage+1)*pageSize);
 const current=selected.find(p=>p.id===(hover||active));
 const chartLabel=axis==='supply'?'Início do fornecimento':'Recebimento';
 const coincident=new Map<string,QuotePoint[]>();
 const offsets=new Map<string,{dx:number;dy:number}>();
 for(const p of rendered){
   const key=position(p)+'|'+p.price;
   const group=coincident.get(key)??[];
   group.push(p);coincident.set(key,group);
 }
 for(const group of Array.from(coincident.values())){
   if(group.length<2)continue;
   group.sort((a,b)=>a.id.localeCompare(b.id));
   let first=0,ring=1;
   while(first<group.length){
     const count=Math.min(ring*7,group.length-first),radius=14*ring;
     for(let slot=0;slot<count;slot++){
       const angle=2*Math.PI*slot/count-Math.PI/2;
       offsets.set(group[first+slot].id,{dx:radius*Math.cos(angle),dy:radius*Math.sin(angle)});
     }
     first+=count;ring++;
   }
 }
 function select(id:string){
   const index=ordered.findIndex(p=>p.id===id);
   if(index>=0){setActive(id);setPage(Math.floor(index/pageSize));}
 }
 function resetFilters(){
   setSupplier('');setEnergy('');setSearch('');setZoom(null);setActive('');setHover('');setPage(0);
 }
 function magnify(){
   const picked=selected.find(p=>p.id===active);
   const center=picked&&Number.isFinite(position(picked))?position(picked):(xRange[0]+xRange[1])/2;
   const size=Math.max(1,(xRange[1]-xRange[0])/2);
   const start=Math.min(Math.max(center-size/2,xRange[0]),xRange[1]-size);
   setZoom({axis,range:[start,start+size]});setPage(0);
 }
 return <Card title="Dispersão e comparação de cotações">
   {metrics?<TradingQuoteMetrics points={selected} now={now}/>:null}
   <p>As cores identificam os fornecedores e os símbolos distinguem os tipos de energia. Marcadores com data e preço iguais são separados ao redor da posição original. A variação nominal usa o menor preço como base.</p>
   <div style={{display:'flex',flexWrap:'wrap',gap:12,alignItems:'end'}}>
     <label>Buscar cotações<input className="ds-input" type="search" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);setZoom(null);}}/></label>
     <label>Fornecedor<select className="ds-input" value={supplier} onChange={e=>{setSupplier(e.target.value);setPage(0);setZoom(null);}}>
       <option value="">Todos os fornecedores</option>{suppliers.map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
     <label>Tipo de energia<select className="ds-input" value={energy} onChange={e=>{setEnergy(e.target.value);setPage(0);setZoom(null);}}>
       <option value="">Todos os tipos</option>{categories.map(code=><option key={code} value={code}>{condition(code)}</option>)}</select></label>
     <button type="button" className="ds-button ds-button--secondary" disabled={rendered.length<2||xRange[1]-xRange[0]<2} onClick={magnify}>Ampliar período</button>
     <button type="button" className="ds-button ds-button--secondary" disabled={!selectedRange} onClick={()=>{setZoom(null);setPage(0);}}>Restaurar zoom</button>
     <button type="button" className="ds-button ds-button--secondary" onClick={resetFilters}>Limpar seleção e filtros</button>
   </div>
   {rendered.length?<div style={{overflowX:'auto',marginTop:12}}>
     <svg viewBox="0 0 900 310" role="group" aria-label={'Gráfico de dispersão de preços por '+chartLabel.toLowerCase()} style={{display:'block',width:'100%',minWidth:580}}>
       <text x={8} y={16} fill="currentColor" fontSize="12">R$/MWh</text>
       {ticks.map(t=>{const price=yMin+t*(yMax-yMin),v=xRange[0]+t*(xRange[1]-xRange[0]);return <g key={t}>
         <line x1={bounds.left} y1={y(price)} x2={bounds.right} y2={y(price)} stroke="currentColor" opacity=".16"/>
         <text x={bounds.left-8} y={y(price)+4} textAnchor="end" fill="currentColor" fontSize="11">{number.format(price)}</text>
         <text x={x(v)} y={bounds.bottom+22} textAnchor="middle" fill="currentColor" fontSize="10">{axis==='supply'?month.format(v):date.format(v)}</text>
       </g>;})}
       {rendered.map(p=>{
         const px=x(position(p)),py=y(p.price),color=palette.get(p.supplierKey),selectedPoint=p.id===active,offset=offsets.get(p.id);
         const label=`${p.supplier} · ${p.title} · ${condition(p.energy)} · ${brl.format(p.price)}/MWh`;
         const dx=offset?.dx??0,dy=offset?.dy??0;
         return <g key={p.id} data-quote-point={p.id} role="button" aria-label={label} aria-pressed={selectedPoint}
           aria-describedby={current?.id===p.id?tooltipId:undefined} tabIndex={0} transform={`translate(${px+dx} ${py+dy})`}
           style={{cursor:'pointer'}} onMouseEnter={()=>setHover(p.id)} onMouseLeave={()=>setHover('')}
           onFocus={()=>setHover(p.id)} onBlur={()=>setHover('')} onClick={()=>select(p.id)}
           onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(p.id);}}}>
           {offset?<line x1={-dx} y1={-dy} x2={0} y2={0} stroke="currentColor" opacity=".3" pointerEvents="none"/>:null}
           <circle r={6} fill="transparent"/>
           {selectedPoint?<circle r={9} fill="none" stroke="currentColor" strokeWidth="2"/>:null}
           {p.energy==='INCENTIVIZED_50'?<rect x={-4} y={-4} width={8} height={8} fill={color}/>:p.energy==='INCENTIVIZED_100'?<path d="M 0 -6 L 6 5 L -6 5 Z" fill={color}/>:<circle r={5} fill={color}/>}
           <title>{label}</title>
         </g>;
       })}
       <text x={475} y={299} textAnchor="middle" fill="currentColor" fontSize="12">{chartLabel}{axis==='received'?' · horário de Brasília':''}</text>
     </svg>
   </div>:<p>Nenhum ponto com data e preço no recorte.</p>}
   <p id={tooltipId} role={current?'tooltip':'status'} style={{minHeight:24,background:'transparent'}}>{current?
     `${current.supplier} · ${brl.format(current.price)}/MWh · ${condition(current.energy)} · recebido em ${renderDate(current.receivedAt)}${current.supply?' · '+current.supply:''}${current.terms?' · '+current.terms:''}`:
     'Passe o mouse ou navegue com Tab. Selecione um ponto para localizar a oferta na tabela.'}</p>
   <p>● Convencional ou tipo sem símbolo próprio · ■ Incentivada 50% · ▲ Incentivada 100%</p>
   <div style={{display:'flex',flexWrap:'wrap',gap:8}} aria-label="Legenda e seleção de fornecedores">
     {suppliers.map(([key,name])=><button key={key} type="button" aria-pressed={supplier===key} onClick={()=>{setSupplier(supplier===key?'':key);setZoom(null);setPage(0);}}
       className="ds-button ds-button--secondary"><span aria-hidden="true" style={{color:palette.get(key)}}>● </span>{name}</button>)}
   </div>
   <label>Ordenar tabela<select className="ds-input" value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}>
     <option value="recent">Recebidas recentemente</option><option value="low">Menor preço</option><option value="high">Maior preço</option></select></label>
   <div style={{overflowX:'auto'}}>
     <table aria-label="Tabela dinâmica de cotações" style={{width:'100%',textAlign:'left'}}>
       <thead><tr>{['Fornecedor','Cotação / fornecimento','Tipo de energia','R$/MWh','Recebimento','Validade','Condições'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
       <tbody>{onPage.map(p=><tr key={p.id} data-quote-row={p.id} data-selected={active===p.id} style={active===p.id?{outline:'2px solid currentColor',outlineOffset:-2}:undefined}>
         <th scope="row"><button type="button" aria-pressed={active===p.id} onClick={()=>select(p.id)} className="ds-button ds-button--secondary">{p.supplier}</button></th>
         <td>{p.title}{p.supply?<div>{p.supply}</div>:null}</td><td>{condition(p.energy)}</td><td>{brl.format(p.price)}</td>
         <td>{renderDate(p.receivedAt)}</td><td>{p.validUntil??'Não informada'}</td><td>{p.rank!=null?<span>{p.rank}º no ranking · </span>:null}{p.score!=null?<span>{p.score}/100 · </span>:null}{p.terms??'Não informadas'}</td>
       </tr>)}</tbody>
     </table>
   </div>
   <div style={{display:'flex',alignItems:'center',gap:12,marginTop:12}}>
     <button type="button" className="ds-button ds-button--secondary" disabled={shownPage===0} onClick={()=>setPage(shownPage-1)}>Anterior</button>
     <span role="status">{ordered.length?((shownPage*pageSize+1)+'–'+(shownPage*pageSize+onPage.length)+' de '+ordered.length):'Nenhuma oferta no recorte'}</span>
     <button type="button" className="ds-button ds-button--secondary" disabled={(shownPage+1)*pageSize>=ordered.length} onClick={()=>setPage(shownPage+1)}>Próxima</button>
   </div>
 </Card>;
}
