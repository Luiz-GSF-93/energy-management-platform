import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

test('manual history stores its own review states and restricts writes',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE organizations(id text PRIMARY KEY);
      CREATE TABLE customers(id text PRIMARY KEY, organization_id text, status text, deleted_at timestamptz);
      CREATE TABLE consumer_units(id text PRIMARY KEY, organization_id text, customer_id text, status text);
      CREATE TABLE roles(id text PRIMARY KEY, organization_id text, scope text, name text);
      CREATE TABLE organization_members(organization_id text,user_id text,role_id text,status text,affiliation_type text,exclusive_customer_id text);
      INSERT INTO organizations VALUES ('org'),('other');
      INSERT INTO customers VALUES ('customer','org','ACTIVE',null),('customer2','other','ACTIVE',null);
      INSERT INTO consumer_units VALUES ('unit','org','customer','ACTIVE'),('unit2','other','customer2','ACTIVE');
      INSERT INTO roles VALUES ('operator','org','organization','operacional'),('manager','org','organization','gestor');
      INSERT INTO organization_members VALUES ('org','author','operator','ACTIVE','internal',null),('org','reviewer','manager','ACTIVE','internal',null);
    `);
    await db.exec(readFileSync(new URL('../../src/database/migrations/20261450_manual_retroactive_history.sql',import.meta.url),'utf8'));
    const id='aaaaaaaa-0000-4000-8000-000000000001',id2='aaaaaaaa-0000-4000-8000-000000000002';
    const payload={unitId:'unit',month:'2025-04',input:{ccee:'125.50'},result:{acr:'1000.00'},sourceReference:'Fatura de teste',justification:'Transferência do arquivo histórico.'};
    const call=async(actor,role,action,body,key=id)=>(await db.query('select manual_history_write($1,$2,$3,$4,$5,$6) AS record',
      ['org',actor,role,key,action,JSON.stringify(body)])).rows[0].record;
    await assert.rejects(call('author','operator','submit',{...payload,unitId:'unit2'}),{code:'42501'});
    assert.equal((await call('author','operator','submit',payload)).state,'REVIEW');
    assert.equal((await call('author','operator','submit',payload)).version,1);
    await assert.rejects(call('author','operator','submit',payload,id2),{code:'23505'});
    const decision={reason:'Conferi os dados e a documentação.',confirmed:true};
    await assert.rejects(call('author','operator','publish',decision),{code:'42501'});
    assert.equal((await call('reviewer','manager','return',decision)).state,'RETURNED');
    assert.equal((await call('author','operator','submit',payload,id2)).version,2);
    const published=await call('reviewer','manager','publish',decision,id2);
    assert.equal(published.state,'PUBLISHED');
    assert.equal(published.input.ccee,'125.50');
    await assert.rejects(call('reviewer','manager','return',decision,id2),{code:'40001'});
    await db.exec('SET ROLE authenticated');
    await assert.rejects(db.query('SELECT * FROM manual_retroactive_history'),{code:'42501'});
  }finally{await db.close();}
});
