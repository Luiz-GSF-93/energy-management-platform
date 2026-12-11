import {backoffBackgroundClaims} from './background-claim-backoff';

const base = 'https://database.example.test';
const rpc = (name: string) => base + '/rest/v1/rpc/' + name;
const post = (body?: object) => ({method:'POST', body:JSON.stringify(body ?? {})});

describe('background Supabase claim backoff', () => {
  it('holds new claims after a 522 without suppressing login, portal reads, or in-flight job completion', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce(new Response(null,{status:522})).mockImplementation(async () => new Response(null,{status:204}));
    const guarded = backoffBackgroundClaims(fetcher);
    expect((await guarded(rpc('ccee_auto_claim'),post())).status).toBe(522);
    expect((await guarded(rpc('claim_document_ocr'),post())).status).toBe(503);
    expect((await guarded(rpc('eva_flow_worker'),post({p_action:'claim'}))).status).toBe(503);
    expect((await guarded(rpc('eva_flow_worker'),post({p_action:'finish'}))).status).toBe(204);
    expect((await guarded(rpc('portal_prepared_components'),post())).status).toBe(204);
    expect((await guarded(base+'/auth/v1/token',post())).status).toBe(204);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('uses one recovery claim, then restores normal polling', async () => {
    let time = 0;
    let accept!: (response:Response)=>void;
    const fetcher = jest.fn().mockResolvedValueOnce(new Response(null,{status:503}))
      .mockImplementationOnce(()=>new Promise(resolve=>{accept=resolve;}))
      .mockImplementation(async () => new Response(null,{status:204}));
    const guarded = backoffBackgroundClaims(fetcher,()=>time);
    await guarded(rpc('ccee_market_claim'),post());
    time=15_001;
    const recovery=guarded(rpc('claim_document_ocr'),post());
    expect((await guarded(rpc('portal_prepared_claim'),post())).status).toBe(503);
    accept(new Response(null,{status:204}));
    expect((await recovery).status).toBe(204);
    expect((await guarded(rpc('portal_prepared_claim'),post())).status).toBe(204);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('does not interpret a business rejection as an infrastructure outage', async () => {
    const fetcher=jest.fn().mockResolvedValue(new Response(null,{status:400}));
    const guarded=backoffBackgroundClaims(fetcher);
    await guarded(rpc('ccee_market_claim'),post());
    expect((await guarded(rpc('claim_report_preparation'),post())).status).toBe(400);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
