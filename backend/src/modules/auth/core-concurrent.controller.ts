import {Controller,Get,Post,Req} from '@nestjs/common';
import {Tenant} from '../../common/decorators/tenant.decorator';
import {TenantContext} from '../../common/interfaces/tenant-context.interface';
import {SupabaseService} from '../../services/supabase.service';
import {coreConcurrentAccess} from '../../common/services/core-concurrent-access';
@Controller('auth')export class CoreConcurrentController{
 constructor(private readonly db:SupabaseService){}
 @Get('concurrent-heartbeat')heartbeat(){return{confirmed:true};}
 @Post('concurrent-release')async release(@Tenant()tenant:TenantContext,@Req()request:any){if(tenant.subscription?.entitlements?.userModel==='concurrent')await coreConcurrentAccess(this.db.getClient(),tenant.organizationId,tenant.userId,request.headers.authorization.slice(7),true);return{released:true};}
}
