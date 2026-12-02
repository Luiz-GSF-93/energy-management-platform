const fs=require('node:fs'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite');
const actor='00000000-0000-4000-8000-000000000001',manager='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
const migrations=__dirname+'/../../src/database/migrations/';
(async()=>{const db=new PGlite();let checks=0;try{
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
 CREATE TABLE licenses(id text PRIMARY KEY,organization_id text,active boolean,status text,start_date date,end_date date,free_market_management boolean);
 INSERT INTO licenses VALUES('org-license','org',true,'active','2020-01-01','2099-01-01',true),('foreign-license','foreign',true,'active','2020-01-01','2099-01-01',true);
 CREATE TABLE acl_admissions(id uuid PRIMARY KEY,organization_id text,consumer_unit_id text,customer_id text,status text,previous_id uuid);
 CREATE TABLE acl_admission_public_summaries(admission_id uuid,organization_id text,modality text,supply_date date,conclusion text,published_at timestamptz);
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
 for(const name of roots.filter(n=>!['eva_intake_action','transition_eva_automatic_intake','read_portal_financial_components_v2'].includes(n)))await db.exec(`CREATE FUNCTION public.${name}(p_org text,p_actor text,p_role text,p_module text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
 DECLARE member text;BEGIN SELECT m.exclusive_customer_id INTO member FROM public.organization_members m WHERE m.organization_id=p_org AND m.user_id::text=p_actor AND m.role_id=p_role;
 RETURN jsonb_build_object('customer',member,'documents',(SELECT jsonb_agg(id ORDER BY id) FROM public.documents WHERE organization_id=p_org AND customer_id=member));END$function$;`);
 await db.exec(`CREATE FUNCTION public.eva_intake_action(p_org text,p_actor text,p_role text,p_platform boolean,p_action text,p_id uuid DEFAULT NULL,p_body jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
 BEGIN
 IF p_body->>'mime' NOT IN('application/pdf','image/png','image/jpeg') THEN RAISE EXCEPTION 'Invalid intake metadata' USING ERRCODE='22023';END IF;
 IF p_action='conflict' THEN RAISE EXCEPTION 'Original request changed' USING ERRCODE='40001';END IF;
 RETURN jsonb_build_object('documents',(SELECT jsonb_agg(id ORDER BY id) FROM public.documents WHERE organization_id=p_org),'mime',p_body->>'mime');
 END$function$;
 CREATE FUNCTION public.transition_eva_automatic_intake(p_id uuid,p_token uuid,p_action text,p_body jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
 DECLARE i record;ext text;ocr boolean:=false;BEGIN
 SELECT p_body->>'mime' AS mime,p_body->>'document_type' AS document_type,p_body->'raw_result' AS raw_result INTO i;
 ext:=CASE i.mime WHEN 'application/pdf' THEN '.pdf' WHEN 'image/png' THEN '.png' ELSE '.jpg' END;
 IF i.document_type='INVOICE_DISTRIBUTOR' AND i.raw_result IS NOT NULL THEN ocr:=true;END IF;
 IF p_action='conflict' THEN RAISE EXCEPTION 'Source changed' USING ERRCODE='40001';END IF;
 RETURN jsonb_build_object('extension',ext,'ocr',ocr);
 END$function$;`);
 await db.exec(`ALTER TABLE eva_assisted_closing_versions ADD COLUMN payload_hash text;
 ALTER TABLE eva_closing_publications ADD COLUMN closing_id uuid;
 CREATE FUNCTION public.read_portal_financial_components_v2(p_org text,p_actor text,p_role text,p_platform boolean,p_portal boolean,p_from text,p_to text,p_customer text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $function$
 SELECT coalesce(jsonb_agg(jsonb_build_object('unitContext',unit->>'id')),'[]') FROM public.eva_assisted_closing_versions v CROSS JOIN LATERAL jsonb_array_elements(v.report->'units') unit WHERE v.organization_id=p_org AND v.customer_id=p_customer
 $function$;`);
 await db.exec(fs.readFileSync(migrations+'20261240_portal_customer_unit_access.sql','utf8'));await db.exec(runtime);
 const scalar=async(sql,args=[])=> (await db.query(sql,args)).rows[0].v;
 const check=(value,label)=>{assert.ok(value,label);checks++;};
 const reject=async(fn,code)=>{await assert.rejects(fn,e=>e.code===code);checks++;};
 await db.exec(`UPDATE client_portal_policies SET multi_customer_enabled=true WHERE organization_id='org';UPDATE portal_customer_access SET all_units=false,unit_ids=ARRAY['a1'],revision=revision+1 WHERE organization_id='org' AND user_id='${actor}' AND customer_id='a';`);
 let scope=await scalar("SELECT portal_customer_scope('org',$1,'reader','a') v",[actor]);
 const call=(name='client_portal_entitlement',args={p_org:'org',p_actor:actor,p_role:'reader'},customer='a',revision=scope.revision)=>scalar("SELECT portal_scoped_rpc('org',$1,'reader',$2,$3,$4,$5::jsonb) v",[actor,customer,revision,name,JSON.stringify(args)]);
 check((await call()).documents.join(',')==='doc-a1','Initial portal restricts unit');
 const migration=fs.readFileSync(migrations+'20261385_portal_published_estimates.sql','utf8');
 const repair=fs.readFileSync(migrations+'20261386_portal_estimate_scoped_runtime.sql','utf8');
 const estimate=(id,amount)=>({id,fields:[{key:'ccee:estimate',state:'FILLED',value:{format:'ccee-weighted-estimate-1',state:'ESTIMATED',month:'2026-01',total:amount,items:[{key:'estimate',amount,effect:'COST',category:'CCEE',scenario:'ACL',nature:'ESTIMATED'}]}}]});
 for(const [customer,units] of [['a',[estimate('a1','10.00'),estimate('a2','900.00')]],['b',[estimate('b1','800.00')]],['foreign',[estimate('f1','700.00')]]]){
 await db.query('INSERT INTO eva_assisted_closing_versions(id,organization_id,customer_id,report,payload_hash) VALUES(gen_random_uuid(),$1,$2,$3,$4)',[customer==='foreign'?'foreign':'org',customer,JSON.stringify({units}),'hash-'+customer]);
 }
 await db.exec('INSERT INTO eva_closing_publications(organization_id,customer_id,closing_id) SELECT organization_id,customer_id,id FROM eva_assisted_closing_versions');
 await db.exec(migration);
 await reject(()=>call(),'55000');
 const definition=async(schema,name='read_portal_financial_components_v2')=>scalar('SELECT pg_get_functiondef(p.oid) v FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname=$2',[schema,name]);
 const original=await definition('public'),privateOriginal=await definition('portal_scope');
 await db.exec(original.replace('SELECT coalesce','SELECT /* unreviewed */ coalesce'));
 await reject(()=>db.exec(repair),'55000');await db.exec('ROLLBACK');await db.exec(original);
 await db.exec(privateOriginal.replace('portal_scope.eva_assisted_closing_versions','public.eva_assisted_closing_versions'));
 await reject(()=>db.exec(repair),'55000');await db.exec('ROLLBACK');await db.exec(privateOriginal);
 const unrelated=await definition('public','portal_workspace_action');await db.exec(unrelated.replace('BEGIN','BEGIN -- unrelated drift\n'));
 await reject(()=>db.exec(repair),'55000');await db.exec('ROLLBACK');await db.exec(unrelated);
 const before=await scalar('SELECT jsonb_agg(to_jsonb(x)) v FROM portal_customer_access x');
 await db.exec(repair);
 check((await call()).documents.join(',')==='doc-a1','License bridge restored');
 const args={p_org:'org',p_actor:actor,p_role:'reader',p_platform:false,p_portal:true,p_customer:'a',p_from:'2026-01',p_to:'2026-01'};
 const rows=await call('read_portal_financial_components_v2',args);
 check(rows.length===1&&rows[0].unitContext==='a1'&&rows[0].publishedEstimates[0].total==='10.00','Only authorized unit estimate is returned');
 await reject(()=>call('read_portal_financial_components_v2',{...args,p_unit:'a2'}),'42501');
 await reject(()=>call('read_portal_financial_components_v2',{...args,p_customer:'b'}),'42501');
 await reject(()=>call('client_portal_entitlement',undefined,'b'),'42501');
 await reject(()=>call('client_portal_entitlement',undefined,'foreign'),'42501');
 await reject(()=>call('client_portal_entitlement',undefined,'a','0'.repeat(32)),'42501');
 check(JSON.stringify(before)===JSON.stringify(await scalar('SELECT jsonb_agg(to_jsonb(x)) v FROM portal_customer_access x')),'Existing grants unchanged');
 check(await scalar('SELECT count(*)::int v FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)')===0,'All source guards remain current');
 for(const role of ['anon','authenticated','service_role']){
 check(!await scalar("SELECT has_table_privilege($1,'public.portal_closing_estimate_facts','SELECT') v",[role]),'No direct table grant');
 check(!await scalar("SELECT has_table_privilege($1,'portal_scope.portal_closing_estimate_facts','SELECT') v",[role]),'No direct view grant');
 check(!await scalar("SELECT has_function_privilege($1,'portal_scope.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text)','EXECUTE') v",[role]),'No direct reader execution');
 }
 const restored=await definition('public');await db.exec(restored.replace('SELECT coalesce','SELECT /* future */ coalesce'));await reject(()=>call(),'55000');
 console.log('Portal published estimates scoped runtime: '+checks+' checks passed');
 }finally{await db.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
