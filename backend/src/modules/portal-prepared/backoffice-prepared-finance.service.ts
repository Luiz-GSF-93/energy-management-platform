import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { TenantContext } from '../../common/interfaces/tenant-context.interface';
import { SupabaseService } from '../../services/supabase.service';

type BuildAnnual = (tenant: TenantContext, year: number) => Promise<unknown>;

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

  async read(tenant: TenantContext, year: number, through: string) {
    if (!this.enabled() || Date.now() < this.readRetryAt || tenant.individualPermissions || tenant.portalCustomerScope) return null;
    const result = await this.db.getClient().rpc('backoffice_finance_view', {
      p_org: tenant.organizationId,
      p_actor: tenant.userId,
      p_role: tenant.roleId,
      p_platform: tenant.accessMode === 'platform_operation',
      p_year: year,
    });
    if (result.error?.code === '42501') throw new ForbiddenException('Acesso ao relatório indisponível.');
    if (result.error) {
      this.readRetryAt = Date.now() + 30000;
      this.logger.warn('BACKOFFICE_FINANCE_SNAPSHOT_UNAVAILABLE');
      return null;
    }
    if (result.data?.organizationId !== tenant.organizationId) return null;
    const { yearToDate, ...annual } = result.data;
    const report = through === year + '-12' ? annual : yearToDate;
    if (report?.organizationId !== tenant.organizationId || report.primary?.period?.from !== year + '-01' ||
        report.primary?.period?.to !== through) return null;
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
      payload = await this.buildAnnual(tenant, job.year);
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
