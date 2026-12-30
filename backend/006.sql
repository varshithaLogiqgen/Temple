BEGIN;
CREATE TABLE public.bookings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 temple_id uuid NOT NULL REFERENCES public.temples ON DELETE RESTRICT,
 request_id uuid NOT NULL,
 original jsonb NOT NULL,
 details jsonb NOT NULL,
 priest uuid,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK (ends_at>starts_at),
 price_paise integer NOT NULL CHECK (price_paise>=0),
 status text NOT NULL CHECK (status IN ('requested','payment_pending','confirmed','cancelled','rejected','completed')),
 expires_at timestamptz,
 revision integer NOT NULL DEFAULT 1,
 history jsonb NOT NULL DEFAULT '[]',
 UNIQUE(temple_id,request_id),
 CHECK ((status IN ('requested','payment_pending'))=(expires_at IS NOT NULL))
);
CREATE INDEX bookings_schedule ON public.bookings(temple_id,(details->>'code'),starts_at);
CREATE INDEX bookings_priest ON public.bookings(priest,starts_at) WHERE priest IS NOT NULL;
CREATE INDEX bookings_list ON public.bookings(temple_id,id);
REVOKE ALL ON public.bookings FROM PUBLIC,temple_api;

-- Expiry is derived at read time. No job or running API is required to free a slot.
CREATE FUNCTION public.booking_view(b public.bookings) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',b.id,'details',b.details,'revision',b.revision,
   'pricePaise',b.price_paise,'currency','INR','expiresAt',b.expires_at,
   'status',CASE WHEN b.expires_at<=statement_timestamp() THEN 'expired' ELSE b.status END,
   'history',CASE WHEN b.expires_at<=statement_timestamp() THEN
     b.history || jsonb_build_array(jsonb_build_object('action','expired','at',b.expires_at))
     ELSE b.history END)
$$;
REVOKE ALL ON FUNCTION public.booking_view(public.bookings) FROM PUBLIC;

-- Only the booking command can call this function. Lock each resource before
-- checking capacity so competing writers see previously committed reservations.
CREATE FUNCTION public.booking_quote(site uuid, d jsonb, skip_id uuid, locking boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  item text := d->>'code';
  local_day date := (d->>'date')::date;
  weekday integer := extract(isodow FROM local_day);
  start_time time := (d->>'start')::time;
  start_at timestamptz := (local_day+start_time) AT TIME ZONE 'Asia/Kolkata';
  midnight timestamptz := local_day::timestamp AT TIME ZONE 'Asia/Kolkata';
  duration interval;
  travel constant interval := interval '30 minutes';
  profile jsonb;
  calendar jsonb;
  service jsonb;
  provider uuid;
  price integer;
  remaining integer;
  unavailable constant jsonb := '{"error":409}';
BEGIN
  IF d->>'kind'='pooja' THEN
    IF locking THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(site::text||':'||item||':'||local_day::text,0));
    END IF;
    SELECT p.details,t.profile INTO profile,calendar
      FROM public.poojas p JOIN public.temples t ON t.id=p.temple_id
      WHERE t.id=site AND p.code=item AND p.active AND t.published FOR SHARE OF p,t;
    IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
    duration:=make_interval(mins=>(profile->>'durationMinutes')::int);
    IF d->>'payment'<>'online' OR
       NOT (profile->'schedule' @> jsonb_build_array(jsonb_build_object('day',weekday,'start',d->>'start')))
       OR EXISTS (SELECT FROM jsonb_array_elements(calendar->'holidays') h WHERE h->>'date'=d->>'date')
       OR NOT EXISTS (SELECT FROM jsonb_array_elements(calendar->'hours') h
         WHERE (h->>'day')::int=weekday AND (h->>'open')::time<=start_time
           AND local_day+(h->>'close')::time>=local_day+start_time+duration)
       THEN RETURN unavailable; END IF;
    SELECT coalesce((SELECT (f->>'pricePaise')::int FROM jsonb_array_elements(profile->'festivals') f
      WHERE f->>'date'=d->>'date'),(profile->>'pricePaise')::int) INTO price;
    SELECT (profile->>'dailyLimit')::int-count(*) INTO remaining FROM public.bookings b
      WHERE b.temple_id=site AND b.details->>'code'=item AND b.priest IS NULL
        AND b.starts_at>=midnight AND b.starts_at<midnight+interval '24 hours'
        AND b.id IS DISTINCT FROM skip_id AND b.status NOT IN ('cancelled','rejected')
        AND (b.expires_at IS NULL OR b.expires_at>clock_timestamp());
    IF remaining<=0 THEN RETURN unavailable; END IF;
  ELSIF d->>'kind'='poojari' THEN
    SELECT p.profile,p.calendar,p.account_id INTO profile,calendar,provider
      FROM public.poojaris p JOIN public.memberships m USING(temple_id,account_id)
      JOIN public.accounts a ON a.id=p.account_id
      WHERE p.temple_id=site AND p.code=item AND p.active AND m.role='POOJARI' AND a.enabled
      FOR SHARE OF p,m,a;
    IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
    IF locking THEN PERFORM pg_advisory_xact_lock(hashtextextended(provider::text,1)); END IF;
    SELECT s INTO service FROM jsonb_array_elements(profile->'services') s WHERE s->>'code'=d->>'service';
    IF service IS NULL OR NOT (profile->'areas' ? (d->>'area')) OR
       NOT (profile->'payments' ? (d->>'payment')) THEN RETURN unavailable; END IF;
    price:=(service->>'pricePaise')::int;
    duration:=make_interval(mins=>(service->>'durationMinutes')::int);
    IF EXISTS (SELECT FROM jsonb_array_elements(calendar->'leave') l
          WHERE local_day BETWEEN (l->>'from')::date AND (l->>'to')::date)
       OR NOT EXISTS (SELECT FROM jsonb_array_elements(calendar->'hours') h
          WHERE (h->>'day')::int=weekday AND (h->>'start')::time<=start_time
            AND local_day+(h->>'end')::time>=local_day+start_time+duration)
       OR EXISTS (SELECT FROM public.bookings b WHERE b.priest=provider AND b.id IS DISTINCT FROM skip_id
          AND b.status NOT IN ('cancelled','rejected') AND (b.expires_at IS NULL OR b.expires_at>clock_timestamp())
          AND b.starts_at<start_at+duration+travel AND b.ends_at+travel>start_at)
       THEN RETURN unavailable; END IF;
    remaining:=1;
  ELSE RETURN unavailable;
  END IF;
  IF start_at<=clock_timestamp() THEN RETURN unavailable; END IF;
  RETURN jsonb_build_object('pricePaise',price,'currency','INR','startsAt',start_at,
    'endsAt',start_at+duration,'provider',provider,'remaining',remaining);
