'use client';

import Link from 'next/link';
import {ChevronLeft,ChevronRight,Copy,X} from 'lucide-react';
import {useId,useRef,useState} from 'react';
import {financialDisplay} from './PublishedFinancialDashboard';
import {financialPeriodLabel} from './FinancialPeriodPicker';
import {type Result} from './financialReport';
import styles from './FinancialPublicationHistory.module.css';

type Row=Result['history'][number];
type Status='all'|'current'|'past';
type Tab='summary'|'source'|'reservations'|'versions';
type Filters={customer:string;month:string;version:string;status:Status;reservations:boolean};
const tabs:[Tab,string][]=[
 ['summary','Resumo financeiro'],['source','Origem e rastreabilidade'],['reservations','Ressalvas'],['versions','Histórico de versões'],
];
const initialFilters:Filters={customer:'',month:'',version:'',status:'all',reservations:false};
const dateFormat=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
const customerKey=(row:Row)=>row.customerId?'id:'+row.customerId:'nome:'+row.customerName;
const customerLabel=(row:Row)=>row.customerName===row.customerId||/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.customerName)
 ?'Cliente sem nome registrado':row.customerName;
const date=(value:string)=>Number.isFinite(Date.parse(value))?dateFormat.format(new Date(value)):'Não disponível';

function StatusBadge({current}:{current:boolean}){
 return <span data-current={current} className={styles.badge}>{current?'Vigente':'Histórica'}</span>;
}

