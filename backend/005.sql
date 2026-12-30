BEGIN;
CREATE TABLE public.poojaris (
  temple_id uuid NOT NULL,
  account_id uuid NOT NULL,
  code varchar(64) NOT NULL CHECK (code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  active boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  profile jsonb NOT NULL CHECK (jsonb_typeof(profile)='object'),
  calendar jsonb NOT NULL CHECK (jsonb_typeof(calendar)='object'),
  PRIMARY KEY (temple_id,code),
  UNIQUE (temple_id,account_id),
  FOREIGN KEY (temple_id,account_id) REFERENCES public.memberships ON DELETE CASCADE
);
CREATE INDEX active_poojaris ON public.poojaris(temple_id,active,code);
ALTER TABLE public.poojaris ENABLE ROW LEVEL SECURITY;
CREATE POLICY published_directory ON public.poojaris FOR SELECT TO temple_api
  USING (EXISTS (SELECT FROM public.temples t WHERE t.id=temple_id AND t.published));
GRANT SELECT ON public.poojaris TO temple_api;

CREATE FUNCTION public.save_poojari(session_key text,site_slug text,item text,
  operation text,payload jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  site uuid;
  actor uuid;
  admin boolean;
  recipient uuid;
  current_revision integer;
BEGIN
  SELECT t.id,a.id,(a.super_admin OR m.role='TEMPLE_ADMIN')
    INTO site,actor,admin
    FROM public.temples t
    JOIN public.sessions s ON s.digest=session_key AND s.expires_at>now()
    JOIN public.accounts a ON a.id=s.account_id AND a.enabled
    LEFT JOIN public.memberships m ON m.temple_id=t.id AND m.account_id=a.id
    WHERE t.slug=site_slug AND t.published AND (a.super_admin OR m.role IN ('TEMPLE_ADMIN','POOJARI'))
    FOR SHARE OF t;
  IF NOT FOUND THEN RETURN 403; END IF;
  IF operation='create' AND admin THEN
    INSERT INTO public.poojaris(temple_id,account_id,code,active,profile,calendar)
      SELECT site,a.id,item,(payload->>'active')::boolean,payload->'profile',payload->'calendar'
      FROM public.accounts a JOIN public.memberships m ON m.account_id=a.id
      WHERE m.temple_id=site AND m.role='POOJARI' AND a.enabled AND a.email=payload->>'email'
      ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN 409; END IF;
    RETURN 201;
  END IF;
  SELECT account_id,revision INTO recipient,current_revision FROM public.poojaris
    WHERE temple_id=site AND code=item FOR UPDATE;
  IF NOT FOUND THEN RETURN 404; END IF;
  IF NOT admin AND (recipient<>actor OR operation<>'calendar') THEN RETURN 403; END IF;
  IF current_revision IS DISTINCT FROM (payload->>'revision')::int THEN RETURN 409; END IF;
  IF operation='calendar' THEN
    UPDATE public.poojaris SET calendar=payload->'calendar',revision=revision+1
      WHERE temple_id=site AND code=item;
  ELSIF operation='profile' AND admin THEN
    UPDATE public.poojaris SET profile=payload->'profile',active=(payload->>'active')::boolean,
      revision=revision+1 WHERE temple_id=site AND code=item;
  ELSE RETURN 403;
  END IF;
  RETURN 200;
END $$;
REVOKE ALL ON FUNCTION public.save_poojari(text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_poojari(text,text,text,text,jsonb) TO temple_api;
COMMIT;
