'use client';


import TradingPages from './TradingPages';
import {FormEvent,useEffect,useRef,useState} from 'react';


import BackofficeShell from '@/app/components/BackofficeShell';


import ProtectedRoute from '@/app/components/ProtectedRoute';


import {Alert,Button,Card,Input} from '@/app/components/ui';


import {apiRequest} from '@/app/lib/api/client';


import {useAuth} from '@/app/providers';


import styles from './trading.module.css';
import OperationChoice from '@/app/components/OperationChoice';
import TradingAnalysis from './TradingAnalysis';
import {TRADING_QUOTE_REFRESH_MS} from '@/app/lib/trading-quote-comparison';
import TradingClientMonitor from './TradingClientMonitor';
import TradingApprovals from './TradingApprovals';
import TradingConversations from './TradingConversations';
import TradingThanksDialog from './TradingThanksDialog';
import TradingAttachments from './TradingAttachments';
import {CommercialTermsInputs,AnnualReferenceInputs,readCommercialTerms,readAnnualReferences} from '@/app/components/TradingCommercialTerms';
import {SupplyScopeFields,ProposalValidity,ProposalCommercialFields,UnitOfferFields,UnitOffersSummary} from '@/app/components/TradingSupplyFields';
import {brasiliaIso,brasiliaLocal,readSupplyScope,readUnitOffers,readLegacyOffer,validityLabel,dateLabel} from '@/app/lib/trading-supply';
import ReceivedProposals from './ReceivedProposals';
import TradingResendDialog,{canResend,mailStatus,type TradingInvitation} from './TradingResendDialog';


type RecordRow={id:string;kind:'supplier'|'opportunity'|'proposal';parent_id:string|null;status:string;revision:number;data:Record<string,any>;created_at:string;updated_by?:string};


type Comparison={id:string;supplierId:string;rank:number;priceBrlMwh:number;energyMonthlyBrl:number|null;unitName?:string;year?:number;scopeKey?:string;estimatedSavingBrl:number|null;npvBrl:number|null;paybackMonths:number|null;estimateBasis:string};


type State={supportsSupplyV3?:boolean;rows:RecordRow[];canManage:boolean;canManageSuppliers?:boolean;canApprove:boolean;comparisons:{opportunityId:string;rows:Comparison[];historicalRows?:Comparison[]}[]};


const money=(v:number|null)=>v==null?'Base não informada':v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});


const energyLabels:Record<string,string>={CONVENTIONAL:'Convencional',INCENTIVIZED_50:'Incentivada 50%',INCENTIVIZED_100:'Incentivada 100%'};


const statusLabels:Record<string,string>={DRAFT:'Rascunho',ACTIVE:'Ativo',INACTIVE:'Inativo',OPEN:'Aberta',ANALYSIS:'Em análise',RECEIVED:'Recebida',MANAGER_APPROVED:'Aprovada pelo gestor',CLIENT_APPROVED:'Aprovada pelo cliente',CONTRACTED:'Contratada',CLOSED:'Encerrada',DECLINED:'Não participa',REJECTED:'Rejeitada',CANCELLED:'Cancelada'};


