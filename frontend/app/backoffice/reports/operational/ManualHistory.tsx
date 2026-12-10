'use client';
import {useEffect,useRef,useState} from 'react';
import type {FormEvent} from 'react';
import {apiRequest} from '@/app/lib/api';
import {useAuth} from '@/app/providers';
import {Alert,Button,Card} from '@/app/components/ui';
import ManualHistoryResult,{costLabels,quantityLabels} from '@/app/components/ManualHistoryResult';
import type {HistoryValues,ManualHistoryRow} from '@/app/components/ManualHistoryResult';

const path='/api/v1/manual-history';
const empty:HistoryValues={aclTaxesIncluded:true,wasteIncluded:true};
type Unit={id:string;customer_id:string;name:string;company:string;tariff_modality:string};
type Tariff={id:string;version:number;source:string;treatment?:string};
type Queue=Pick<ManualHistoryRow,'id'|'unit_id'|'month'|'version'>;
const statuses={REVIEW:'Aguardando aprovação',RETURNED:'Devolvido',PUBLISHED:'Publicado'};

function Decision({row,onDone}:{row:ManualHistoryRow;onDone:()=>void}) {
  const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[missing,setMissing]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const decide=async(action:'publish'|'return')=>{
    setBusy(true);setError('');
    try {await apiRequest(path+'/'+row.id+'/decision',{method:'POST',body:{action,reason,confirmed,confirmMissingSavings:missing}});onDone();}
    catch(e){setError(e instanceof Error?e.message:'Decisão indisponível.');}finally{setBusy(false);}
  };
  return <fieldset disabled={busy}><legend>Decisão do gestor ou administrador</legend>
    {error?<Alert variant="error">{error}</Alert>:null}
    <label>Parecer<textarea className="ds-input" value={reason} minLength={20} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Conferi a competência, a fonte e o resultado para o Portal.</label>
    {row.result.acr===null?<label><input type="checkbox" checked={missing} onChange={e=>setMissing(e.target.checked)}/> Publicar o histórico com a economia indisponível.</label>:null}
    <div><Button disabled={!confirmed||reason.trim().length<20||(row.result.acr===null&&!missing)} onClick={()=>void decide('publish')}>Aprovar e publicar</Button>{' '}
      <Button variant="secondary" disabled={reason.trim().length<20} onClick={()=>void decide('return')}>Devolver para correção</Button></div>
  </fieldset>;
}

