BEGIN;
ALTER TABLE temples ADD COLUMN profile jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE memberships ADD COLUMN previous_role "StaffRole";

-- Keep direct table writes unavailable to the API role.
CREATE FUNCTION public.manage_temple(session_key text, action text, target text, data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  actor uuid;
  root boolean;
  site uuid;
  recipient uuid;
  old_role public."StaffRole";
BEGIN
  SELECT a.id,a.super_admin INTO actor,root
  FROM public.sessions s JOIN public.accounts a ON a.id=s.account_id
  WHERE s.digest=session_key AND s.expires_at>now() AND a.enabled;
  IF NOT FOUND THEN RETURN 401; END IF;
  IF action='create' AND root THEN
    INSERT INTO public.temples(slug,name,published) VALUES(target,data->>'name',true)
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN 409; END IF;
    RETURN 201;
  END IF;

  SELECT id INTO site FROM public.temples WHERE slug=target AND published FOR UPDATE;
  IF NOT FOUND THEN RETURN 404; END IF;
  IF action='profile' THEN
    IF NOT root AND NOT EXISTS (SELECT FROM public.memberships
      WHERE temple_id=site AND account_id=actor AND role='TEMPLE_ADMIN')
      THEN RETURN 403; END IF;
    UPDATE public.temples SET name=data->'profile'->'en'->>'name',
      profile=data->'profile',revision=revision+1
      WHERE id=site AND revision=(data->>'revision')::int;
    IF NOT FOUND THEN RETURN 409; END IF;
    RETURN 200;
  END IF;

  IF NOT root OR action NOT IN ('grant','revoke') THEN RETURN 403; END IF;
  SELECT id INTO recipient FROM public.accounts
    WHERE email=data->>'email' AND NOT super_admin AND (enabled OR action='revoke');
  IF NOT FOUND THEN RETURN 404; END IF;
  IF action='grant' THEN
    INSERT INTO public.memberships(temple_id,account_id,role) VALUES(site,recipient,'TEMPLE_ADMIN')
    ON CONFLICT (temple_id,account_id) DO UPDATE SET
      previous_role=memberships.role,role='TEMPLE_ADMIN'
      WHERE memberships.role <> 'TEMPLE_ADMIN';
  ELSE
    SELECT previous_role INTO old_role FROM public.memberships
      WHERE temple_id=site AND account_id=recipient AND role='TEMPLE_ADMIN';
    IF NOT FOUND THEN RETURN 404; END IF;
    IF old_role IS NULL THEN
      DELETE FROM public.memberships WHERE temple_id=site AND account_id=recipient;
    ELSE
      UPDATE public.memberships SET role=old_role,previous_role=NULL
        WHERE temple_id=site AND account_id=recipient;
    END IF;
  END IF;
  RETURN 200;
END $$;
REVOKE ALL ON FUNCTION public.manage_temple(text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.manage_temple(text,text,text,jsonb) TO temple_api;
COMMIT;
