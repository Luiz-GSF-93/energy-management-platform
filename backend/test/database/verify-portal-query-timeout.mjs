import assert from 'node:assert/strict';
import {aclFixture} from './acl-test-fixture.mjs';
const {db,migrate}=await aclFixture();let checks=0;
const check=v=>{assert.ok(v);checks++;};
try{
 await db.exec(`CREATE SCHEMA portal_scope;CREATE TABLE portal_scope.routines(original_oid oid);
 CREATE FUNCTION public.portal_scoped_rpc(text,text,text,text,text,text,jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN IF $1<>'o1' OR $4<>'c1' OR $5<>'current' THEN RAISE EXCEPTION 'Scope denied' USING ERRCODE='42501';END IF;RETURN jsonb_build_object('customerId',$4);END$$;
 REVOKE ALL ON FUNCTION public.portal_scoped_rpc(text,text,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
 GRANT EXECUTE ON FUNCTION public.portal_scoped_rpc(text,text,text,text,text,text,jsonb) TO service_role;`);
 const snapshot=async()=>(await db.query(`SELECT prosrc,proacl::text,prosecdef,proconfig FROM pg_proc WHERE oid='public.portal_scoped_rpc(text,text,text,text,text,text,jsonb)'::regprocedure`)).rows[0];
 const before=await snapshot();await migrate('20261373_portal_bounded_query_timeout.sql');const after=await snapshot();
 check(before.prosrc===after.prosrc);check(before.proacl===after.proacl);check(before.prosecdef===after.prosecdef);check(after.proconfig.includes('search_path=pg_catalog'));check(after.proconfig.includes('statement_timeout=25s'));
 await migrate('20261373_portal_bounded_query_timeout.sql');check(JSON.stringify(after)===JSON.stringify(await snapshot()));
 for(const role of ['anon','authenticated']){check(!(await db.query(`SELECT has_function_privilege($1,'public.portal_scoped_rpc(text,text,text,text,text,text,jsonb)','EXECUTE') AS v`,[role])).rows[0].v);}
 check((await db.query(`SELECT has_function_privilege('service_role','public.portal_scoped_rpc(text,text,text,text,text,text,jsonb)','EXECUTE') AS v`)).rows[0].v);
 const run=(org,customer,revision)=>db.query(`SELECT public.portal_scoped_rpc($1,'actor','client',$2,$3,'read','{}') AS v`,[org,customer,revision]);
 check((await run('o1','c1','current')).rows[0].v.customerId==='c1');
 for(const args of [['o2','c1','current'],['o1','c2','current'],['o1','c1','stale']]){await assert.rejects(()=>run(...args),e=>e.code==='42501');checks++;}
 console.log('Portal bounded query timeout: '+checks+' checks passed');
}finally{await db.close();}
