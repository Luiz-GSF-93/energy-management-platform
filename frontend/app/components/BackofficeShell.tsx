'use client';
import {EvaReviewQueueBell} from './EvaDocumentReviewQueue';
import TradingApprovalBell from './TradingApprovalBell';
import CceeTraining from './CceeTraining';
import AuditPresence from './AuditPresence';
import AuditSecurityBell from './AuditSecurityBell';
import { ReactNode, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import {Menu, ChevronRight} from 'lucide-react';
import '../premium-v2.css';
import {usePathname} from 'next/navigation';

import OperationNotificationBell from '@/app/components/OperationNotificationBell';
import UserIdentity from '@/app/components/UserIdentity';
import Sidebar from '@/app/components/Sidebar';
import BotEnergyBackoffice from '@/app/components/BotEnergyBackoffice';
import BackofficeAudience from '@/app/components/BackofficeAudience';
import {useAuth} from '@/app/providers';
import {isOrganizationAuthContext} from '@/app/lib/auth/organization-context';

interface BackofficeShellProps {
  children: ReactNode;
  financialDashboard?: boolean;
}

export default function BackofficeShell({
  children,
  financialDashboard=false,
}: BackofficeShellProps) {
  const [collapsed,setCollapsed]=useState(false);
  const [mobilePath,setMobilePath]=useState<string|null>(null);
  const pathname=usePathname();
  const mobileOpen=mobilePath===pathname;
  const mobileToggle=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(mobileOpen&&mobileToggle.current?.getClientRects().length) {
      document.querySelector<HTMLElement>('#energyos-navigation .backoffice-nav a')?.focus();
    }
  },[mobileOpen]);
  useEffect(()=>{window.scrollTo({top:0,behavior:'instant' as ScrollBehavior});},[pathname]);
  const {context}=useAuth();
  const content=(
    <div className={`backoffice premium-v2${financialDashboard?' premium-v21-finance':''}${collapsed?' backoffice--collapsed':''}`} onKeyDown={event=>{
      if(event.key==='Escape'&&mobileOpen&&event.target instanceof HTMLElement&&event.target.closest('#energyos-navigation')){
        setMobilePath(null);
        mobileToggle.current?.focus();
      }
    }}>
      <AuditPresence/><Sidebar dashboardEva={financialDashboard} mobileOpen={mobileOpen} collapsed={collapsed} onToggle={()=>setCollapsed(value=>!value)} />

      <main className="backoffice-main">
        <div className={financialDashboard?'environment-topbar environment-topbar--finance':'environment-topbar'}>
          <button ref={mobileToggle} className="premium-mobile-menu" type="button" aria-expanded={mobileOpen} aria-controls="energyos-navigation"
            onClick={()=>setMobilePath(mobileOpen?null:pathname)}><Menu aria-hidden="true" size={18}/> Menu</button>
          <div className="premium-breadcrumb"><span>{financialDashboard?'Administração':'Workspace'}</span><ChevronRight aria-hidden="true" size={14}/><strong>{financialDashboard?<><span>Visão geral</span><span className="premium-breadcrumb__executive">Relatório executivo</span></>:pathname==='/backoffice/dashboard'?'Dashboard':'Backoffice'}</strong></div>
          <div className="backoffice-topbar-actions">
            {isOrganizationAuthContext(context)&&!context.accessMode&&['admin_org','gestor','operacional'].includes(context.currentOrganization.role)?<Link className="operation-bell" href="/backoffice/support">Atendimento Central</Link>:null}<AuditSecurityBell/><TradingApprovalBell/><OperationNotificationBell />
          </div>
          <UserIdentity /></div>
        <EvaReviewQueueBell/><CceeTraining/>
        {children}
        {!financialDashboard?<BotEnergyBackoffice />:null}
      </main>
    </div>
  );
  return isOrganizationAuthContext(context)&&context.currentOrganization.role==='consulta'&&!context.accessMode?<BackofficeAudience key={JSON.stringify([context.user.id,context.currentOrganization.id,context.currentOrganization.role,context.currentOrganization.permissions])} organizationId={context.currentOrganization.id}>{content}</BackofficeAudience>:content;
}
