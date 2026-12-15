'use client';

import Link from 'next/link';
import {apiRequest} from '@/app/lib/api/client';
import EnergyOSLogo from '@/app/components/EnergyOSLogo';
import {
  BookOpen, Settings, BarChart3,
  Building2, LayoutGrid, ShieldCheck, UsersRound, FileSignature, Files, ContactRound, PanelLeftClose, PanelLeftOpen,
  LogOut, CalendarDays,ClipboardList,CalendarClock,TrendingUp,Bell,ChevronDown,ScanEye,MapPinned,Zap,
} from 'lucide-react';
import {
  ChangeEvent,
  useState, useEffect, useLayoutEffect, useRef,
} from 'react';
import { useRouter,usePathname } from 'next/navigation';

import {
  Alert,
  Button,
} from '@/app/components/ui';
import {
  backofficeNavigation,
  filterBackofficeNavigation,
} from '@/app/lib/navigation';
import { useAuth } from '@/app/providers';

const roleLabels: Record<string,string> = {admin_platform:'Owner da plataforma',platform_administrator:'Administrador da plataforma',platform_finance:'Financeiro da plataforma',platform_support:'Suporte da plataforma',admin_org:'Administrador da organização',gestor:'Gestor',operacional:'Operador',consulta:'Consulta'};
const navigationIcons:Record<string,typeof BarChart3>={'eva-knowledge':BookOpen,'platform-sales':ContactRound,'platform-reconciliation':TrendingUp,'platform-support':ClipboardList,'platform-team':UsersRound,'platform-communications':Bell,settings:Settings,dashboard:BarChart3,organizations:Building2,plans:LayoutGrid,'energy-map':MapPinned,'trading-hub':TrendingUp,'platform-costs':TrendingUp,licenses:ShieldCheck,setup:ContactRound,'ccee-data':TrendingUp,'ccee-registrations':FileSignature,'acl-admissions':FileSignature,contracts:FileSignature,documents:Files,'ocr-audit':ScanEye,users:UsersRound,agenda:CalendarDays,requests:ClipboardList,events:CalendarClock,pld:TrendingUp,notifications:Bell};

const sections = [
  {label:'Visão geral', icon:BarChart3, routes:['dashboard']},
  {label:'Gestão de energia', icon:Zap, routes:['setup','contracts','acl-admissions']},
  {label:'Mercado e inteligência', icon:TrendingUp, routes:['energy-map','tariff-intelligence','trading-hub']},
  {label:'CCEE', icon:Building2, routes:['ccee-data','ccee-registrations']},
  {label:'Auditoria e documentos', icon:Files, routes:['audit','ocr-audit','documents','platform-audit','platform-stability']},
] as const;

let sidebarMemory:{scope:string;top:number;operation:boolean;reports:boolean}|null=null;
import {DashboardEvaShortcut} from './BackofficeEvaShortcut';

