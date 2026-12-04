import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {prepareViewsFixture,actor,other} from './portal-prepared.fixture.mjs';
const db=new PGlite();let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++};
const view=(a=actor,q={from:'2026-01',to:'2026-12'},kind='financial')=>db.query('SELECT portal_prepared_view($1,$2,$3,$4,$5::jsonb) v',['org',a,'reader',kind,JSON.stringify(q)]).then(r=>r.rows[0].v);
const claim=()=>db.query('SELECT portal_prepared_claim() v').then(r=>r.rows[0].v);
const finish=(j,payload={total:'152.00'},failed=false)=>db.query('SELECT portal_prepared_finish($1,$2,$3,$4::jsonb,$5) v',[j.key,j.lease,j.generation,JSON.stringify(payload),failed]).then(r=>r.rows[0].v);
try{
 await prepareViewsFixture(db);

 const legacy={financial:{units:[{id:'a1',name:'A1'},{id:'a2',name:'A2'}]}};
 await db.query("INSERT INTO monthly_energy_settlements(organization_id,customer_id,month,status,financial_group_id,financial_payload,financial_hash) VALUES('org','a','2026-01-01','PUBLISHED',gen_random_uuid(),$1::jsonb,'hash')",[JSON.stringify(legacy)]);
 const compact=(await db.query("SELECT portal_prepared_components('org',$1,'reader',false,true,'2026-01','2026-12','a') v",[actor])).rows[0].v;
 ok(compact.length===1&&compact[0].legacyUnitIds.join(',')==='a1,a2','legacy payload transported once per published group');
 await db.query("SELECT set_config('synthetic.modern',$1,false)",[JSON.stringify([{month:'2026-01',unitId:'a2'}])]);
 const mixed=(await db.query("SELECT portal_prepared_components('org',$1,'reader',false,true,'2026-01','2026-12','a') v",[actor])).rows[0].v;
 ok(mixed[0].legacyUnitIds.join(',')==='a1','modern unit is never counted again as legacy');
 await db.exec("SELECT set_config('synthetic.modern','',false);DELETE FROM monthly_energy_settlements");
 ok((await view()).state==='PREPARING','cold read queues work');
 let job=await claim();ok(job.scope.units.length===152&&job.scoped===true,'more than100 units with real scoped delegate');
 ok((await claim())===null,'active lease cannot be claimed twice');
 ok((await finish(job)).accepted,'current generation committed');
 ok((await view()).payload.total==='152.00','ready read returns prepared result');
 const allIds=job.scope.units.map(u=>u.id).sort().join(',');ok((await view(actor,{from:'2026-01',to:'2026-12',unitIds:allIds})).state==='READY','explicit all-unit filter reuses prewarmed default');
 ok((await view(other)).state==='PREPARING','different customer never receives first payload');
 await assert.rejects(()=>view(actor,{from:'2026-01',to:'2026-12',unitIds:'b1'}),e=>e.code==='42501');checks++;
 await assert.rejects(()=>view(actor,{from:'2026-01',to:'2026-12',unknown:'x'}),e=>e.code==='22023');checks++;
 await assert.rejects(()=>view(actor,{from:'2026-01',to:'2027-01'}),e=>e.code==='22023');checks++;
 await db.exec("UPDATE licenses SET active=false WHERE organization_id='org'");await assert.rejects(()=>view(),e=>e.code==='42501');checks++;await db.exec("UPDATE licenses SET active=true WHERE organization_id='org'");
 await db.exec("UPDATE roles SET permissions=NULL WHERE id='reader'");await assert.rejects(()=>view(),e=>e.code==='42501');checks++;await db.exec("UPDATE roles SET permissions='[]' WHERE id='reader'");await assert.rejects(()=>view(),e=>e.code==='42501');checks++;await db.exec(`UPDATE roles SET permissions='["3ebadd32-6f30-459e-8ed3-0d2843d89946"]' WHERE id='reader'`);
 await db.exec(`UPDATE client_portal_licenses SET modules='["reports"]' WHERE customer_id='a'`);await assert.rejects(()=>view(actor,{year:'2026'},'prices'),e=>e.code==='42501');checks++;
 await db.exec(`UPDATE client_portal_licenses SET modules='["reports","forecasts","energy_prices"]' WHERE customer_id='a'`);
 ok((await view()).state==='PREPARING','transactional source invalidation prevents old response');
 while((job=await claim()))await finish(job);
 ok((await view()).state==='READY','worker refresh restores ready view');
 await db.exec("UPDATE portal_customer_access SET unit_ids=ARRAY['a1'],all_units=false WHERE customer_id='a' AND user_id='"+actor+"'");
 ok((await view()).state==='PREPARING','grant narrowing creates separate variant');
 job=await claim();ok(job.scope.units.length===1,'worker does not inherit previous broad grant');
 await db.exec("UPDATE portal_customer_access SET active=false WHERE customer_id='a' AND user_id='"+actor+"'");
 await assert.rejects(()=>finish(job),e=>e.code==='42501');checks++;await finish(job,{},true);
 await assert.rejects(()=>view(),e=>e.code==='42501');checks++;
 await db.exec("UPDATE portal_customer_access SET active=true,all_units=true WHERE customer_id='a' AND user_id='"+actor+"'");
 await view();job=await claim();await db.exec("UPDATE consumer_units SET name=name||' changed' WHERE id='a1'");ok(!(await finish(job)).accepted,'racing publication cannot commit stale generation');
 await db.exec("UPDATE portal_prepared_views SET next_attempt=now()");job=await claim();await db.exec("UPDATE portal_prepared_views SET lease_until=now()-interval '1 second'");ok(!(await finish(job)).accepted,'expired lease rejected');
 for(const role of ['anon','authenticated','service_role'])for(const table of ['portal_prepared_views','portal_prepared_generations'])ok(!(await db.query("SELECT has_table_privilege($1,$2,'SELECT') v",[role,table])).rows[0].v,'no direct shared table access');
 await db.exec("SELECT portal_prepared_seed()");ok((await db.query("SELECT count(*)::int n FROM portal_prepared_views WHERE customer_id='a'")).rows[0].n>=5,'seed prepares defaults before first visit');
 await db.exec("UPDATE client_portal_licenses SET modules='[\"reports\"]' WHERE customer_id='b';DELETE FROM portal_prepared_views WHERE customer_id='b';UPDATE portal_prepared_generations SET needs_seed=(customer_id='b');SELECT portal_prepared_seed()");
 ok((await db.query("SELECT count(*)::int n FROM portal_prepared_views WHERE customer_id='b' AND kind IN('prices','planning')")).rows[0].n===0,'new limited plan never queues unlicensed modules');
 // Live legacy path is deliberately exercised independently of scoped bridge.
 await db.exec("UPDATE client_portal_policies SET multi_customer_enabled=false WHERE organization_id='org'");await db.exec("UPDATE portal_prepared_views SET next_attempt=now(),lease_until=NULL");job=await claim();ok(job&&job.scoped===false,'legacy delegate does not enter scoped bridge');

 // Exact source hashes remain authoritative after a changed catalog row.
 ok((await db.query('SELECT portal_scope.runtime_valid() v')).rows[0].v,'initial source witness valid');
 await db.exec("ALTER FUNCTION public.portal_prepared_identity(text,text,text,text,text) SET statement_timeout='3s'");
 ok(!(await db.query('SELECT portal_scope.runtime_valid() v')).rows[0].v,'configuration drift fails closed');
 await db.exec('ALTER FUNCTION public.portal_prepared_identity(text,text,text,text,text) RESET statement_timeout');
 ok((await db.query('SELECT portal_scope.runtime_valid() v')).rows[0].v,'identical reviewed source reseals metadata');
 await db.exec(`BEGIN;UPDATE portal_scope.routines SET source_hash=source_hash;ALTER FUNCTION public.portal_prepared_identity(text,text,text,text,text) SET statement_timeout='4s'`);
 ok(!(await db.query('SELECT portal_scope.runtime_valid() v')).rows[0].v,'same-transaction DDL after seal is detected by tuple version');await db.exec('ROLLBACK');
 for(const role of ['anon','authenticated','service_role'])ok(!(await db.query("SELECT has_function_privilege($1,'portal_scope.runtime_valid()','EXECUTE') v",[role])).rows[0].v,'witness cannot be called directly');

 await db.exec("UPDATE client_portal_policies SET multi_customer_enabled=true WHERE organization_id='org'");
 await db.exec("INSERT INTO consumer_units SELECT 'capacity-'||i,'org','a','Capacity '||i,'capacity-'||i,'ACTIVE' FROM generate_series(153,500)i");
 ok((await db.query("SELECT jsonb_array_length(portal_customer_scope('org',$1,'reader','a')->'units') n",[actor])).rows[0].n===500,'actual scope accepts500 units');
 await db.exec("INSERT INTO consumer_units VALUES('capacity-501','org','a','Extra','extra','ACTIVE')");
 await assert.rejects(()=>db.query("SELECT portal_customer_scope('org',$1,'reader','a')",[actor]),e=>e.code==='42501');checks++;
 await db.exec("DELETE FROM consumer_units WHERE id='capacity-501'");
 await assert.rejects(()=>db.query("UPDATE portal_customer_access SET unit_ids=ARRAY(SELECT 'u'||i FROM generate_series(1,501)i) WHERE customer_id='a'"),e=>e.code==='23514');checks++;
 console.log('Portal prepared SQL: '+checks+' checks passed');
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,where:e.where,position:e.position,internalPosition:e.internalPosition}));process.exitCode=1;}finally{await db.close();}