export default function FinancialPublicationHistory({report,canPreview}:{report:Result;canPreview:boolean}){
 const all=report.history;
 const [filters,setFilters]=useState(initialFilters);
 const [page,setPage]=useState(1);
 const [size,setSize]=useState(10);
 const [selected,setSelected]=useState<string|null>(null);
 const [tab,setTab]=useState<Tab>('summary');
 const [notice,setNotice]=useState('');
 const drawer=useRef<HTMLDialogElement>(null);
 const trigger=useRef<HTMLButtonElement|null>(null);
 const heading=useId();
 const drawerHeading=useId();
 const selectedRow=all.find(row=>row.id===selected);
 const currentCount=all.filter(row=>row.current).length;
 const clients=new Map(all.map(row=>[customerKey(row),customerLabel(row)]));
 const months=Array.from(new Set(all.map(row=>row.month))).sort().reverse();
 const versions=Array.from(new Set(all.map(row=>row.version))).sort((a,b)=>b-a);
 const filtered=all.filter(row=>
  (!filters.customer||customerKey(row)===filters.customer)&&(!filters.month||row.month===filters.month)&&
  (!filters.version||String(row.version)===filters.version)&&
  (filters.status==='all'||row.current===(filters.status==='current'))&&(!filters.reservations||row.reservations.length>0)
 );
 const pages=Math.max(1,Math.ceil(filtered.length/size));
 const active=Math.min(page,pages);
 const first=(active-1)*size;
 const visible=filtered.slice(first,first+size);
 const family=selectedRow?.customerId?all.filter(row=>row.customerId===selectedRow.customerId&&row.month===selectedRow.month):[];
 const sources=selectedRow?report.primary.invoices.filter(invoice=>invoice.groupId===selectedRow.id&&invoice.payloadHash===selectedRow.payloadHash):[];
 const update=(patch:Partial<Filters>)=>{setFilters(previous=>({...previous,...patch}));setPage(1);};
 function openDetails(row:Row,button:HTMLButtonElement){
  trigger.current=button;
  setSelected(row.id);setTab('summary');setNotice('');
  drawer.current?.showModal();
 }
 function closeDetails(){
  setSelected(null);setNotice('');
  if(trigger.current?.isConnected)trigger.current.focus();
  trigger.current=null;
 }
 async function copy(value:string,label:string){
  try{await navigator.clipboard.writeText(value);setNotice(label+' copiado.');}
  catch{setNotice('Selecione o texto para copiar manualmente.');}
 }
 return <section className={styles.history} aria-labelledby={heading}>
  <header className={styles.heading}>
   <div><h2 id={heading}>Histórico de publicações</h2><p>{financialPeriodLabel(report.primary.period)} · Última versão publicada de cada cliente e competência nos totais.</p></div>
   <p>{all.length} registros no recorte · {currentCount} vigentes · {all.length-currentCount} históricos</p>
  </header>
  <div className={styles.filters} role="group" aria-label="Filtrar registros carregados">
   <label>Cliente <select value={filters.customer} onChange={event=>update({customer:event.target.value})}>
    <option value="">Todos no recorte</option>{Array.from(clients,([value,label])=><option key={value} value={value}>{label}</option>)}
   </select></label>
   <label>Competência <select value={filters.month} onChange={event=>update({month:event.target.value})}>
    <option value="">Todas</option>{months.map(month=><option key={month} value={month}>{financialPeriodLabel({from:month,to:month})}</option>)}
   </select></label>
   <label>Versão <select value={filters.version} onChange={event=>update({version:event.target.value})}>
    <option value="">Todas</option>{versions.map(version=><option key={version} value={version}>v{version}</option>)}
   </select></label>
   <label>Situação nos totais <select value={filters.status} onChange={event=>update({status:event.target.value as Status})}>
    <option value="all">Todas</option><option value="current">Vigentes</option><option value="past">Históricas</option>
   </select></label>
   <label className={styles.check}><input type="checkbox" checked={filters.reservations} onChange={event=>update({reservations:event.target.checked})}/> Com ressalvas</label>
  </div>

  {visible.length?<table className={styles.table} aria-label="Versões publicadas preservadas">
   <thead><tr>{['Cliente','Competência','Versão','Situação','Custo ACR','Custo ACL','Economia','Publicação','Ressalvas','Ações'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
   <tbody>{visible.map(row=><tr key={row.id}>
    <th scope="row">{customerLabel(row)}</th>
    <td data-label="Competência">{financialPeriodLabel({from:row.month,to:row.month})}</td>
    <td data-label="Versão">v{row.version}</td>
    <td data-label="Situação"><StatusBadge current={row.current}/></td>
    <td data-label="Custo ACR" data-money="acr">{financialDisplay(row.amounts?.acr??null)}</td>
    <td data-label="Custo ACL" data-money="acl">{financialDisplay(row.amounts?.aclAfterFees??null)}</td>
    <td data-label="Economia" data-money={row.amounts?(row.amounts.savingsAfterFees.startsWith('-')?'loss':'saving'):undefined}>{financialDisplay(row.amounts?.savingsAfterFees??null)}</td>
    <td data-label="Publicação"><time dateTime={row.publishedAt}>{date(row.publishedAt)}</time></td>
    <td data-label="Ressalvas" data-attention={row.reservations.length>0}>{row.reservations.length}</td>
    <td className={styles.rowAction}><button type="button" aria-haspopup="dialog" onClick={event=>openDetails(row,event.currentTarget)}>
     Ver detalhes<span className={styles.srOnly}> de {customerLabel(row)}, {row.month}, versão {row.version}</span>
    </button></td>
   </tr>)}</tbody>
  </table>:<p className={styles.empty} role="status">{all.length?'Nenhum registro corresponde aos filtros.':'Não há versões publicadas no recorte consultado.'}</p>}

  <footer className={styles.pagination}>
   <span aria-live="polite">{visible.length?first+1:0}–{first+visible.length} de {filtered.length} registros filtrados · {all.length} no recorte</span>
   <label>Por página <select value={size} onChange={event=>{setSize(Number(event.target.value));setPage(1);}}>{[10,20,50].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
   <button type="button" disabled={active===1} onClick={()=>setPage(active-1)} aria-label="Página anterior"><ChevronLeft size={16} aria-hidden="true"/></button>
   <span>Página {active} de {pages}</span>
   <button type="button" disabled={active===pages} onClick={()=>setPage(active+1)} aria-label="Próxima página"><ChevronRight size={16} aria-hidden="true"/></button>
  </footer>

  <dialog ref={drawer} className={styles.drawer} aria-labelledby={drawerHeading} onClose={closeDetails}>
   <header><div><h2 id={drawerHeading}>Detalhes da publicação</h2>{selectedRow?<p>{customerLabel(selectedRow)} · {selectedRow.month} · v{selectedRow.version}</p>:null}</div>
    <button type="button" autoFocus aria-label="Fechar detalhes da publicação" onClick={()=>drawer.current?.close()}><X size={19} aria-hidden="true"/></button>
   </header>
   {selectedRow?<div className={styles.drawerContent}>
    <nav aria-label="Seções da publicação">{tabs.map(([value,label])=><button key={value} type="button" aria-pressed={tab===value} onClick={()=>{setTab(value);setNotice('');}}>{label}</button>)}</nav>
    {tab==='summary'?<>
     <StatusBadge current={selectedRow.current}/>
     <dl className={styles.summary}>
      <div><dt>Custo ACR</dt><dd>{financialDisplay(selectedRow.amounts?.acr??null)}</dd></div>
      <div><dt>Custo ACL com honorários</dt><dd>{financialDisplay(selectedRow.amounts?.aclAfterFees??null)}</dd></div>
      <div><dt>Economia líquida</dt><dd>{financialDisplay(selectedRow.amounts?.savingsAfterFees??null)}</dd></div>
      <div><dt>Economia / ACR</dt><dd>{financialDisplay(selectedRow.amounts?.savingsPercent??null,false)}</dd></div>
      <div><dt>Honorários</dt><dd>{financialDisplay(selectedRow.amounts?.totalFees??null)}</dd></div>
     </dl>
     {canPreview&&selectedRow.customerId?<Link href={'/backoffice/client-portal?customerId='+encodeURIComponent(selectedRow.customerId)}>Conferir visão atual do cliente</Link>:null}
    </>:null}
    {tab==='source'?<>
     <p>Publicada em <time dateTime={selectedRow.publishedAt}>{date(selectedRow.publishedAt)}</time> · horário de Brasília</p>
     {[['Identificador do grupo',selectedRow.id],['Hash de integridade',selectedRow.payloadHash]].map(([label,value])=><div className={styles.reference} key={label}>
      <strong>{label}</strong><code>{value}</code><button type="button" onClick={()=>void copy(value,label)}><Copy size={15} aria-hidden="true"/> Copiar {label.toLowerCase()}</button>
     </div>)}
     {sources.length?<details><summary>Referências da versão consultada</summary>{sources.map(invoice=><div key={invoice.unitId}>
      <p>{invoice.unitName}{invoice.measurements?' · Medição: '+invoice.measurements.source:''}</p>
      {invoice.scenarios?.map(scenario=><details key={scenario.scenario}><summary>Rubricas {scenario.scenario}</summary><ul>{scenario.entries.map(entry=><li key={entry.id}>{entry.label} · {entry.source}</li>)}</ul></details>)}
     </div>)}</details>:<p>A resposta do relatório não inclui outras fontes vinculadas a esta versão.</p>}
     <p role="status">{notice}</p>
    </>:null}
    {tab==='reservations'?<>
     {selectedRow.publicationNote?<p>{selectedRow.publicationNote}</p>:null}
     {selectedRow.reservations.length?<ul>{selectedRow.reservations.map((note,index)=><li key={index}>{note}</li>)}</ul>:<p>Sem ressalvas registradas nesta versão.</p>}
     {sources.map(invoice=>invoice.warnings.length?<ul key={invoice.unitId}>{invoice.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul>:null)}
     <p>{report.primary.disclosure}</p>
    </>:null}
    {tab==='versions'?<>
     {family.length>1?<ul className={styles.versions}>{family.map(row=><li key={row.id}><button type="button" aria-pressed={row.id===selected} onClick={()=>{setSelected(row.id);setNotice('');}}>v{row.version} · {date(row.publishedAt)}</button><StatusBadge current={row.current}/></li>)}</ul>:<p>Nenhuma outra versão deste cliente e competência no recorte carregado.</p>}
    </>:null}
   </div>:null}
  </dialog>
  <div className={styles.print}>
   <h2>Versões publicadas preservadas</h2>
   {all.map(row=><article key={row.id}><h3>{customerLabel(row)} · {row.month} · v{row.version} · {row.current?'Vigente':'Histórica'}</h3>
    <p>ACR {financialDisplay(row.amounts?.acr??null)} · ACL {financialDisplay(row.amounts?.aclAfterFees??null)} · Economia {financialDisplay(row.amounts?.savingsAfterFees??null)}</p>
    <p>{date(row.publishedAt)} · Grupo {row.id} · Hash {row.payloadHash}</p><p>{row.publicationNote}</p>
    {row.reservations.length?<ul>{row.reservations.map((note,index)=><li key={index}>{note}</li>)}</ul>:null}
   </article>)}
  </div>
 </section>;
}
