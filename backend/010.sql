BEGIN;

-- WhatsApp profile edits are scoped to the linked, enabled temple administrator.
CREATE FUNCTION public.whatsapp_update_profile(
  sender_chat text, site_slug text, expected_revision integer, next_profile jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE site uuid;
BEGIN
  IF expected_revision < 1 OR jsonb_typeof(next_profile) <> 'object' OR
     jsonb_typeof(next_profile->'en') <> 'object' OR
     length(trim(coalesce(next_profile->'en'->>'name',''))) NOT BETWEEN 1 AND 150
    THEN RETURN 400; END IF;
  IF next_profile ? 'languages' AND (
       jsonb_typeof(next_profile->'languages') <> 'array' OR
       jsonb_array_length(next_profile->'languages') < 1 OR
       jsonb_array_length(next_profile->'languages') > 3 OR
       EXISTS (SELECT FROM jsonb_array_elements_text(next_profile->'languages') l
         WHERE l NOT IN ('en','te','hi')) OR
       (SELECT count(DISTINCT l) FROM jsonb_array_elements_text(next_profile->'languages') l)
         <> jsonb_array_length(next_profile->'languages'))
    THEN RETURN 400; END IF;

  SELECT t.id INTO site
  FROM public.temples t
  JOIN public.whatsapp_staff w ON w.temple_id=t.id AND w.chat_id=sender_chat
  JOIN public.memberships m ON m.temple_id=t.id AND m.account_id=w.account_id
    AND m.role='TEMPLE_ADMIN'
  JOIN public.accounts a ON a.id=w.account_id AND a.enabled
  WHERE t.slug=site_slug AND t.published
  FOR UPDATE OF t;
  IF NOT FOUND THEN RETURN 403; END IF;

  UPDATE public.temples SET name=next_profile->'en'->>'name',
    profile=next_profile,revision=revision+1
  WHERE id=site AND revision=expected_revision;
  IF NOT FOUND THEN RETURN 409; END IF;
  RETURN 200;
END $$;

REVOKE ALL ON FUNCTION public.whatsapp_update_profile(text,text,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.whatsapp_update_profile(text,text,integer,jsonb) TO temple_api;

COMMIT;
