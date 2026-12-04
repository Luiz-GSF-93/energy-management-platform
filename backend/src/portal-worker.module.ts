import {Module} from '@nestjs/common';
import {ConfigModule} from '@nestjs/config';
import {CommonModule} from './common/common.module';
import {PortalPreparedModule} from './modules/portal-prepared/portal-prepared.module';
import {ContractsModule} from './modules/contracts/contracts.module';
import {EnergyPricesModule} from './modules/energy-prices/energy-prices.module';
import {EnergyForecastModule} from './modules/energy-forecast/energy-forecast.module';
import {PortalInsightsModule} from './modules/portal-insights/portal-insights.module';
import {PortalWorkspaceModule} from './modules/portal-workspace/portal-workspace.module';
/** Same trusted builders, with no HTTP listener and no API/EVA timers. */
@Module({imports:[ConfigModule.forRoot({isGlobal:true}),CommonModule,PortalPreparedModule,ContractsModule,EnergyPricesModule,EnergyForecastModule,PortalInsightsModule,PortalWorkspaceModule]})
export class PortalWorkerModule{}
