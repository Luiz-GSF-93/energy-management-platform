'use client';
import {useEffect,useState} from 'react';
import {portalSelection} from '@/app/lib/auth/portal-customer';
import {apiRequest} from '@/app/lib/api/client';
import type {AuthContext} from '@/app/lib/api/types';
export default function ConcurrentLicenseNotice({context}:{context:AuthContext}){
 const[message,setMessage]=useState('');const org=context.scope==='global'?'':context.currentOrganization.id;const enabled=context.scope!=='global'&&context.currentOrganization.subscription?.entitlements?.userModel==='concurrent';
 useEffect(()=>{if(!enabled)return;let live=true,busy=false;const check=async()=>{if(busy)return;busy=true;try{await apiRequest('/api/v1/auth/concurrent-heartbeat',{headers:portalSelection()?.customerId?{'x-portal-customer':portalSelection()!.customerId}:{}});if(live)setMessage('');}catch(e){if(live)setMessage(e instanceof Error?e.message:'Não foi possível conferir os acessos da licença.');}finally{busy=false;}};const focus=()=>void check(),timer=setInterval(focus,45000);window.addEventListener('focus',focus);void check();return()=>{live=false;clearInterval(timer);window.removeEventListener('focus',focus);};},[enabled,context.user.id,org]);
 return message?<aside role="alert" style={{padding:'1rem',background:'#fff5df',color:'#432c00'}}>{message} <button type="button" onClick={()=>void apiRequest('/api/v1/auth/concurrent-heartbeat',{headers:portalSelection()?.customerId?{'x-portal-customer':portalSelection()!.customerId}:{}}).then(()=>setMessage('')).catch(e=>setMessage(e.message))}>Conferir acesso novamente</button></aside>:null;
}
