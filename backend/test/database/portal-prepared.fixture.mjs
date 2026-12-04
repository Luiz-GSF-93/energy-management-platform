// Synthetic authorization fixture; production data and credentials are never used.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
export const actor='00000000-0000-4000-8000-000000000001',manager='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
const migrations=fileURLToPath(new URL('../../src/database/migrations/',import.meta.url));
export async function prepareFixture(db){
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
 CREATE TABLE organizations(id text PRIMARY KEY,deleted_at timestamptz);
 CREATE TABLE roles(id text PRIMARY KEY,organization_id text,name text,scope text,permissions jsonb);
 CREATE TABLE customers(id text PRIMARY KEY,organization_id text,company_name text,status text,deleted_at timestamptz);
 CREATE TABLE organization_members(id uuid DEFAULT gen_random_uuid(),user_id uuid,organization_id text,role_id text,status text,affiliation_type text,exclusive_customer_id text,display_name text);
 CREATE TABLE consumer_units(id text PRIMARY KEY,organization_id text,customer_id text,name text,consumer_unit_number text,status text);
 CREATE TABLE client_portal_policies(organization_id text PRIMARY KEY,enabled boolean);
 CREATE TABLE client_portal_licenses(id uuid DEFAULT gen_random_uuid(),organization_id text,customer_id text,status text,starts date,ends date,max_users integer);
 CREATE TABLE platform_organization_sessions(organization_id text,user_id uuid,revoked_at timestamptz,expires_at timestamptz);
 CREATE TABLE portal_notification_outbox(id uuid,organization_id text,customer_id text,recipient_id text,event_key text,document_id text,record_id uuid);
 CREATE TABLE documents(id text,organization_id text,customer_id text,consumer_unit_id text,name text);
 CREATE TABLE eva_closing_publications(id uuid DEFAULT gen_random_uuid(),organization_id text,customer_id text,projection jsonb);
 CREATE TABLE eva_assisted_closing_versions(id uuid,organization_id text,customer_id text,report jsonb);
 CREATE TABLE eva_automatic_intakes(id uuid,organization_id text,customer_id text,unit_id text,actor_id text);
 CREATE FUNCTION public.client_portal_parent_license(p_org text) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
 CREATE FUNCTION public.assert_license_platform_actor(p_actor uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Platform denied' USING ERRCODE='42501';END$$;
 INSERT INTO organizations VALUES('org',NULL),('foreign',NULL);
 INSERT INTO roles VALUES('reader','org','consulta','organization','[]'),('manager','org','admin_org','organization','["94f57d38-0438-43c5-81bc-5544ab53912a","8c5673e4-115c-4ab7-bb11-3b410eddcad3"]');
 INSERT INTO customers VALUES('a','org','A','ACTIVE',NULL),('b','org','B','ACTIVE',NULL),('foreign','foreign','Foreign','ACTIVE',NULL);
 INSERT INTO consumer_units VALUES('a1','org','a','A1','101','ACTIVE'),('a2','org','a','A2','102','ACTIVE'),('b1','org','b','B1','103','ACTIVE'),('f1','foreign','foreign','F1','104','ACTIVE');
 INSERT INTO organization_members(user_id,organization_id,role_id,status,affiliation_type,exclusive_customer_id,display_name) VALUES('${actor}','org','reader','active','external','a','Reader'),('${manager}','org','manager','active','internal',NULL,'Manager'),('${other}','org','reader','active','external','b','Other');
 INSERT INTO client_portal_policies VALUES('org',true),('foreign',true);
 INSERT INTO client_portal_licenses(organization_id,customer_id,status,starts,ends,max_users) VALUES('org','a','ACTIVE','2020-01-01','2099-01-01',3),('org','b','ACTIVE','2020-01-01','2099-01-01',3);
 INSERT INTO documents VALUES('doc-a1','org','a','a1','Allowed A1'),('doc-a2','org','a','a2','Restricted A2'),('doc-b1','org','b','b1','B1'),('doc-foreign','foreign','foreign','f1','Foreign');`);
 const runtime=fs.readFileSync(migrations+'20261241_portal_scoped_runtime.sql','utf8'),roots=runtime.match(/roots text\[\]:=ARRAY\[(.*?)\];/s)[1].match(/'([^']+)'/g).map(s=>s.slice(1,-1));
 for(const name of roots)await db.exec(`CREATE FUNCTION public.${name}(p_org text,p_actor text,p_role text,p_module text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$ DECLARE member text;BEGIN SELECT m.exclusive_customer_id INTO member FROM public.organization_members m WHERE m.organization_id=p_org AND m.user_id::text=p_actor AND m.role_id=p_role FOR SHARE OF m;RETURN jsonb_build_object('customer',member,'units',(SELECT jsonb_agg(id ORDER BY id) FROM public.consumer_units WHERE organization_id=p_org AND customer_id=member),'documents',(SELECT jsonb_agg(id ORDER BY id) FROM public.documents WHERE organization_id=p_org AND customer_id=member),'notices',(SELECT jsonb_agg(event_key ORDER BY event_key) FROM public.portal_notification_outbox WHERE organization_id=p_org AND customer_id=member),'publications',(SELECT jsonb_agg(projection) FROM public.eva_closing_publications WHERE organization_id=p_org AND customer_id=member));END$function$;`);

 await db.exec(`CREATE FUNCTION public.enforce_client_portal_resource_capacity() RETURNS trigger LANGUAGE plpgsql AS $function$DECLARE used integer;customer text:=NEW.exclusive_customer_id;BEGIN SELECT count(*) INTO used FROM public.organization_members WHERE organization_id=NEW.organization_id AND exclusive_customer_id=customer AND status='active' AND affiliation_type='external' AND id<>NEW.id;RETURN NEW;END$function$;
 CREATE FUNCTION public.portal_notice_destination(p_notice uuid,p_channel text) RETURNS text LANGUAGE plpgsql AS $function$DECLARE n public.portal_notification_outbox;BEGIN SELECT * INTO STRICT n FROM public.portal_notification_outbox WHERE id=p_notice;RETURN n.event_key;END$function$;`);
 const events=fs.readFileSync(migrations+'20261124_portal_events.sql','utf8'),delivery=fs.readFileSync(migrations+'20261126_portal_notification_delivery.sql','utf8');
 await db.exec('SET check_function_bodies=false');
 await db.exec(events.slice(events.indexOf('CREATE FUNCTION public.portal_notify_client_event()'),events.indexOf('CREATE TRIGGER portal_document_state_notice')));
 await db.exec(delivery.slice(delivery.indexOf('CREATE FUNCTION public.collect_portal_deadline_notices()'),delivery.indexOf('REVOKE ALL ON FUNCTION public.portal_notice_destination')));
 await db.exec(fs.readFileSync(migrations+'20261240_portal_customer_unit_access.sql','utf8'));await db.exec(runtime);await db.exec(fs.readFileSync(migrations+'20261243_portal_access_lifecycle.sql','utf8'));

}

export async function prepareViewsFixture(db){
 await prepareFixture(db);
 await db.exec(`
 ALTER TABLE eva_closing_publications ADD COLUMN closing_id uuid;ALTER TABLE eva_assisted_closing_versions ADD COLUMN month text;
 CREATE TABLE monthly_energy_settlements(organization_id text,customer_id text,month date,status text,validation_status text,financial_format text,financial_group_id uuid,version_number integer,financial_hash text,financial_payload jsonb,published_at timestamptz);
 CREATE TABLE licenses(organization_id text PRIMARY KEY,active boolean);
 INSERT INTO licenses VALUES('org',true),('foreign',true);
 ALTER TABLE client_portal_licenses ADD COLUMN modules jsonb DEFAULT '["reports","forecasts","energy_prices"]';
 UPDATE roles SET permissions='["3ebadd32-6f30-459e-8ed3-0d2843d89946"]' WHERE id='reader';
 UPDATE client_portal_policies SET multi_customer_enabled=true WHERE organization_id='org';
 `);
 // Real grant/scope runtime above; a minimal synthetic license provider below.
 for(const schema of ['public','portal_scope'])await db.exec(`CREATE OR REPLACE FUNCTION ${schema}.client_portal_entitlement(p_org text,p_actor text,p_role text,p_module text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
 DECLARE customer text;lic public.client_portal_licenses;BEGIN
 SELECT portal_scope.member_customer(p_org,p_actor,m.exclusive_customer_id) INTO customer FROM public.organization_members m JOIN public.roles r ON r.organization_id=m.organization_id AND r.id=m.role_id WHERE m.organization_id=p_org AND m.user_id::text=p_actor AND m.role_id=p_role AND upper(m.status)='ACTIVE' AND m.affiliation_type='external' AND r.name='consulta';
 SELECT * INTO lic FROM public.client_portal_licenses WHERE organization_id=p_org AND customer_id=customer AND status='ACTIVE' AND starts<=CURRENT_DATE AND ends>=CURRENT_DATE;
 IF lic.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.licenses WHERE organization_id=p_org AND active) OR (p_module IS NOT NULL AND NOT lic.modules ? p_module) THEN RAISE EXCEPTION 'License unavailable' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('enabled',true,'customerId',customer,'modules',lic.modules);END$function$;`);
 // Capacity sentinels only for unrelated financial builders, which have their
 // own existing SQL suites; the scope/access functions above are real.
 const edits=[['capture_financial_sources','cardinality(ids)>100'],['project_eva_approved_publication',"jsonb_array_length(r.report->'units') NOT BETWEEN 1 AND 100"],['read_eva_closing_publications','IF n>=500 THEN'],['read_portal_financial_components_v2','jsonb_array_length(result)+jsonb_array_length(legacy)>1200'],['portal_workspace_action_before_month_guard',"jsonb_array_length(result)>100 THEN RAISE EXCEPTION 'Scope too large'"]];
 for(const [name,marker] of edits){
  for(const schema of ['public','portal_scope']){
   const rows=(await db.query('SELECT p.oid,pg_get_functiondef(p.oid) d FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname=$2',[schema,name])).rows;
   if(rows.length){for(const r of rows)await db.exec(r.d.replace('BEGIN','BEGIN\n -- '+marker+'\n'));}
   else await db.exec(`CREATE FUNCTION ${schema}.${name}() RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN -- ${marker}\n RETURN '{}'::jsonb;END$$;`);
  }
 }

 // Small executable legacy transport fixture. Full production financial rules
 // are exercised by the separate pre-existing financial SQL/model suites.
 await db.exec(`DELETE FROM portal_scope.routines WHERE original_name='read_portal_financial_components_v2';DO $drop$DECLARE r record;BEGIN FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname='read_portal_financial_components_v2' AND n.nspname IN('public','portal_scope') LOOP EXECUTE 'DROP FUNCTION '||r.oid::regprocedure;END LOOP;END$drop$;`);
 for(const ns of ['public','portal_scope'])await db.exec(`CREATE OR REPLACE FUNCTION ${ns}.read_portal_financial_components_v2(p_org text,p_actor text,p_role text,p_platform boolean,p_portal boolean,p_from text,p_to text,p_customer text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$DECLARE result jsonb:='[]';modern jsonb:=coalesce(nullif(current_setting('synthetic.modern',true),''),'[]')::jsonb;legacy jsonb;BEGIN
 PERFORM public.portal_prepared_identity(p_org,p_actor,p_role,p_customer);
 SELECT coalesce(jsonb_agg(jsonb_build_object('legacyPayload',f.financial_payload,'legacyHash',f.financial_hash,'publicationId',f.financial_group_id,'publishedAt',f.published_at,'customerId',f.customer_id,'month',to_char(f.month,'YYYY-MM'),'unitId',u.id,'name',u.name)),'[]') INTO legacy FROM public.monthly_energy_settlements f JOIN ${ns}.consumer_units u ON u.organization_id=f.organization_id AND u.customer_id=f.customer_id WHERE f.organization_id=p_org AND f.customer_id=p_customer AND u.status='ACTIVE' AND EXISTS(SELECT 1 FROM jsonb_array_elements(f.financial_payload#>'{financial,units}') x WHERE x->>'id'=u.id);
 IF jsonb_array_length(result)+jsonb_array_length(legacy)>1200 THEN RAISE EXCEPTION 'scope';END IF;RETURN result||legacy;END$$;`);
 await db.exec(`INSERT INTO portal_scope.routines SELECT p.oid,p.proname,portal_scope.function_signature(p.oid),true FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname='read_portal_financial_components_v2'`);
 await db.exec('UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid)');
 await db.exec(fs.readFileSync(migrations+'20261389_portal_unit_capacity.sql','utf8'));
 await db.exec(`INSERT INTO consumer_units SELECT 'unit-'||i,'org','a','Unit '||i,'number-'||i,'ACTIVE' FROM generate_series(1,150)i;
 INSERT INTO eva_assisted_closing_versions(id,organization_id,customer_id,report,month) VALUES('11111111-1111-4111-8111-111111111111','org','a','{}','2026-01');INSERT INTO eva_closing_publications(organization_id,customer_id,projection,closing_id) VALUES('org','a','{}','11111111-1111-4111-8111-111111111111');`);
 await db.exec(fs.readFileSync(migrations+'20261390_portal_prepared_views.sql','utf8'));
 if(process.env.PORTAL_TEST_RUNTIME_WITNESS!=='false')await db.exec(fs.readFileSync(migrations+'20261391_portal_runtime_witness.sql','utf8'));
}
