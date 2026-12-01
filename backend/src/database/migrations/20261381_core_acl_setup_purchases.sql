BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE public.platform_core_acl_setup_purchases(
 core_subscription_id uuid NOT NULL REFERENCES public.platform_core_license_links(core_subscription_id),offer_id uuid NOT NULL,
 organization_id text NOT NULL REFERENCES public.organizations(id),quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100000),
 unit_cents bigint NOT NULL CHECK(unit_cents>0),amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 100000000),
 payment_id text NOT NULL UNIQUE CHECK(payment_id~'^pay_[A-Za-z0-9_]{1,100}$'),state text NOT NULL CHECK(state IN('paid','review')),
 revision integer NOT NULL CHECK(revision>0),body_hash text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(core_subscription_id,offer_id),CHECK(amount_cents=quantity::bigint*unit_cents)
);
CREATE TABLE public.platform_core_acl_setup_consumptions(
 organization_id text NOT NULL REFERENCES public.organizations(id),consumer_unit_id text NOT NULL REFERENCES public.consumer_units(id),
 admission_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,consumer_unit_id)
);
CREATE TABLE public.platform_core_acl_setup_events(
 core_subscription_id uuid NOT NULL,offer_id uuid NOT NULL,revision integer NOT NULL,organization_id text NOT NULL REFERENCES public.organizations(id),
 actor_id uuid NOT NULL,body_hash text NOT NULL,proof jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(core_subscription_id,offer_id,revision),
 FOREIGN KEY(core_subscription_id,offer_id)REFERENCES public.platform_core_acl_setup_purchases(core_subscription_id,offer_id)
);
ALTER TABLE public.platform_core_acl_setup_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_core_acl_setup_consumptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_core_acl_setup_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_core_acl_setup_purchases,public.platform_core_acl_setup_consumptions,public.platform_core_acl_setup_events FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.platform_core_acl_setup_sync(p_actor uuid,p_body jsonb)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE link public.platform_core_license_links;prior public.platform_core_acl_setup_purchases;h text;v_quantity integer;v_unit bigint;v_amount bigint;
BEGIN
 PERFORM public.platform_team_owner(p_actor);PERFORM public.assert_license_platform_actor(p_actor);
 IF p_body IS NULL OR jsonb_typeof(p_body)<>'object' OR NOT p_body ?& ARRAY['coreSubscriptionId','offerId','revision','quantity','unitCents','amountCents','paymentId','state','contractHash','signedPdfHash'] OR p_body-ARRAY['coreSubscriptionId','offerId','revision','quantity','unitCents','amountCents','paymentId','state','contractHash','signedPdfHash']<>'{}' OR octet_length(p_body::text)>4096 THEN RAISE EXCEPTION 'Invalid ACL setup command' USING ERRCODE='22023';END IF;
 v_quantity:=(p_body->>'quantity')::integer;v_unit:=(p_body->>'unitCents')::bigint;v_amount:=(p_body->>'amountCents')::bigint;
 IF v_quantity NOT BETWEEN 1 AND 100000 OR v_unit<=0 OR v_amount NOT BETWEEN 1 AND 100000000 OR v_amount<>v_quantity::bigint*v_unit OR p_body->>'state' NOT IN('paid','review') OR coalesce(p_body->>'paymentId','')!~'^pay_[A-Za-z0-9_]{1,100}$' THEN RAISE EXCEPTION 'Invalid setup evidence' USING ERRCODE='22023';END IF;
 SELECT * INTO STRICT link FROM public.platform_core_license_links WHERE core_subscription_id=(p_body->>'coreSubscriptionId')::uuid FOR UPDATE;
 IF link.source#>>'{contract,offerId}' IS DISTINCT FROM p_body->>'offerId' OR link.source#>>'{contract,contentHash}' IS DISTINCT FROM p_body->>'contractHash' OR link.source#>>'{contract,signedPdfHash}' IS DISTINCT FROM p_body->>'signedPdfHash' OR link.source#>>'{plan,modules,acl_admissions}' IS DISTINCT FROM 'true' OR link.revision<>(p_body->>'revision')::integer THEN RAISE EXCEPTION 'Setup contract or revision changed' USING ERRCODE='P3660';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('core-acl-setup:'||link.organization_id,0));
 h:=encode(sha256(convert_to(p_body::text,'UTF8')),'hex');
 SELECT * INTO prior FROM public.platform_core_acl_setup_purchases WHERE core_subscription_id=link.core_subscription_id AND offer_id=(p_body->>'offerId')::uuid FOR UPDATE;
 IF FOUND THEN
  IF prior.quantity<>v_quantity OR prior.unit_cents<>v_unit OR prior.amount_cents<>v_amount OR prior.payment_id<>p_body->>'paymentId' OR prior.revision>(p_body->>'revision')::integer OR prior.revision=(p_body->>'revision')::integer AND prior.body_hash<>h THEN RAISE EXCEPTION 'Setup source changed' USING ERRCODE='P3660';END IF;
  UPDATE public.platform_core_acl_setup_purchases SET revision=(p_body->>'revision')::integer,state=p_body->>'state',body_hash=h,updated_at=now()WHERE core_subscription_id=link.core_subscription_id AND offer_id=(p_body->>'offerId')::uuid;
 ELSE
  IF p_body->>'state'<>'paid' THEN RAISE EXCEPTION 'Confirmed setup required' USING ERRCODE='22023';END IF;
  INSERT INTO public.platform_core_acl_setup_purchases(core_subscription_id,offer_id,organization_id,quantity,unit_cents,amount_cents,payment_id,state,revision,body_hash)VALUES(link.core_subscription_id,(p_body->>'offerId')::uuid,link.organization_id,v_quantity,v_unit,v_amount,p_body->>'paymentId','paid',(p_body->>'revision')::integer,h);
 END IF;
 INSERT INTO public.platform_core_acl_setup_events(core_subscription_id,offer_id,revision,organization_id,actor_id,body_hash,proof)VALUES(link.core_subscription_id,(p_body->>'offerId')::uuid,(p_body->>'revision')::integer,link.organization_id,p_actor,h,p_body)ON CONFLICT(core_subscription_id,offer_id,revision)DO NOTHING;
 RETURN jsonb_build_object('coreSubscriptionId',link.core_subscription_id,'offerId',p_body->>'offerId','organizationId',link.organization_id,'quantity',v_quantity,'state',p_body->>'state','revision',(p_body->>'revision')::integer);
