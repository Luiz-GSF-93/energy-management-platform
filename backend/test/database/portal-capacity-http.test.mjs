// Isolated HTTP concurrency exercise. Never point this at a live database.
import {execFileSync} from 'node:child_process';
import {dirname,join,resolve,sep} from 'node:path';
import {createServer} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {prepareViewsFixture,actor} from './portal-prepared.fixture.mjs';
const require=createRequire(import.meta.url),ts=require('typescript');
require('reflect-metadata');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true,emitDecoratorMetadata:true,esModuleInterop:true}}).outputText,f);
const {PortalPreparedService}=require('../../src/modules/portal-prepared/portal-prepared.service.ts');
const {PortalPresentationService}=require('../../src/modules/portal-workspace/portal-presentation.service.ts');
const {FinancialSettlementsService}=require('../../src/modules/contracts/services/financial-settlements.service.ts');
const {portalRequestScope,scopedPortalClient}=require('../../src/common/services/portal-customer-context.ts');
const {JwtService}=require('@nestjs/jwt');
const tools=createRequire(process.env.PORTAL_LOAD_TOOLS_PACKAGE??new URL('../load/package.json',import.meta.url));
const {Pool,Client}=tools('pg');

let cluster,pool,server,client,builds=0,reads=0;const output=process.env.PORTAL_LOAD_OUTPUT??fileURLToPath(new URL('../../../outputs/portal-load/',import.meta.url));
mkdirSync(output,{recursive:true});
const jwt=new JwtService({secret:randomBytes(32).toString('hex')});
try{
 // CI uses the disposable official PostgreSQL service. Refuse remote hosts,
 // a different database name, and non-empty databases before creating fixtures.
 const localDatabase=process.env.PORTAL_LOAD_DATABASE_URL;
 if(localDatabase){const u=new URL(localDatabase);assert.ok(['127.0.0.1','localhost'].includes(u.hostname));assert.equal(u.pathname,'/portal_capacity_test');assert.equal(process.env.CI,'true');client=new Client({connectionString:localDatabase,connectionTimeoutMillis:15000});await client.connect();assert.equal((await client.query("SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN('r','v','m')")).rows[0].n,0,'disposable database must be empty');}
 else{
 const EmbeddedPostgres=(await import(pathToFileURL(tools.resolve('embedded-postgres')).href)).default;
 // Localhost only, no global service or system user is created. Keep data for evidence.
 cluster=new EmbeddedPostgres({databaseDir:output+'/pg-'+randomUUID(),port:55493,user:'portal_test',password:randomBytes(32).toString('hex'),persistent:true,createPostgresUser:false,autoRehydrateSymlinks:true,postgresFlags:['-h','127.0.0.1','-c','max_connections=30','-c','shared_buffers=64MB','-c','lc_messages=C'],onLog:m=>console.log(String(m).slice(0,600)),onError:m=>console.error(String(m).slice(0,200))});
 console.log('Initializing isolated PostgreSQL');await cluster.initialise();await cluster.start();console.log('PostgreSQL ready');
 client=cluster.getPgClient('postgres','127.0.0.1');client.connectionParameters.connectionTimeoutMillis=15000;console.log('Connecting isolated client');await client.connect();}
 console.log('Creating synthetic schema');await client.query('SET statement_timeout=30000');
 const db={exec:s=>client.query(s),query:(s,p)=>client.query(s,p)};await prepareViewsFixture(db);console.log('Synthetic schema ready');
 // Exactly150 units and150 distinct external identities, with explicit current grants.
 await db.exec("UPDATE client_portal_licenses SET max_users=200 WHERE customer_id='a';DELETE FROM consumer_units WHERE id IN('a1','a2');UPDATE portal_customer_access SET active=false WHERE user_id<>'"+actor+"';");
 const users=[actor,...Array.from({length:149},()=>randomUUID())];
 for(const id of users.slice(1)){
  await db.query("INSERT INTO organization_members(user_id,organization_id,role_id,status,affiliation_type,exclusive_customer_id)VALUES($1,'org','reader','active','external','a')",[id]);
  await db.query("INSERT INTO portal_customer_access(organization_id,user_id,customer_id,all_units,active,origin,updated_by) VALUES('org',$1,'a',true,true,'MANUAL','synthetic') ON CONFLICT(organization_id,user_id,customer_id) DO UPDATE SET active=true,all_units=true",[id]);
 }
 pool=new Pool({user:client.user,password:client.password,database:client.database,port:client.port,host:'127.0.0.1',max:12,connectionTimeoutMillis:10000,idleTimeoutMillis:1000});
 const adapter={rpc:async(name,args)=>{
  assert.match(name,/^[a-z_]+$/);const keys=Object.keys(args??{});for(const k of keys)assert.match(k,/^p_[a-z_]+$/);
  try{const r=await pool.query(`SELECT public.${name}(${keys.map((k,i)=>k+'=> $'+(i+1)).join(',')}) AS data`,keys.map(k=>typeof args[k]==='object'&&args[k]!==null?JSON.stringify(args[k]):args[k]));return {data:r.rows[0].data,error:null};}catch(e){return {data:null,error:{code:e.code,message:e.message}};}
 }};
 const database={getClient:()=>{const s=portalRequestScope.getStore();return s?scopedPortalClient(adapter,s):adapter;}};
 const service=new PortalPreparedService(database);
 process.env.PORTAL_PREPARED_VIEWS_ENABLED='true';
 const unitRows=(await db.query("SELECT id,name FROM consumer_units WHERE customer_id='a' ORDER BY id")).rows;
 // Synthetic published facts. Real production algorithms are checked separately;
 // this load exercise measures ready-view transport/auth, not OCR or raw CCEE.
 const payload={rows:unitRows.map(u=>({id:u.id,name:u.name,months:Array.from({length:12},(_,i)=>({month:'2026-'+String(i+1).padStart(2,'0'),consumptionKwh:'1000.000',acr:'500.00',acl:'400.00',savings:'100.00'}))})),totals:{consumptionKwh:'1800000.000',acr:'900000.00',acl:'720000.00',savings:'180000.00'}};
 const yearPeriod={from:'2027-01',to:'2027-12'},selectedPeriod={from:'2027-08',to:'2027-08'};
 const unitFacts=unitRows.map((u,i)=>({...u,acr:'500.00',aclBeforeFees:'350.00',totalFees:'50.00',aclAfterFees:'400.00',savingsAfterFees:'100.00',demand:i+1}));
 const months=Array.from({length:12},(_,i)=>({month:'2027-'+String(i+1).padStart(2,'0')}));
 const financePayload={organizationId:'org',customerId:'a',period:{...yearPeriod,customerId:'a'},rows:months.map(({month})=>({id:month,month,customerId:'a',units:unitRows})),months,preparedUnitFacts:Object.fromEntries(months.map(({month})=>[month,unitFacts]))};
 const usagePayload={organizationId:'org',customerId:'a',...yearPeriod,unitId:null,sources:months.flatMap(({month})=>unitFacts.map(({id,demand})=>({month,unitId:id,publicationId:'synthetic',sourceHash:'synthetic',peak:100,offPeak:900,demand,demandPeak:null,demandOffPeak:null,contracted:200,contractedPeak:null,contractedOffPeak:null})))};
 const kinds=['financial','composition','usage','prices','planning'];for(const kind of kinds)service.register(kind,async(_tenant,filters)=>{builds++;return filters.from===yearPeriod.from?(kind==='usage'?usagePayload:financePayload):payload;});process.env.PORTAL_CLIENT_WORKSPACE_ENABLED='true';process.env.ENERGY_FORECAST_ENABLED='true';
 const financial=new FinancialSettlementsService(database,{requireEntitlement:async()=>{}},service),usage=new PortalPresentationService(database,service);
 const t=id=>({organizationId:'org',userId:id,roleId:'reader',role:'consulta',scope:'organization',permissions:['3ebadd32-6f30-459e-8ed3-0d2843d89946'],email:''});
 const query={from:'2026-01',to:'2026-12'};
 await assert.rejects(()=>service.serve(t(actor),'financial',query,()=>{throw Error('HTTP must not compute');}),e=>e.status===503);
 await service.runOnce();assert.equal(builds,1);console.log('Prepared response ready');
 // Every HTTP call verifies a unique JWT and resolves current scope before RPC.
 server=createServer(async(req,res)=>{try{
  const token=req.headers.authorization?.replace(/^Bearer /,'');const claim=jwt.verify(token,{algorithms:['HS256']});
  const request=new URL(req.url,'http://127.0.0.1'),kind=request.pathname.slice(1)||'financial',filters=kind==='prices'?{year:'2026'}:kind==='planning'?{}:query;
  const ctx=t(claim.sub),scopeResult=await adapter.rpc('portal_customer_scope',{p_org:ctx.organizationId,p_actor:ctx.userId,p_role:ctx.roleId,p_customer:'a'});
  if(scopeResult.error)throw Object.assign(Error('revoked'),{status:403});ctx.portalCustomerScope=scopeResult.data;
  const result=await portalRequestScope.run(scopeResult.data,()=>{
   if(kind==='unit-finance')return financial.portalFinancial({...selectedPeriod,unitIds:request.searchParams.get('unit')},ctx);
   if(kind==='unit-usage')return usage.usage(ctx,{...selectedPeriod,unitIds:request.searchParams.get('unit')});
   return service.serve(ctx,kind,filters,()=>{throw Error('HTTP must not compute');});
  });reads++;res.writeHead(200,{'content-type':'application/json','cache-control':'private, no-store'});res.end(JSON.stringify(result));
 }catch(e){res.writeHead(e.status??500);res.end(JSON.stringify({error:e.message}));}});
 await new Promise(r=>server.listen({port:0,host:'127.0.0.1',backlog:2048},r));const url='http://127.0.0.1:'+server.address().port;
 const tokens=users.map(sub=>jwt.sign({sub},{expiresIn:'10m',algorithm:'HS256'}));
 const timings=[];let errors=0,maxActive=0,active=0;const started=performance.now();
 for(let round=0;round<5;round++)await Promise.all(tokens.map(async token=>{const start=performance.now();maxActive=Math.max(maxActive,++active);try{const r=await fetch(url,{headers:{authorization:'Bearer '+token}});const b=await r.json();assert.equal(r.status,200,JSON.stringify(b));assert.equal(b.rows.length,150);assert.deepEqual(b.totals,payload.totals);}catch(e){errors++;if(errors<3)console.error(e.message,e.cause?.code??'');}finally{timings.push(performance.now()-start);active--;}}));
 const elapsed=performance.now()-started;timings.sort((a,b)=>a-b);assert.equal(errors,0);assert.equal(builds,1);
 // Warm shared result must still reject a revoked user.
 await db.query("UPDATE organization_members SET status='inactive' WHERE user_id=$1",[users[0]]);
 assert.equal((await fetch(url,{headers:{authorization:'Bearer '+tokens[0]}})).status,403);
 
 // Mixed screen journey:150 active browsers read five prepared sections each.
 for(const kind of kinds.slice(1)){const q=kind==='prices'?{year:'2026'}:kind==='planning'?{}:query;await assert.rejects(()=>service.serve(t(users[1]),kind,q,()=>{throw Error('no compute');}),e=>e.status===503);await service.runOnce();}
 const mixed=[];let mixedErrors=0;const beforeMixedBuilds=builds;
 await Promise.all(tokens.slice(1).concat(tokens[1]).map(async token=>{for(const kind of kinds){const start=performance.now();try{const r=await fetch(url+'/'+kind,{headers:{authorization:'Bearer '+token}});assert.equal(r.status,200);const data=await r.json();assert.equal(data.rows.length,150);assert.deepEqual(data.totals,payload.totals);}catch(e){mixedErrors++;if(mixedErrors<3)console.error(e.message,e.cause?.code??'');}finally{mixed.push(performance.now()-start);}}}));
 mixed.sort((a,b)=>a-b);const mixedBuilds=builds-beforeMixedBuilds;assert.equal(mixedErrors,0);assert.equal(mixedBuilds,0);
 // One durable snapshot per section/grant cohort, then 100 distinct unit filters.
 for(const kind of ['financial','usage']){await assert.rejects(()=>service.serve(t(users[1]),kind,yearPeriod,()=>{throw Error('HTTP must not compute');}),e=>e.status===503);await service.runOnce();}
 const beforeUnitBuilds=builds,countViews=async()=>(await db.query('SELECT count(*)::int AS n FROM portal_prepared_views')).rows[0].n;
 const beforeUnitViews=await countViews(),unitSections={};
 for(const route of ['unit-finance','unit-usage']){
  const times=await Promise.all(unitFacts.slice(0,100).map(async({id,demand},index)=>{
   const tick=performance.now(),response=await fetch(url+'/'+route+'?unit='+encodeURIComponent(id),{headers:{authorization:'Bearer '+tokens[index+1]}}),data=await response.json();
   assert.equal(response.status,200,JSON.stringify(data));assert.ok(!('preparedUnitFacts' in data));
   if(route==='unit-finance'){assert.deepEqual(data.rows[0].units.map(u=>u.id),[id]);assert.equal(data.totals.savingsAfterFees,'100.00');}
   else{assert.deepEqual(data.sources.map(u=>u.unitId),[id]);assert.equal(data.months[0].demand,demand);}
   return performance.now()-tick;
  }));
  times.sort((a,b)=>a-b);unitSections[route]={requests:times.length,p95Ms:times[Math.ceil(times.length*.95)-1]};
 }
 assert.equal(await countViews(),beforeUnitViews);assert.equal(builds,beforeUnitBuilds);
 assert.equal((await fetch(url+'/unit-finance?unit=foreign',{headers:{authorization:'Bearer '+tokens[1]}})).status,403);
 const report={environment:'Local isolated PostgreSQL, synthetic fixtures, HTTP/JWT and real prepared-view service; not a production capacity certification',postgres:(await db.query('select version() v')).rows[0].v,concurrentHttpClients:150,distinctUsers:150,units:150,months:12,requests:timings.length,errors,maxInFlight:maxActive,poolMax:12,buildsForWarmReads:0,mixedSections:{httpInFlight:150,browserClients:150,sectionsPerBrowser:5,requests:mixed.length,errors:mixedErrors,p95Ms:mixed[Math.floor(mixed.length*.95)],builderCalls:mixedBuilds},p50Ms:timings[Math.floor(timings.length*.5)],p95Ms:timings[Math.floor(timings.length*.95)],p99Ms:timings[Math.floor(timings.length*.99)],elapsedMs:elapsed,requestsPerSecond:timings.length/(elapsed/1000),responseBytes:Buffer.byteLength(JSON.stringify(payload)),revokedUserRejected:true,productionUntouched:true};
 report.unitFilters={concurrentUsers:100,readyUnits:unitFacts.length,readyMonths:months.length,newViews:0,workerBuilds:0,sections:unitSections};
 writeFileSync(output+'/load-result.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));

}catch(e){console.error('Load test failed',e?.message??String(e),e?.code??'');process.exitCode=1;}finally{if(server)await new Promise(r=>server.close(r));if(pool)await pool.end();if(client)await client.end();if(cluster?.process&&cluster.process.exitCode===null){const dir=resolve(cluster.options.databaseDir);assert.ok(dir.startsWith(resolve(output)+sep));const ctl=join(dirname(tools.resolve('@embedded-postgres/windows-x64')),'..','native','bin','pg_ctl.exe');try{execFileSync(ctl,['-D',dir,'-m','fast','-w','-t','15','stop'],{windowsHide:true,stdio:'pipe'});}catch(e){if(cluster.process.exitCode===null){console.error('Isolated PostgreSQL cleanup failed',e.message);process.exitCode=1;await cluster.stop();}}cluster.process=undefined;}if(cluster?.process?.exitCode!==null&&cluster)cluster.process=undefined;if(cluster)await cluster.stop();}
