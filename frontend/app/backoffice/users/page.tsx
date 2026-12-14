'use client';
import UserAccessGovernance,{PermissionOptions,type AccessCatalog} from './UserAccessGovernance';
import NotificationAction,{notificationMessage} from './NotificationAction';
import PortalCustomerAccess from './PortalCustomerAccess';
import StatusAction from './StatusAction';
import RecoveryAction from './RecoveryAction';
import {FormEvent,useEffect,useRef,useState} from 'react';
import BackofficeShell from '@/app/components/BackofficeShell';
import ProtectedRoute from '@/app/components/ProtectedRoute';
import {Alert,Button,Input} from '@/app/components/ui';
import {apiRequest} from '@/app/lib/api/client';
import {getUsers,type OrganizationUser,type OrganizationUserAuthentication,type OrganizationUserRole} from '@/app/lib/api/users';
import {useAuth} from '@/app/providers';
import DocumentDialog from '../documents/DocumentDialog';
import styles from './users.module.css';
const labels:Record<string,string>={admin_org:'Administrador da organização',gestor:'Gestor',operacional:'Operador',consulta:'Consulta (leitura)'};
const portalAccessLabels: Record<OrganizationUserAuthentication['state'], string> = {
 PENDING:'Convite pendente', CONFIRMED:'E-mail confirmado', UNCONFIRMED:'E-mail pendente',
 BLOCKED:'Conta bloqueada', UNAVAILABLE:'Não disponível',
};
const dateTime=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
const displayDate=(value:string|null|undefined,fallback='Não informado')=>{
 const time=value?Date.parse(value):NaN;
 return Number.isFinite(time)?dateTime.format(time):fallback;
};
function Users(){
 const {hasPermission,context}=useAuth();
 const [modalOpen,setModalOpen]=useState(false);
 const [catalog,setCatalog]=useState<AccessCatalog|null>(null),[inviteRole,setInviteRole]=useState(''),[inviteCustomer,setInviteCustomer]=useState('');
 const inviteAttempt=useRef<{key:string;id:string}|null>(null);
 const [rows,setRows]=useState<OrganizationUser[]>([]),[roles,setRoles]=useState<OrganizationUserRole[]>([]),[editing,setEditing]=useState<OrganizationUser|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [search,setSearch]=useState(''),[selectedUserId,setSelectedUserId]=useState<string|null>(null);
 const [activeTab,setActiveTab]=useState<'users'|'permissions'|'portal'>('users');
 const [authentication,setAuthentication]=useState<OrganizationUserAuthentication[]|null>(null),[accessRevision,setAccessRevision]=useState(0);
 const [portalCustomers,setPortalCustomers]=useState<{id:string;company_name:string}[]>([]);
 const canAdmin=context?.scope==='organization'&&(context.accessMode==='platform_operation'||context.currentOrganization.role==='admin_org');
 const portalInvite=process.env.NEXT_PUBLIC_CLIENT_PORTAL_LICENSES_ENABLED==='true';
 useEffect(()=>{if(!portalInvite)return;let cancelled=false;apiRequest<{available:boolean;enabled:boolean;licenses:{customer_id:string;status:string;starts:string;ends:string;customers?:{company_name:string}}[]}>('/api/v1/licenses/portal').then(r=>{if(!cancelled&&r.available&&r.enabled){const today=new Date().toISOString().slice(0,10);setPortalCustomers(r.licenses.filter(l=>l.status==='ACTIVE'&&l.starts<=today&&l.ends>=today).map(l=>({id:l.customer_id,company_name:l.customers?.company_name||l.customer_id})));}}).catch(()=>{if(!cancelled)setPortalCustomers([]);});return()=>{cancelled=true;};},[portalInvite]);
 const view=hasPermission('f60e405e-f120-4420-a563-691162504b15');
 const deactivate=canAdmin&&hasPermission('4c53c778-69c6-4994-b12f-c74a6867ca63');
 const invite=canAdmin&&hasPermission('94f57d38-0438-43c5-81bc-5544ab53912a'),update=canAdmin&&hasPermission('5f91d918-8def-4bc1-b6c7-37e1ff2d14e2');
 useEffect(()=>{if(!invite)return;let live=true;apiRequest<AccessCatalog>('/api/v1/admin/user-requests/catalog',{cache:'no-store'}).then(c=>{if(live)setCatalog(c);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[invite]);
 useEffect(()=>{let cancelled=false;if(!view)return;Promise.all([getUsers(),apiRequest<OrganizationUserRole[]>('/api/v1/admin/users/roles')]).then(([u,r])=>{if(!cancelled){setRows(u);setRoles(r);}}).catch(e=>{if(!cancelled)setError(e.message);}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;};},[view]);
 useEffect(()=>{
  if(!view)return;
  let live=true;
  void apiRequest<OrganizationUserAuthentication[]>('/api/v1/admin/users/authentication-status',{cache:'no-store'}).then(result=>{if(live)setAuthentication(Array.isArray(result)?result:null);}).catch(()=>{if(live)setAuthentication(null);});
  return()=>{live=false;};
 },[view,accessRevision]);
 async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy)return;const form=e.currentTarget,f=new FormData(form);setBusy(true);setError('');setMessage('');
 try{
 const name=[String(f.get('firstName')||'').trim(),String(f.get('lastName')||'').trim()].filter(Boolean).join(' ');
 if(name.length<2||name.length>120)throw new Error('Primeiro nome e sobrenome devem totalizar entre 2 e 120 caracteres.');
 const details={name,affiliationType:editing&&!canAdmin?editing.affiliationType:String(f.get('affiliationType'))};
 if(editing){await apiRequest(`/api/v1/admin/users/${encodeURIComponent(editing.userId)}/details`,{method:'PATCH',body:details});setMessage('Dados do usuário atualizados nesta organização.');}
 else {if(!catalog||!inviteRole)throw new Error('Aguarde o catálogo de permissões e selecione a função.');const proposal={...details,permissionIds:f.getAll('permissionId').map(String).sort(),email:String(f.get('email')||'').trim(),roleId:inviteRole,...(inviteCustomer?{customerId:inviteCustomer,portalUnitIds:f.getAll('portalUnitId').map(String).sort()}:{})};const key=JSON.stringify(proposal);if(inviteAttempt.current?.key!==key)inviteAttempt.current={key,id:crypto.randomUUID()};const r=await apiRequest<{pendingApproval?:boolean;provisioningPath:string;notificationStatus?:string}>('/api/v1/admin/users/invite',{method:'POST',body:{...proposal,requestId:inviteAttempt.current.id}});if(r.pendingApproval)setActiveTab('permissions');setMessage(r.pendingApproval?'Convite preparado. Confira o acesso e confirme a decisão administrativa para enviá-lo.':r.provisioningPath==='new_identity'?'Convite solicitado ao serviço de autenticação. O destinatário deve abrir o e-mail para definir sua senha. Confira também a pasta de spam.':'Usuário existente vinculado a esta organização. '+notificationMessage(r.notificationStatus));}
 if(editing)setRows(await getUsers());setEditing(null);setModalOpen(false);form.reset();
 }catch(ex){setError(ex instanceof Error?ex.message:'Não foi possível salvar.');}finally{setBusy(false);}}
 if(!view)return <p>Você não possui permissão para consultar usuários.</p>;
 const nameParts=(editing?.name?.trim()||'').split(/\s+/);
 const canManagePortal=invite&&hasPermission('8c5673e4-115c-4ab7-bb11-3b410eddcad3');
 const searchName=search.trim().toLocaleLowerCase('pt-BR');
 const visibleUsers=rows.filter(user=>!searchName||user.name?.toLocaleLowerCase('pt-BR').includes(searchName)||user.email.toLowerCase().includes(searchName))
  .sort((a,b)=>(a.name||a.email).localeCompare(b.name||b.email,'pt-BR'));
 const selected=rows.find(user=>user.userId===selectedUserId);
 const access=authentication?.find(entry=>entry.userId===selectedUserId);
 const assignable=selected&&roles.some(role=>role.id===selected.role.id);
 const active=selected?.membershipStatus==='active';
 const pending=access?.state==='PENDING';
 const confirmed=access?.state==='CONFIRMED';
 const invitationLabel=confirmed&&access.invitedAt?'Convite aceito':portalAccessLabels[access?.state??'UNAVAILABLE'];
 return <section className="backoffice-page">
  <header className={styles.header}><h1>Usuários da organização</h1>{invite?<Button disabled={busy||modalOpen} onClick={()=>{setSelectedUserId(null);setEditing(null);setInviteRole('');setInviteCustomer('');inviteAttempt.current=null;setError('');setMessage('');setModalOpen(true);}}>Inserir usuário</Button>:null}</header>
  {catalog||canManagePortal?<nav className={styles.sections} aria-label="Seções de gestão de usuários">
   <Button type="button" variant={activeTab==='users'?'primary':'secondary'} aria-pressed={activeTab==='users'} onClick={()=>setActiveTab('users')}>Usuários</Button>
   {catalog?<Button type="button" variant={activeTab==='permissions'?'primary':'secondary'} aria-pressed={activeTab==='permissions'} onClick={()=>setActiveTab('permissions')}>Autorizações</Button>:null}
   {canManagePortal?<Button type="button" variant={activeTab==='portal'?'primary':'secondary'} aria-pressed={activeTab==='portal'} onClick={()=>setActiveTab('portal')}>Acessos do Portal</Button>:null}
  </nav>:null}
 {error&&!modalOpen?<Alert variant="error">{error}</Alert>:null}{message?<Alert>{message}</Alert>:null}
 {modalOpen&&(editing?update:invite)?<DocumentDialog label={editing?'Editar usuário':'Inserir usuário'} busy={busy} onClose={()=>{setModalOpen(false);setEditing(null);setError('');}}><header className={styles.header}><h2>{editing?'Editar usuário':'Inserir usuário'}</h2><Button variant="secondary" disabled={busy} onClick={()=>{setModalOpen(false);setEditing(null);setError('');}}>Fechar</Button></header>{error?<Alert variant="error">{error}</Alert>:null}<form className="organizations-create__form" key={editing?.userId||'invite'} onSubmit={save}>
 <div className={styles.nameFields}><Input label="Primeiro nome" name="firstName" autoComplete="given-name" minLength={1} maxLength={120} required defaultValue={nameParts[0]||''} disabled={busy}/><Input label="Sobrenome" name="lastName" autoComplete="family-name" minLength={1} maxLength={120} required defaultValue={nameParts.slice(1).join(' ')} disabled={busy}/></div><p>O nome e o sobrenome compõem a identificação nesta organização. Cadastre os nomes reais, sem usar a função como nome.</p>
 {!editing?<Input label="E-mail" name="email" type="email" maxLength={254} required disabled={busy}/>:<p>{editing.email}</p>}
 <label>Função<select className="ds-input" name="roleId" required defaultValue={editing?.role.id||''} disabled={busy||!!editing} onChange={e=>setInviteRole(e.target.value)}><option value="" disabled>Selecione</option>{editing && !roles.some(r=>r.id===editing.role.id)?<option value={editing.role.id}>{labels[editing.role.name]||editing.role.name} (função atual)</option>:null}{roles.map(r=><option key={r.id} value={r.id}>{labels[r.name]||r.name}</option>)}</select></label>
 {!editing&&catalog?<PermissionOptions catalog={catalog} roleId={inviteRole} disabled={busy}/>:null}{editing?<p>Para alterar a função ou as permissões, use “Autorizações e permissões por usuário”.</p>:null}
 <label>Vínculo<select className="ds-input" name="affiliationType" required defaultValue={editing?.affiliationType||''} disabled={busy||!!editing&&!canAdmin}><option value="" disabled>Selecione</option><option value="internal">Interno à organização</option><option value="external">Externo / consultor</option></select></label>
 {!editing&&portalInvite?<label>Cliente inicial do Portal<select className="ds-input" name="customerId" value={inviteCustomer} onChange={e=>setInviteCustomer(e.target.value)} disabled={busy}><option value="">Usuário do Backoffice / sem vínculo de Portal</option>{portalCustomers.map(c=><option key={c.id} value={c.id}>{c.company_name}</option>)}</select><small>Para o Portal, selecione a empresa licenciada, a função Consulta e vínculo Externo. Cada vínculo ativo consome uma vaga do plano.</small></label>:null}
 {!editing&&inviteCustomer&&catalog?<fieldset key={inviteCustomer} disabled={busy}><legend>Unidades autorizadas no Portal</legend>{catalog.units.filter(u=>u.customer_id===inviteCustomer).map(u=><label key={u.id} style={{display:'block',padding:6}}><input type="checkbox" name="portalUnitId" value={u.id}/>{u.name} · {u.consumer_unit_number}</label>)}<p>Marque somente as unidades que serão liberadas após aprovação. Novas unidades exigirão nova autorização.</p></fieldset>:null}
 {!editing?<p>Para uma pessoa já cadastrada, este formulário adiciona somente o vínculo e a função nesta organização. Não altera seu perfil nas demais. Será solicitado o envio de um aviso de boas-vindas e a pessoa continuará usando o login atual. Para contas novas, o convite orienta a definir a senha pessoal. A confirmação do provedor não comprova entrega na caixa de entrada.</p>:null}
 <div className={styles.actions}><Button type="submit" disabled={busy||!roles.length||!editing&&(!catalog||!inviteRole)}>{busy?'Salvando...':editing?'Salvar alterações':'Preparar convite para conferir'}</Button><Button type="button" variant="secondary" disabled={busy} onClick={()=>{setModalOpen(false);setEditing(null);setError('');}}>Cancelar</Button></div>
 </form></DocumentDialog>:null}
 {activeTab==='permissions'&&catalog?<UserAccessGovernance catalog={catalog} users={rows} onChanged={async()=>{setRows(await getUsers());setAccessRevision(value=>value+1);setCatalog(await apiRequest<AccessCatalog>('/api/v1/admin/user-requests/catalog',{cache:'no-store'}));}}/>:null}
 {activeTab==='portal'&&canManagePortal?<PortalCustomerAccess/>:null}
 {activeTab==='users'?<section aria-label="Lista de usuários" className={styles.userList}>
  <div className={styles.search}><Input label="Buscar usuário" type="search" placeholder="Nome ou e-mail" value={search} onChange={event=>setSearch(event.target.value)}/></div>
  {loading?<p role="status">Carregando usuários…</p>:!visibleUsers.length?<p>{searchName?'Nenhum usuário encontrado.':'Nenhum usuário vinculado à organização.'}</p>:<ul>
   {visibleUsers.map(user=><li key={user.userId}>
    <span>{user.name||'Nome não cadastrado'}</span>
    <Button type="button" variant="secondary" aria-label={'Visualizar '+(user.name||user.email)} disabled={busy||modalOpen} onClick={()=>{setSelectedUserId(user.userId);setAccessRevision(value=>value+1);setError('');setMessage('');}}>Visualizar</Button>
   </li>)}
  </ul>}
 </section>:null}
 {selected&&!modalOpen?<DocumentDialog label={'Dados de '+(selected.name||'usuário')} busy={busy} onClose={()=>setSelectedUserId(null)}>
  <header className={styles.header}><div><h2>{selected.name||'Nome não cadastrado'}</h2><p className={styles.identity}>{selected.email}</p></div><Button variant="secondary" onClick={()=>setSelectedUserId(null)}>Fechar</Button></header>
  <dl className={styles.details}>
   <div><dt>Função</dt><dd>{labels[selected.role.name]||selected.role.name}</dd></div>
   <div><dt>Vínculo</dt><dd>{selected.affiliationType==='internal'?'Interno':selected.affiliationType==='external'?'Externo':'Não definido'} · {active?'Ativo':'Inativo'}</dd></div>
   <div><dt>Situação do acesso</dt><dd><span className={styles.status} data-state={access?.state??'UNAVAILABLE'}>{invitationLabel}</span></dd></div>
   <div><dt>Convite enviado em</dt><dd>{displayDate(access?.invitedAt??selected.invitedAt)}</dd></div>
   <div><dt>E-mail confirmado em</dt><dd>{displayDate(access?.confirmedAt)}</dd></div>
   <div><dt>Último login no EnergyOS</dt><dd>{displayDate(access?.lastSignInAt,access&&access.state!=='UNAVAILABLE'?'Nenhum login registrado':'Não disponível')}</dd></div>
  </dl>
  <div className={styles.actions}>
   {update&&active?<Button disabled={busy} onClick={()=>{setEditing(selected);setModalOpen(true);setError('');setMessage('');}}>Editar</Button>:null}
   {invite&&active&&assignable&&pending?<RecoveryAction invite userId={selected.userId} email={selected.email} disabled={busy} onSent={()=>setAccessRevision(value=>value+1)}/>:null}
   {update&&active&&confirmed&&(selected.userId===context?.user.id||assignable)?<RecoveryAction userId={selected.userId} email={selected.email} disabled={busy}/>:null}
   {invite&&active&&assignable&&confirmed?<NotificationAction userId={selected.userId} disabled={busy}/>:null}
   {selected.userId!==context?.user.id&&assignable&&((active&&deactivate)||(selected.membershipStatus==='inactive'&&update))?<StatusAction key={selected.membershipStatus} userId={selected.userId} email={selected.email} status={selected.membershipStatus} disabled={busy} onChanged={async(notificationStatus)=>{setRows(await getUsers());setAccessRevision(value=>value+1);setMessage(notificationStatus==='accepted'?'Acesso reativado e aviso encaminhado ao serviço de e-mail.':notificationStatus?'Acesso reativado. O envio do aviso ainda não foi confirmado.':'Acesso atualizado nesta organização.');}}/>:null}
  </div>
 </DocumentDialog>:null}
 </section>;
}
export default function Page(){const {context}=useAuth();const id=context&&context.scope!=='global'?context.currentOrganization.id:'';return <ProtectedRoute><BackofficeShell>{id?<Users key={id}/>:<p>Selecione uma organização.</p>}</BackofficeShell></ProtectedRoute>;}
