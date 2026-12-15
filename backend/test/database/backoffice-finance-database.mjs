import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : '@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table organizations(id text,deleted_at timestamptz);
 create table licenses(organization_id text,active boolean,status text,start_date date,end_date date,free_market_management boolean);
 create table customers(id text,organization_id text,status text,deleted_at timestamptz);
 create table roles(id text,organization_id text,name text,scope text,permissions jsonb);
 create table organization_members(user_id text,organization_id text,role_id text,status text,affiliation_type text,exclusive_customer_id text,permission_limit jsonb);
 create table portal_prepared_generations(organization_id text,customer_id text,generation bigint,primary key(organization_id,customer_id));
 create table platform_organization_sessions(user_id uuid,organization_id text,revoked_at timestamptz,expires_at timestamptz);
 create function public.assert_license_platform_actor(actor uuid) returns void language plpgsql as $$
 begin if actor<>'11111111-1111-4111-8111-111111111111' then raise exception 'denied' using errcode='42501'; end if; end $$;
 insert into organizations values ('alpha',null),('beta',null);
 insert into licenses select id,true,'active',now()::date-1,null,true from organizations;
 insert into roles select id||'role',id,'admin_org','organization',
 '["3ebadd32-6f30-459e-8ed3-0d2843d89946","60f9690a-145b-4dba-b23f-9f945baca296"]' from organizations;
 insert into organization_members values ('alice','alpha','alpharole','ACTIVE','internal',null,null),
 ('bob','beta','betarole','ACTIVE','internal',null,null),
 ('external','alpha','alpharole','ACTIVE','external','customer1',null);
 insert into portal_prepared_generations select 'alpha','customer'||i,1 from generate_series(1,150) i;
 insert into customers select 'customer'||i,'alpha','ACTIVE',null from generate_series(1,150) i;
`);
const migration = process.argv[2] ? './20261530_backoffice_prepared_finance.sql' :
  '../../src/database/migrations/20261530_backoffice_prepared_finance.sql';
await db.exec(await readFile(new URL(migration,import.meta.url),'utf8'));
const filteredMigration = process.argv[2] ? './20261531_backoffice_finance_year_to_date.sql' :
  '../../src/database/migrations/20261531_backoffice_finance_year_to_date.sql';
await db.exec(await readFile(new URL(filteredMigration,import.meta.url),'utf8'));

const call = async (sql, args = []) => (await db.query('select '+sql+' as result', args)).rows[0].result;
const view = (org, actor, role, year, platform = false) =>
  call('public.backoffice_finance_view($1,$2,$3,$4,$5)', [org, actor, role, platform, year]);
const finish = (job, payload) => call('public.backoffice_finance_finish($1,$2,$3,$4,$5)', [
  job.organizationId, job.year, job.lease, job.revision, JSON.stringify(payload),
]);
const claim = () => call('public.backoffice_finance_claim()');
const first = await claim();
assert.equal(first.organizationId, 'alpha');
const annual = {
  mode:'PUBLISHED_REPORTS', organizationId:'alpha',
  primary:{period:{from:first.year+'-01',to:first.year+'-12'},
    unitRows:Array.from({length:1800},(_,index)=>({unit:index%150,month:Math.floor(index/150)+1}))},
};
assert.equal(await finish(first,annual),true);
assert.equal((await view('alpha','alice','alpharole',first.year)).primary.unitRows.length,1800);
assert.equal(await view('alpha','bob','betarole',first.year),null);
assert.equal(await view('alpha','external','alpharole',first.year),null);
assert.equal(await call("has_function_privilege('authenticated','public.backoffice_finance_view(text,text,text,boolean,integer)','EXECUTE')"),false);
await db.exec("insert into platform_organization_sessions values('11111111-1111-4111-8111-111111111111','alpha',null,now()+interval '1 minute')");
assert.ok(await view('alpha','11111111-1111-4111-8111-111111111111','platform',first.year,true));
await assert.rejects(()=>view('beta','11111111-1111-4111-8111-111111111111','platform',first.year,true),/session unavailable/);
await db.exec("update portal_prepared_generations set generation=generation+1 where customer_id='customer1' and organization_id='alpha'");
assert.equal(await view('alpha','alice','alpharole',first.year),null);
let stale = await claim();
if (stale.organizationId === 'beta') {
  assert.equal(await finish(stale,{...annual,organizationId:'beta'}),true);
  stale = await claim();
}
assert.equal(stale.organizationId,'alpha');
await db.exec("update portal_prepared_generations set generation=generation+1 where customer_id='customer2' and organization_id='alpha'");
assert.equal(await finish(stale,annual),false);
const current = await claim();
assert.equal(current.organizationId,'alpha');
assert.equal(await finish(current,annual),true);
const query = {from:first.year+'-02',to:first.year+'-03',customerId:'customer1'};
const filtered = (actor,role) =>
  call('public.backoffice_finance_filtered($1,$2,$3,false,$4,$5)', ['alpha',actor,role,first.year,JSON.stringify(query)]);
assert.equal(await filtered('alice','alpharole'),null);
const recut = await claim();
assert.deepEqual(recut.query,query);
const filteredReport = {...annual,primary:{period:{from:query.from,to:query.to},unitRows:[]}};
assert.equal(await finish(recut,filteredReport),true);
assert.deepEqual(await filtered('alice','alpharole'),filteredReport);
assert.equal(await filtered('bob','betarole'),null);
assert.deepEqual(await view('alpha','alice','alpharole',first.year),annual);
await db.exec("update licenses set free_market_management=false where organization_id='alpha'");
await assert.rejects(()=>view('alpha','alice','alpharole',first.year),/license unavailable/);
await db.close();
console.log('Backoffice finance: 150 units, 1800 unit-months, revisions, cross-tenant isolation and license checks passed.');
