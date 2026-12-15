'use client';
import {useRef} from 'react';
import {MessageCircle, Sparkles, X} from 'lucide-react';
import {evaDialogId,useEvaAccess} from './BackofficeEvaShortcut';
import EvaInvoiceInbox from './EvaInvoiceInbox';
import BotEnergyHelp from './BotEnergyHelp';
import BotEnergyAgenda from './BotEnergyAgenda';
export default function BotEnergyBackoffice({dashboard=false}:{dashboard?:boolean}={}){
 const access=useEvaAccess();
 const dialog=useRef<HTMLDialogElement>(null);
 if(!access)return null;
 const {context,canHelp,canAgenda}=access;
 const key=context.currentOrganization.id+':'+context.user.id+':'+context.currentOrganization.role+':'+context.accessMode+':'+context.currentOrganization.permissions.join(',');
 const tools=<div className="premium-eva__tools">{canHelp&&<EvaInvoiceInbox key={'invoices:'+key} organizationId={context.currentOrganization.id}/>} {canAgenda&&<BotEnergyAgenda key={'agenda:'+key} organizationId={context.currentOrganization.id}/>} {canHelp&&<BotEnergyHelp compact key={key}/>}</div>;
 if(dashboard)return <aside className="premium-dashboard-eva" aria-label="EVA no backoffice">
  <h3><Sparkles size={19} aria-hidden="true"/> EVA</h3>
  <p>Assistente de inteligência energética</p>
  <p>{canHelp?(canAgenda?'Acesse a conferência de faturas, a ajuda e a agenda da organização.':'Acesse a conferência de faturas e a ajuda da organização.'):'Consulte os compromissos da organização.'}</p>
  <button className="ds-button ds-button--primary" type="button" aria-haspopup="dialog" aria-controls={evaDialogId} onClick={()=>dialog.current?.showModal()}><MessageCircle size={17} aria-hidden="true"/> Conversar com a EVA</button>
  <dialog key={key} ref={dialog} id={evaDialogId} className="premium-eva-drawer" aria-labelledby="energyos-eva-title">
   <header><h2 id="energyos-eva-title"><Sparkles size={20} aria-hidden="true"/> EVA</h2><button autoFocus type="button" aria-label="Fechar EVA" onClick={()=>dialog.current?.close()}><X size={21} aria-hidden="true"/></button></header>
   {tools}
  </dialog>
 </aside>;
 return <aside className="premium-eva" aria-label="EVA no backoffice"><details><summary><Sparkles size={17} aria-hidden="true"/>Central de IA <span>EVA</span></summary>{tools}</details></aside>;
}
