import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const db=new PGlite();let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++;};
const migration=n=>readFileSync(new URL('../../src/database/migrations/'+n,import.meta.url),'utf8');
try{
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA portal_scope;
CREATE TABLE public.eva_assisted_closing_versions(id uuid PRIMARY KEY,organization_id text,customer_id text,payload_hash text,month text,report jsonb);
CREATE TABLE public.consumer_units(id text,organization_id text,customer_id text,status text);
CREATE TABLE public.monthly_energy_settlements(organization_id text,customer_id text,consumer_unit_id text,month date,status text,published_at timestamptz);
CREATE TABLE public.test_publications(body jsonb);
CREATE FUNCTION public.read_eva_closing_publications(p_org text,p_actor text,p_role text,p_platform boolean,p_portal boolean,p_from text,p_to text,p_customer text)RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN IF p_org<>'org' OR p_actor<>'client' OR p_customer<>'customer' THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501';END IF;RETURN(SELECT coalesce(jsonb_agg(body),'[]')FROM public.test_publications WHERE body#>>'{projection,month}' BETWEEN p_from AND p_to);END$$;
CREATE FUNCTION portal_scope.read_eva_closing_publications(p_org text,p_actor text,p_role text,p_platform boolean,p_portal boolean,p_from text,p_to text,p_customer text)RETURNS jsonb LANGUAGE sql AS $$SELECT public.read_eva_closing_publications(p_org,p_actor,p_role,p_platform,p_portal,p_from,p_to,p_customer)$$;
CREATE VIEW portal_scope.eva_assisted_closing_versions AS SELECT * FROM public.eva_assisted_closing_versions;
CREATE VIEW portal_scope.consumer_units AS SELECT * FROM public.consumer_units WHERE nullif(current_setting('test.unit',true),'')IS NULL OR id=current_setting('test.unit',true);
CREATE VIEW portal_scope.monthly_energy_settlements AS SELECT * FROM public.monthly_energy_settlements;
CREATE TABLE portal_scope.routines(original_oid oid PRIMARY KEY,original_name text,source_hash text,root boolean);
CREATE FUNCTION portal_scope.function_signature(fn oid)RETURNS text LANGUAGE sql AS $$SELECT md5(prosrc)FROM pg_proc WHERE oid=fn$$;
INSERT INTO public.consumer_units VALUES('a','org','customer','ACTIVE'),('b','org','customer','ACTIVE');`);
await db.exec(migration('20261216_portal_planning_reading_days.sql'));
const def=(await db.query("SELECT pg_get_functiondef('public.read_eva_published_components(text,text,text,boolean,boolean,text,text,text)'::regprocedure) AS d")).rows[0].d;
await db.exec(def.replace('FUNCTION public.read_eva_published_components(','FUNCTION portal_scope.read_eva_published_components(').replaceAll('public.read_eva_closing_publications(','portal_scope.read_eva_closing_publications(').replaceAll('public.consumer_units ','portal_scope.consumer_units ').replaceAll('public.monthly_energy_settlements ','portal_scope.monthly_energy_settlements ').replaceAll('public.eva_assisted_closing_versions ','portal_scope.eva_assisted_closing_versions '));
await db.exec("INSERT INTO portal_scope.routines SELECT oid,proname,portal_scope.function_signature(oid),true FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('read_eva_published_components','read_eva_closing_publications')");
const add=async(i,units,date,state='PUBLISHED',month='2026-01')=>{const id='10000000-0000-4000-8000-'+String(i).padStart(12,'0'),pub='20000000-0000-4000-8000-'+String(i).padStart(12,'0'),hash=String(i).repeat(64).slice(0,64);await db.query('INSERT INTO eva_assisted_closing_versions VALUES($1,$2,$3,$4,$5,$6)',[id,'org','customer',hash,month,JSON.stringify({units:units.map(id=>({id,name:id,fields:[{key:'consumptionTotal',value:'100',state:'FILLED'}],methodology:{method:'COMPONENT_TAXES_V3',lines:[]}}))})]);await db.query('INSERT INTO test_publications VALUES($1)',[JSON.stringify({id:pub,closingId:id,sourceHash:hash,publishedAt:date,state,projection:{customerId:'customer',month}})]);};
const read=async(schema='public')=>(await db.query(`SELECT ${schema}.read_eva_published_components('org','client','role',false,true,'2026-01','2026-12','customer') AS v`)).rows[0].v;
await add(1,['a'],'2026-11-01T12:00:00Z');await add(2,['b'],'2026-11-02T12:00:00Z');
ok((await read()).length===1,'reproduces lost first unit');
await db.exec(migration('20261369_portal_unit_publication_selection.sql'));
for(const schema of ['public','portal_scope']){let rows=await read(schema);ok(rows.length===2,'both units remain available');ok(new Set(rows.map(r=>r.unitId)).size===2,'no duplicates');}
await add(3,['a'],'2026-11-03T12:00:00Z');let rows=await read();ok(rows.find(r=>r.unitId==='a').publicationId.endsWith('3'),'newest unit version selected');ok(rows.find(r=>r.unitId==='b').publicationId.endsWith('2'),'other unit preserved');
await add(4,['a'],'2026-11-04T12:00:00Z','REVOKED');rows=await read();ok(rows.length===1&&rows[0].unitId==='b','revocation does not resurrect old unit version or hide other unit');
await add(5,['a','b'],'2026-11-05T12:00:00Z','PUBLISHED','2026-02');ok((await read()).length===3,'consolidated versions still expand exactly once per unit');
await db.exec("SET test.unit='a'");rows=await read('portal_scope');ok(rows.length===1&&rows[0].unitId==='a','scoped view cannot reveal another unit');await db.exec("RESET test.unit");
await assert.rejects(()=>db.query("SELECT public.read_eva_published_components('foreign','client','role',false,true,'2026-01','2026-12','customer')"),e=>e.code==='42501');checks++;
ok((await db.query('SELECT count(*)::int n FROM portal_scope.routines WHERE source_hash IS DISTINCT FROM portal_scope.function_signature(original_oid)')).rows[0].n===0,'registry matches compiled sources');
await db.exec("INSERT INTO monthly_energy_settlements VALUES('org','customer','a','2026-01-01','PUBLISHED','2026-11-10')");ok((await read()).some(r=>r.unitId==='b'&&r.month==='2026-01'),'legacy unit publication never hides another unit');

await db.exec(`ALTER TABLE eva_assisted_closing_versions ADD COLUMN source_snapshot jsonb DEFAULT '{}';
CREATE TABLE eva_closing_publications(id uuid,organization_id text,customer_id text,closing_id uuid,source_hash text);
INSERT INTO eva_closing_publications SELECT (body->>'id')::uuid,'org','customer',(body->>'closingId')::uuid,body->>'sourceHash' FROM test_publications;
ALTER TABLE consumer_units ADD COLUMN name text;UPDATE consumer_units SET name=id;CREATE OR REPLACE VIEW portal_scope.consumer_units AS SELECT * FROM public.consumer_units WHERE nullif(current_setting('test.unit',true),'')IS NULL OR id=current_setting('test.unit',true);CREATE TABLE documents(id text);
CREATE TABLE portal_document_intakes(id uuid);
CREATE TABLE portal_invoice_payment_declarations(id uuid);
ALTER TABLE monthly_energy_settlements ADD COLUMN financial_format text,ADD COLUMN validation_status text,ADD COLUMN approved_at timestamptz,ADD COLUMN published_by text,ADD COLUMN version_number int,ADD COLUMN financial_payload jsonb,ADD COLUMN financial_hash text,ADD COLUMN financial_group_id uuid;
CREATE OR REPLACE VIEW portal_scope.monthly_energy_settlements AS SELECT * FROM public.monthly_energy_settlements;
CREATE TABLE ccee_financial_cost_snapshots(organization_id text,customer_id text,consumer_unit_id text,month text,closing_hash text,state text,provider text,source_reference text,body jsonb,revision int);
CREATE VIEW portal_scope.ccee_financial_cost_snapshots AS SELECT * FROM public.ccee_financial_cost_snapshots;
CREATE FUNCTION portal_scope.row_allowed(org text,customer text,unit text,boolean,boolean,boolean)RETURNS boolean LANGUAGE sql STABLE AS $$SELECT org='org' AND customer='customer' AND (coalesce(nullif(current_setting('test.unit',true),''),unit)=unit)$$;`);
const onlyFunction=async(file,name)=>{const text=migration(file),start=text.indexOf('CREATE FUNCTION public.'+name+'('),end=text.indexOf('REVOKE ALL ON FUNCTION public.'+name+'(',start);if(start<0||end<0)throw Error(name);await db.exec(text.slice(start,end));};
await db.exec(migration('20261211_portal_published_cost_composition.sql'));
await onlyFunction('20261207_portal_presentation_payment.sql','portal_presentation_action');
await db.exec(migration('20261238_portal_planning_sources.sql'));
await db.exec(migration('20261209_portal_invoice_library.sql'));

const newNames=['read_portal_financial_components_v2','portal_presentation_action','energy_forecast_client_sources','portal_invoice_library'];
for(const name of newNames){const d=(await db.query(`SELECT pg_get_functiondef(oid) AS d FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=$1`,[name])).rows[0].d;await db.exec(d.replace('FUNCTION public.'+name+'(','FUNCTION portal_scope.'+name+'('));}
await db.query(`INSERT INTO portal_scope.routines SELECT oid,proname,portal_scope.function_signature(oid),true FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY($1)`,[newNames]);
await db.exec(migration('20261370_portal_invoice_library_materialization.sql'));
const financial=async schema=>(await db.query(`SELECT ${schema}.read_portal_financial_components_v2('org','client','role',false,true,'2026-01','2026-12','customer') AS v`)).rows[0].v.sort((a,b)=>(a.month+'|'+a.unitId).localeCompare(b.month+'|'+b.unitId));
const financialBefore=await financial('public');const beforeFacts=await read();await db.exec(migration('20261374_portal_prepared_unit_facts.sql'));assert.deepEqual(await read(),beforeFacts);checks++;assert.deepEqual(await read('portal_scope'),beforeFacts);checks++;
assert.deepEqual(await financial('public'),financialBefore);checks++;assert.deepEqual(await financial('portal_scope'),financialBefore);checks++;
const facts=(await db.query('SELECT * FROM portal_closing_unit_facts')).rows;ok(facts.length===6,'all published unit facts backfilled');
ok((await db.query(`SELECT relrowsecurity AND relforcerowsecurity AS v FROM pg_class WHERE oid='public.portal_closing_unit_facts'::regclass`)).rows[0].v,'force RLS');
for(const role of ['anon','authenticated','service_role']){ok(!(await db.query(`SELECT has_table_privilege($1,'public.portal_closing_unit_facts','SELECT') AS v`,[role])).rows[0].v,'facts private');ok(!(await db.query(`SELECT has_function_privilege($1,'public.prepare_portal_closing_unit_facts(uuid)','EXECUTE') AS v`,[role])).rows[0].v,'builder private');}
await assert.rejects(()=>db.exec("UPDATE portal_closing_unit_facts SET unit_body='{}'"),e=>e.code==='42501');checks++;
await db.exec("SET test.unit='a'");const scoped=(await db.query('SELECT unit_id FROM portal_scope.portal_closing_unit_facts')).rows;ok(scoped.length>0&&scoped.every(x=>x.unit_id==='a'),'indexed facts keep unit scope');await db.exec('RESET test.unit');
const many=Array.from({length:125},(_,i)=>({id:'load-'+i,name:'Synthetic '+i,fields:[{key:'consumptionTotal',state:'FILLED',value:'1000'}],sources:{privateRaw:'PRIVATE'.repeat(10000)}}));
const loadId='10000000-0000-4000-8000-000000000125';await db.query(`INSERT INTO eva_assisted_closing_versions(id,organization_id,customer_id,payload_hash,month,report) VALUES($1,'org','customer',$2,'2026-03',$3)`,[loadId,'c'.repeat(64),JSON.stringify({units:many})]);
const loaded=(await db.query('SELECT unit_body FROM portal_closing_unit_facts WHERE closing_id=$1',[loadId])).rows;ok(loaded.length===125,'125-unit preparation on backend insertion');ok(!JSON.stringify(loaded).includes('PRIVATE'),'raw content excluded from prepared facts');ok(JSON.stringify(loaded).length<JSON.stringify(many).length/10,'prepared facts materially smaller');
ok((await db.query('SELECT count(*)::int n FROM portal_scope.routines WHERE source_hash IS DISTINCT FROM portal_scope.function_signature(original_oid)')).rows[0].n===0,'registry current');
for(const name of newNames){ok((await db.query(`SELECT has_function_privilege('service_role',oid,'EXECUTE') AS v FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=$1`,[name])).rows[0].v,'public gateway grant preserved');ok(!(await db.query(`SELECT has_function_privilege('service_role',oid,'EXECUTE') AS v FROM pg_proc WHERE pronamespace='portal_scope'::regnamespace AND proname=$1`,[name])).rows[0].v,'private gateway stays private');}
console.log('Portal prepared facts: '+checks+' checks, including backend preparation for 125 units');

}finally{await db.close();}
