import {Global,Injectable,Module,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import {SupabaseService} from '../../services/supabase.service';
import {EvaPoller} from '../../common/workers/eva-poller';
import {PortalPreparedService} from './portal-prepared.service';
@Injectable()
class PortalPreparedWorker implements OnModuleInit,OnModuleDestroy{
 private poller=new EvaPoller('BACKGROUND','PORTAL');
 constructor(private prepared:PortalPreparedService){}
 onModuleInit(){if(this.prepared.enabled())this.poller.start(async()=>{if(await this.prepared.runOnce())this.poller.activity();},2000,()=>{});}
 onModuleDestroy(){this.poller.stop();}
}
@Global()
@Module({providers:[SupabaseService,PortalPreparedService,PortalPreparedWorker],exports:[PortalPreparedService]})
export class PortalPreparedModule{}
