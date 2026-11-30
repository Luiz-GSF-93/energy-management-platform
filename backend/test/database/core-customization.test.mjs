import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';
const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111',event='22222222-2222-4222-8222-222222222222';let checks=0;
try{
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE FUNCTION platform_team_owner(a uuid)RETURNS void LANGUAGE plpgsql AS $$BEGIN IF a IS DISTINCT FROM '${owner}'::uuid THEN RAISE EXCEPTION 'Owner only' USING ERRCODE='42501';END IF;END$$;CREATE FUNCTION platform_sales_core_bridge(uuid,text,jsonb)RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('legacy',true)$$;`);
await db.exec(readFileSync(new URL('../../src/database/migrations/20261367_core_customization_requests.sql',import.meta.url),'utf8'));
const body={eventId:event,coreRequestId:owner,customer:{legal_name:'Synthetic buyer',contact_name:'Contact',cnpj:'16640933000183',email:'example@test.invalid',phone:'16999999999'},needs:{customization:{label:true,url:false,erp:false,details:'Align ERP scope <script>literal</script>'}}},call=(action,b=body,a=null)=>db.query('SELECT platform_sales_core_bridge($1,$2,$3) v',[a,action,JSON.stringify(b)]).then(r=>r.rows[0].v);
assert.deepEqual(await call('ack'),{legacy:true});checks++;
const first=await call('customization');assert.equal(first.receipt,event);assert.deepEqual(await call('customization'),first);checks+=2;
assert.equal((await db.query('SELECT count(*)::int n FROM platform_core_customizations')).rows[0].n,1);checks++;
await assert.rejects(()=>call('customization',{...body,customer:{...body.customer,email:'other@test.invalid'}}),e=>e.code==='P3650');checks++;
await assert.rejects(()=>call('customizations',{},event),e=>e.code==='42501');checks++;
await assert.rejects(()=>call('customizations'),e=>e.code==='42501');checks++;
const rows=(await call('customizations',{},owner)).rows;assert.equal(rows.length,1);assert.equal(rows[0].body.customer.email,body.customer.email);checks+=2;
await assert.rejects(()=>call('customization',{...body,eventId:owner,needs:{customization:{label:false,url:false,erp:false}}}),e=>e.code==='22023');checks++;
for(const role of ['anon','authenticated','service_role']){assert.equal((await db.query(`SELECT has_table_privilege('${role}','platform_core_customizations','SELECT') v`)).rows[0].v,false);checks++;}
for(const role of ['anon','authenticated']){assert.equal((await db.query(`SELECT has_function_privilege('${role}','platform_sales_core_bridge(uuid,text,jsonb)','EXECUTE') v`)).rows[0].v,false);checks++;}
console.log('PASS',checks,'Owner customization routing database checks');
}finally{await db.close();}
