import {PGlite} from '@electric-sql/pglite';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const db=new PGlite();let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++;};
try{await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE TABLE eva_automatic_intakes(id uuid PRIMARY KEY,lease_token uuid,lease_until timestamptz,state text,source jsonb);REVOKE ALL ON eva_automatic_intakes FROM PUBLIC,anon,authenticated,service_role;`);
await db.exec(readFileSync(new URL('../../src/database/migrations/20261379_eva_intake_active_lease_heartbeat.sql',import.meta.url),'utf8'));
const id='10000000-0000-4000-8000-000000000001',token='20000000-0000-4000-8000-000000000001',other='30000000-0000-4000-8000-000000000001';
await db.query(`INSERT INTO eva_automatic_intakes VALUES($1,$2,clock_timestamp()+interval '1 minute','PREPARING','{"hash":"immutable","financialApproval":false}')`,[id,token]);
const ping=async(t=token)=>db.query('SELECT eva_intake_lease_heartbeat($1,$2) AS v',[id,t]);
await db.exec('SET ROLE service_role');ok((await ping()).rows[0].v.alive===true,'only current worker lease may renew');await assert.rejects(ping(other),e=>e.code==='40001');checks++;await db.exec('RESET ROLE');
ok((await db.query(`SELECT lease_until>clock_timestamp()+interval '4 minutes' AS renewed,source FROM eva_automatic_intakes`)).rows[0].renewed,'lease extended');ok((await db.query('SELECT source FROM eva_automatic_intakes')).rows[0].source.financialApproval===false,'source and financial state preserved');
for(const state of ['UNKNOWN','REVIEW_REQUIRED','SOURCE_READY','PUBLISHED','DISMISSED']){await db.query('UPDATE eva_automatic_intakes SET state=$1',[state]);await assert.rejects(ping(),e=>e.code==='40001');checks++;}
await db.exec(`UPDATE eva_automatic_intakes SET state='PREPARING',lease_until=clock_timestamp()-interval '1 second'`);await assert.rejects(ping(),e=>e.code==='40001');checks++;
for(const role of ['anon','authenticated'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_intake_lease_heartbeat(uuid,uuid)','EXECUTE') AS v",[role])).rows[0].v,'public roles denied');
ok(!(await db.query("SELECT has_table_privilege('service_role','eva_automatic_intakes','UPDATE') AS v")).rows[0].v,'no direct table access added');console.log(JSON.stringify({checks,passed:true}));}finally{await db.close();}