function Hub(){


 const {context}=useAuth();const org=!!context&&context.scope!=='global'?context.currentOrganization.id:'';
 const accessKey=JSON.stringify([context?.user?.id,context&&context.scope!=='global'?[...(context.currentOrganization.permissions??[])].sort():[]]);


 const [state,setState]=useState<State|null>(null),[tab,setTab]=useState('dashboard'),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[documents,setDocuments]=useState<any[]>([]),[customers,setCustomers]=useState<any[]>([]),[units,setUnits]=useState<any[]>([]),[customerId,setCustomerId]=useState(''),[unitId,setUnitId]=useState(''),[history,setHistory]=useState<any[]>([]),[period,setPeriod]=useState('month'),[supplierView,setSupplierView]=useState<'cards'|'list'>('cards');


 useEffect(()=>{const select=()=>{if(window.location.hash==='#conversas')setTab('questions');};select();window.addEventListener('hashchange',select);return()=>window.removeEventListener('hashchange',select);},[]);
 const [proposalQuote,setProposalQuote]=useState('');
 const [resendFor,setResendFor]=useState<TradingInvitation|null>(null);
 const [invitations,setInvitations]=useState<any[]>([]),[inviteFor,setInviteFor]=useState<RecordRow|null>(null),[contractFor,setContractFor]=useState<RecordRow|null>(null);const contractDialog=useRef<HTMLDialogElement>(null);const inviteDialog=useRef<HTMLDialogElement>(null);


 const [comparisonRequired,setComparisonRequired]=useState(false);
 const [thanksFor,setThanksFor]=useState<string|null>(null),[supply,setSupply]=useState({start:'',months:12});
 const [responseFor,setResponseFor]=useState<string|null>(null),[workflowRefresh,setWorkflowRefresh]=useState(0);
 const [editing,setEditing]=useState<{kind:RecordRow['kind'];row?:RecordRow;parentId?:string;readOnly?:boolean}|null>(null);const dialog=useRef<HTMLDialogElement>(null);


 async function load(){const [hub,inv]=await Promise.allSettled([apiRequest<State>('/api/v1/trading-hub'),apiRequest<any[]>('/api/v1/trading-hub/invitations')]);if(hub.status==='rejected'){setState(null);throw hub.reason;}setState(hub.value);if(inv.status==='fulfilled'){setInvitations(inv.value);setError('');}else{setInvitations([]);setError('Não foi possível consultar os convites. Atualize o Trading Hub para tentar novamente.');}}


 useEffect(()=>{setState(null);setInvitations([]);setError('');let stop=false;apiRequest<State>('/api/v1/trading-hub').then(v=>{if(!stop)setState(v);}).catch(e=>{if(!stop)setError(e.message);});apiRequest<any[]>('/api/v1/trading-hub/invitations').then(i=>{if(!stop)setInvitations(i);}).catch(()=>{if(!stop)setError('Não foi possível consultar os convites. Atualize o Trading Hub para tentar novamente.');});return()=>{stop=true;};},[org,accessKey]);


 useEffect(()=>{
  if(!org||tab!=='dashboard'||busy)return;
  const abort=new AbortController();let pending=false;
  const refresh=async()=>{
   if(pending||document.visibilityState!=='visible')return;
   pending=true;
   try{const next=await apiRequest<State>('/api/v1/trading-hub',{signal:abort.signal,cache:'no-store'});if(!abort.signal.aborted)setState(next);}
   catch(e){if(!abort.signal.aborted&&[401,403].includes((e as {status?:number})?.status??0))setState(null);}
   finally{pending=false;}
  };
  const timer=setInterval(()=>void refresh(),TRADING_QUOTE_REFRESH_MS);
  const visible=()=>{if(document.visibilityState==='visible')void refresh();};
  document.addEventListener('visibilitychange',visible);
  return()=>{abort.abort();clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
 },[org,accessKey,tab,busy]);
 useEffect(()=>{if(contractFor&&!contractDialog.current?.open)contractDialog.current?.showModal();},[contractFor]);
 useEffect(()=>{if(inviteFor&&!inviteDialog.current?.open)inviteDialog.current?.showModal();},[inviteFor]);


 useEffect(()=>{if(editing&&!dialog.current?.open)dialog.current?.showModal();},[editing]);


 async function open(kind:RecordRow['kind'],row?:RecordRow,parentId?:string){setError('');setComparisonRequired(row?.data.acrMonthlyBrl!=null||row?.data.aclOtherMonthlyBrl!=null);setHistory([]);setSupply({start:row?.data.startMonth??'',months:row?.data.months??12});setCustomerId(row?.data.customerId??'');setUnitId(row?.data.unitId??'');setEditing({kind,row,parentId,readOnly:!(kind==='supplier'?(state?.canManageSuppliers??state?.canManage):state?.canManage)||!!row&&!(['DRAFT','RECEIVED'].includes(row.status)||(kind==='supplier'&&row.status==='ACTIVE'))});try{if(kind!=='supplier')setDocuments(await apiRequest<any[]>('/api/v1/trading-hub/documents'));if(kind==='opportunity')setCustomers(await apiRequest<any[]>('/api/v1/customers'));if(row)setHistory(await apiRequest<any[]>('/api/v1/trading-hub/'+row.id+'/history'));}catch(e){setError(e instanceof Error?e.message:'Falha na consulta.');}}


 useEffect(()=>{setUnits([]);if(!customerId)return;let stop=false;apiRequest<any[]>('/api/v1/consumer-units?customerId='+encodeURIComponent(customerId)).then(v=>{if(!stop)setUnits(v.filter(u=>u.customer_id===customerId));}).catch(e=>{if(!stop)setError(e.message);});return()=>{stop=true;};},[customerId]);


 async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy||!editing)return;const f=new FormData(e.currentTarget),data:Record<string,any>={};f.forEach((v,k)=>{if(k!=='reason'&&!k.startsWith('annualReference_')&&!k.startsWith('unitCnpj_')&&!k.startsWith('unitOffer_')&&!['guaranteeType','guaranteeOther','billingBusinessDaysAfterInvoice','billingMethod','billingMethodOther','commercialNotes','unitIds','supplyVersion','supplyStartDate','supplyEndDate','discloseUnitCnpj'].includes(k))data[k]=String(v).trim();});if(editing.kind==='supplier'){data.quotationContacts=String(data.quotationContacts).split('\n').filter(Boolean).map(line=>{const i=line.lastIndexOf(';');return {name:line.slice(0,i).trim(),email:line.slice(i+1).trim()};});}else{data.documents=f.getAll('documents').map(String);for(const k of ['averageMwhMonth','months','priceBrlMwh','acrMonthlyBrl','aclOtherMonthlyBrl','investmentBrl','discountAnnualPercent'])if(k in data){if(data[k]==='')delete data[k];else data[k]=Number(data[k]);}if(data.purchaseType==='')delete data.purchaseType;}


  if(editing.kind!=='supplier'){try{if(editing.kind==='opportunity'){Object.assign(data,readCommercialTerms(f));if(state?.supportsSupplyV3&&(!editing.row||editing.row.data.supplyVersion===3))Object.assign(data,readSupplyScope(f));else data.annualReferencePrices=readAnnualReferences(f,data.startMonth,data.months);data.expiresAt=brasiliaIso(String(f.get('expiresAt')));}else{data.validUntil=state?.supportsSupplyV3?brasiliaIso(String(f.get('validUntil'))):String(f.get('validUntil'));const parent=state?.rows.find(o=>o.id===(editing.parentId??editing.row?.parent_id));if(parent?.data.supplyVersion===3){data.proposalVersion=3;data.unitOffers=readUnitOffers(f,parent.data);}else if(!editing.row){Object.assign(data,readLegacyOffer(f));}else Object.assign(data,readCommercialTerms(f));}}catch(e){setError((e as Error).message);return;}}
  setBusy(true);setError('');try{await apiRequest('/api/v1/trading-hub/'+editing.kind+(editing.row?'/'+editing.row.id:''),{method:editing.row?'PUT':'POST',body:{data,revision:editing.row?.revision??0,parentId:editing.parentId??editing.row?.parent_id,reason:String(f.get('reason'))}});await load();dialog.current?.close();setEditing(null);setTab(editing.kind);setMessage(editing.kind==='opportunity'?'Cotação salva como rascunho, com histórico e auditoria. Clique em “Solicitar cotação aos fornecedores” para selecionar os fornecedores ativos e enviar os convites. Salvar não envia e-mails.':'Registro salvo com histórico e auditoria.');}catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.');}finally{setBusy(false);}}


 async function transition(row:RecordRow,status:string,reason:string){if(busy)return;setBusy(true);setError('');try{await apiRequest('/api/v1/trading-hub/records/'+row.id+'/transition',{method:'POST',body:{revision:row.revision,status,reason}});await load();setMessage('Estado atualizado com auditoria.');if(status==='MANAGER_APPROVED')setThanksFor(row.id);}catch(e){setError(e instanceof Error?e.message:'Falha na transição.');}finally{setBusy(false);}}


 async function recordContract(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy||!contractFor)return;const f=new FormData(e.currentTarget);setBusy(true);setError('');try{await apiRequest('/api/v1/trading-hub/proposals/'+contractFor.id+'/contract',{method:'POST',body:{revision:contractFor.revision,documentId:String(f.get('documentId')),reference:String(f.get('reference')),reason:String(f.get('reason'))}});await load();contractDialog.current?.close();setMessage('Formalização registrada com evidência e auditoria.');}catch(e){setError(e instanceof Error?e.message:'Falha no registro.');}finally{setBusy(false);}}
 async function dispatch(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy||!inviteFor)return;const f=new FormData(e.currentTarget);setBusy(true);setError('');try{const r=await apiRequest<{results:{email:string;state:string}[]}>('/api/v1/trading-hub/opportunities/'+inviteFor.id+'/dispatch',{method:'POST',body:{supplierIds:f.getAll('supplierIds'),revision:inviteFor.revision}});await load();setMessage(r.results.map(v=>v.email+': '+(v.state==='ACCEPTED'?'aceito pelo Resend':v.state==='UNKNOWN'?'envio não confirmado; confira o histórico':v.state==='REJECTED'?'envio recusado pelo provedor; confira a configuração':'convite já existente')).join(' · '));inviteDialog.current?.close();}catch(e){setError(e instanceof Error?e.message:'Falha no envio.');}finally{setBusy(false);}}


 async function action(path:string){if(busy)return;setBusy(true);setError('');try{await apiRequest('/api/v1/trading-hub/'+path,{method:'POST'});await load();setMessage('Operação registrada. Consulte o estado do convite.');}catch(e){setError(e instanceof Error?e.message:'Falha na operação.');}finally{setBusy(false);}}


 async function downloadFile(id:string){setError('');try{const r=await apiRequest<{url:string}>('/api/v1/trading-hub/files/'+encodeURIComponent(id));const a=document.createElement('a');a.href=r.url;a.rel='noopener noreferrer';a.click();}catch(e){setError(e instanceof Error?e.message:'Arquivo indisponível.');}}


 const rows=state?.rows??[],suppliers=rows.filter(r=>r.kind==='supplier'),opportunities=rows.filter(r=>r.kind==='opportunity'),proposals=rows.filter(r=>r.kind==='proposal');


 const editingParent=opportunities.find(o=>o.id===(editing?.parentId??editing?.row?.parent_id));
 const supplyV3=state?.supportsSupplyV3&&editing?.kind==='opportunity'&&(!editing.row||editing.row.data.supplyVersion===3);
 const input=(key:string,label:string,type='text',required=true)=> <Input key={key} label={label+(required?' *':'')} name={key} type={type} required={required} defaultValue={editing?.row?.data[key]??''} disabled={busy||editing?.readOnly} placeholder={type==='number'?'Ex.: 150,00':'Informe '+label.toLowerCase()} {...(type==='number'?{step:'any',min:0}:{maxLength:editing?.kind==='opportunity'?200:1000})}/>;


 const visible=rows.filter(r=>{const created=new Date(r.created_at),now=new Date();return period==='all'||created.getFullYear()===now.getFullYear()&&(period==='year'||period==='quarter'&&Math.floor(created.getMonth()/3)===Math.floor(now.getMonth()/3)||period==='month'&&created.getMonth()===now.getMonth());});


 return <section className="backoffice-page"><h1>Trading Hub</h1><p>Cotações ACL, fornecedores e comparação de propostas da organização ativa.</p>{error?<Alert variant="error">{error}</Alert>:null}{message?<Alert>{message}</Alert>:null}


 <div className={styles.actions}>{[['dashboard','Dashboard'],['supplier','Fornecedores ACL'],['opportunity','Cotações'],['proposal','Propostas e ranking'],['questions','Perguntas e comentários'],['client-monitor','Visão do cliente']].map(([k,l])=><Button key={k} variant={tab===k?'primary':'secondary'} onClick={()=>setTab(k)}>{l}</Button>)}</div>
 <div className={styles.actions}>{state&&(state.canManageSuppliers??state.canManage)?<Button onClick={()=>void open('supplier')}>Cadastrar fornecedor ACL</Button>:null}<Button variant="secondary" disabled={busy} onClick={()=>void load().catch(e=>{setState(null);setError(e instanceof Error?e.message:'Não foi possível atualizar o Trading Hub.');})}>Atualizar Trading Hub</Button></div>


 {state&&tab==='client-monitor'?<TradingClientMonitor key={org} opportunities={opportunities} canManage={state.canManage}/>:null}
 {state&&tab==='questions'?<TradingConversations key={org} canManage={state.canManage}/>:null}
 {thanksFor?<TradingThanksDialog key={thanksFor} proposalId={thanksFor} onClose={()=>setThanksFor(null)} onDone={setMessage}/>:null}
 {!state&&!error?<p>Carregando Trading Hub…</p>:null}


 {state&&tab==='dashboard'?<><OperationChoice label="Período" value={period} onChange={setPeriod} allowEmpty={false} options={[['month','Mensal'],['quarter','Trimestral'],['year','Anual'],['all','Cumulativo']].map(([value,label])=>({value,label}))}/><div className={styles.grid}><Card title="Recebidas"><strong>{visible.filter(r=>r.kind==='proposal'&&r.status!=='DECLINED').length}</strong></Card><Card title="Cotações abertas"><strong>{visible.filter(r=>r.kind==='opportunity'&&r.status==='OPEN').length}</strong></Card><Card title="Não participam"><strong>{visible.filter(r=>r.status==='DECLINED').length}</strong></Card></div><TradingAnalysis organizationId={org} rows={rows} receivedIds={visible.filter(r=>r.kind==='proposal').map(r=>r.id)}/></>:null}


 {state&&tab==='supplier'?<><div className={styles.actions}><div role="group" aria-label="Visualização dos fornecedores"><Button variant={supplierView==='cards'?'primary':'secondary'} aria-pressed={supplierView==='cards'} onClick={()=>setSupplierView('cards')}>Cartões</Button><Button variant={supplierView==='list'?'primary':'secondary'} aria-pressed={supplierView==='list'} onClick={()=>setSupplierView('list')}>Lista</Button></div></div><TradingPages rows={suppliers} label="Páginas de fornecedores">{pageRows=>supplierView==='list'?<div style={{overflowX:'auto'}}><table className={styles.table} aria-label="Lista de fornecedores ACL"><thead><tr>{['Nome fantasia','Razão social','CNPJ','Cidade / UF','Situação','Versão','Ações'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{pageRows.map(s=><tr key={s.id}><td style={{overflowWrap:'anywhere'}}>{s.data.tradeName}</td><td style={{overflowWrap:'anywhere'}}>{s.data.legalName}</td><td>{s.data.cnpj}</td><td>{s.data.city}/{s.data.state}</td><td>{statusLabels[s.status]}</td><td>{s.revision}</td><td><Button variant="secondary" aria-label={'Abrir cadastro de '+s.data.tradeName} onClick={()=>void open('supplier',s)}>Abrir cadastro</Button>{(state.canManageSuppliers??state.canManage)&&s.status==='DRAFT'?<Button disabled={busy} onClick={()=>void transition(s,'ACTIVE','Cadastro do fornecedor conferido pelo backoffice')}>Ativar fornecedor</Button>:null}</td></tr>)}</tbody></table></div>:<div className={styles.grid}>{pageRows.map(s=><Card key={s.id} title={s.data.tradeName}><p>{s.data.legalName}</p><p>CNPJ {s.data.cnpj} · {s.data.city}/{s.data.state}</p><p>{statusLabels[s.status]} · versão {s.revision}</p><Button variant="secondary" onClick={()=>void open('supplier',s)}>Abrir cadastro</Button>{(state.canManageSuppliers??state.canManage)&&s.status==='DRAFT'?<Button disabled={busy} onClick={()=>void transition(s,'ACTIVE','Cadastro do fornecedor conferido pelo backoffice')}>Ativar fornecedor</Button>:null}</Card>)}</div>}</TradingPages>{!suppliers.length?<p>Nenhum fornecedor cadastrado neste acesso.</p>:null}</>:null}


 {state&&tab==='opportunity'?<>{state.canManage?<Button onClick={()=>void open('opportunity')}>Nova cotação</Button>:null}<TradingPages rows={opportunities} label="Páginas de cotações">{pageRows=><div className={styles.grid}>{pageRows.map(o=><Card key={o.id} title={o.data.title}><p>Identificador: {o.id}</p><p>{o.data.distributor} · {o.data.submarket} · {o.data.averageMwhMonth} MWh/mês</p><p>{energyLabels[o.data.energyType]} · {o.data.months} meses a partir de {o.data.startMonth}</p><p>{statusLabels[o.status]} · expira {new Date(o.data.expiresAt).toLocaleString('pt-BR')}</p><Button variant="secondary" onClick={()=>void open('opportunity',o)}>Abrir cotação</Button>{Date.parse(o.data.expiresAt)<=Date.now()?<p role="status">Prazo expirado · ações encerradas. Crie uma nova cotação para outra rodada.</p>:null}{state.canManage&&Date.parse(o.data.expiresAt)>Date.now()&&['DRAFT','OPEN'].includes(o.status)?<Button disabled={busy} onClick={()=>setInviteFor(o)}>Solicitar cotação aos fornecedores</Button>:null}{state.canManage&&Date.parse(o.data.expiresAt)>Date.now()&&['DRAFT','OPEN','ANALYSIS'].includes(o.status)?<Button disabled={busy} onClick={()=>setResponseFor(o.id)}>Registrar proposta recebida</Button>:null}</Card>)}</div>}</TradingPages></>:null}


 {state&&tab==='proposal'?<><label>Filtrar por cotação<select className="ds-input" value={proposalQuote} onChange={e=>setProposalQuote(e.target.value)}><option value="">Todas as cotações</option>{opportunities.map(o=><option key={o.id} value={o.id}>{o.data.title} · {o.id.slice(0,8)}</option>)}</select></label><TradingPages key={proposalQuote} rows={opportunities.filter(o=>!proposalQuote||o.id===proposalQuote)} label="Páginas do ranking">{pageRows=>pageRows.map(o=><Card key={o.id} title={o.data.title}><p>Cotação {o.id}</p><p>{o.data.supplyVersion===3?`${dateLabel(o.data.supplyStartDate)} a ${dateLabel(o.data.supplyEndDate)} · ${o.data.unitSnapshots?.map((u:any)=>u.name).join(', ')}`:`${o.data.months} meses a partir de ${o.data.startMonth}`}</p><p>Ranking nominal por unidade e ano. Rodadas encerradas mantêm o ranking histórico; preços vencidos não podem ser aceitos. A aprovação considera a proposta completa.</p><div style={{overflowX:'auto'}}><table className={styles.table}><thead><tr><th>Unidade / ano</th><th>Ranking</th><th>Fornecedor</th><th>R$/MWh</th><th>Energia/mês</th><th>Economia estimada</th></tr></thead><tbody>{(state.comparisons.find(c=>c.opportunityId===o.id)?.rows.length?state.comparisons.find(c=>c.opportunityId===o.id)?.rows:state.comparisons.find(c=>c.opportunityId===o.id)?.historicalRows)?.map(p=><tr key={p.id+(p.scopeKey??'')}><td>{p.unitName??'Unidade da cotação'} {p.year??''}</td><td>{p.rank}</td><td>{suppliers.find(s=>s.id===p.supplierId)?.data.tradeName??'Fornecedor'}</td><td>{money(p.priceBrlMwh)}</td><td>{money(p.energyMonthlyBrl)}</td><td>{money(p.estimatedSavingBrl)}</td></tr>)}</tbody></table></div><p className={styles.small}>Compare tributos, volume, garantias e condições. Não são calculadas economias por unidade sem base financeira individual.</p><h3>Propostas e anexos exclusivos desta cotação</h3><TradingPages rows={proposals.filter(p=>p.parent_id===o.id)} label={"Páginas de propostas de "+o.data.title}>{pageProposals=>pageProposals.map(p=><article key={p.id} className="ds-card"><h4>{suppliers.find(s=>s.id===p.data.supplierId)?.data.tradeName??'Fornecedor'} · {p.status==='CANCELLED'&&p.updated_by==='system:trading-expiry'?'Prazo encerrado · histórico preservado':statusLabels[p.status]}</h4><p>Cotação: {o.data.title} · {o.id.slice(0,8)} / proposta {p.id.slice(0,8)}</p><p>Validade: {validityLabel(p.data.validUntil)}</p>{p.data.proposalVersion===3?<UnitOffersSummary data={p.data} opportunity={o.data}/>:<p>{money(p.data.priceBrlMwh)}/MWh</p>}<TradingAttachments key={p.id+JSON.stringify(p.data.documents??[])} proposal={p} context={o.data.title+' · '+o.id.slice(0,8)}/>{state.canManage&&['MANAGER_APPROVED','CLIENT_APPROVED'].includes(p.status)?<Button variant="secondary" disabled={busy} onClick={()=>setThanksFor(p.id)}>Enviar agradecimento aos não selecionados</Button>:null}<Button variant="secondary" onClick={()=>void open('proposal',p)}>Abrir proposta</Button>{state.canManage&&p.status==='RECEIVED'?<Button disabled={busy} onClick={()=>void transition(p,'ANALYSIS','Proposta encaminhada para análise comercial')}>Em análise</Button>:null}{state.canApprove&&p.status==='ANALYSIS'?<Button disabled={busy} onClick={()=>void transition(p,'MANAGER_APPROVED','Proposta revisada pelo gestor; aguardando decisão do cliente')}>Aprovação interna</Button>:null}</article>)}</TradingPages>{!proposals.some(p=>p.parent_id===o.id)?<p>Nenhuma proposta recebida nesta cotação.</p>:null}</Card>)}</TradingPages></>:null}
 {state&&tab==='opportunity'?<Card title="Acompanhamento dos convites"><Button variant="secondary" disabled={busy} onClick={()=>void load().catch(e=>setError(e instanceof Error?e.message:'Falha na consulta dos convites.'))}>Atualizar convites</Button><p className={styles.small}>Reenvio exige convite pendente e vigente. Intervalo mínimo: 60 segundos; se o envio ainda estiver em execução, aguarde até 2 minutos e atualize o acompanhamento.</p><TradingPages rows={invitations} label="Páginas de convites">{pageRows=><div style={{overflowX:'auto'}}><table className={styles.table}><thead><tr><th>Contato</th><th>Cotação</th><th>Resposta</th><th>Envio</th><th>Expiração</th><th>Ação</th></tr></thead><tbody>{pageRows.map(i=><tr key={i.id}><td>{i.email}</td><td>{opportunities.find(o=>o.id===i.opportunity_id)?.data.title}</td><td>{({PENDING:'Pendente',RESPONDED:'Recebida',DECLINED:'Não participa',APPROVED:'Cliente aprovou',REVOKED:'Revogado'} as Record<string,string>)[i.state]}{['PENDING','RESPONDED','DECLINED'].includes(i.state)&&Date.parse(i.expires_at)<=Date.now()?' · expirado':''}</td><td>{mailStatus(i)}</td><td>{new Date(i.expires_at).toLocaleString('pt-BR')}</td><td>{state.canManage&&(i.kind!=='CLIENT'||state.canApprove)&&i.state==='PENDING'?<Button variant="secondary" disabled={busy||!canResend(i)} onClick={()=>setResendFor(i)}>Reenviar convite</Button>:null}{state.canManage&&(i.state==='PENDING'||i.kind==='SUPPLIER'&&['RESPONDED','DECLINED'].includes(i.state))?<Button variant="secondary" disabled={busy} onClick={()=>void action('invitations/'+i.id+'/revoke')}>Revogar</Button>:null}</td></tr>)}</tbody></table></div>}</TradingPages></Card>:null}


 {resendFor?<TradingResendDialog invitation={resendFor} title={opportunities.find(o=>o.id===resendFor.opportunity_id)?.data.title??'Cotação'} onClose={()=>setResendFor(null)} onDone={async text=>{setMessage(text);await load();}}/>:null}
 <dialog ref={contractDialog} className={styles.dialog} onClose={()=>setContractFor(null)} onCancel={e=>{if(busy)e.preventDefault();}}><div className={styles.header}><h2>Registrar formalização da contratação</h2><Button variant="secondary" disabled={busy} onClick={()=>contractDialog.current?.close()}>Fechar</Button></div>{error?<Alert variant="error">{error}</Alert>:null}<p>Informe o documento verificado do contrato já formalizado, pertencente ao cliente e à unidade desta cotação.</p><form onSubmit={recordContract}><label>Documento do contrato *<select name="documentId" className="ds-input" required disabled={busy}><option value="">Selecione</option>{documents.filter(d=>{const o=opportunities.find(o=>o.id===contractFor?.parent_id);return d.customer_id===o?.data.customerId&&d.consumer_unit_id===o?.data.unitId;}).map(d=><option key={d.id} value={d.id}>{d.original_filename}</option>)}</select></label><Input label="Referência do contrato *" name="reference" required minLength={3} maxLength={200} disabled={busy}/><Input label="Justificativa para auditoria *" name="reason" required minLength={3} maxLength={500} disabled={busy}/><Button type="submit" disabled={busy}>Registrar contratação formalizada</Button></form></dialog>
 <dialog ref={inviteDialog} className={styles.dialog} onClose={()=>setInviteFor(null)} onCancel={e=>{if(busy)e.preventDefault();}}><div className={styles.header}><h2>Solicitar cotação · {inviteFor?.data.title}</h2><Button variant="secondary" disabled={busy} onClick={()=>inviteDialog.current?.close()}>Fechar</Button></div>{error?<Alert variant="error">{error}</Alert>:null}<form onSubmit={dispatch}><p>Selecione fornecedores ativos. O convite será enviado aos contatos de cotação cadastrados, com acesso por e-mail verificado e prazo da oportunidade.</p>{suppliers.filter(s=>s.status==='ACTIVE').map(s=><label key={s.id} style={{display:'block',padding:8}}><input type="checkbox" name="supplierIds" value={s.id} disabled={busy}/> {s.data.tradeName} · {s.data.quotationContacts.map((c:any)=>c.email).join(', ')}</label>)}<Button type="submit" disabled={busy}>{busy?'Solicitando…':'Enviar convites de cotação'}</Button></form></dialog>


 <dialog ref={dialog} className={styles.dialog} aria-labelledby="trading-form-title" onCancel={e=>{if(busy)e.preventDefault();}} onClose={()=>{setEditing(null);setHistory([]);}}><div className={styles.header}><h2 id="trading-form-title">{editing?.kind==='supplier'?'Fornecedor ACL':editing?.kind==='opportunity'?'Cotação ACL':'Proposta comercial'}</h2><Button variant="secondary" disabled={busy} onClick={()=>dialog.current?.close()}>Fechar</Button></div>{error?<Alert variant="error">{error}</Alert>:null}{editing?<form key={editing.row?.id??editing.kind} className={styles.form} onSubmit={save} onInput={e=>{if(editing.kind==='opportunity'){const form=e.currentTarget;setComparisonRequired(['acrMonthlyBrl','aclOtherMonthlyBrl'].some(name=>(form.elements.namedItem(name) as HTMLInputElement|null)?.value.trim()!==''));}}}><p className={styles.wide}>* Campo obrigatório.{editing.kind==='opportunity'?' Cadastre a referência de preço desejado ACL por ano de fornecimento antes do envio. Salvar cria o rascunho; o envio exige selecionar e confirmar os fornecedores.':''}</p>


 {editing.kind==='supplier'?<>{[['legalName','Razão social'],['tradeName','Nome fantasia'],['cnpj','CNPJ'],['phone','Telefone'],['administrativeEmail','E-mail administrativo'],['administrativeContact','Contato administrativo'],['address','Endereço'],['city','Cidade'],['state','Estado']].map(([k,l])=>input(k,l,k==='administrativeEmail'?'email':'text'))}<label className={styles.wide}>Contatos de cotação * — uma linha por contato: Nome; e-mail<textarea className="ds-input" name="quotationContacts" required maxLength={8000} rows={4} disabled={busy||editing.readOnly} defaultValue={editing.row?.data.quotationContacts?.map((c:any)=>c.name+'; '+c.email).join('\n')??''}/></label></>:<>


 {editing.kind==='opportunity'?<>{input('title','Título da oportunidade')}<label>Cliente *<select className="ds-input" name="customerId" required value={customerId} disabled={busy||editing.readOnly} onChange={e=>{setCustomerId(e.target.value);setUnitId('');}}><option value="">Selecione</option>{customers.map(c=><option key={c.id} value={c.id}>{c.company_name}</option>)}</select></label>{supplyV3?<SupplyScopeFields key={customerId} data={editing.row?.data} units={units} customer={customers.find(c=>c.id===customerId)} disabled={busy||editing.readOnly} onAnchor={setUnitId}/>:<label>Unidade consumidora *<select className="ds-input" name="unitId" required value={unitId} onChange={e=>setUnitId(e.target.value)} disabled={busy||editing.readOnly}><option value="">Selecione</option>{units.map(u=><option key={u.id} value={u.id}>{u.name} · {u.consumer_unit_number}</option>)}</select></label>}{input('distributor','Distribuidora')}<label>Submercado *<select className="ds-input" name="submarket" defaultValue={editing.row?.data.submarket??'SE_CO'} disabled={busy||editing.readOnly}>{['SE_CO','S','NE','N'].map(v=><option key={v}>{v}</option>)}</select></label>{input('averageMwhMonth',supplyV3?'Consumo médio total das unidades (MWh/mês)':'Consumo médio (MWh/mês)','number')}{!supplyV3?<><Input label="Início do fornecimento *" name="startMonth" type="month" required value={supply.start} onChange={e=>setSupply(v=>({...v,start:e.target.value}))} disabled={busy||editing.readOnly}/><Input label="Prazo (meses) *" name="months" type="number" min={1} max={600} step={1} required value={supply.months} onChange={e=>setSupply(v=>({...v,months:Number(e.target.value)}))} disabled={busy||editing.readOnly}/><AnnualReferenceInputs start={supply.start} months={supply.months} data={editing.row?.data} disabled={busy||editing.readOnly}/></>:null}<CommercialTermsInputs data={editing.row?.data} disabled={busy||editing.readOnly}/><OperationChoice label="Tipo de compra — classificação da cotação" name="purchaseType" defaultValue={editing.row?.data.purchaseType??''} disabled={busy||editing.readOnly} placeholder="Não informado" options={[{value:'AVULSA',label:'Avulsa · compra bilateral'},{value:'CONTRATO',label:'Contrato'}]}/><Input label="Prazo final da rodada e dos convites · Brasília *" name="expiresAt" type="datetime-local" required disabled={busy||editing.readOnly} defaultValue={editing.row?.data.expiresAt?brasiliaLocal(editing.row.data.expiresAt):''}/>{input('acrMonthlyBrl','Base mensal ACR (R$) — opcional','number',false)}{input('aclOtherMonthlyBrl','Demais custos ACL mensais (R$) — opcional','number',false)}<Input label={comparisonRequired?'Memória das bases ACR e demais custos ACL *':'Memória das bases financeiras — opcional'} name="comparisonBasis" required={comparisonRequired} minLength={comparisonRequired?10:undefined} maxLength={1000} defaultValue={editing.row?.data.comparisonBasis??''} disabled={busy||editing.readOnly}/><p className={styles.wide}>Ao informar uma base de comparação, descreva sua fonte e as premissas em 10 a 1.000 caracteres. Essas bases financeiras preservam o cálculo de economia. A referência desejada em R$/MWh é cadastrada separadamente acima.</p>{input('investmentBrl','Investimento inicial (R$) — opcional','number',false)}{input('discountAnnualPercent','Taxa de desconto anual (%) — opcional','number',false)}</>:<><label>Fornecedor *<select className="ds-input" name="supplierId" required defaultValue={editing.row?.data.supplierId??''} disabled={busy||editing.readOnly}><option value="">Selecione</option>{suppliers.filter(s=>s.status==='ACTIVE').map(s=><option key={s.id} value={s.id}>{s.data.tradeName}</option>)}</select></label><ProposalValidity withTime={!!state?.supportsSupplyV3} data={editing.row?.data} disabled={busy||editing.readOnly}/>{editingParent?.data.supplyVersion===3?<UnitOfferFields opportunity={editingParent.data} data={editing.row?.data} disabled={busy||editing.readOnly}/>:editing.row?<>{input('priceBrlMwh','Preço de energia (R$/MWh)','number')}<CommercialTermsInputs data={editing.row.data} disabled={busy||editing.readOnly}/>{[['modulation','Modulação'],['guarantees','Garantias'],['conditions','Condições comerciais']].map(([k,l])=>input(k,l))}</>:<>{input('priceBrlMwh','Preço de energia (R$/MWh)','number')}<ProposalCommercialFields disabled={busy||editing.readOnly}/></>}</>}


 <label>Tipo de energia *<select className="ds-input" name="energyType" defaultValue={editing.row?.data.energyType??'CONVENTIONAL'} disabled={busy||editing.readOnly}>{Object.entries(energyLabels).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label><label>Anexos verificados — opcional<select className="ds-input" name="documents" multiple defaultValue={editing.row?.data.documents??[]} disabled={busy||editing.readOnly}>{documents.filter(d=>{const o=editing.kind==='proposal'?opportunities.find(o=>o.id===(editing.parentId??editing.row?.parent_id)):null;return d.customer_id===(o?.data.customerId??customerId)&&d.consumer_unit_id===(o?.data.unitId??unitId);}).map(d=><option key={d.id} value={d.id}>{d.original_filename}</option>)}</select></label></>}


 {!editing.readOnly&&(editing.kind==='supplier'?(state?.canManageSuppliers??state?.canManage):state?.canManage)?<><Input label="Justificativa para auditoria *" name="reason" required minLength={3} maxLength={500} disabled={busy}/><Button type="submit" disabled={busy}>{busy?'Salvando…':'Salvar registro'}</Button></>:null}</form>:null}{history.length?<details><summary>Histórico e auditoria ({history.length})</summary>{history.map(h=><p key={h.id}>Versão {h.revision} · {h.action} · {new Date(h.recorded_at).toLocaleString('pt-BR')} · {h.reason}</p>)}</details>:null}</dialog>


 {responseFor?<ReceivedProposals opportunityId={responseFor} rows={state?.rows??[]} invitations={invitations} onClose={()=>setResponseFor(null)} onDone={()=>{void load();setWorkflowRefresh(v=>v+1);}}/>:null}
 <TradingApprovals canManage={!!state?.canManage} refreshKey={workflowRefresh}/>
 </section>;


}


export default function Page(){const {context}=useAuth();return <ProtectedRoute><BackofficeShell>{!!context&&context.scope!=='global'?<Hub key={context.currentOrganization.id}/>:<section className="backoffice-page"><h1>Trading Hub</h1><p>Selecione uma organização pela operação administrativa. O módulo exige licença vigente com Trading Hub habilitado.</p></section>}</BackofficeShell></ProtectedRoute>;}


