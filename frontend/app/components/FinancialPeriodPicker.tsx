'use client';

import {CalendarDays, ChevronDown, Check} from 'lucide-react';
import {useEffect, useId, useRef, useState} from 'react';
import {Button} from './ui';

export type FinancialPeriod = {from:string; to:string};

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
export const validFinancialPeriod = ({from,to}:FinancialPeriod) =>
 monthPattern.test(from)&&monthPattern.test(to)&&from<=to;

const monthLabel = (month:string) => monthPattern.test(month)?month.slice(5)+'/'+month.slice(0,4):'—';
export const financialPeriodLabel = ({from,to}:FinancialPeriod) =>
 from===to?monthLabel(from):monthLabel(from)+' a '+monthLabel(to);

function periodOptions(today:Date) {
 const year=today.getFullYear(),month=today.getMonth();
 const offset=(delta:number)=>{
  const date=new Date(year,month+delta,1);
  return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
 };
 return [
  {label:'Mês atual',from:offset(0),to:offset(0)},
  {label:'Mês anterior',from:offset(-1),to:offset(-1)},
  {label:'Últimos 3 meses',from:offset(-2),to:offset(0)},
  {label:'Últimos 6 meses',from:offset(-5),to:offset(0)},
  {label:'Últimos 12 meses',from:offset(-11),to:offset(0)},
  {label:'Ano atual',from:year+'-01',to:year+'-12'},
  {label:'Ano anterior',from:(year-1)+'-01',to:(year-1)+'-12'},
 ];
}

export default function FinancialPeriodPicker({value,applied,requested,loading,failed,noPublications,pending,canSubmit,open,onOpenChange,onChange}:{
 value:FinancialPeriod; applied?:FinancialPeriod; requested:FinancialPeriod; loading:boolean; failed:boolean;
 noPublications:boolean; pending:boolean; canSubmit:boolean; open:boolean;
 onOpenChange:(open:boolean)=>void; onChange:(value:FinancialPeriod)=>void;
}){
 const id=useId();
 const root=useRef<HTMLDivElement>(null);
 const trigger=useRef<HTMLButtonElement>(null);
 const firstMonth=useRef<HTMLInputElement>(null);
 const focusCustom=useRef(false);
 const [custom,setCustom]=useState(false);
 const [preferredOption,setPreferredOption]=useState<string|null>(null);
 const options=periodOptions(new Date());
 const matches=options.filter(option=>option.from===value.from&&option.to===value.to);
 const selected=matches.find(option=>option.label===preferredOption)?.label??matches.find(option=>option.label==='Ano atual')?.label??matches[0]?.label;
 const showCustom=custom||!selected;

 useEffect(()=>{
  if(!open)return;
  const dismiss=(event:PointerEvent)=>{
   if(event.target instanceof Node&&!root.current?.contains(event.target))onOpenChange(false);
  };
  const escape=(event:KeyboardEvent)=>{
   if(event.key!=='Escape'||!root.current?.contains(document.activeElement))return;
   event.preventDefault();
   onOpenChange(false);
   trigger.current?.focus();
  };
  document.addEventListener('pointerdown',dismiss);
  document.addEventListener('keydown',escape);
  return ()=>{
   document.removeEventListener('pointerdown',dismiss);
   document.removeEventListener('keydown',escape);
  };
 },[onOpenChange,open]);

 useEffect(()=>{
  if(open&&showCustom&&focusCustom.current){
   firstMonth.current?.focus();
   focusCustom.current=false;
  }
 },[open,showCustom]);

 const status=loading?'Consultando…':failed?'Falha na consulta':pending?'Seleção pendente':noPublications?'Sem publicações':applied?'Período aplicado':'Sem período aplicado';
 return <div className="premium-period-picker" ref={root}>
  <button ref={trigger} type="button" className="premium-period-trigger" aria-label="Selecionar período"
   aria-expanded={open} aria-controls={id} aria-describedby={id+'-status'} onClick={()=>onOpenChange(!open)}>
   <CalendarDays aria-hidden="true" size={18}/>
   <span><small>{applied&&pending&&!loading&&!failed?'Pendente · aplicado':status}</small><strong>{applied?financialPeriodLabel(applied):'Selecionar período'}</strong></span>
   <ChevronDown aria-hidden="true" size={15}/>
  </button>
  <span className="premium-period-status" id={id+'-status'} role="status">
   {pending?'Seleção pendente: '+financialPeriodLabel(value)+'. ':''}
   {loading?'Consultando '+financialPeriodLabel(requested)+'.':failed?'A consulta falhou. Confira a mensagem no relatório.':
    noPublications?'Sem publicações no recorte.':applied?'Período aplicado: '+financialPeriodLabel(applied)+'.':''}
  </span>
  {open?<section className="premium-period-popover" id={id} aria-labelledby={id+'-title'}>
   <h2 id={id+'-title'}>Período do relatório</h2>
   <div className="premium-period-options" role="group" aria-label="Atalhos de competência">
    {options.map(({label,from,to})=><button key={label} type="button" aria-pressed={!showCustom&&selected===label} onClick={()=>{setCustom(false);setPreferredOption(label);onChange({from,to});}}>
     <span>{label}</span><small>{financialPeriodLabel({from,to})}</small>
    </button>)}
    <button type="button" aria-pressed={showCustom} onClick={()=>{
     if(showCustom){firstMonth.current?.focus();return;}
     focusCustom.current=true;setCustom(true);
    }}><span>Período personalizado</span>{showCustom?<Check aria-hidden="true" size={15}/>:null}</button>
   </div>
   {showCustom?<div className="premium-period-months">
    <label>Competência inicial<input ref={firstMonth} type="month" required value={value.from} max={value.to||undefined} onChange={event=>onChange({...value,from:event.target.value})}/></label>
    <label>Competência final<input type="month" required value={value.to} min={value.from||undefined} onChange={event=>onChange({...value,to:event.target.value})}/></label>
   </div>:null}
   <footer>
    <p>{validFinancialPeriod(value)?financialPeriodLabel(value):'Informe um intervalo válido.'}{pending&&validFinancialPeriod(value)?<small>Pendente de aplicação</small>:null}</p>
    <Button type="submit" disabled={!canSubmit} onClick={()=>trigger.current?.focus()}>Aplicar período</Button>
   </footer>
  </section>:null}
 </div>;
}
