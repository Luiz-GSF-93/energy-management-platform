import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

test('a monitoring link stops serving a round with a foreign or inactive unit',async()=>{
 const db=new PGlite();
 const id='aaaaaaaa-0000-4000-8000-000000000001';
 try{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE TABLE trading_client_monitors(id uuid PRIMARY KEY,organization_id text,opportunity_id uuid,customer_id text,email text,expires_at timestamptz,revoked_at timestamptz);
   CREATE TABLE trading_records(id uuid PRIMARY KEY,organization_id text,kind text,data jsonb);
   CREATE TABLE customers(id text,organization_id text,deleted_at timestamptz,status text,contact_email text);
   CREATE TABLE consumer_units(id text,organization_id text,customer_id text,status text);
   CREATE FUNCTION trading_quote_is_live(text,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
   INSERT INTO customers VALUES ('a','org',null,'ACTIVE','client@example.test');
   INSERT INTO consumer_units VALUES ('owned','org','a','ACTIVE'),('foreign','org','b','ACTIVE');
   INSERT INTO trading_records VALUES ('aaaaaaaa-0000-4000-8000-000000000002','org','opportunity','{"customerId":"a","unitId":"owned"}');
   INSERT INTO trading_client_monitors VALUES ('${id}','org','aaaaaaaa-0000-4000-8000-000000000002','a','client@example.test',now()+interval '1 day',null);
  `);
  await db.exec(readFileSync(new URL('../../src/database/migrations/20261451_trading_monitor_company_units.sql',import.meta.url),'utf8'));
  const view=()=>db.query('select (public.trading_client_monitor_live($1)).id as id',[id]);
  assert.equal((await view()).rows[0].id,id);
  await db.exec(`update trading_records set data='{"supplyVersion":3,"customerId":"a","unitIds":["owned","foreign"]}'`);
  await assert.rejects(view(),{code:'42501'});
  await db.exec(`update trading_records set data='{"supplyVersion":3,"customerId":"a","unitIds":["owned"]}'`);
  assert.equal((await view()).rows[0].id,id);
  await db.exec("update consumer_units set status='INACTIVE' where id='owned'");
  await assert.rejects(view(),{code:'42501'});
 }finally{await db.close();}
});
