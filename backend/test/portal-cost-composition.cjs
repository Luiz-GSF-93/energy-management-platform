// Disposable database only. Regression for the private projection of published monthly costs.
const fs=require('node:fs'),path=require('node:path');
module.exports=async(db,ok)=>{
 await db.exec(fs.readFileSync(path.join(__dirname,'../src/database/migrations/20261211_portal_published_cost_composition.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(__dirname,'../src/database/migrations/20261385_portal_published_estimates.sql'),'utf8'));
 await db.exec('BEGIN');
 try{
  const id='90000000-0000-4000-8000-000000000099',hash='c'.repeat(64),cost=(id,category,source,scenario='ACL')=>({id,category,source,scenario,label:'Published cost',amount:'5.00',effect:'COST'});
  const items=[cost('ccee','CCEE','CCEE source'),cost('cip','OTHER','Invoice doc-test'),cost('supplier','SUPPLIER_INVOICE','Supplier NF'),cost('consumed','OTHER','Contract source'),cost('acr','CCEE','Other source','ACR')];
  const report={units:[{id:'unit',documentId:'doc-test',sources:{contractDraft:{consumedCostSources:[{id:'consumed'}]}},fields:[{key:'ccee:estimate',state:'FILLED',value:{format:'ccee-weighted-estimate-1',state:'ESTIMATED',month:'2026-03',total:'7.00',operator:'PRIVATE_ACTOR',items:[{key:'estimate',category:'CCEE',scenario:'ACL',nature:'ESTIMATED',effect:'COST',amount:'7.00',sources:['PRIVATE_SOURCE']}] }},{key:'costs:monthly',state:'FILLED',value:{items}},{key:'costs:monthly',state:'PENDING',value:{items:[cost('pending','CCEE','Unconfirmed')]}}]}]};
  await db.query('INSERT INTO eva_assisted_closing_versions(id,organization_id,customer_id,month,payload_hash,report,source_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,'org','customer','2026-03',hash,report,{}]);
  const pubs=JSON.stringify([{id:'pub-cost',closingId:id,state:'PUBLISHED',publishedAt:'2026-10-22T12:00:00Z',projection:{customerId:'customer',month:'2026-03'}}]);
  const modern=JSON.stringify([{publicationId:'pub-cost',sourceHash:hash,unitId:'unit',customerId:'customer',month:'2026-03'}]);
  await db.exec(`CREATE OR REPLACE FUNCTION public.read_eva_closing_publications(text,text,text,boolean,boolean,text,text,text) RETURNS jsonb LANGUAGE sql AS $$SELECT '${pubs}'::jsonb$$;CREATE OR REPLACE FUNCTION public.read_eva_published_components(text,text,text,boolean,boolean,text,text,text) RETURNS jsonb LANGUAGE sql AS $$SELECT '${modern}'::jsonb$$;`);
  const result=(await db.query("SELECT read_portal_financial_components_v2('org','actor','role',false,true,'2026-03','2026-03','customer') AS data")).rows[0].data;
  ok(result.length===1);ok(result[0].publishedCostItems.length===1);ok(result[0].publishedCostItems[0].id==='ccee');ok(result[0].publishedCostItems[0].amount==='5.00');ok(result[0].publishedEstimates[0].total==='7.00');ok(result[0].publishedEstimates[0].items[0].nature==='ESTIMATED');ok(!JSON.stringify(result).includes('PRIVATE_'));
  ok((await db.query("SELECT relrowsecurity AND relforcerowsecurity AS locked FROM pg_class WHERE oid='public.portal_closing_estimate_facts'::regclass")).rows[0].locked);
  for(const actor of ['anon','authenticated','service_role'])ok(!(await db.query("SELECT has_table_privilege($1,'public.portal_closing_estimate_facts','SELECT') OR has_function_privilege($1,'public.prepare_portal_published_estimates(uuid)','EXECUTE') AS access",[actor])).rows[0].access);
  await db.exec('SAVEPOINT immutable_estimate');let immutable=false;try{await db.exec("UPDATE public.portal_closing_estimate_facts SET estimates='[]'");}catch{immutable=true;await db.exec('ROLLBACK TO SAVEPOINT immutable_estimate');}ok(immutable);
  const estimateFacts=(await db.query('SELECT estimates FROM public.portal_closing_estimate_facts WHERE closing_id=$1',[id])).rows;ok(estimateFacts.length===1&&estimateFacts[0].estimates[0].total==='7.00');
  const perms=(await db.query("SELECT has_function_privilege('authenticated','public.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text)','EXECUTE') AS direct,has_function_privilege('service_role','public.read_portal_financial_components_v2(text,text,text,boolean,boolean,text,text,text)','EXECUTE') AS server")).rows[0];ok(!perms.direct&&perms.server);
 }finally{await db.exec('ROLLBACK');}
 await db.exec(fs.readFileSync(path.join(__dirname,'../src/database/migrations/20261215_portal_published_net_te.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(__dirname,'../src/database/migrations/20261216_portal_planning_reading_days.sql'),'utf8'));
 await db.exec('BEGIN');
 try{
  const id='90000000-0000-4000-8000-000000000098',hash='d'.repeat(64);
  const report={units:[{id:'unit',name:'Unit',prepared:{invoice:{amount:'100.00'},supplier:{amount:'40.00'}},fields:[],methodology:{method:'COMPONENT_TAXES_V3',lines:[{component:'TE',band:'PEAK',quantity:'100',measure:'BRL_KWH',amount:'20.00',netAmount:'16.00',proportional:{days:31},private:'INTERNAL'},{component:'TE',band:'OFF_PEAK',quantity:'900',measure:'BRL_KWH',amount:'90.00',netAmount:'72.00'}]}}]};
  await db.query('INSERT INTO eva_assisted_closing_versions(id,organization_id,customer_id,month,payload_hash,report,source_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,'org','customer','2026-03',hash,report,{}]);
  const pubs=JSON.stringify([{id:'pub-net',closingId:id,sourceHash:hash,state:'PUBLISHED',publishedAt:'2026-10-23T12:00:00Z',projection:{customerId:'customer',month:'2026-03'}}]);
  await db.exec(`CREATE OR REPLACE FUNCTION public.read_eva_closing_publications(text,text,text,boolean,boolean,text,text,text) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN IF $1<>'org' OR $2<>'actor' OR $8<>'customer' THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501';END IF;RETURN '${pubs}'::jsonb;END$$;`);
  const query="SELECT read_eva_published_components('org','actor','role',false,true,'2026-03','2026-03','customer') AS data";
  const data=(await db.query(query)).rows[0].data;ok(data.length===1);ok(data[0].tariffLines[0].netAmount==='16.00');ok(data[0].tariffLines[0].billedDays==='31');ok(!JSON.stringify(data).includes('INTERNAL'));
  await db.query('UPDATE eva_assisted_closing_versions SET payload_hash=$1 WHERE id=$2',['e'.repeat(64),id]);ok((await db.query(query)).rows[0].data.length===0);
  let denied=false;try{await db.exec("SELECT read_eva_published_components('foreign','actor','role',false,true,'2026-03','2026-03','customer')");}catch{denied=true;}ok(denied);
 }finally{await db.exec('ROLLBACK');}
};
