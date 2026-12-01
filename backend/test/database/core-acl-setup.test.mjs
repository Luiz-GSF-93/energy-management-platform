import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite(),actor='11111111-1111-4111-8111-111111111111',sub='22222222-2222-4222-8222-222222222222',offer='33333333-3333-4333-8333-333333333333';let checks=0;
const ok=(x,m)=>{assert.ok(x,m);checks++;},reject=async(fn,code)=>{await assert.rejects(fn,e=>e.code===code);checks++;};
const body={coreSubscriptionId:sub,offerId:offer,revision:1,quantity:2,unitCents:199000,amountCents:398000,paymentId:'pay_synthetic',state:'paid',contractHash:'a'.repeat(64),signedPdfHash:'b'.repeat(64)};
const sync=(x=body,a=actor)=>db.query('SELECT platform_core_acl_setup_sync($1,$2) AS v',[a,JSON.stringify(x)]);
try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
 CREATE TABLE organizations(id text PRIMARY KEY);CREATE TABLE consumer_units(id text PRIMARY KEY,organization_id text);CREATE TABLE acl_admissions(id uuid PRIMARY KEY,organization_id text,consumer_unit_id text);
 CREATE TABLE platform_core_license_links(core_subscription_id uuid PRIMARY KEY,organization_id text,source jsonb,revision integer);
 CREATE FUNCTION platform_team_owner(uuid)RETURNS void LANGUAGE plpgsql AS $$BEGIN IF $1<>'${actor}'::uuid THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;END$$;
 CREATE FUNCTION assert_license_platform_actor(uuid)RETURNS void LANGUAGE sql AS $$SELECT public.platform_team_owner($1)$$;
 INSERT INTO organizations VALUES('managed'),('legacy');INSERT INTO consumer_units VALUES('u1','managed'),('u2','managed'),('u3','managed'),('old','legacy');`);
 await db.query('INSERT INTO platform_core_license_links VALUES($1,$2,$3,1)',[sub,'managed',JSON.stringify({contract:{offerId:offer,contentHash:body.contractHash,signedPdfHash:body.signedPdfHash},plan:{modules:{acl_admissions:true}}})]);
 const sql=readFileSync('src/database/migrations/20261381_core_acl_setup_purchases.sql','utf8');
 await db.exec('BEGIN;'+sql.replace(/^BEGIN;\s*/,'').replace(/COMMIT;\s*$/,'')+'ROLLBACK;');ok((await db.query("SELECT to_regclass('platform_core_acl_setup_purchases') x")).rows[0].x===null,'rehearsal rolls back');await db.exec(sql);
 ok((await sync()).rows[0].v.quantity===2,'two paid admissions');await sync();ok((await db.query('SELECT count(*)::int n FROM platform_core_acl_setup_purchases')).rows[0].n===1,'replay never duplicates credit');
 for(const [i,u]of ['u1','u2'].entries())await db.query('INSERT INTO acl_admissions VALUES(gen_random_uuid(),$1,$2)',['managed',u]);
 await reject(()=>db.query("INSERT INTO acl_admissions VALUES(gen_random_uuid(),'managed','u3')"),'23514');
 await db.exec("DELETE FROM acl_admissions WHERE consumer_unit_id='u1';INSERT INTO acl_admissions VALUES(gen_random_uuid(),'managed','u1');");ok((await db.query('SELECT count(*)::int n FROM platform_core_acl_setup_consumptions')).rows[0].n===2,'reopening same unit does not consume a second admission');
 await reject(()=>sync({...body,quantity:3,amountCents:597000}),'P3660');await reject(()=>sync({...body,quantity:1.5}),'22P02');await reject(()=>sync({...body,amountCents:1}),'22023');await reject(()=>sync(body,'44444444-4444-4444-8444-444444444444'),'42501');await reject(()=>sync({...body,offerId:'55555555-5555-4555-8555-555555555555'}),'P3660');
 await db.exec('UPDATE platform_core_license_links SET revision=2');await sync({...body,revision:2,state:'review'});await reject(()=>db.query("INSERT INTO acl_admissions VALUES(gen_random_uuid(),'managed','u3')"),'23514');await reject(()=>sync(body),'P3660');
 await db.exec("INSERT INTO acl_admissions VALUES(gen_random_uuid(),'legacy','old')");checks++;
 await db.exec('SET ROLE service_role');await reject(()=>db.query('SELECT * FROM platform_core_acl_setup_purchases'),'42501');await db.exec('RESET ROLE');
 ok((await db.query("SELECT bool_and(relrowsecurity) x FROM pg_class WHERE relname IN('platform_core_acl_setup_purchases','platform_core_acl_setup_consumptions')")).rows[0].x,'RLS enabled');
 console.log(JSON.stringify({suite:'core ACL setup PostgreSQL',passed:checks,providerCalls:0,realLicenses:0}));
}finally{await db.close();}
