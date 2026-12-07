'use client';
import {useState,type ReactNode} from 'react';
import {Button} from '@/app/components/ui';
import styles from './trading.module.css';

const pageSize=10;

export default function TradingPages<T>({rows,label,children}:{rows:T[];label:string;children:(rows:T[])=>ReactNode}){
 const [requested,setPage]=useState(0);
 const pages=Math.max(1,Math.ceil(rows.length/pageSize)),page=Math.min(requested,pages-1),start=page*pageSize;
 return <>{children(rows.slice(start,start+pageSize))}{pages>1?<nav aria-label={label} className={styles.actions}>
  <Button variant="secondary" disabled={page===0} onClick={()=>setPage(page-1)}>Anterior</Button>
  <span aria-live="polite">Página {page+1} de {pages} · {start+1}–{Math.min(start+pageSize,rows.length)} de {rows.length}</span>
  <Button variant="secondary" disabled={page===pages-1} onClick={()=>setPage(page+1)}>Próxima</Button>
 </nav>:null}</>;
}

