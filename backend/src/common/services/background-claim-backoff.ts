const claimRpcs = new Set([
  'ccee_auto_claim',
  'ccee_calendar_sync_claim',
  'ccee_claim_dri_reading',
  'ccee_customer_discovery_claim',
  'ccee_market_claim',
  'ccee_monthly_reference_claim',
  'claim_customer_notice',
  'claim_document_ocr',
  'claim_eva_automatic_intake',
  'claim_platform_cost_alert',
  'claim_platform_team_notification',
  'claim_portal_invoice_automation',
  'claim_portal_notification',
  'claim_report_delivery',
  'claim_report_preparation',
  'portal_prepared_claim',
]);
const actionRpcs = new Set([
  'aneel_flag_worker',
  'ccee_contract_worker',
  'eva_flow_worker',
  'eva_official_extraction_worker',
  'legal_audit_worker',
]);

async function isClaim(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const request = input instanceof Request ? input : undefined;
  if ((init?.method ?? request?.method ?? 'GET').toUpperCase() !== 'POST') return false;
  const pathname = new URL(request?.url ?? String(input)).pathname;
  const match = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(pathname);
  if (!match) return false;
  if (claimRpcs.has(match[1])) return true;
  if (!actionRpcs.has(match[1])) return false;

  // The Supabase client provides a JSON string. A Request object may instead
  // carry it as a body; read a clone so the original POST is never altered.
  try {
    const body = typeof init?.body === 'string'
      ? JSON.parse(init.body)
      : init?.body == null && request ? await request.clone().json() : null;
    return body?.p_action === 'claim';
  } catch {
    return false;
  }
}

/** Back off new worker claims when Supabase cannot accept traffic. Existing leases,
 * completion writes, login and customer requests keep their original transport. */
export function backoffBackgroundClaims(transport: typeof fetch, now = Date.now): typeof fetch {
  let failures = 0;
  let retryAt = 0;
  let probing = false;

  function backoff() {
    failures = Math.min(failures + 1, 4);
    retryAt = Math.max(retryAt, now() + Math.min(120_000, 15_000 * 2 ** (failures - 1)));
  }

  return async (input, init) => {
    if (!await isClaim(input, init)) return transport(input, init);
    if (retryAt > now() || probing) {
      return new Response(JSON.stringify({code: 'BACKGROUND_CLAIM_BACKOFF', message: 'Background claim temporarily deferred'}), {
        status: 503,
        headers: {'content-type': 'application/json', 'retry-after': String(Math.max(1, Math.ceil((retryAt - now()) / 1000)))},
      });
    }

    const probe = failures > 0;
    if (probe) probing = true;
    try {
      const response = await transport(input, init);
      if ([429, 502, 503, 504, 520, 521, 522, 523, 524].includes(response.status)) backoff();
      else if (probe) {
        failures = 0;
        retryAt = 0;
      }
      return response;
    } catch (error) {
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      if (!signal?.aborted) backoff();
      throw error;
    } finally {
      if (probe) probing = false;
    }
  };
}
