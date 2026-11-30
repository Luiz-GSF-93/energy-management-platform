/** Renews only an already-owned durable lease; never replays document work. */
export function startEvaLeaseHeartbeat(renew:()=>Promise<unknown>,onFailure:()=>void,interval=30000,maximum=15*60*1000){
 let stopped=false,timer:ReturnType<typeof setTimeout>|undefined;const until=Date.now()+maximum;
 const schedule=()=>{if(!stopped&&Date.now()<until){timer=setTimeout(()=>void tick(),interval);timer.unref?.();}};
 const tick=async()=>{if(stopped||Date.now()>=until)return;try{await renew();}catch{try{onFailure();}catch{/* Diagnostic only. */}}finally{schedule();}};
 schedule();return()=>{stopped=true;clearTimeout(timer);};
}