END $$;
REVOKE ALL ON FUNCTION public.booking_quote(uuid,jsonb,uuid,boolean) FROM PUBLIC;

CREATE FUNCTION public.booking_command(session_key text, site_slug text, action text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  site uuid;
  actor uuid;
  manager boolean;
  b public.bookings;
  d jsonb;
  q jsonb;
  event jsonb;
  page jsonb;
  instant timestamptz;
BEGIN
  SELECT id INTO site FROM public.temples WHERE slug=site_slug AND published FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
  IF action='availability' THEN
    RETURN public.booking_quote(site,payload,NULL,false)-'provider';
  END IF;
  SELECT a.id,(a.super_admin OR m.role IN ('TEMPLE_ADMIN','STAFF')) INTO actor,manager
    FROM public.sessions s JOIN public.accounts a ON a.id=s.account_id
    LEFT JOIN public.memberships m ON m.account_id=a.id AND m.temple_id=site
    WHERE s.digest=session_key AND s.expires_at>clock_timestamp() AND a.enabled
      AND (a.super_admin OR m.role IN ('TEMPLE_ADMIN','STAFF','POOJARI'));
  IF NOT FOUND THEN RETURN '{"error":403}'; END IF;
  IF action='list' THEN
    SELECT coalesce(jsonb_agg(public.booking_view(x) - 'history' ORDER BY x.id),'[]') INTO page
      FROM (SELECT * FROM public.bookings r WHERE r.temple_id=site AND (manager OR r.priest=actor)
        AND (payload->>'after' IS NULL OR r.id>(payload->>'after')::uuid)
        AND (payload->>'date' IS NULL OR r.details->>'date'=payload->>'date')
        ORDER BY r.id LIMIT 26) x;
    IF jsonb_array_length(page)>25 THEN
      RETURN jsonb_build_object('items',page-25,'next',page->24->>'id');
    END IF;
    RETURN jsonb_build_object('items',page,'next',NULL);
  END IF;
  IF action='create' THEN
    IF NOT manager THEN RETURN '{"error":403}'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(site::text||(payload->>'requestId')::uuid::text,2));
    SELECT * INTO b FROM public.bookings WHERE temple_id=site AND request_id=(payload->>'requestId')::uuid;
    IF FOUND THEN
      IF b.original<>payload->'details' THEN RETURN '{"error":409}'; END IF;
      RETURN public.booking_view(b);
    END IF;
    b.id:=gen_random_uuid();
    b.request_id:=(payload->>'requestId')::uuid;
    b.original:=payload->'details';
    b.details:=b.original;
    b.revision:=1;
    b.history:='[]';
  ELSE
    SELECT * INTO b FROM public.bookings WHERE temple_id=site AND id=(payload->>'id')::uuid
      AND (manager OR priest=actor) FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
    IF action='read' THEN RETURN public.booking_view(b); END IF;
    IF action IN ('accept','reject') THEN
      IF actor IS DISTINCT FROM b.priest THEN RETURN '{"error":403}'; END IF;
      IF b.status<>'requested' THEN RETURN '{"error":409}'; END IF;
    ELSIF NOT manager THEN RETURN '{"error":403}';
    END IF;
    IF b.revision IS DISTINCT FROM (payload->>'revision')::int
      OR b.status IN ('cancelled','rejected','completed') OR b.expires_at<=clock_timestamp()
      OR (action<>'complete' AND b.starts_at<=clock_timestamp())
      THEN RETURN '{"error":409}'; END IF;
    b.revision:=b.revision+1;
  END IF;
  IF action IN ('create','reschedule','accept') THEN
    d:=b.details;
    IF action='reschedule' THEN
      IF d->>'date'=payload->>'date' AND d->>'start'=payload->>'start' THEN RETURN '{"error":409}'; END IF;
      d:=d||jsonb_build_object('date',payload->>'date','start',payload->>'start');
    END IF;
    q:=public.booking_quote(site,d,b.id,true);
    IF q ? 'error' THEN RETURN q; END IF;
    IF action<>'create' AND b.priest IS DISTINCT FROM (q->>'provider')::uuid THEN RETURN '{"error":409}'; END IF;
    IF action='accept' AND (b.price_paise<>(q->>'pricePaise')::int OR b.ends_at<>(q->>'endsAt')::timestamptz)
      THEN RETURN '{"error":409}'; END IF;
    b.details:=d;
    b.priest:=(q->>'provider')::uuid;
    b.price_paise:=(q->>'pricePaise')::int;
    b.starts_at:=(q->>'startsAt')::timestamptz;
    b.ends_at:=(q->>'endsAt')::timestamptz;
    instant:=clock_timestamp();
    IF b.priest IS NOT NULL AND action<>'accept' THEN
      b.status:='requested';
      b.expires_at:=least(instant+interval '24 hours',b.starts_at);
    ELSIF d->>'payment'='online' AND b.price_paise>0 THEN
      b.status:='payment_pending';
      b.expires_at:=least(instant+interval '15 minutes',b.starts_at);
    ELSE
      b.status:='confirmed';
      b.expires_at:=NULL;
    END IF;
  ELSIF action IN ('cancel','reject') THEN
    b.status:=CASE action WHEN 'cancel' THEN 'cancelled' ELSE 'rejected' END;
    b.expires_at:=NULL;
  ELSIF action='complete' AND b.status='confirmed' AND b.ends_at<=clock_timestamp() THEN
    b.status:='completed';
  ELSE RETURN '{"error":409}';
  END IF;
  event:=jsonb_build_object('at',clock_timestamp(),'action',action,'actor',actor,'status',b.status,
    'startsAt',b.starts_at,'endsAt',b.ends_at,'pricePaise',b.price_paise);
  b.history:=b.history||jsonb_build_array(event);
  IF action='create' THEN
    b.temple_id:=site;
    INSERT INTO public.bookings SELECT b.*;
  ELSE
    UPDATE public.bookings SET details=b.details,price_paise=b.price_paise,starts_at=b.starts_at,
      ends_at=b.ends_at,status=b.status,expires_at=b.expires_at,revision=b.revision,history=b.history
      WHERE id=b.id;
  END IF;
  RETURN public.booking_view(b);
END $$;
REVOKE ALL ON FUNCTION public.booking_command(text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.booking_command(text,text,text,jsonb) TO temple_api;
COMMIT;
