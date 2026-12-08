const {PGlite}=require('@electric-sql/pglite'),fs=require('node:fs'),assert=require('node:assert/strict');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),hash='a'.repeat(64);
(async()=>{const db=new PGlite();let checks=0;const ok=v=>{assert(v);checks++},deny=async f=>{await assert.rejects(f);checks++};try{
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE TABLE organizations(id text PRIMARY KEY);INSERT INTO organizations VALUES('org'),('other');
CREATE TABLE organization_members(organization_id text,user_id text,role_id text,status text,affiliation_type text,exclusive_customer_id text);
INSERT INTO organization_members VALUES('org','operator','op','ACTIVE','internal',NULL),('org','manager','mgr','ACTIVE','internal',NULL),('other','foreign','mgr','ACTIVE','internal',NULL),('org','external','op','ACTIVE','external','customer');
CREATE TABLE customers(id text PRIMARY KEY,organization_id text,company_name text,status text,deleted_at timestamptz);INSERT INTO customers VALUES('customer','org','Company','ACTIVE',NULL),('foreign','other','Other company','ACTIVE',NULL);
CREATE TABLE consumer_units(id text PRIMARY KEY,organization_id text,customer_id text,name text,consumer_unit_number text,status text);INSERT INTO consumer_units VALUES('${id(1)}','org','customer','Branch one','111','ACTIVE'),('${id(2)}','org','customer','Branch two','222','ACTIVE'),('${id(3)}','other','foreign','Foreign','333','ACTIVE');
CREATE TABLE eva_assisted_closing_versions(id uuid PRIMARY KEY,organization_id text,customer_id text,consumer_unit_id text,month text,version int,payload_hash text,report jsonb,UNIQUE(organization_id,id));
CREATE TABLE eva_assisted_closing_events(organization_id text,closing_id uuid,sequence int,state text,created_at timestamptz DEFAULT clock_timestamp());
CREATE TABLE eva_operational_reviews(id uuid,organization_id text,closing_id uuid,closing_hash text,state text,submitted_at timestamptz,updated_at timestamptz);
CREATE TABLE eva_closing_publications(id uuid,organization_id text,closing_id uuid);CREATE TABLE eva_closing_publication_events(organization_id text,publication_id uuid,sequence int,state text);
CREATE TABLE operation_notification_reads(organization_id text,user_id text,notification_key text,PRIMARY KEY(organization_id,user_id,notification_key));
CREATE FUNCTION preserve_calculation_autofill() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'Immutable';END$$;
CREATE FUNCTION eva_flow_actor(o text,a text,w boolean) RETURNS jsonb LANGUAGE plpgsql AS $$BEGIN IF NOT EXISTS(SELECT 1 FROM public.organization_members WHERE organization_id=o AND user_id=a AND status='ACTIVE' AND affiliation_type='internal' AND exclusive_customer_id IS NULL) OR w AND a<>'operator' THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;RETURN jsonb_build_object('canPrepare',a='operator','canManage',a='manager');END$$;
`);
await db.exec(fs.readFileSync(__dirname+'/../src/database/migrations/20261302_eva_document_review_queue.sql','utf8'));
const report=(units,complete=true,scope='UNIT')=>({unitIds:units,scope:{kind:scope,unitIds:units},approvalEligible:complete,preparation:{percent:100},pendingActions:complete?[]:[{code:'SOURCE'}]});
async function closing(n,unit,version,complete=true,units=[unit],scope='UNIT',org='org',customer='customer'){
 await db.query('INSERT INTO eva_assisted_closing_versions VALUES($1,$2,$3,$4,\'2026-01\',$5,$6,$7)',[id(n),org,customer,unit,version,hash,JSON.stringify(report(units,complete,scope))]);
 await db.query('INSERT INTO eva_assisted_closing_events(organization_id,closing_id,sequence,state) VALUES($1,$2,1,$3)',[org,id(n),complete?'READY_FOR_REVIEW':'INCOMPLETE']);
}
const call=(action,body={},actor='operator',role='op',org='org')=>db.query('SELECT eva_document_review_queue($1,$2,$3,$4,$5) data',[org,actor,role,action,JSON.stringify(body)]).then(r=>r.rows[0].data);
const command=(closingId,n)=>({closingId:id(closingId),hash,requestId:id(n),reason:'Operator checked this exact source and version.',confirmed:true});
await closing(10,id(1),1);await closing(11,id(2),2,false);await closing(12,id(3),1,true,[id(3)],'UNIT','other','foreign');
let q=await call('list');ok(q.total===2);ok(q.rows.every(r=>r.customerId==='customer'));ok(q.summary.operator===2);ok(q.rows.find(r=>r.id===id(11)).approvalEligible===false);
ok((await call('status',{closingId:id(12)})).row===null);
await deny(()=>call('list',{},'external'));await deny(()=>call('list',{},'operator','mgr'));await deny(()=>call('list',{},'operator','op','other'));
await deny(()=>call('submit',command(11,100)));await deny(()=>call('submit',{...command(10,101),hash:'b'.repeat(64)}));await deny(()=>call('submit',{...command(10,102),confirmed:false}));
const countsBefore=(await db.query('SELECT count(*) n FROM eva_assisted_closing_events')).rows[0].n;
ok((await call('submit',command(10,103))).stage==='APPROVAL');ok((await call('submit',command(10,103))).replayed);
ok((await db.query('SELECT count(*) n FROM eva_closing_review_events')).rows[0].n===1);
await deny(()=>call('submit',{...command(10,103),reason:'Different command for a reused request identifier.'}));
let notices=await call('notifications',{},'manager','mgr');ok(notices.rows.length===1);ok(notices.rows[0].href.includes('/backoffice/documents?reviewClosing='));
await call('read_notification',{key:notices.rows[0].key},'manager','mgr');ok((await call('list',{stage:'APPROVAL'},'manager','mgr')).total===1);
await deny(()=>call('return',command(10,104)));ok((await call('return',command(10,105),'manager','mgr')).stage==='RETURNED');
ok((await call('submit',command(10,106))).stage==='APPROVAL');
await closing(13,id(2),3);ok((await call('status',{closingId:id(10)})).row.stage==='APPROVAL'); // unrelated branch never hides submission
await closing(14,id(1),4);ok((await call('status',{closingId:id(10)})).row===null);ok((await call('notifications',{},'manager','mgr')).rows.length===0);
await deny(()=>call('submit',command(10,107)));ok((await call('status',{closingId:id(14)})).row.stage==='OPERATOR');
await closing(15,id(1),5,true,[id(1),id(2)],'CUSTOMER');q=await call('list');ok(q.total===1);ok(q.rows[0].scopeKind==='CUSTOMER'&&q.rows[0].units.length===2);
ok((await call('submit',command(15,108))).stage==='APPROVAL');
await db.query("INSERT INTO eva_assisted_closing_events(organization_id,closing_id,sequence,state) VALUES('org',$1,2,'APPROVED')",[id(15)]);
ok((await call('list')).rows[0].stage==='PUBLICATION');ok((await call('notifications',{},'manager','mgr')).rows.length===1);
await db.query("INSERT INTO eva_closing_publications VALUES($1,'org',$2)",[id(90),id(15)]);await db.query("INSERT INTO eva_closing_publication_events VALUES('org',$1,1,'PUBLISHED')",[id(90)]);ok((await call('list')).total===0);ok((await call('notifications',{},'manager','mgr')).rows.length===0);
ok((await db.query('SELECT count(*) n FROM eva_assisted_closing_events')).rows[0].n===countsBefore+4,'Handoff never writes a financial decision');
for(const role of ['anon','authenticated','service_role'])for(const p of ['SELECT','INSERT','UPDATE','DELETE'])ok(!(await db.query("SELECT has_table_privilege($1,'eva_closing_review_events',$2) v",[role,p])).rows[0].v);
await deny(()=>db.exec('UPDATE eva_closing_review_events SET reason=reason'));
for(const role of ['anon','authenticated'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_document_review_queue(text,text,text,text,jsonb)','EXECUTE') v",[role])).rows[0].v);
for(const role of ['anon','authenticated','service_role'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_document_review_rows(text)','EXECUTE') v",[role])).rows[0].v);
await deny(()=>call('list',{page:-1}));await deny(()=>call('list',{stage:'APPROVED'}));
// Published competencies can have newer revisions, but they are not new original tasks.
const prioritySql=fs.readFileSync(__dirname+'/../src/database/migrations/20261303_eva_published_review_priority.sql','utf8');
await db.exec('ALTER TABLE eva_closing_publications ADD COLUMN customer_id text;ALTER TABLE eva_closing_publications ADD COLUMN source_hash text;');
await db.query('UPDATE eva_closing_publications SET customer_id=$1,source_hash=$2',['customer',hash]);
await db.exec(prioritySql);await db.exec(prioritySql);
await closing(16,id(1),6);q=await call('list');ok(q.total===1);ok(q.rows[0].stage==='REVISION');ok(q.summary.revision===1&&q.summary.operator===0&&q.summary.approval===0);
ok((await call('list',{stage:'APPROVAL'})).total===0);ok((await call('list',{stage:'REVISION'})).total===1);
ok((await call('notifications')).rows.length===0);
const published=(org,customer,units)=>db.query('SELECT public.eva_review_previously_published($1,$2,$3,$4) v',[org,customer,'2026-01',JSON.stringify(units)]).then(r=>r.rows[0].v);
ok(await published('org','customer',[id(1)]));ok(!(await published('other','customer',[id(1)])));ok(!(await published('org','foreign',[id(1)])));ok(!(await published('org','customer',[id(1),id(3)])));ok(!(await published('org','customer',[])));ok(!(await published('org','customer',null)));
ok((await call('submit',command(16,109))).stage==='APPROVAL');ok((await call('list',{stage:'APPROVAL'},'manager','mgr')).total===1);
ok((await db.query("SELECT state FROM eva_closing_publication_events WHERE publication_id=$1 ORDER BY sequence DESC LIMIT 1",[id(90)])).rows[0].state==='PUBLISHED');
await db.query("INSERT INTO eva_closing_publication_events VALUES('org',$1,2,'WITHDRAWN')",[id(90)]);ok(!(await published('org','customer',[id(1)])));

// Financial rejection is different from a handoff return, but remains actionable.
await db.exec("ALTER TABLE eva_assisted_closing_events ADD COLUMN note text NOT NULL DEFAULT '';");
const visibilitySql=fs.readFileSync(__dirname+'/../src/database/migrations/20261306_eva_queue_rejected_visibility.sql','utf8');
await db.exec(visibilitySql);await db.exec(visibilitySql);
await db.query("INSERT INTO eva_assisted_closing_events(organization_id,closing_id,sequence,state,note) VALUES('org',$1,2,'REJECTED','Manager requires invoice reconciliation')",[id(16)]);
q=await call('list',{stage:'RETURNED'});ok(q.total===1);ok(q.rows[0].stage==='RETURNED');ok(q.rows[0].returnReason==='Manager requires invoice reconciliation');ok(q.rows[0].approvalEligible===false);ok(q.summary.returned===1);
ok((await call('list',{stage:'APPROVAL'})).total===0);await deny(()=>call('submit',command(16,110)));
await closing(17,id(2),7);q=await call('list',{stage:'ALL'});ok(q.total===2);ok(q.rows[0].id===id(17));ok(q.rows[1].id===id(16));
ok((await call('list',{stage:'OPERATOR'})).total===2);ok((await call('list',{stage:'INPUT'})).total===0);ok((await call('list',{stage:'PUBLICATION'})).total===0);
await db.query("UPDATE eva_assisted_closing_versions SET report=jsonb_set(report,'{preparation,percent}','75') WHERE id=$1",[id(17)]);
await db.query("UPDATE eva_assisted_closing_versions SET report=jsonb_set(report,'{approvalEligible}','false') WHERE id=$1",[id(17)]);
q=await call('list',{stage:'INPUT'});ok(q.total===1&&q.rows[0].id===id(17));
ok((await call('status',{closingId:id(16)})).row.stage==='RETURNED');ok((await call('status',{closingId:id(12)})).row===null);


// Queue presentation separates submitted revisions and drafts without changing handoff decisions.
await db.exec(`CREATE TABLE documents(id text,organization_id text,customer_id text,consumer_unit_id text,document_type text,file_verified boolean,reference_month date);`);
const formatted=(await db.query("SELECT pg_get_functiondef('public.eva_document_review_queue(text,text,text,text,jsonb)'::regprocedure) d")).rows[0].d.replace('WITH rows AS MATERIALIZED(SELECT x FROM','WITH rows AS MATERIALIZED(\n SELECT x FROM').replace('FROM(SELECT x FROM public.eva_document_review_rows','FROM(SELECT x\n FROM public.eva_document_review_rows').replace("'input',(SELECT count(*)", "'input',(\n SELECT count(*)");await db.exec(formatted);
await db.exec(fs.readFileSync(__dirname+'/../src/database/migrations/20261376_eva_queue_actionable_groups.sql','utf8'));
await db.query("INSERT INTO eva_closing_publication_events VALUES('org',$1,3,'PUBLISHED')",[id(90)]);
await closing(18,id(1),8);await call('submit',command(18,111));
const decisions=(await db.query('SELECT count(*) n FROM eva_assisted_closing_events')).rows[0].n;
q=await call('list',{stage:'APPROVAL'},'manager','mgr');ok(q.total===0&&q.summary.approval===0);
q=await call('list',{stage:'REVISION'});ok(q.rows.some(r=>r.id===id(18)&&r.stage==='REVISION'&&r.reviewStage==='APPROVAL'));
ok((await call('status',{closingId:id(18)},'manager','mgr')).row.stage==='APPROVAL');
await closing(19,id(2),9,false);await db.query("UPDATE eva_assisted_closing_versions SET month='2026-02',report=jsonb_set(report,'{preparation,percent}','75')||jsonb_build_object('missing',jsonb_build_array('Invoice not received')) WHERE id=$1",[id(19)]);
q=await call('list',{stage:'DRAFT'});ok(q.total===1&&q.rows[0].id===id(19));ok(q.rows[0].pendingReasons[0]==='Invoice not received');ok((await call('list',{stage:'INPUT'})).total===0);
ok((await call('status',{closingId:id(19)})).row.stage==='INPUT');
await db.query("INSERT INTO documents VALUES('invoice','other','foreign',$1,'INVOICE_DISTRIBUTOR',true,'2026-02-01')",[id(2)]);ok((await call('list',{stage:'DRAFT'})).total===1);
await db.query("INSERT INTO documents VALUES('invoice2','org','customer',$1,'INVOICE_DISTRIBUTOR',false,'2026-02-01')",[id(2)]);ok((await call('list',{stage:'DRAFT'})).total===1);
await db.exec("UPDATE documents SET file_verified=true WHERE id='invoice2'");q=await call('list',{stage:'INPUT'});ok(q.total===1&&q.rows[0].id===id(19));ok((await call('list',{stage:'DRAFT'})).total===0);
ok((await db.query('SELECT count(*) n FROM eva_assisted_closing_events')).rows[0].n===decisions+1);
for(const role of ['anon','authenticated','service_role'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_document_review_display_rows(text)','EXECUTE') v",[role])).rows[0].v);
// Submitted revisions remain actionable even when an earlier version is published.
await db.exec(fs.readFileSync(__dirname+'/../src/database/migrations/20261383_eva_review_actionable_publication.sql','utf8'));
q=await call('list',{stage:'APPROVAL'},'manager','mgr');ok(q.total===1&&q.summary.approval===1&&q.rows[0].id===id(18));ok(q.rows[0].stage==='APPROVAL');
ok(!(await call('list',{stage:'REVISION'})).rows.some(r=>r.id===id(18)));
ok((await call('status',{closingId:id(18)},'manager','mgr')).row.stage==='APPROVAL');
ok(!(await call('list',{stage:'ALL'})).rows.some(r=>r.id===id(15)));
ok((await db.query('SELECT count(*) n FROM eva_assisted_closing_events')).rows[0].n===decisions+1);
for(const role of ['anon','authenticated','service_role'])ok(!(await db.query("SELECT has_function_privilege($1,'eva_document_review_display_rows(text)','EXECUTE') v",[role])).rows[0].v);
// A new unapproved copy of the exact currently published snapshot is historical.
await closing(30,id(1),20);await db.query("UPDATE eva_assisted_closing_versions SET month='2026-03' WHERE id=$1",[id(30)]);
await db.query("INSERT INTO eva_assisted_closing_events(organization_id,closing_id,sequence,state) VALUES('org',$1,2,'APPROVED')",[id(30)]);
await db.query("INSERT INTO eva_closing_publications(id,organization_id,closing_id,customer_id,source_hash) VALUES($1,'org',$2,'customer',$3)",[id(130),id(30),hash]);await db.query("INSERT INTO eva_closing_publication_events VALUES('org',$1,1,'PUBLISHED')",[id(130)]);
await db.query("INSERT INTO eva_assisted_closing_versions SELECT $1,organization_id,customer_id,consumer_unit_id,month,21,payload_hash,report FROM eva_assisted_closing_versions WHERE id=$2",[id(31),id(30)]);
await db.query("INSERT INTO eva_assisted_closing_events(organization_id,closing_id,sequence,state) VALUES('org',$1,1,'READY_FOR_REVIEW')",[id(31)]);
ok((await call('status',{closingId:id(31)})).row===null);ok(!(await call('list',{stage:'ALL'})).rows.some(r=>r.id===id(31)));
await db.query("UPDATE eva_assisted_closing_versions SET report=report||jsonb_build_object('changedSource',true) WHERE id=$1",[id(31)]);ok((await call('status',{closingId:id(31)})).row.id===id(31));
await db.query("UPDATE eva_assisted_closing_versions SET report=(SELECT report FROM eva_assisted_closing_versions WHERE id=$1) WHERE id=$2",[id(30),id(31)]);
await db.query("INSERT INTO eva_closing_publication_events VALUES('org',$1,2,'WITHDRAWN')",[id(130)]);ok((await call('status',{closingId:id(31)})).row.id===id(31));
await db.query("INSERT INTO eva_closing_publication_events VALUES('org',$1,3,'PUBLISHED')",[id(130)]);await db.query("INSERT INTO eva_assisted_closing_events(organization_id,closing_id,sequence,state) VALUES('org',$1,2,'APPROVED')",[id(31)]);ok((await call('status',{closingId:id(31)})).row.stage==='PUBLICATION');
// Read-only queue visibility keeps receipts and decisions available.
await db.exec(fs.readFileSync(__dirname+'/../src/database/migrations/20261403_eva_review_queue_pending_only.sql','utf8'));
await db.exec("UPDATE documents SET file_verified=false WHERE id='invoice2'");
ok((await call('list',{stage:'DRAFT'})).total===0);
ok(!(await call('list',{stage:'ALL'})).rows.some(r=>r.id===id(19)));
ok((await call('status',{closingId:id(19)})).row.stage==='INPUT');
await db.exec("UPDATE documents SET file_verified=true WHERE id='invoice2'");
ok((await call('list',{stage:'INPUT'})).rows.some(r=>r.id===id(19)));
q=await call('list',{stage:'APPROVAL'},'manager','mgr');ok(q.rows.some(r=>r.id===id(18)&&r.stage==='APPROVAL'));
await db.query("INSERT INTO eva_closing_publications(id,organization_id,closing_id,customer_id,source_hash) VALUES($1,'org',$2,'customer',$3)",[id(131),id(31),hash]);
await db.query("INSERT INTO eva_closing_publication_events VALUES('org',$1,1,'PUBLISHED')",[id(131)]);
await closing(32,id(1),22,false);await db.query("UPDATE eva_assisted_closing_versions SET month='2026-03',report=jsonb_set(report,'{approvalEligible}','false')||jsonb_build_object('missing',jsonb_build_array('New incomplete sources')) WHERE id=$1",[id(32)]);
ok(!(await call('list',{stage:'ALL'})).rows.some(r=>r.id===id(32)));
ok((await call('status',{closingId:id(32)})).row.stage==='REVISION');
console.log('Document review queue SQL:',checks,'checks passed');
}finally{await db.close()}})().catch(e=>{console.error(e);process.exitCode=1});

