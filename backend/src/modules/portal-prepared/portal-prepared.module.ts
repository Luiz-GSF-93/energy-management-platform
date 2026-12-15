import {Global,Injectable,Module,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import {SupabaseService} from '../../services/supabase.service';
import {EvaPoller} from '../../common/workers/eva-poller';
import {BackofficePreparedFinanceService} from './backoffice-prepared-finance.service';
import {PortalPreparedService} from './portal-prepared.service';
@Injectable()
class PortalPreparedWorker implements OnModuleInit,OnModuleDestroy{
 private financePoller=new EvaPoller('BACKGROUND','PORTAL');
 private poller=new EvaPoller('BACKGROUND','PORTAL');
 constructor(private prepared:PortalPreparedService,private finance:BackofficePreparedFinanceService){}
 onModuleInit(){if(this.prepared.enabled())this.poller.start(async()=>{if(await this.prepared.runOnce())this.poller.activity();},2000,()=>{});
  if(this.finance.enabled())this.financePoller.start(async()=>{if(await this.finance.runOnce())this.financePoller.activity();},5000,()=>{});
 }
 onModuleDestroy(){this.poller.stop();this.financePoller.stop();}
}
@Global()
@Module({providers:[SupabaseService,PortalPreparedService,BackofficePreparedFinanceService,PortalPreparedWorker],exports:[PortalPreparedService,BackofficePreparedFinanceService]})
export class PortalPreparedModule{}
