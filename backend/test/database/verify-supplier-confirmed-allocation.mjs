import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const db=new PGlite();let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++;};
try{
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE TABLE eva_automatic_intakes(id uuid PRIMARY KEY,organization_id text,file_hash text);
CREATE TABLE eva_automatic_intake_events(id uuid PRIMARY KEY,organization_id text,intake_id uuid,event text,sequence int,body jsonb,actor_id text);
CREATE TABLE roles(id uuid,organization_id text,name text);
CREATE FUNCTION eva_identity_registration_current(text,jsonb)RETURNS boolean LANGUAGE sql AS $$SELECT coalesce(current_setting('test.current',true),'true')='true'$$;
CREATE FUNCTION eva_intake_identity_action(text,text,text,boolean,text,uuid,jsonb)RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN IF current_setting('test.denied',true)='true' THEN RAISE insufficient_privilege;END IF;RETURN '{}'::jsonb;END$$;`);
const sql=readFileSync(new URL('../../src/database/migrations/20261371_eva_supplier_confirmed_allocation.sql',import.meta.url),'utf8').split('CREATE OR REPLACE FUNCTION public.eva_intake_identity_resume_proof')[0];await db.exec(sql+'COMMIT;');
const id='10000000-0000-4000-8000-000000000001',event='20000000-0000-4000-8000-000000000001',role='30000000-0000-4000-8000-000000000001',hash='a'.repeat(64),registration={customerId:'customer',unitId:'unit',taxId:'11222333000181',address:'Rua Unidade 123',unitNumber:'9000001',month:'2026-05'};
const diagnostic={fileHash:hash,registration,documentType:'INVOICE_SUPPLIER',fields:[{key:'taxId',status:'MATCH',found:['11222333000181']},{key:'address',status:'MISMATCH',found:['Avenida Matriz 900']},{key:'unit',status:'INCONCLUSIVE',found:[]},{key:'period',status:'INCONCLUSIVE',found:[]}]};
await db.query('INSERT INTO eva_automatic_intakes VALUES($1,$2,$3)',[id,'org',hash]);await db.query('INSERT INTO roles VALUES($1,$2,$3)',[role,'org','admin_org']);
const read=async(d=diagnostic)=>(await db.query('SELECT eva_confirmed_supplier_binding($1,$2) AS v',[id,JSON.stringify(d)])).rows[0].v;
ok(await read()===null,'missing explicit intent cannot continue');
await db.query('INSERT INTO eva_automatic_intake_events VALUES($1,$2,$3,$4,$5,$6,$7)',[event,'org',id,'CONTINUATION_REQUESTED',1,JSON.stringify({fileHash:hash,registration,reason:'Administrator explicitly confirmed unit and supply month.',roleId:role,platform:false}),'actor']);
ok((await read())?.periodAttestation?.month==='2026-05','confirmed missing supply month returned');ok((await read())?.financialApproval===false,'no financial approval');
for(const [key,status,found] of [['taxId','MISMATCH',['99888777000166']],['unit','MISMATCH',['8000001']],['period','MISMATCH',['2026-04']]]){const d=structuredClone(diagnostic);Object.assign(d.fields.find(f=>f.key===key),{status,found});ok(await read(d)===null,'conflicting '+key+' blocked');}
const other=structuredClone(diagnostic);other.registration.month='2026-06';ok(await read(other)===null,'changed selected month blocked');ok(await read({...diagnostic,fileHash:'b'.repeat(64)})===null,'changed original blocked');
await db.exec("SET test.current='false'");ok(await read()===null,'changed registration blocked');await db.exec("SET test.current='true';SET test.denied='true'");ok(await read()===null,'revoked reviewer permission blocked');await db.exec("SET test.denied='false';UPDATE roles SET name='consulta'");ok(await read()===null,'external user blocked');await db.exec("UPDATE roles SET name='admin_org'");
await db.query('INSERT INTO eva_automatic_intake_events VALUES($1,$2,$3,$4,$5,$6,$7)',['20000000-0000-4000-8000-000000000002','org',id,'SOURCE_REVIEW',2,'{}','actor']);ok(await read()===null,'later source review invalidates intent');
ok(!(await db.query("SELECT has_function_privilege('service_role','eva_confirmed_supplier_binding(uuid,jsonb)','EXECUTE') AS v")).rows[0].v,'helper not directly accessible to service role');
await db.exec(`ALTER TABLE eva_automatic_intakes ADD customer_id text,ADD unit_id text,ADD document_id text,ADD proof jsonb;
CREATE TABLE eva_intake_identity_reviews(id uuid,organization_id text,intake_id uuid,source_hash text,customer_id text,unit_id text,kind text,diagnostic jsonb,created_at timestamptz);
CREATE TABLE consumer_units(id text,organization_id text,customer_id text,consumer_unit_number text,status text);
CREATE TABLE documents(id text,organization_id text,customer_id text,consumer_unit_id text,file_hash text,file_verified boolean,document_type text);
CREATE FUNCTION ocr_identity_unit_lineage(text,text,text,text)RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('codes',jsonb_build_array($4))$$;
CREATE FUNCTION eva_intake_identity_work(uuid,uuid,jsonb)RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
DELETE FROM eva_automatic_intake_events WHERE sequence=2;`);
await db.exec(readFileSync(new URL('../../src/database/migrations/20261371_eva_supplier_confirmed_allocation.sql',import.meta.url),'utf8'));
const resumed=(await db.query('SELECT eva_intake_identity_resume_proof($1,$2,$3) AS v',[id,event,JSON.stringify(diagnostic)])).rows[0].v;ok(resumed?.accepted===true,'worker wrapper consumes confirmed binding');
await db.query('UPDATE eva_automatic_intakes SET customer_id=$2,unit_id=$3,document_id=$4,proof=$5 WHERE id=$1',[id,'customer','unit','doc',JSON.stringify({state:'MATCH',identityAttestation:diagnostic})]);
await db.exec("INSERT INTO consumer_units VALUES('unit','org','customer','9000001','ACTIVE')");await db.query("INSERT INTO documents VALUES('doc','org','customer','unit',$1,true,'INVOICE_SUPPLIER')",[hash]);
const lineage=async()=>(await db.query("SELECT eva_supplier_identity_lineage('org','customer','unit','doc',$1) AS v",[hash])).rows[0].v;
ok((await lineage())?.periodAttestation?.reviewId===event,'archived source retains exact review');
ok((await lineage())?.auditedAddresses?.[0]==='Avenida Matriz 900','fiscal address remains source-bound');
await db.exec(`CREATE TABLE reviewer_membership(active boolean);INSERT INTO reviewer_membership VALUES(true);
CREATE OR REPLACE FUNCTION eva_intake_identity_action(text,text,text,boolean,text,uuid,jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN IF NOT EXISTS(SELECT 1 FROM public.reviewer_membership WHERE active FOR SHARE) THEN RAISE insufficient_privilege;END IF;RETURN '{}'::jsonb;END$$;
REVOKE ALL ON FUNCTION eva_supplier_identity_lineage(text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION eva_supplier_identity_lineage(text,text,text,text,text) TO service_role;`);
// Mirror PostgREST's read-only transaction selection for the old STABLE RPC.
await db.exec('BEGIN READ ONLY;SET LOCAL ROLE service_role');
try{await lineage();assert.fail('old read-only RPC must reproduce the authorization-lock failure');}catch(e){ok(e.code==='25006','old stable RPC fails on SELECT FOR SHARE in read-only transaction');}finally{await db.exec('ROLLBACK');}
const definitionBefore=(await db.query("SELECT prosrc,proacl,prosecdef,proconfig FROM pg_proc WHERE oid='eva_supplier_identity_lineage(text,text,text,text,text)'::regprocedure")).rows[0];
await db.exec(readFileSync(new URL('../../src/database/migrations/20261378_supplier_lineage_authorization_transaction.sql',import.meta.url),'utf8'));
const definitionAfter=(await db.query("SELECT prosrc,proacl,prosecdef,proconfig,provolatile FROM pg_proc WHERE oid='eva_supplier_identity_lineage(text,text,text,text,text)'::regprocedure")).rows[0];
ok(definitionAfter.provolatile==='v','PostgREST selects read-write transaction for the authorization lock');
const {provolatile,...unchanged}=definitionAfter;ok(JSON.stringify(unchanged)===JSON.stringify(definitionBefore),'body, grants, security definer and search path unchanged');
await db.exec('BEGIN;SET LOCAL ROLE service_role');ok((await lineage())?.periodAttestation?.reviewId===event,'service role reads saved confirmation with current authorization');await db.exec('ROLLBACK');
await db.exec('UPDATE reviewer_membership SET active=false');ok(!(await lineage())?.periodAttestation,'revoked membership still invalidates saved review');
await db.exec('UPDATE reviewer_membership SET active=true');
for(const role of ['anon','authenticated'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_supplier_identity_lineage(text,text,text,text,text)','EXECUTE') AS v",[role])).rows[0].v,'public client cannot invoke lineage');
await db.exec("SET test.current='false'");ok(!(await lineage())?.periodAttestation,'changed registration invalidates archived attestation');
console.log(JSON.stringify({checks,passed:true}));
}finally{await db.close();}
