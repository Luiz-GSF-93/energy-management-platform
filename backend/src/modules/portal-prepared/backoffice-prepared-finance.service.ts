import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { TenantContext } from '../../common/interfaces/tenant-context.interface';
import type { FinancialAnalyticsQueryDto } from '../contracts/dto/financial-settlements.dto';
import { SupabaseService } from '../../services/supabase.service';

type BuildAnnual = (tenant: TenantContext, year: number, filters?: FinancialAnalyticsQueryDto) => Promise<unknown>;

@Injectable()
export class BackofficePreparedFinanceService {
  private readonly logger = new Logger(BackofficePreparedFinanceService.name);
  private buildAnnual?: BuildAnnual;
  private readRetryAt = 0;

  constructor(private readonly db: SupabaseService) {}

  enabled() {
    return process.env.BACKOFFICE_PREPARED_FINANCE_ENABLED !== 'false';
  }

  register(build: BuildAnnual) {
    this.buildAnnual ??= build;
  }

  async read(tenant: TenantContext, year: number, filters: FinancialAnalyticsQueryDto, consolidated: boolean) {
    if (!this.enabled() || Date.now() < this.readRetryAt || tenant.individualPermissions || tenant.portalCustomerScope) return null;
    const period = new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(new Date());
    const currentMonth = period.find(part=>part.type==='year')?.value+'-'+period.find(part=>part.type==='month')?.value;
    const baseline=consolidated&&(filters.to===year+'-12'||filters.to===currentMonth);
    const result = await this.db.getClient().rpc(baseline?'backoffice_finance_view':'backoffice_finance_filtered', {
      p_org: tenant.organizationId,
      p_actor: tenant.userId,
      p_role: tenant.roleId,
      p_platform: tenant.accessMode === 'platform_operation',
      p_year: year,
      ...(!baseline ? {p_query:filters} : {}),
    });
    if (result.error?.code === '42501') throw new ForbiddenException('Acesso ao relatório indisponível.');
    if (result.error) {
      this.readRetryAt = Date.now() + 30000;
      this.logger.warn('BACKOFFICE_FINANCE_SNAPSHOT_UNAVAILABLE');
      return null;
    }
    if (result.data?.organizationId !== tenant.organizationId) return null;
    const { yearToDate, ...annual } = result.data;
    const report = baseline&&filters.to!==year+'-12' ? yearToDate : annual;
    if (report?.organizationId !== tenant.organizationId || report.primary?.period?.from !== filters.from ||
        report.primary?.period?.to !== filters.to) return null;
    return report;
  }

  async runOnce() {
    if (!this.enabled() || !this.buildAnnual) return false;
    const client = this.db.getClient();
    const claimed = await client.rpc('backoffice_finance_claim');
    if (claimed.error) throw Error('BACKOFFICE_FINANCE_CLAIM_FAILED');
    const job = claimed.data;
    if (!job) return false;

    const tenant: TenantContext = {
      organizationId: job.organizationId,
      userId: job.actor,
      roleId: job.roleId,
      role: job.role,
      permissions: job.permissions,
      email: '',
      scope: 'organization',
    };
    let payload: unknown = null;
    try {
      payload = await this.buildAnnual(tenant, job.year, job.query?.from ? job.query : undefined);
    } catch {
      this.logger.warn('BACKOFFICE_FINANCE_BUILD_FAILED');
    }
    const finished = await client.rpc('backoffice_finance_finish', {
      p_org: job.organizationId, p_year: job.year, p_lease: job.lease,
      p_revision: job.revision, p_payload: payload,
    });
    if (finished.error) throw Error('BACKOFFICE_FINANCE_FINISH_UNCONFIRMED');
    return true;
  }
}
