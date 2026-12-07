// Disposable database: source isolation, publication boundary and CCEE eligibility.
import assert from 'node:assert/strict';
import {aclFixture} from './acl-test-fixture.mjs';
const {db,client,actor,call,migrate}=await aclFixture();let checks=0;
const check=v=>{assert.ok(v);checks++;},deny=async f=>{await assert.rejects(f,e=>e.code==='42501');checks++;};
try{
 await db.exec(`ALTER TABLE licenses ADD COLUMN report_generation boolean DEFAULT true;
 CREATE TABLE monthly_energy_settlements(organization_id text,customer_id text,consumer_unit_id text,financial_group_id uuid,status text,validation_status text,financial_hash text,version_number int,month date);`);
 for(const name of ['20261006_r2_published_reports.sql','20261009_energy_forecast.sql','20261009_energy_forecast_client.sql'])await migrate(name);
 await db.exec(`CREATE TABLE planning_test_publications(payload jsonb);CREATE TABLE planning_read_calls(y text);
 CREATE FUNCTION read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text) RETURNS jsonb LANGUAGE sql AS $$ INSERT INTO public.planning_read_calls VALUES($6); SELECT coalesce(jsonb_agg(payload),'[]') FROM public.planning_test_publications WHERE payload->>'customerId'=$8 AND payload->>'month' BETWEEN $6 AND $7 $$;
 CREATE TABLE eva_closing_publications(id uuid,organization_id text,customer_id text,closing_id uuid,source_hash text,created_at timestamptz);
 CREATE TABLE eva_assisted_closing_versions(id uuid,organization_id text,payload_hash text,month text,report jsonb);
 CREATE TABLE portal_closing_unit_facts(organization_id text,customer_id text,closing_id uuid,unit_id text,source_hash text,unit_body jsonb);
 CREATE TABLE document_ocr_jobs(id uuid,organization_id text,document_id text,file_hash text,state text,created_at timestamptz);
 CREATE TABLE document_ocr_results(job_id uuid,organization_id text,document_id text,file_hash text,raw_result jsonb);
 CREATE TABLE ccee_unit_authorizations(id uuid,organization_id text,customer_id text,consumer_unit_id text,status text,reviewed_at timestamptz,measurement_basis text,service_scope jsonb,valid_from date,valid_to date,revision int);
 CREATE TABLE ccee_integration_jobs(id uuid,organization_id text,authorization_id uuid,month date,environment text,kind text,measurement_kind text,state text,result jsonb,finished_at timestamptz);`);
 await migrate('20261238_portal_planning_sources.sql');
 const read=()=>call('energy_forecast_client_sources',['o1',client,'client']);
 check((await read()).units.length===0);
 check((await db.query('SELECT count(*)::int AS n FROM planning_read_calls')).rows[0].n===4);
 await db.exec(`CREATE SCHEMA portal_scope;
 CREATE TABLE portal_scope.routines(original_oid oid PRIMARY KEY,original_name text,source_hash text,root boolean);
 CREATE FUNCTION portal_scope.function_signature(oid)RETURNS text LANGUAGE sql AS $$SELECT md5(prosrc)FROM pg_proc WHERE oid=$1$$;
 CREATE FUNCTION portal_scope.energy_forecast_client_published(text,text,text)RETURNS jsonb LANGUAGE sql AS $$SELECT public.energy_forecast_client_published($1,$2,$3)$$;
 CREATE FUNCTION portal_scope.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text)RETURNS jsonb LANGUAGE sql AS $$SELECT public.read_portal_financial_components_v2($1,$2,$3,$4,$5,$6,$7,$8)$$;
 INSERT INTO portal_scope.routines SELECT oid,proname,portal_scope.function_signature(oid),true FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('energy_forecast_client_sources','energy_forecast_client_published','read_portal_financial_components_v2');`);
 const tables=(await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows;for(const t of tables)await db.exec('CREATE VIEW portal_scope.'+t.tablename+' AS SELECT * FROM public.'+t.tablename);
 const original=(await db.query("SELECT pg_get_functiondef('public.energy_forecast_client_sources(text,text,text)'::regprocedure) AS d")).rows[0].d;await db.exec(original.replace('FUNCTION public.energy_forecast_client_sources(','FUNCTION portal_scope.energy_forecast_client_sources('));
 await migrate('20261372_portal_planning_source_years.sql');await migrate('20261375_portal_planning_measurement_gate.sql');await db.exec('DELETE FROM planning_read_calls');check((await read()).units.length===0);check((await db.query('SELECT count(*)::int AS n FROM planning_read_calls')).rows[0].n===0);

 const publicationId='10000000-0000-4000-8000-000000000001',closing='10000000-0000-4000-8000-000000000002',job='10000000-0000-4000-8000-000000000003',binding='10000000-0000-4000-8000-000000000004',hash='a'.repeat(64);
 await db.query(`INSERT INTO planning_test_publications VALUES($1),($2)`,[JSON.stringify({publicationId,sourceHash:hash,customerId:'c1',unitId:'u1',month:'2026-09'}),JSON.stringify({customerId:'c2',unitId:'u2',month:'2026-09'})]);
 await db.query(`INSERT INTO documents VALUES('invoice','o1','c1','u1',true,$1,'INVOICE_DISTRIBUTOR','2026-09-01','invoice.pdf')`,[hash]);
 await db.query('INSERT INTO eva_closing_publications VALUES($1,\'o1\',\'c1\',$2,$3,now())',[publicationId,closing,hash]);
 await db.query('INSERT INTO eva_assisted_closing_versions VALUES($1,\'o1\',$2,\'2026-09\',$3)',[closing,hash,JSON.stringify({units:[{id:'u1',documentId:'invoice',sourceHash:hash}]})]);
 await db.query(`INSERT INTO document_ocr_jobs VALUES($1,'o1','invoice',$2,'SUCCEEDED',now())`,[job,hash]);await db.query(`INSERT INTO document_ocr_results VALUES($1,'o1','invoice',$2,'{"content":"private OCR"}')`,[job,hash]);
 await db.exec('DELETE FROM planning_read_calls');let r=await read();check((await db.query('SELECT count(*)::int AS n FROM planning_read_calls')).rows[0].n===1);check(r.units.length===1&&r.units[0].unitId==='u1');check(r.units[0].invoice.documentId==='invoice');check(r.units[0].publications.length===1);
 await db.query("INSERT INTO portal_closing_unit_facts VALUES('o1','c1',$1,'u1',$2,$3)",[closing,hash,JSON.stringify({id:'u1',documentId:'invoice',sourceHash:hash})]);const beforeInvoice=JSON.stringify(r);await migrate('20261377_portal_planning_invoice_reference.sql');r=await read();check(JSON.stringify(r)===beforeInvoice);
 for(const role of ['anon','authenticated','service_role'])for(const schema of ['public','portal_scope'])check(!(await db.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS v",[role,schema+'.portal_planning_invoice_reference(text,text,text,jsonb)'])).rows[0].v);
 await migrate('20261401_portal_planning_invoice_history.sql');r=await read();check(r.units[0].invoices.length===1&&r.units[0].invoices[0].documentId==='invoice');
 for(const role of ['anon','authenticated','service_role'])for(const schema of ['public','portal_scope'])check(!(await db.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS v",[role,schema+'.portal_planning_invoice_history(text,text,text,jsonb)'])).rows[0].v);
 await db.exec('BEGIN');
 const olderPublication='10000000-0000-4000-8000-000000000011',olderClosing='10000000-0000-4000-8000-000000000012',olderJob='10000000-0000-4000-8000-000000000013';
 const olderUnit={id:'u1',documentId:'older-invoice',sourceHash:hash};
 await db.query('INSERT INTO planning_test_publications VALUES($1)',[JSON.stringify({publicationId:olderPublication,sourceHash:hash,customerId:'c1',unitId:'u1',month:'2026-08'})]);
 await db.query("INSERT INTO documents VALUES('older-invoice','o1','c1','u1',true,$1,'INVOICE_DISTRIBUTOR','2026-08-01','older.pdf')",[hash]);
 await db.query("INSERT INTO eva_closing_publications VALUES($1,'o1','c1',$2,$3,now())",[olderPublication,olderClosing,hash]);
 await db.query("INSERT INTO eva_assisted_closing_versions VALUES($1,'o1',$2,'2026-08',$3)",[olderClosing,hash,JSON.stringify({units:[olderUnit]})]);
 await db.query("INSERT INTO portal_closing_unit_facts VALUES('o1','c1',$1,'u1',$2,$3)",[olderClosing,hash,JSON.stringify(olderUnit)]);
 await db.query("INSERT INTO document_ocr_jobs VALUES($1,'o1','older-invoice',$2,'SUCCEEDED',now())",[olderJob,hash]);
 await db.query("INSERT INTO document_ocr_results VALUES($1,'o1','older-invoice',$2,$3)",[olderJob,hash,JSON.stringify({content:'earlier OCR'})]);
 await db.exec('COMMIT');
 await migrate('20261402_portal_planning_monthly_invoice_history.sql');
 r=await read();assert.deepEqual(r.units[0].invoices.map(({documentId})=>documentId),['invoice','older-invoice']);checks++;
 await db.exec("DELETE FROM planning_test_publications WHERE payload->>'month'='2026-08'");
 r=await read();
 const privateResult=(await db.query('SELECT portal_scope.energy_forecast_client_sources($1,$2,$3) AS v',['o1',client,'client'])).rows[0].v;check(JSON.stringify(privateResult)===JSON.stringify(r));
 await db.exec("INSERT INTO monthly_energy_settlements(organization_id,customer_id,consumer_unit_id,month,status) VALUES('o1','c1','u1','2025-12-01','APPROVED');DELETE FROM planning_read_calls");check((await read()).units.length===1);check((await db.query('SELECT count(*)::int AS n FROM planning_read_calls')).rows[0].n===2);await db.exec('DELETE FROM monthly_energy_settlements');
 check((await db.query("SELECT r.source_hash=portal_scope.function_signature(r.original_oid) AS valid FROM portal_scope.routines r WHERE original_name='energy_forecast_client_sources'")).rows[0].valid);

 await db.exec("UPDATE documents SET file_hash=repeat('b',64) WHERE id='invoice'");check((await read()).units[0].invoice===null);await db.query("UPDATE documents SET file_hash=$1 WHERE id='invoice'",[hash]);
 await db.query(`INSERT INTO ccee_unit_authorizations VALUES($1,'o1','c1','u1','APPROVED',now(),'NO_LOSSES','["MEASUREMENTS"]','2026-01-01',NULL,1)`,[binding]);
 const result={complete:true,data:{timeSemantics:'CCEE_HOUR_LABEL_V2',rows:[],expectedHours:720,totalKwh:'1'},record:{evidence:{finality:'FINAL'},binding:{authorizationRevision:'1'}}};
 await db.query(`INSERT INTO ccee_integration_jobs VALUES($1,'o1',$2,'2026-09-01','PRODUCTION','MEASUREMENTS','FINAL','SUCCEEDED',$3,now())`,[job,binding,JSON.stringify(result)]);check((await read()).units[0].ccee.length===1);
 for(const change of ["UPDATE ccee_integration_jobs SET environment='PILOT'","UPDATE ccee_integration_jobs SET state='PARTIAL'","UPDATE ccee_unit_authorizations SET measurement_basis='WITH_LOSSES'","UPDATE ccee_unit_authorizations SET status='REVOKED'","UPDATE ccee_unit_authorizations SET valid_to='2026-09-29'","UPDATE ccee_integration_jobs SET month='2026-10-01'"]){await db.exec('BEGIN');await db.exec(change);check((await read()).units[0].ccee.length===0);await db.exec('ROLLBACK');}
 await db.query(`INSERT INTO ccee_unit_authorizations VALUES('10000000-0000-4000-8000-000000000005','o1','c1','u1','DRAFT',NULL,'NO_LOSSES','[]','2026-01-01',NULL,2)`);check((await read()).units[0].ccee.length===0);
 for(const role of ['anon','authenticated']){await db.exec('SET ROLE '+role);await deny(read);await db.exec('RESET ROLE');}
 await deny(()=>call('energy_forecast_client_sources',['o2',client,'client']));await deny(()=>call('energy_forecast_client_sources',['o1',actor,'r1']));
 for(const change of ["UPDATE organization_members SET status='INACTIVE' WHERE role_id='client'","UPDATE licenses SET report_generation=false WHERE organization_id='o1'","UPDATE roles SET permissions='[]' WHERE id='client'"]){await db.exec('BEGIN');await db.exec(change);await deny(read);await db.exec('ROLLBACK');}
 await db.exec('DELETE FROM planning_test_publications');check((await read()).units.length===0);
 check((await db.query("SELECT proconfig FROM pg_proc WHERE proname='energy_forecast_client_sources'")).rows[0].proconfig.includes('search_path=pg_catalog'));
 console.log(JSON.stringify({ok:true,checks}));
}finally{await db.close();}

