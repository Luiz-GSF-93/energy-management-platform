import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++;};
const migration=name=>readFileSync(new URL('../../src/database/migrations/'+name,import.meta.url),'utf8');
try{
 await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;');
 const base=migration('20261353_eva_unit_commercial_source_consistency.sql');await db.exec(base.slice(base.indexOf('CREATE OR REPLACE FUNCTION'),base.indexOf('DO $patch$')));
 await db.exec(migration('20261380_eva_closing_future_cost_consistency.sql'));
 const cost=(id,unit,month)=>({id,organization_id:'org',customer_id:'client',consumer_unit_id:unit,month,costs:{items:[{amount:'125.00'}]},revision:1});
 const doc=(id,unit,month)=>({id,organization_id:'org',customer_id:'client',consumer_unit_id:unit,reference_month:month,document_type:'INVOICE_SUPPLIER',file_hash:'a'.repeat(64)});
 const a={financial:{formatVersion:'financial-sources-1.0',organizationId:'org',customerId:'client',month:'2026-07',tables:{consumer_units:[{id:'u1',organization_id:'org',customer_id:'client'},{id:'u2',organization_id:'org',customer_id:'client'}],calculation_monthly_costs:[cost('own','u1','2026-07'),cost('prior','u1','2026-05')],documents:[doc('nf','u1','2026-07-01T00:00:00')],management_fee_allocations:[{id:'fee',month:'2026-07',version:1}]}},commercial:[{id:'run1',consumer_unit_id:'u1'},{id:'run2',consumer_unit_id:'u2'}],libraries:[{id:'tariff',version:1}],documentedSupplierDocuments:[doc('nf','u1','2026-07-01T00:00:00')]};
 const copy=()=>structuredClone(a),compare=async(b,scope='UNIT',saved=a)=>(await db.query('SELECT eva_closing_sources_match($1,$2,$3,$4) v',[saved,b,scope,'u1'])).rows[0].v;
 let b=copy();b.financial.tables.calculation_monthly_costs.push(cost('sibling','u2','2026-05'));ok(!await compare(b),'reproduce sibling May cost blocking July');
 let d=copy();d.financial.tables.documents.push(doc('extra','u1','2026-03-01T00:00:00'));ok(!await compare(d),'reproduce March invoice blocking later closing');
 const acl=await db.query("SELECT proacl::text,provolatile,prosecdef FROM pg_proc WHERE oid='eva_closing_sources_match(jsonb,jsonb,text,text)'::regprocedure");
 await db.exec(migration('20261388_eva_closing_relevant_source_consistency.sql'));
 ok(await compare(a),'identical');ok(await compare(b),'sibling cost cannot invalidate unit');ok(!await compare(b,'CUSTOMER'),'consolidation keeps sibling costs');ok(await compare(d),'unrelated month supplier NF cannot invalidate');ok(await compare(d,'CUSTOMER'),'unrelated month invoice excluded from consolidation too');
 for(const month of ['2026-05','2026-07','2026-08']){b=copy();b.financial.tables.calculation_monthly_costs.push(cost('sibling','u2',month));ok(await compare(b),'known sibling cost '+month);}
 for(const i of [0,1])for(const k of ['costs','revision','source_reference','notes']){b=copy();b.financial.tables.calculation_monthly_costs[i][k]='changed';ok(!await compare(b),'own current/prior cost stays strict '+i+k);}
 for(const k of ['month','organizationId','customerId','formatVersion']){b=copy();delete b.financial[k];let saved=structuredClone(b);b.financial.tables.calculation_monthly_costs.push(cost('sibling','u2','2026-05'));ok(!await compare(b,'UNIT',saved),'missing metadata fail closed '+k);}
 for(const patch of [r=>r.organization_id='other',r=>r.customer_id='other',r=>r.consumer_unit_id='unknown',r=>r.month='2026-99',r=>delete r.customer_id]){b=copy();const r=cost('invalid','u2','2026-05');patch(r);b.financial.tables.calculation_monthly_costs.push(r);ok(!await compare(b),'ambiguous sibling retained');}
 for(const month of ['2026-07-01T00:00:00','2026-99-01','2026-03-99','unknown',null]){b=copy();b.financial.tables.documents.push(doc('changed','u1',month));ok(!await compare(b),'current or ambiguous invoice retained '+month);}
 for(const patch of [r=>r.organization_id='other',r=>r.customer_id='other',r=>r.consumer_unit_id='unknown',r=>r.document_type='ENERGY_CONTRACT',r=>delete r.document_type]){b=copy();const r=doc('other','u1','2026-03-01T00:00:00');patch(r);b.financial.tables.documents.push(r);ok(!await compare(b),'foreign/shared document retained');}
 for(const date of ['2026-03-01','2026-03-01T00:00:00','2026-03-01T00:00:00.000Z']){b=copy();b.financial.tables.documents.push(doc('old','u1',date));ok(await compare(b),'valid period '+date);b.financial.tables.documents[1].reference_month='2026-07-01';ok(!await compare(b),'moving into current month invalidates');}
 for(const patch of [x=>x.financial.tables.management_fee_allocations[0].version++,x=>x.libraries[0].version++,x=>x.documentedSupplierDocuments[0].file_hash='changed',x=>x.financial.tables.documents[0].file_hash='changed',x=>x.financial.tables.consumer_units[1].customer_id='foreign']){b=copy();patch(b);ok(!await compare(b),'fee/library/current NF/tenant guard stays strict');}
 for(const type of ['INVOICE_SUPPLIER','INVOICE_DISTRIBUTOR'])for(const childTable of ['document_ocr_results','document_ocr_demand_reviews']){
  b=copy();b.financial.tables.documents.push({...doc('future','u1','2026-10-01T00:00:00'),document_type:type});b.financial.tables[childTable]=[];
  const saved=structuredClone(b);saved.financial.tables.documents.pop();b.financial.tables[childTable].push({id:'ocr',organization_id:'org',document_id:'future',value:'source'});
  ok(await compare(b,'UNIT',saved),'future document and its OCR cannot affect July '+type+childTable);
  b.financial.tables[childTable][0].organization_id='foreign';ok(!await compare(b,'UNIT',saved),'foreign child never excluded');
  b.financial.tables[childTable][0].organization_id='org';b.financial.tables[childTable][0].document_id='unknown';ok(!await compare(b,'UNIT',saved),'orphan child never excluded');
 }
 for(const month of ['2026-05-01','2026-07-01']){b=copy();b.financial.tables.documents.push({...doc('distribution','u1',month),document_type:'INVOICE_DISTRIBUTOR'});ok(!await compare(b),'current and historical distributor evidence stays strict');}
 b=copy();const future={...doc('duplicate','u1','2026-10-01'),document_type:'INVOICE_DISTRIBUTOR'};b.financial.tables.documents.push(future,structuredClone(future));ok(!await compare(b),'ambiguous duplicate parent retained');
 b=copy();b.financial.tables.documents.push({...doc('future','u1','2026-10-01'),document_type:'INVOICE_DISTRIBUTOR'});const saved=structuredClone(b);b.financial.tables.documents[1].reference_month='2026-07-01';ok(!await compare(b,'UNIT',saved),'future distributor moved into current period invalidates');
 for(const table of ['calculation_monthly_inputs','management_fee_allocations','calculation_parameters']){
  for(const month of ['2026-05','2026-07','2026-10']){
   b=copy();b.financial.tables[table]=[];b.financial.tables.management_contracts=[{id:'contract',organization_id:'org',customer_id:'client'}];const saved=structuredClone(b);
   const future={id:'future',organization_id:'org',customer_id:'client',consumer_unit_id:'u1',contract_id:'contract',month,start_date:month+'-01',end_date:month+'-28'};b.financial.tables[table].push(future);
   ok(await compare(b,'UNIT',saved)===(month>'2026-07'),'only strictly future '+table+month);
   ok(await compare(b,'CUSTOMER',saved)===(month>'2026-07'),'consolidated future '+table+month);
   if(month==='2026-10')for(const key of ['organization_id','customer_id',...(table==='management_fee_allocations'?['contract_id']:['consumer_unit_id'])]){const old=future[key];future[key]='foreign';ok(!await compare(b,'UNIT',saved),'foreign future remains strict '+table+key);future[key]=old;}
  }
 }
 for(const scope of ['BAD',null])ok(!await compare(a,scope),'invalid scope');
 assert.deepEqual((await db.query("SELECT proacl::text,provolatile,prosecdef FROM pg_proc WHERE oid='eva_closing_sources_match(jsonb,jsonb,text,text)'::regprocedure")).rows,acl.rows);checks++;
 for(const role of ['anon','authenticated','service_role'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_closing_sources_match(jsonb,jsonb,text,text)','EXECUTE') v",[role])).rows[0].v,'private ACL '+role);
 await assert.rejects(()=>db.exec(migration('20261388_eva_closing_relevant_source_consistency.sql')),/baseline/);checks++;
 console.log(JSON.stringify({passed:true,checks}));
}finally{await db.close();}
