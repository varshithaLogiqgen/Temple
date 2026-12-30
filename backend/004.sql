BEGIN;
CREATE TABLE public.poojas (
  temple_id uuid NOT NULL REFERENCES public.temples ON DELETE CASCADE,
  code varchar(64) NOT NULL CHECK (code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  active boolean NOT NULL DEFAULT false,
  details jsonb NOT NULL CHECK (jsonb_typeof(details)='object'),
  PRIMARY KEY (temple_id,code)
);
CREATE INDEX active_poojas ON public.poojas(temple_id,active,code);
ALTER TABLE public.poojas ENABLE ROW LEVEL SECURITY;
CREATE POLICY published_temple ON public.poojas FOR SELECT TO temple_api
  USING (EXISTS (SELECT FROM public.temples t WHERE t.id=temple_id AND t.published));
GRANT SELECT ON public.poojas TO temple_api;

-- Revision zero is create-only. Existing codes can be retired and reactivated.
CREATE FUNCTION public.save_pooja(session_key text, site_slug text, item text,
  expected integer, visible boolean, payload jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE site uuid;
BEGIN
  SELECT t.id INTO site FROM public.temples t
    JOIN public.sessions s ON s.digest=session_key AND s.expires_at>now()
    JOIN public.accounts a ON a.id=s.account_id AND a.enabled
    WHERE t.slug=site_slug AND t.published AND (a.super_admin OR EXISTS (
      SELECT FROM public.memberships m WHERE m.temple_id=t.id
        AND m.account_id=a.id AND m.role='TEMPLE_ADMIN'))
    FOR SHARE OF t;
  IF NOT FOUND THEN RETURN 403; END IF;
  IF expected=0 THEN
    INSERT INTO public.poojas(temple_id,code,active,details)
      VALUES(site,item,visible,payload) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN 409; END IF;
    RETURN 201;
  END IF;
  UPDATE public.poojas SET active=visible,details=payload,revision=revision+1
    WHERE temple_id=site AND code=item AND revision=expected;
  IF FOUND THEN RETURN 200; END IF;
  IF EXISTS (SELECT FROM public.poojas WHERE temple_id=site AND code=item)
    THEN RETURN 409; END IF;
  RETURN 404;
END $$;
REVOKE ALL ON FUNCTION public.save_pooja(text,text,text,integer,boolean,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_pooja(text,text,text,integer,boolean,jsonb) TO temple_api;
COMMIT;
