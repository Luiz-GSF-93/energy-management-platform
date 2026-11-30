import {BadRequestException} from '@nestjs/common';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const modules=['document_management','advanced_analytics','report_generation','free_market_management','bot_energy_rag','trading_hub','ccee_registrations','client_portal','organization_audit','ccee_data','acl_admissions'];
export function coreCustomization(input:unknown){
 const fail=()=>{throw new BadRequestException('Solicitação de personalização inválida.');};
 const obj=(v:any,keys:string[])=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))fail();return v;};
 const b=obj(input,['eventId','coreRequestId','customer','needs']);if(!uuid.test(b.eventId)||!uuid.test(b.coreRequestId))fail();
 const c=obj(b.customer,['legal_name','contact_name','email','phone','cnpj']);for(const k of ['legal_name','contact_name','email','phone','cnpj'])if(typeof c[k]!=='string'||!c[k].trim()||c[k].length>254||/[\x00-\x1f\x7f]/.test(c[k]))fail();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)||!/^[A-Z0-9]{12}\d{2}$/.test(c.cnpj)||/^(\d)\1+$/.test(c.cnpj))fail();
 for(let n=12;n<14;n++){let sum=0,w=n-7;for(const ch of c.cnpj.slice(0,n)){sum+=(ch.charCodeAt(0)-48)*w;if(--w===1)w=9;}const rem=sum%11;if(Number(c.cnpj[n])!==(rem<2?0:11-rem))fail();}
 const n=obj(b.needs,['modules','limits','cycle','annual_tickets','customization']),l=obj(n.limits,['clients','users','units','documents']);
 if(!Array.isArray(n.modules)||n.modules.length<1||n.modules.length>11||new Set(n.modules).size!==n.modules.length||n.modules.some((m:any)=>!modules.includes(m)))fail();
 for(const k of ['clients','users','units','documents'])if(!Number.isSafeInteger(l[k])||l[k]<1||l[k]>(k==='documents'?10000000:100000))fail();
 if(!['MONTHLY','YEARLY'].includes(n.cycle)||!Number.isSafeInteger(n.annual_tickets)||n.annual_tickets<0||n.annual_tickets>100000)fail();
 const x=obj(n.customization,['label','url','erp','details']);if(['label','url','erp'].some(k=>typeof x[k]!=='boolean')||!x.label&&!x.url&&!x.erp||typeof x.details!=='string'||x.details.length>2000)fail();
 return{eventId:b.eventId,coreRequestId:b.coreRequestId,customer:c,needs:n};
}
