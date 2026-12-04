import {NestFactory} from '@nestjs/core';
import {PortalWorkerModule} from './portal-worker.module';
async function bootstrap(){
 process.env.ENERGYOS_PROCESS_ROLE='PORTAL_WORKER';
 if(process.env.PORTAL_PREPARED_VIEWS_ENABLED!=='true')throw Error('PORTAL_PREPARED_VIEWS_DISABLED');
 const app=await NestFactory.createApplicationContext(PortalWorkerModule);app.enableShutdownHooks();
 console.log('PORTAL_WORKER_READY');
 const keepAlive=setInterval(()=>undefined,60000);
 for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,()=>clearInterval(keepAlive));
}
bootstrap().catch(()=>{console.error('PORTAL_WORKER_START_FAILED');process.exit(1);});
