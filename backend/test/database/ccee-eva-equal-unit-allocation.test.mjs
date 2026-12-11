import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const db=new PGlite();
const migration=name=>readFileSync(new URL('../../src/database/migrations/'+name,import.meta.url),'utf8');
const binding='10000000-0000-4000-8000-000000000001';
const sibling='10000000-0000-4000-8000-000000000002';
const job='20000000-0000-4000-8000-000000000001';
const secondJob='20000000-0000-4000-8000-000000000002';
const hash='a'.repeat(64);
const args=['org','actor',job,'2026-11',hash,'ASSOCIATIVE','100.01','COST','CCEE · contribuição associativa mensal','CCEE_VCA001_Q2_CONTRIBUTION_1'];
const allocate=async (params=args)=>(await db.query('select ccee_eva_prepare_equal_split($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result',params)).rows[0].result;
const amounts=async month=>(await db.query("select consumer_unit_id,status,costs->'items'->-1->>'amount' amount from calculation_monthly_costs where month=$1 order by consumer_unit_id",[month])).rows;
try{
 await db.exec(`
 CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
 CREATE TABLE organizations(id text PRIMARY KEY);
 CREATE TABLE customers(id text PRIMARY KEY,organization_id text,deleted_at timestamptz);
 CREATE TABLE consumer_units(id text PRIMARY KEY,organization_id text,customer_id text REFERENCES customers(id),
   status text,distributor text,tariff_group text,tariff_subgroup text,tariff_modality text,state text,free_market boolean);
 CREATE TABLE roles(id text PRIMARY KEY,organization_id text,permissions jsonb);
 CREATE TABLE organization_members(organization_id text,user_id text,role_id text,status text,permission_limit jsonb);
 CREATE TABLE ccee_unit_authorizations(id uuid PRIMARY KEY,organization_id text,customer_id text,consumer_unit_id text,revision int,
   status text,dri_agent_code text,dri_tax_id text,valid_from date,valid_to date);
 CREATE TABLE ccee_integration_jobs(id uuid PRIMARY KEY,organization_id text,authorization_id uuid,kind text,month date,state text,result jsonb);
 CREATE TABLE ccee_integration_events(organization_id text,actor_id text,job_id uuid,event text,details jsonb);
 CREATE TABLE eva_operational_policies(organization_id text,enabled boolean,prepare_sources boolean,financial_rules jsonb);
 CREATE FUNCTION assert_ccee_data_actor(text,text,text) RETURNS void LANGUAGE plpgsql AS $$BEGIN RETURN; END$$;
 CREATE FUNCTION eva_flow_actor(text,text,boolean) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
 CREATE FUNCTION assert_ccee_data_binding(text,uuid,date,text) RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE b public.ccee_unit_authorizations; BEGIN
   SELECT * INTO b FROM public.ccee_unit_authorizations WHERE organization_id=$1 AND id=$2 AND status='APPROVED'
    AND valid_from<=$3 AND (valid_to IS NULL OR valid_to>=($3+interval '1 month -1 day')::date);
   IF b.id IS NULL THEN RAISE EXCEPTION 'Binding not current' USING ERRCODE='42501'; END IF;
   RETURN to_jsonb(b);
 END$$;
 INSERT INTO organizations VALUES('org'),('other');
 INSERT INTO customers VALUES('customer','org',NULL),('outsider','other',NULL);
 INSERT INTO consumer_units(id,organization_id,customer_id,status) VALUES
  ('a','org','customer','ACTIVE'),('b','org','customer','ACTIVE'),('foreign','other','outsider','ACTIVE');
 INSERT INTO roles VALUES('role','org','["fd8a932f-87c0-4f86-8389-9f30c50e95b7"]');
 INSERT INTO organization_members VALUES('org','actor','role','ACTIVE',NULL);
 `);
 await db.exec(migration('20260925_f1_36_monthly_costs.sql'));
 await db.exec(migration('20261001_f1_140_supplier_without_invoice.sql'));
 const allocated=migration('20261453_ccee_equal_unit_allocation.sql');
 await db.exec(`CREATE FUNCTION public.eva_flow_action(text,text,text,text,text,jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
 DECLARE rule jsonb := $6;
 BEGIN
  IF rule-ARRAY['bindingId','rubrics','sourceReference']<>'{}'::jsonb OR jsonb_typeof(rule->'rubrics')<>'array' THEN
   RAISE EXCEPTION 'Invalid rule' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('existingReviewBehavior','preserved');
 END$$;`);
 await db.exec(allocated);
 await db.exec(allocated);
 const validateRule=rule=>db.query('select eva_flow_action(null,null,null,null,null,$1::jsonb) as result',[JSON.stringify(rule)]);
 assert.deepEqual((await validateRule({rubrics:[],allocationMethod:'EQUAL_SPLIT'})).rows[0].result,{existingReviewBehavior:'preserved'});
 await assert.rejects(validateRule({rubrics:[],allocationMethod:'INVALID'}),{code:'22023'});
 assert.equal((await db.query("select has_function_privilege('authenticated','ccee_eva_prepare_equal_split(text,text,uuid,text,text,text,text,text,text,text)','EXECUTE') as allowed")).rows[0].allowed,false);
 await db.query("insert into ccee_unit_authorizations values($1,'org','customer','a',1,'APPROVED','123','11111111000111','2026-01-01',null)",[binding]);
 await db.query("insert into eva_operational_policies values('org',true,true,$1)",[JSON.stringify([{bindingId:binding,rubrics:['ASSOCIATIVE'],allocationMethod:'EQUAL_SPLIT',sourceReference:'Autorização documentada para dividir o total igualmente.'}])]);
 const addJob=async(id,month)=>db.query("insert into ccee_integration_jobs values($1,'org',$2,'DRI_RESULTS',$3,'SUCCEEDED',$4)",[id,binding,month+'-01',JSON.stringify({complete:true,data:{month,sourceHash:hash,participantTaxId:'11111111000111',participantCode:'123',scope:'PARTICIPANT',reportId:'119',frameId:'470',eventCode:month,rows:[{}]}})]);
 await addJob(job,'2026-11');
 await assert.rejects(allocate(),{code:'42501'});
 assert.deepEqual(await amounts('2026-11'),[]);
 await db.query("insert into ccee_unit_authorizations values($1,'org','customer','b',1,'APPROVED','123','11111111000111','2026-01-01',null)",[sibling]);
 await assert.rejects(allocate(['other',...args.slice(1)]),{code:'42501'});
 assert.deepEqual(await allocate(),{allocated:true,reused:false,unitCount:2});
 assert.deepEqual(await amounts('2026-11'),[{consumer_unit_id:'a',status:'DRAFT',amount:'50.01'},{consumer_unit_id:'b',status:'DRAFT',amount:'50.00'}]);
 assert.deepEqual(await allocate(),{allocated:true,reused:true,unitCount:2});
 const changed=[...args];changed[6]='100.02';await assert.rejects(allocate(changed),{code:'40001'});
 await addJob(secondJob,'2026-12');
 await db.query(`insert into calculation_monthly_costs(organization_id,customer_id,consumer_unit_id,month,costs,source_reference,unit_context,created_by,updated_by)
 values('org','customer','b','2026-12','{"noCosts":true,"items":[]}','Declaração conferida','{}','actor','actor')`);
 const conflict=[...args];conflict[2]=secondJob;conflict[3]='2026-12';
 await assert.rejects(allocate(conflict),{code:'40001'});
 assert.equal((await amounts('2026-12')).length,1,'The first unit is rolled back when the second conflicts');
 assert.equal((await db.query('select count(*)::int n from ccee_integration_events')).rows[0].n,1);
 console.log('PASS CCEE equal allocation: full reviewed coverage, exact cents, idempotency, tenant permission and atomic conflict rollback');
}finally{await db.close();}