function Workspace({canCreate,canReview}:{canCreate:boolean;canReview:boolean}) {
  const [units,setUnits]=useState<Unit[]>([]),[customer,setCustomer]=useState(''),[unitId,setUnit]=useState('');
  const [year,setYear]=useState('2025'),[month,setMonth]=useState(''),[rows,setRows]=useState<ManualHistoryRow[]>([]);
  const [queue,setQueue]=useState<Queue[]>([]),[tariffs,setTariffs]=useState<Tariff[]>([]),[tariffId,setTariff]=useState('');
  const [values,setValues]=useState<HistoryValues>(empty),[source,setSource]=useState(''),[reason,setReason]=useState('');
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
  const requestId=useRef<string|null>(null);
  const unit=units.find(u=>u.id===unitId),refresh=()=>setRevision(r=>r+1);
  const report=(e:unknown)=>setError(e instanceof Error?e.message:'Histórico manual indisponível.');
  useEffect(()=>{
    const abort=new AbortController();
    apiRequest<Unit[]>(path+'/units',{signal:abort.signal}).then(setUnits).catch(e=>{if(!abort.signal.aborted)report(e);});
    return ()=>abort.abort();
  },[]);
  useEffect(()=>{
    if(!canReview)return;
    const abort=new AbortController();
    apiRequest<Queue[]>(path+'/queue',{signal:abort.signal}).then(setQueue).catch(e=>{if(!abort.signal.aborted)report(e);});
    return ()=>abort.abort();
  },[canReview,revision]);
  useEffect(()=>{
    const abort=new AbortController();setRows([]);
    if(unitId)apiRequest<ManualHistoryRow[]>(path+'?'+new URLSearchParams({unitId,year}),{signal:abort.signal})
      .then(r=>{if(!abort.signal.aborted)setRows(r);}).catch(e=>{if(!abort.signal.aborted)report(e);});
    return ()=>abort.abort();
  },[unitId,year,revision]);
  useEffect(()=>{
    const abort=new AbortController();setTariffs([]);setTariff('');
    if(unitId&&month&&canCreate)apiRequest<Tariff[]>(path+'/tariffs?'+new URLSearchParams({unitId,month}),{signal:abort.signal})
      .then(r=>{if(!abort.signal.aborted){setTariffs(r);if(r.length===1)setTariff(r[0].id);}})
      .catch(e=>{if(!abort.signal.aborted)report(e);});
    return ()=>abort.abort();
  },[unitId,month,canCreate]);

  function reset() {
    requestId.current=null;setValues(empty);setMonth('');setSource('');setReason('');setTariff('');
  }
  function choose(id:string,newYear=year) {
    reset();setUnit(id);setYear(newYear);
  }
  async function submit(event:FormEvent) {
    event.preventDefault();
    setBusy(true);setError('');setNotice('');
    requestId.current??=crypto.randomUUID();
    try {
      await apiRequest(path,{method:'POST',body:{requestId:requestId.current,unitId,month,tariffId:tariffId||null,
        values:Object.fromEntries(Object.entries(values).filter(([,v])=>v!=='')),sourceReference:source,justification:reason}});
      reset();refresh();setNotice('Lançamento calculado e enviado para conferência.');
    } catch(e) {report(e);} finally {setBusy(false);}
  }
  function field(key:keyof typeof quantityLabels|keyof typeof costLabels,label:string,required=false) {
    const cost=Object.prototype.hasOwnProperty.call(costLabels,key),precision=cost?2:6;
    return <label key={key}>{label}{cost?' (R$)':''}<input className="ds-input" inputMode="decimal"
      required={required} pattern={`(0|[1-9][0-9]{0,9})([.,][0-9]{1,${precision}})?`}
      value={values[key]??''} onChange={e=>{requestId.current=null;setValues({...values,[key]:e.target.value.replace(',','.')});}}/></label>;
  }
  const quantityKeys=(Object.keys(quantityLabels) as (keyof typeof quantityLabels)[]).filter(key=>
    key==='peakKwh'||key==='offPeakKwh'||(unit?.tariff_modality==='BLUE'?/PeakKw$/.test(key):! /PeakKw$/.test(key)));
  const editable=!busy&&!!unitId;
  return <>
    {error?<Alert variant="error">{error}</Alert>:null}{notice?<p role="status">{notice}</p>:null}
    {canReview?<details><summary>Aguardando aprovação · {queue.length}</summary>
      {queue.length?<ul>{queue.map(item=>{
        const chosen=units.find(u=>u.id===item.unit_id);
        return chosen?<li key={item.id}><Button variant="secondary" disabled={busy} onClick={()=>{setCustomer(chosen.customer_id);choose(chosen.id,item.month.slice(0,4));}}>{chosen.company} · {chosen.name} · {item.month} · v{item.version}</Button></li>:null;
      })}</ul>:<p>Nenhum lançamento aguardando conferência.</p>}
    </details>:null}
    <label>Empresa<select className="ds-input" value={customer} disabled={busy} onChange={e=>{setCustomer(e.target.value);choose('');}}>
      <option value="">Selecione a empresa</option>{Array.from(new Map(units.map(u=>[u.customer_id,u.company]))).sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=><option key={id} value={id}>{name}</option>)}
    </select></label>
    <label>Unidade<select className="ds-input" value={unitId} disabled={!customer||busy} onChange={e=>choose(e.target.value)}>
      <option value="">Selecione a unidade</option>{units.filter(u=>u.customer_id===customer).map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
    </select></label>
    <label>Ano<select className="ds-input" disabled={busy} value={year} onChange={e=>choose(unitId,e.target.value)}><option>2025</option><option>2024</option></select></label>
    {canCreate&&unitId?<details open><summary>Novo lançamento</summary>
      <form onSubmit={submit}><fieldset disabled={!editable}>
        <legend>Dados documentados da competência</legend>
        <label>Competência<input className="ds-input" type="month" min={year+'-01'} max={year+'-12'} required
          value={month} onChange={e=>{requestId.current=null;setMonth(e.target.value);}}/></label>
        <label>Dias faturados<input className="ds-input" type="number" min="1" max="62" step="1" value={values.billedDays??''}
          onChange={e=>{requestId.current=null;setValues({...values,billedDays:e.target.value});}}/></label>
        <label>Tabela ACR<select className="ds-input" value={tariffId} onChange={e=>{requestId.current=null;setTariff(e.target.value);}}>
          <option value="">Sem tabela selecionada</option>{tariffs.map(t=><option key={t.id} value={t.id}>v{t.version} · {t.source}</option>)}
        </select></label>
        <p>A demanda registrada é a medição. Quando a fatura não traz a medida, deixe o campo em branco. Informe as parcelas faturáveis ACR quando conhecidas.</p>
        <div className="form-grid">{quantityKeys.map(key=>field(key,quantityLabels[key],key==='peakKwh'||key==='offPeakKwh'))}</div>
        <p>Informe os encargos CCEE separadamente dos valores de TUSD e TE ACL. Registre zero somente quando comprovado.</p>
        <div className="form-grid">{(Object.keys(costLabels) as (keyof typeof costLabels)[]).map(key=>field(key,costLabels[key],
          ['tusd','aclEnergy','ccee','fees'].includes(key)||(!values.aclTaxesIncluded&&['icms','pis','cofins'].includes(key))||(!values.wasteIncluded&&key==='waste')))}</div>
        <label><input type="checkbox" checked={values.aclTaxesIncluded} onChange={e=>{requestId.current=null;setValues({...values,aclTaxesIncluded:e.target.checked});}}/> O ICMS, PIS e COFINS informados já estão incluídos nos valores de TUSD e TE ACL.</label>
        <label><input type="checkbox" checked={values.wasteIncluded} onChange={e=>{requestId.current=null;setValues({...values,wasteIncluded:e.target.checked});}}/> O desperdício informado já está incluído nos custos lançados.</label>
        <label>Referência da fatura, nota fiscal ou planilha conferida<input className="ds-input" required minLength={5} maxLength={1000} value={source} onChange={e=>{requestId.current=null;setSource(e.target.value);}}/></label>
        <label>Justificativa do fechamento manual<textarea className="ds-input" required minLength={20} maxLength={1000} value={reason} onChange={e=>{requestId.current=null;setReason(e.target.value);}}/></label>
        <Button type="submit">Salvar e enviar para aprovação</Button>
      </fieldset></form>
    </details>:null}
    {unitId?<h3>Lançamentos de {year}</h3>:null}
    {unitId&&!rows.length?<p>Nenhum lançamento consultado para este recorte.</p>:null}
    {rows.map(row=><div key={row.id}>
      <p><strong>{statuses[row.state]}</strong></p>
      <ManualHistoryResult row={row} unitName={unit?.name??''} internal/>
      {row.state==='REVIEW'&&canReview?<Decision row={row} onDone={refresh}/>:null}
      {row.state==='RETURNED'&&canCreate?<Button variant="secondary" disabled={busy} onClick={()=>{
        requestId.current=null;setMonth(row.month);setValues(row.input);setSource(row.source_reference??'');setReason(row.justification);
      }}>Aproveitar dados em novo lançamento</Button>:null}
    </div>)}
  </>;
}

export default function ManualHistory() {
  const {context,hasPermission}=useAuth(),[open,setOpen]=useState(false);
  if(!context||context.scope!=='organization'||!hasPermission('60f9690a-145b-4dba-b23f-9f945baca296'))return null;
  const role=context.currentOrganization.role;
  return <Card title="Histórico manual de energia"><details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Registrar e consultar fechamentos de 2024 e 2025</summary>
    <p>Use este formulário para preservar os dados históricos da unidade e publicar a comparação baseada na biblioteca ACR.</p>
    {open?<Workspace key={context.currentOrganization.id+'|'+context.user.id}
      canCreate={hasPermission('beb6ec90-8ba8-40ce-a156-aeef6cc75cce')||(role==='operacional'&&hasPermission('fd8a932f-87c0-4f86-8389-9f30c50e95b7'))}
      canReview={['admin_org','gestor'].includes(role)&&hasPermission('fd8a932f-87c0-4f86-8389-9f30c50e95b7')}/>:null}
  </details></Card>;
}
