BEGIN;
CREATE TABLE public.payment_events (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES public.bookings ON DELETE RESTRICT,
  actor uuid NOT NULL,
  revision integer NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('mock_paid','mock_failed','offline_paid','refunded')),
  amount_paise integer NOT NULL CHECK (amount_paise>0),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX payment_history ON public.payment_events(booking_id,recorded_at);
CREATE UNIQUE INDEX one_capture ON public.payment_events(booking_id)
  WHERE outcome IN ('mock_paid','offline_paid');
CREATE UNIQUE INDEX one_refund ON public.payment_events(booking_id) WHERE outcome='refunded';
REVOKE ALL ON public.payment_events FROM PUBLIC,temple_api;

-- A paid reservation must be refunded before its slot can be released.
CREATE FUNCTION public.protect_payment() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT FROM public.payment_events WHERE booking_id=OLD.id AND outcome IN ('mock_paid','offline_paid'))
    AND NOT EXISTS (SELECT FROM public.payment_events WHERE booking_id=OLD.id AND outcome='refunded')
    AND (NEW.status NOT IN ('confirmed','completed') OR NEW.details<>OLD.details OR NEW.price_paise<>OLD.price_paise)
    THEN RAISE EXCEPTION 'Paid booking requires refund' USING ERRCODE='P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_payment BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.protect_payment();

CREATE FUNCTION public.payment_command(session_key text,site_slug text,ref uuid,op text,
  event_id uuid,expected integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  site uuid;
  who uuid;
  b public.bookings;
  e public.payment_events;
  paid text;
  events jsonb;
BEGIN
  SELECT t.id,a.id INTO site,who FROM public.temples t
    JOIN public.sessions s ON s.digest=session_key AND s.expires_at>clock_timestamp()
    JOIN public.accounts a ON a.id=s.account_id AND a.enabled
    LEFT JOIN public.memberships m ON m.account_id=a.id AND m.temple_id=t.id
    WHERE t.slug=site_slug AND t.published AND (a.super_admin OR m.role IN ('TEMPLE_ADMIN','ACCOUNTANT'));
  IF NOT FOUND THEN RETURN '{"error":403}'; END IF;
  SELECT * INTO b FROM public.bookings WHERE id=ref AND temple_id=site FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
  IF op='history' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(p) - 'actor' ORDER BY p.recorded_at),'[]') INTO events
      FROM public.payment_events p WHERE booking_id=ref;
    RETURN jsonb_build_object('bookingId',ref,'currency','INR','events',events);
  END IF;
  IF op NOT IN ('mock_paid','mock_failed','offline_paid','refunded') OR event_id IS NULL
    THEN RETURN '{"error":400}'; END IF;
  SELECT * INTO e FROM public.payment_events WHERE id=event_id;
  IF FOUND THEN
    IF e.booking_id<>ref OR e.outcome<>op OR e.revision IS DISTINCT FROM expected
      THEN RETURN '{"error":409}'; END IF;
    RETURN (to_jsonb(e)-'actor')||'{"currency":"INR"}'::jsonb;
  END IF;
  IF expected IS DISTINCT FROM b.revision OR b.price_paise<=0 THEN RETURN '{"error":409}'; END IF;
  SELECT outcome INTO paid FROM public.payment_events WHERE booking_id=ref AND outcome IN ('mock_paid','offline_paid');
  IF op='refunded' THEN
    IF paid IS NULL OR b.status<>'confirmed' OR b.starts_at<=clock_timestamp()
      THEN RETURN '{"error":409}'; END IF;
  ELSIF paid IS NOT NULL THEN RETURN '{"error":409}';
  ELSIF op='offline_paid' THEN
    IF b.details->>'payment'<>'offline' OR b.status NOT IN ('confirmed','completed')
      THEN RETURN '{"error":409}'; END IF;
  ELSIF b.status<>'payment_pending' OR b.details->>'payment'<>'online' OR b.expires_at<=clock_timestamp()
    THEN RETURN '{"error":409}';
  END IF;
  INSERT INTO public.payment_events(id,booking_id,actor,revision,outcome,amount_paise)
    VALUES(event_id,ref,who,expected,op,b.price_paise) ON CONFLICT DO NOTHING RETURNING * INTO e;
  IF NOT FOUND THEN RETURN '{"error":409}'; END IF;
  UPDATE public.bookings SET
    status=CASE op WHEN 'mock_paid' THEN 'confirmed' WHEN 'refunded' THEN 'cancelled' ELSE status END,
    expires_at=CASE WHEN op='mock_failed' THEN expires_at ELSE NULL END,
    revision=revision+1,
    history=history||jsonb_build_array(jsonb_build_object('action',op,'at',e.recorded_at,'eventId',event_id,'actor',who))
    WHERE id=ref;
  RETURN (to_jsonb(e)-'actor')||'{"currency":"INR"}'::jsonb;
END $$;
REVOKE ALL ON FUNCTION public.payment_command(text,text,uuid,text,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.payment_command(text,text,uuid,text,uuid,integer) TO temple_api;
COMMIT;