END$$;
REVOKE ALL ON FUNCTION public.platform_core_acl_setup_sync(uuid,jsonb)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.platform_core_acl_setup_sync(uuid,jsonb)TO service_role;
CREATE FUNCTION public.enforce_core_acl_setup_capacity()RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cap bigint;used bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.platform_core_acl_setup_purchases WHERE organization_id=NEW.organization_id)THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN IF(NEW.organization_id,NEW.consumer_unit_id)IS DISTINCT FROM(OLD.organization_id,OLD.consumer_unit_id)THEN RAISE EXCEPTION 'A unidade da adesão contratada não pode ser transferida.' USING ERRCODE='23514';END IF;RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('core-acl-setup:'||NEW.organization_id,0));
 SELECT coalesce(sum(quantity)FILTER(WHERE state='paid'),0)INTO cap FROM public.platform_core_acl_setup_purchases WHERE organization_id=NEW.organization_id;
 IF EXISTS(SELECT 1 FROM public.platform_core_acl_setup_consumptions WHERE organization_id=NEW.organization_id AND consumer_unit_id=NEW.consumer_unit_id)THEN RETURN NEW;END IF;
 SELECT count(*)INTO used FROM public.platform_core_acl_setup_consumptions WHERE organization_id=NEW.organization_id;
 IF used>=cap THEN RAISE EXCEPTION 'Quantidade de adesões ACL contratadas atingida. Contrate adesões adicionais.' USING ERRCODE='23514';END IF;
 INSERT INTO public.platform_core_acl_setup_consumptions(organization_id,consumer_unit_id,admission_id)VALUES(NEW.organization_id,NEW.consumer_unit_id,NEW.id);
 RETURN NEW;
END$$;
REVOKE ALL ON FUNCTION public.enforce_core_acl_setup_capacity()FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER core_acl_setup_capacity BEFORE INSERT OR UPDATE OF organization_id,consumer_unit_id ON public.acl_admissions FOR EACH ROW EXECUTE FUNCTION public.enforce_core_acl_setup_capacity();
COMMIT;
