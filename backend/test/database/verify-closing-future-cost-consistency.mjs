import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++;};
try{
 await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;');
 const baseline=readFileSync(new URL('../../src/database/migrations/20261353_eva_unit_commercial_source_consistency.sql',import.meta.url),'utf8');
 await db.exec(baseline.slice(baseline.indexOf('CREATE OR REPLACE FUNCTION'),baseline.indexOf('DO $patch$')));
 const row=(id,unit,month)=>({id,organization_id:'org',consumer_unit_id:unit,month,costs:{ccee:'125.00'},revision:1});
 const a={financial:{formatVersion:'financial-sources-1.0',organizationId:'org',customerId:'client',month:'2026-04',tables:{consumer_units:[{id:'u1',organization_id:'org',customer_id:'client'},{id:'u2',organization_id:'org',customer_id:'client'}],calculation_monthly_costs:[row('old','u1','2026-03'),row('now','u1','2026-04'),row('next','u1','2026-05')],management_contracts:[{id:'fee',fixed:'1031.69'}]}},commercial:[{id:'run1',consumer_unit_id:'u1',state:'PARTIAL'},{id:'run2',consumer_unit_id:'u2',state:'PARTIAL'}],libraries:[{id:'tariff',version:1}],documentedSupplierDocuments:[{id:'nf',file_hash:'immutable'}]};
 const copy=()=>structuredClone(a),compare=async(b,scope='UNIT',saved=a)=>(await db.query('SELECT eva_closing_sources_match($1,$2,$3,$4) v',[JSON.stringify(saved),JSON.stringify(b),scope,'u1'])).rows[0].v;
 let b=copy();b.financial.tables.calculation_monthly_costs[2].revision=2;
 ok(await compare(b)===false,'reproduces future May invalidating April before correction');
 const acl=(await db.query("SELECT proacl::text acl,prosecdef,provolatile FROM pg_proc WHERE oid='eva_closing_sources_match(jsonb,jsonb,text,text)'::regprocedure")).rows[0];
 await db.exec(readFileSync(new URL('../../src/database/migrations/20261380_eva_closing_future_cost_consistency.sql',import.meta.url),'utf8'));
 ok(await compare(a),'identical sources');ok(await compare(b),'future edit cannot invalidate April');ok(await compare(b,'CUSTOMER'),'same rule for customer consolidation');
 b=copy();b.financial.tables.calculation_monthly_costs.push(row('june','u2','2026-06'));ok(await compare(b),'new future sibling cost does not invalidate');
 b=copy();b.financial.tables.calculation_monthly_costs.pop();ok(await compare(b),'future row removal does not invalidate');
 for(const index of [0,1])for(const field of ['costs','revision','updated_at','source_reference','notes']){
  b=copy();b.financial.tables.calculation_monthly_costs[index][field]=field==='costs'?{ccee:'150.00'}:'changed';
  ok(await compare(b)===false,'current and prior evidence remains exact: '+index+':'+field);
 }
 for(const patch of [x=>x.financial.tables.management_contracts[0].fixed='1500',x=>x.libraries[0].version=2,x=>x.documentedSupplierDocuments[0].file_hash='changed',x=>x.financial.customerId='foreign',x=>x.financial.organizationId='foreign',x=>x.financial.month='2026-05',x=>x.financial.tables.consumer_units[1].customer_id='foreign']){
  b=copy();patch(b);ok(await compare(b)===false,'shared evidence, metadata and tenant protections remain strict');
 }
 b=copy();b.commercial[1].state='PREPARED';ok(await compare(b),'existing sibling commercial receipt rule preserved');ok(await compare(b,'CUSTOMER')===false,'consolidation still checks all commercial receipts');
 b=copy();b.commercial[0].state='PREPARED';ok(await compare(b)===false,'own receipt change requires review');
 for(const invalid of [null,{},[],{month:'2026-05'},row('invalid','foreign','2026-05'),{...row('invalid','u1','2026-05'),organization_id:'foreign'},row('invalid','u1','2026-99')]){
  b=copy();b.financial.tables.calculation_monthly_costs.push(invalid);ok(await compare(b)===false,'ambiguous or foreign future row is never discarded');
 }
 for(const month of ['2026-04','2026-03']){b=copy();b.financial.tables.calculation_monthly_costs[2].month=month;ok(await compare(b)===false,'future row moved into contributing period must invalidate');}
 for(const key of ['month','organizationId','customerId','formatVersion']){b=copy();delete b.financial[key];const saved=structuredClone(b);b.financial.tables.calculation_monthly_costs[2].revision++;ok(await compare(b,'UNIT',saved)===false,'legacy or ambiguous metadata retains exact comparison');}
 for(const input of [null,[],true,'bad'])ok(await compare(input)===false,'malformed capture rejected');
 ok(await compare(a,'INVALID')===false,'invalid scope rejected');
 assert.deepEqual((await db.query("SELECT proacl::text acl,prosecdef,provolatile FROM pg_proc WHERE oid='eva_closing_sources_match(jsonb,jsonb,text,text)'::regprocedure")).rows[0],acl);checks++;
 for(const role of ['anon','authenticated','service_role'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_closing_sources_match(jsonb,jsonb,text,text)','EXECUTE') v",[role])).rows[0].v,'private ACL unchanged');
 console.log(JSON.stringify({checks,passed:true}));
}finally{await db.close();}