export default function Sidebar({collapsed=false,mobileOpen=false,dashboardEva=false,onToggle}:{collapsed?:boolean;mobileOpen?:boolean;dashboardEva?:boolean;onToggle?:()=>void}={}) {
  const router = useRouter();
  const pathname=usePathname();

  const {
    context,
    logout,
    leaveOrganization,
    switchOrganization,
    hasPermission,
  } = useAuth();

  const [switching, setSwitching] =
    useState(false);
  const [switchError, setSwitchError] =
    useState('');

  const handleLogout = async () => {
    const c=new AbortController();const timer=setTimeout(()=>c.abort(),1000);
    try{await apiRequest(context?.scope==='global'?'/api/v1/admin/audit/presence':'/api/v1/audit/presence',{method:'POST',body:{module:pathname,stop:true},signal:c.signal});}catch{}finally{clearTimeout(timer);}
    sidebarMemory=null;
    logout();
    router.replace('/auth/login');
  };

  const handleOrganizationChange = async (
    event: ChangeEvent<HTMLSelectElement>,
  ) => {
    const organizationId =
      event.target.value;

    if (
      !context ||
      context.scope === 'global' ||
      organizationId ===
        context.currentOrganization.id
    ) {
      return;
    }

    setSwitching(true);
    setSwitchError('');

    try {
      sidebarMemory=null;
      await switchOrganization(
        organizationId,
      );
    } catch {
      setSwitchError(
        'Não foi possível trocar de organização.',
      );
    } finally {
      setSwitching(false);
    }
  };

  const organizationContext =
    context && context.scope !== 'global'
      ? context
      : null;

  const organizations =
    organizationContext?.organizations ?? [];

  const scrollScope=context?context.user.id+':'+(context.scope==='global'?'platform':context.currentOrganization.id):'';
  const menu=useRef<HTMLElement|null>(null);
  const [operationOpen,setOperationOpen]=useState(()=>sidebarMemory?.scope===scrollScope?sidebarMemory.operation:true);
  const [reportsOpen,setReportsOpen]=useState(()=>sidebarMemory?.scope===scrollScope?sidebarMemory.reports:true);
  useLayoutEffect(()=>{
    if(!scrollScope){sidebarMemory=null;return;}
    if(sidebarMemory?.scope!==scrollScope){sidebarMemory={scope:scrollScope,top:0,operation:true,reports:true};setOperationOpen(true);setReportsOpen(true);}
    const top=sidebarMemory.top;
    if(menu.current)menu.current.scrollTop=top;
    const frame=requestAnimationFrame(()=>{if(menu.current&&sidebarMemory?.scope===scrollScope)menu.current.scrollTop=top;});
    return()=>cancelAnimationFrame(frame);
  },[pathname,scrollScope]);
  useLayoutEffect(()=>{if(sidebarMemory?.scope===scrollScope){sidebarMemory.operation=operationOpen;sidebarMemory.reports=reportsOpen;}},[operationOpen,reportsOpen,scrollScope]);
  const allNavigationItems =
    filterBackofficeNavigation(
      backofficeNavigation,
      hasPermission,
      context
        ? context.scope === 'global'
          ? 'global'
          : 'organization'
        : undefined,
      context?.scope==='organization' && context.accessMode==='platform_operation',
    );
  const [auditLicensed,setAuditLicensed]=useState(false);
  useEffect(()=>{setAuditLicensed(false);if(!organizationContext||!hasPermission('dbb580ca-d940-4e80-97fb-e9f9619a0001'))return;const c=new AbortController();void apiRequest('/api/v1/audit?size=25',{signal:c.signal}).then(l=>{if(!c.signal.aborted)setAuditLicensed(true);}).catch(()=>{});return()=>c.abort();},[organizationContext?.currentOrganization.id,hasPermission('dbb580ca-d940-4e80-97fb-e9f9619a0001')]);
  const canViewAcl=allNavigationItems.some(item=>item.href==='/backoffice/acl-admissions');
  const aclScope=organizationContext&&context?context.user.id+':'+organizationContext.currentOrganization.id+':'+organizationContext.currentOrganization.role+':'+(organizationContext.accessMode??'organization')+':'+canViewAcl:'';
  const [aclLicense,setAclLicense]=useState({scope:'',enabled:false});
  useEffect(()=>{if(!aclScope||!canViewAcl)return;const c=new AbortController();let seq=0;
    const verify=()=>{const current=++seq;void apiRequest<{enabled:boolean}>('/api/v1/acl-admissions/access',{signal:c.signal}).then(r=>{if(!c.signal.aborted&&current===seq)setAclLicense({scope:aclScope,enabled:r.enabled===true});}).catch(()=>{if(!c.signal.aborted&&current===seq)setAclLicense({scope:aclScope,enabled:false});});};
    verify();window.addEventListener('focus',verify);window.addEventListener('energyos:license-changed',verify);
    return()=>{c.abort();window.removeEventListener('focus',verify);window.removeEventListener('energyos:license-changed',verify);};
  },[aclScope,canViewAcl,pathname]);
  const navigationItems=allNavigationItems.filter(item=>item.href!=='/backoffice/audit'||auditLicensed).filter(item=>item.href!=='/backoffice/acl-admissions'||aclLicense.scope===aclScope&&aclLicense.enabled).filter(item=>!item.group);
  const operationItems=allNavigationItems.filter(item=>item.group==='operation');
  const reportItems=allNavigationItems.filter(item=>item.group==='reports');
  const reportIndex=reportItems.findIndex(item=>pathname===item.href);
  const operationIndex=operationItems.findIndex(item=>pathname===item.href);
  const activeIndex=navigationItems.findIndex(item=>pathname===item.href||pathname.startsWith(item.href+'/'));

  const menuSections: {label:string;icon:typeof BarChart3;items:typeof navigationItems}[] = sections.map(({label,icon,routes})=>({
    label, icon, items:navigationItems.filter(item=>routes.some(route=>item.href==='/backoffice/'+route)),
  }));
  const assigned = new Set(menuSections.flatMap(section=>section.items));
  menuSections.push({label:'Administração', icon:Settings, items:navigationItems.filter(item=>!assigned.has(item))});

  const [groupStates,setGroupStates]=useState<{scope:string;values:Record<string,boolean>}>({scope:'',values:{}});
  const groupValues=groupStates.scope===scrollScope?groupStates.values:{};

  return (
    <aside id="energyos-navigation" data-mobile-open={mobileOpen} ref={menu} className="backoffice-sidebar" aria-label="Menu EnergyOS" onScroll={e=>{if(sidebarMemory?.scope===scrollScope)sidebarMemory.top=e.currentTarget.scrollTop;}}>
      <button className="backoffice-sidebar__toggle" type="button" onClick={onToggle} aria-label={collapsed?'Expandir menu':'Recolher menu'} aria-expanded={!collapsed} title={collapsed?'Expandir menu':'Recolher menu'}>{collapsed?<PanelLeftOpen size={20}/>:<PanelLeftClose size={20}/>}</button>
      <header className="backoffice-brand">
        <div className="backoffice-brand__symbol"><EnergyOSLogo compact className="backoffice-brand__icon" /></div>

        <div className="backoffice-brand__text">
          <h1 className="backoffice-brand__name"><EnergyOSLogo className="backoffice-brand__logo" /></h1>
          <p className="backoffice-brand__powered">Powered by Expert Energy</p>

          <p className="backoffice-brand__context">
            {context
              ? context.scope === 'global'
                ? `Perfil global: ${roleLabels[context.role] || context.role}`
                : `Perfil: ${roleLabels[context.currentOrganization.role] || context.currentOrganization.role}`
              : 'Backoffice'}
          </p>
        </div>
      </header>

      {organizationContext ? <div className="backoffice-context" title={organizationContext.currentOrganization.name||organizationContext.currentOrganization.id}>
        <p>Organização ativa</p><strong>{organizationContext.currentOrganization.name || organizationContext.currentOrganization.id}</strong>
        {organizationContext.accessMode === 'platform_operation' ? <>
          <p>Operação pelo administrador da plataforma</p>
          <Button variant="secondary" onClick={() => { void leaveOrganization().then(() => router.replace('/backoffice/organizations')); }}>Voltar à plataforma</Button>
        </> : null}
      </div> : null}
      {organizationContext &&
      organizations.length > 1 ? (
        <div className="backoffice-context">
          <label
            className="backoffice-context__label"
            htmlFor="organization-context"
          >
            Organização ativa
          </label>

          <select
            id="organization-context"
            className="backoffice-context__select"
            value={
              organizationContext.currentOrganization.id
            }
            onChange={
              handleOrganizationChange
            }
            disabled={switching}
          >
            {organizations.map(
              (organization) => (
                <option
                  key={organization.id}
                  value={organization.id}
                >
                  {`Organização ${organization.id.slice(0, 8)} — ${organization.role}`}
                </option>
              ),
            )}
          </select>

          {switchError ? (
            <Alert variant="error">
              {switchError}
            </Alert>
          ) : null}
        </div>
      ) : null}

      {menuSections.filter(({items})=>items.length).map(({label,icon:GroupIcon,items},position)=>{
        const overview=label==='Visão geral';
        const current=items.some(item=>item===navigationItems[activeIndex]);
        const open=overview||(groupValues[label]??current);
        const groupId='energyos-menu-group-'+position;
        return <nav key={label} className="backoffice-nav premium-nav-section" aria-label={label}>
        {overview?<p className="premium-nav-label" aria-hidden="true">{label}</p>:
          <button className="backoffice-nav__link premium-group-toggle" type="button" aria-expanded={open}
            aria-controls={groupId} onClick={()=>setGroupStates({scope:scrollScope,values:{...groupValues,[label]:!open}})}>
            <GroupIcon size={17} className="backoffice-nav__icon" aria-hidden="true"/>
            <span className="backoffice-nav__label">{label}</span><ChevronDown size={14} aria-hidden="true"/>
          </button>}
        <div id={groupId} className="premium-group-links" data-open={open}>
        {items.map(item => {const index=navigationItems.indexOf(item); const Icon=navigationIcons[item.href.split('/').pop()||'']||LayoutGrid;return (
          <Link
            key={item.href}
            scroll={false} href={item.href}
            className={`backoffice-nav__link${index===activeIndex?' backoffice-nav__link--active':''}`}
            aria-current={index===activeIndex?'page':undefined}
            aria-label={item.label}
            title={collapsed?item.label:undefined}
          >
            <Icon
              size={20}
              className="backoffice-nav__icon"
              aria-hidden="true"
            />

            <span className="backoffice-nav__label">{item.label}</span>
          </Link>
        );})}
        </div>
        {overview&&dashboardEva?<DashboardEvaShortcut/>:null}
      </nav>;})}

      {operationItems.length?<section className="operation-menu"><button className="backoffice-nav__link operation-menu__toggle" type="button" onClick={()=>setOperationOpen(v=>!v)} aria-expanded={operationOpen} aria-controls="operation-submenu" aria-label="Operação" title={collapsed?'Operação':undefined}><CalendarDays size={20} className="backoffice-nav__icon"/><span className="backoffice-nav__label">Operação</span>{!collapsed?<ChevronDown size={16}/>:null}</button>{operationOpen?<nav id="operation-submenu" className="backoffice-nav operation-submenu" aria-label="Operação">{operationIndex>=0?<span className="backoffice-nav__indicator" aria-hidden="true" style={{transform:`translateY(${operationIndex*56}px)`}}/>:null}{operationItems.map((item,index)=>{const Icon=navigationIcons[item.href.split('/').pop()||'']||LayoutGrid;return <Link key={item.href} scroll={false} href={item.href} aria-label={item.label} aria-current={index===operationIndex?'page':undefined} title={collapsed?item.label:undefined} className={`backoffice-nav__link${index===operationIndex?' backoffice-nav__link--active':''}`}><Icon size={20} className="backoffice-nav__icon"/><span className="backoffice-nav__label">{item.label}</span></Link>;})}</nav>:null}</section>:null}

      {reportItems.length?<section className="operation-menu"><button className="backoffice-nav__link operation-menu__toggle" type="button" onClick={()=>setReportsOpen(v=>!v)} aria-expanded={reportsOpen} aria-controls="reports-submenu" aria-label="Relatórios" title={collapsed?'Relatórios':undefined}><Files size={20} className="backoffice-nav__icon"/><span className="backoffice-nav__label">Relatórios</span>{!collapsed?<ChevronDown size={16}/>:null}</button>{reportsOpen?<nav id="reports-submenu" className="backoffice-nav operation-submenu" aria-label="Relatórios">{reportIndex>=0?<span className="backoffice-nav__indicator" aria-hidden="true" style={{transform:`translateY(${reportIndex*56}px)`}}/>:null}{reportItems.map(item=><Link key={item.href} scroll={false} href={item.href} aria-label={item.label} aria-current={pathname===item.href?'page':undefined} title={collapsed?item.label:undefined} className={`backoffice-nav__link${pathname===item.href?' backoffice-nav__link--active':''}`}><BarChart3 size={20} className="backoffice-nav__icon"/><span className="backoffice-nav__label">{item.label}</span></Link>)}</nav>:null}</section>:null}

      <footer className="backoffice-sidebar__footer">
        <Button
          variant="danger"
          aria-label="Sair"
          title={collapsed?'Sair':undefined}
          onClick={handleLogout}
        >
          <LogOut
            size={20}
            aria-hidden="true"
          />

          <span className="backoffice-nav__label">Sair</span>
        </Button>
      </footer>
    </aside>
  );
}
