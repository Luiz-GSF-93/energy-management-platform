'use client';
import {useEffect,useState} from 'react';
import {apiRequest} from '@/app/lib/api';
import {Alert,Button} from './ui';
import {usePortalUnitScope} from './PortalUnitContext';
import ManualHistoryResult from './ManualHistoryResult';
import type {ManualHistoryRow} from './ManualHistoryResult';
import styles from './PortalClientWorkspace.module.css';

function PublishedHistory({organizationId,customerId,unitIds,unitNames}:{organizationId:string;customerId:string;unitIds:string;unitNames:Record<string,string>}) {
  const [year,setYear]=useState('2025'),[rows,setRows]=useState<ManualHistoryRow[]|null>(null);
  const [error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();setRows(null);setError('');
    const query=new URLSearchParams({year,unitIds});
    apiRequest<{organizationId:string;customerId:string;year:string;rows:ManualHistoryRow[]}>('/api/v1/portal/manual-history?'+query,{signal:abort.signal,cache:'no-store'})
      .then(r=>{
        if(r.organizationId!==organizationId||r.customerId!==customerId||r.year!==year||
            r.rows.some(row=>!unitIds.split(',').includes(row.unit_id)||row.state!=='PUBLISHED'||row.month.slice(0,4)!==year))throw Error('Recorte não confirmado.');
        if(!abort.signal.aborted)setRows(r.rows);
      }).catch(()=>{if(!abort.signal.aborted)setError('Histórico manual indisponível.');});
    return ()=>abort.abort();
  },[organizationId,customerId,year,unitIds,attempt]);
  return <>
    <label>Ano <select value={year} onChange={e=>setYear(e.target.value)}><option>2025</option><option>2024</option></select></label>{' '}
    <Button variant="secondary" onClick={()=>setAttempt(n=>n+1)}>Atualizar histórico</Button>
    {error?<Alert>{error}</Alert>:!rows?<p role="status">Consultando publicações históricas…</p>:!rows.length?<p>Nenhum fechamento manual publicado para esta seleção.</p>:
      rows.map(row=><ManualHistoryResult key={row.id} row={row} unitName={unitNames[row.unit_id]}/>)}
  </>;
}
export default function PortalManualHistory() {
  const scope=usePortalUnitScope(),[open,setOpen]=useState(false),identity=scope?.identity;
  if(!identity||!scope?.unitIds.length)return null;
  const unitIds=scope.unitIds.join(',');
  return <section className={styles.panel} id="historico-manual"><details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Histórico de energia · lançamentos manuais</summary>
    {open?<PublishedHistory key={identity.organizationId+'|'+identity.customerId+'|'+unitIds}
      organizationId={identity.organizationId} customerId={identity.customerId} unitIds={unitIds}
      unitNames={Object.fromEntries(identity.units.map(unit=>[unit.id,unit.name]))}/>:null}
  </details></section>;
}
