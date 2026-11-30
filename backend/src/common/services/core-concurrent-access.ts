import {ConflictException,ServiceUnavailableException} from '@nestjs/common';
const cache=new Map<string,number>();
export function verifiedSessionId(token:string){try{const v=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).session_id;return typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v)?v:null;}catch{return null;}}
// Called only after Supabase verification, MFA and active tenant membership have succeeded.
export async function coreConcurrentAccess(client:any,org:string,user:string,token:string,release=false,customer:string|null=null){
 const id=verifiedSessionId(token);if(!id)throw new ServiceUnavailableException('Não foi possível identificar a sessão para conferir os acessos simultâneos. Entre novamente.');
 const key=org+':'+user+':'+id;if(!release&&!customer&&(cache.get(key)??0)>Date.now())return;
 let result:any;try{result=await client.rpc('platform_core_session',{p_org:org,p_user:user,p_session:id,p_action:release?'release':'acquire',...(customer?{p_customer:customer}:{})});}catch{throw new ServiceUnavailableException('Não foi possível conferir os acessos simultâneos. Sua sessão foi preservada.');}
 if(result.error||!result.data||typeof result.data.managed!=='boolean')throw new ServiceUnavailableException('Não foi possível conferir os acessos simultâneos. Sua sessão foi preservada.');
 if(release){cache.delete(key);return;}
 if(result.data.managed&&result.data.allowed===false)throw new ConflictException({code:'CONCURRENT_USER_LIMIT',message:'O limite de usuários simultâneos da licença foi atingido. Aguarde a liberação de um acesso ou solicite uma ampliação ao administrador. Seu plano não foi alterado.'});
 if(result.data.managed&&result.data.allowed!==true)throw new ServiceUnavailableException('A conferência dos acessos não foi confirmada.');
 if(cache.size>=10000){for(const[k,until]of cache)if(until<=Date.now())cache.delete(k);if(cache.size>=10000)cache.clear();}if(!customer)cache.set(key,Date.now()+20000);
}
