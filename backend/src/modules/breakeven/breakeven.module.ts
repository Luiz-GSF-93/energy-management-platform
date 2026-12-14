import { Body, Controller, Get, Header, Module, Post, Put } from '@nestjs/common';
import { Tenant } from '../../common/decorators/tenant.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { PERMISSIONS } from '../../common/constants/permissions';
import { TenantContext } from '../../common/interfaces/tenant-context.interface';
import { SupabaseService } from '../../services/supabase.service';
import { LicensesModule } from '../licenses/licenses.module';
import { ContractsModule } from '../contracts/contracts.module';
import { BreakevenService } from './breakeven.service';

@Controller('breakeven')
export class BreakevenController{
 constructor(private readonly service:BreakevenService){}
 @Get('catalog')
 @Header('Cache-Control','private, no-store')
 @RequirePermission([PERMISSIONS.ORGANIZATION_CONSUMER_UNITS_VIEW])
 catalog(@Tenant() tenant:TenantContext){return this.service.catalog(tenant);}

 @Put('license')
 @RequirePermission([PERMISSIONS.ORGANIZATION_LICENSES_UPDATE])
 license(@Body() body:unknown,@Tenant() tenant:TenantContext){return this.service.saveEntitlement(body,tenant);}

 @Post('scenarios')
 @Header('Cache-Control','private, no-store')
 @RequirePermission([PERMISSIONS.ORGANIZATION_CONSUMER_UNITS_VIEW])
 simulate(@Body() body:unknown,@Tenant() tenant:TenantContext){
  return this.service.simulate(body,tenant);
 }
}

@Module({
 imports:[ContractsModule,LicensesModule],
 controllers:[BreakevenController],
 providers:[BreakevenService,SupabaseService],
 exports:[BreakevenService],
})
export class BreakevenModule{}
