BEGIN;
SET LOCAL lock_timeout='5s';SET LOCAL statement_timeout='60s';
-- pg_proc row-version witness avoids hashing every registered function body on
-- every read. Any changed/deleted row falls back to the original full signature
-- check. xmin AND ctid also distinguish multiple DDL updates in one transaction.
DO $$BEGIN IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RAISE EXCEPTION 'Review portal source revisions' USING ERRCODE='55000';END IF;END$$;
ALTER TABLE portal_scope.routines ADD COLUMN source_stamp text;
CREATE FUNCTION portal_scope.seal_source_witness() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN
 IF NEW.source_hash IS DISTINCT FROM portal_scope.function_signature(NEW.original_oid) THEN RAISE EXCEPTION 'Unreviewed portal source signature' USING ERRCODE='55000';END IF;
 SELECT p.xmin::text||':'||p.ctid::text INTO STRICT NEW.source_stamp FROM pg_proc p WHERE p.oid=NEW.original_oid;RETURN NEW;
END$$;
REVOKE ALL ON FUNCTION portal_scope.seal_source_witness() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER portal_source_witness BEFORE INSERT OR UPDATE OF original_oid,source_hash ON portal_scope.routines FOR EACH ROW EXECUTE FUNCTION portal_scope.seal_source_witness();
UPDATE portal_scope.routines SET source_hash=source_hash;
ALTER TABLE portal_scope.routines ALTER COLUMN source_stamp SET NOT NULL;
CREATE FUNCTION portal_scope.runtime_valid() RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM portal_scope.routines r LEFT JOIN pg_proc p ON p.oid=r.original_oid WHERE r.source_stamp IS DISTINCT FROM p.xmin::text||':'||p.ctid::text) THEN RETURN true;END IF;
 IF EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid)) THEN RETURN false;END IF;
 UPDATE portal_scope.routines r SET source_stamp=p.xmin::text||':'||p.ctid::text FROM pg_proc p WHERE p.oid=r.original_oid AND r.source_stamp IS DISTINCT FROM p.xmin::text||':'||p.ctid::text AND r.source_hash=portal_scope.function_signature(r.original_oid);
 RETURN NOT EXISTS(SELECT 1 FROM portal_scope.routines r LEFT JOIN pg_proc p ON p.oid=r.original_oid WHERE r.source_stamp IS DISTINCT FROM p.xmin::text||':'||p.ctid::text);
END$$;
REVOKE ALL ON FUNCTION portal_scope.runtime_valid() FROM PUBLIC,anon,authenticated,service_role;
DO $witness$DECLARE name text;target oid;d text;old text;BEGIN
 FOREACH name IN ARRAY ARRAY['portal_scoped_rpc','portal_prepared_identity'] LOOP
  SELECT p.oid INTO STRICT target FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=name;
  d:=pg_get_functiondef(target);old:=CASE name WHEN 'portal_scoped_rpc' THEN 'EXISTS(SELECT 1 FROM portal_scope.routines r WHERE r.source_hash IS DISTINCT FROM portal_scope.function_signature(r.original_oid))' ELSE 'EXISTS(SELECT 1 FROM portal_scope.routines WHERE source_hash IS DISTINCT FROM portal_scope.function_signature(original_oid))' END;
  IF strpos(d,old)=0 THEN RAISE EXCEPTION 'Portal source guard changed: %',name;END IF;
  EXECUTE replace(d,old,'NOT portal_scope.runtime_valid()');
  UPDATE portal_scope.routines SET source_hash=portal_scope.function_signature(original_oid) WHERE original_oid=target;
 END LOOP;
END $witness$;
COMMIT;
