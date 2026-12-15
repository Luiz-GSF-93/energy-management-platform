'use client';

import {Sparkles} from 'lucide-react';
import {useAuth} from '@/app/providers';

export const evaDialogId='energyos-dashboard-eva';

export function useEvaAccess(){
 const {status,context,hasPermission}=useAuth();
 if(status!=='authenticated'||!context||context.scope==='global'||(!['operacional','gestor','admin_org'].includes(context.currentOrganization.role)&&context.accessMode!=='platform_operation'))return null;
 const canHelp=hasPermission('8f105b02-4443-49de-b188-847e0284e7ed')&&hasPermission('60f9690a-145b-4dba-b23f-9f945baca296');
 const canAgenda=['cb949e2a-e01d-4cf0-8c69-6ca74fe4d627','cbb2e904-0718-4eec-9396-dba899118cdd','b142bd7b-05a3-45ee-befd-e593066c2775'].every(hasPermission);
 return canHelp||canAgenda?{context,canHelp,canAgenda}:null;
}

export function DashboardEvaShortcut(){
 const access=useEvaAccess();
 if(!access)return null;
 return <button className="backoffice-nav__link premium-eva-shortcut" type="button" aria-haspopup="dialog" aria-controls={evaDialogId} title="Abrir EVA"
  onClick={()=>{const panel=document.getElementById(evaDialogId);if(panel instanceof HTMLDialogElement)panel.showModal();}}>
  <Sparkles size={17} className="backoffice-nav__icon" aria-hidden="true"/><span className="backoffice-nav__label">EVA</span>
 </button>;
}
