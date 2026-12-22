BEGIN;

ALTER TABLE public.work_orders ADD COLUMN IF NOT EXISTS required_signoff_urls text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.work_orders ADD COLUMN IF NOT EXISTS signed_signoff_urls text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.job_docs ADD COLUMN IF NOT EXISTS signoff_source_url text;
ALTER TABLE public.job_docs ADD COLUMN IF NOT EXISTS signoff_signed boolean NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.work_orders'::regclass AND conname = 'work_orders_signoff_urls_attached'
  ) THEN
    ALTER TABLE public.work_orders ADD CONSTRAINT work_orders_signoff_urls_attached
      CHECK (required_signoff_urls <@ COALESCE(doc_urls, ARRAY[]::text[])
        AND signed_signoff_urls <@ required_signoff_urls);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.wf_tech_job_files(p_wo_number text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_wo uuid;
BEGIN
  IF tech_ctx() IS NULL THEN RETURN '[]'::jsonb; END IF;
  v_wo := (wf_tech_photo_target(p_wo_number)->>'wo_id')::uuid;
  IF v_wo IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'url', u.url,
      'name', replace(regexp_replace(split_part(u.url, '/wo-docs/', 2), '^\d{13}-', ''), '_', ' '),
      'required_signoff', u.url = ANY(w.required_signoff_urls),
      'must_sign', u.url = ANY(w.signed_signoff_urls),
      'signoff_signed', EXISTS (
        SELECT 1 FROM job_docs d WHERE d.wo_id = w.id AND d.signoff_source_url = u.url AND d.signoff_signed
      ),
      'signoff_returned', EXISTS (
        SELECT 1 FROM job_docs d WHERE d.wo_id = w.id AND d.signoff_source_url = u.url
      )
    ) ORDER BY u.ord)
    FROM work_orders w, unnest(COALESCE(w.doc_urls, ARRAY[]::text[])) WITH ORDINALITY AS u(url, ord)
    WHERE w.id = v_wo AND u.url LIKE '%/storage/v1/object/public/deliverables/wo-docs/%'
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.wf_tech_job_docs(p_wo_number text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_ctx jsonb := tech_ctx(); v_wo uuid; v_name text;
BEGIN
  IF v_ctx IS NULL THEN RETURN '[]'::jsonb; END IF;
  v_name := v_ctx->>'contractor_name';
  v_wo := (wf_tech_photo_target(p_wo_number)->>'wo_id')::uuid;
  IF v_wo IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name, 'kind', d.kind, 'pages', d.pages, 'created_at', d.created_at,
      'mine', COALESCE(d.sent_by = v_name, false), 'shared', d.for_tech,
      'signoff_source_url', CASE WHEN d.signoff_source_url = ANY(w.required_signoff_urls) THEN d.signoff_source_url END
    ) ORDER BY d.for_tech DESC, d.created_at DESC)
    FROM job_docs d JOIN work_orders w ON w.id = d.wo_id
    WHERE d.wo_id = v_wo AND (d.sent_by = v_name OR d.for_tech)
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.missing_required_signoff_sheet(p_wo_id uuid, p_required_urls text[], p_signed_urls text[])
RETURNS text
LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
  SELECT 'Send the required sign-off sheet: '
      || replace(regexp_replace(split_part(s.url, '/wo-docs/', 2), '^\d{13}-', ''), '_', ' ')
      || CASE WHEN s.url = ANY(p_signed_urls) AND EXISTS (
        SELECT 1 FROM job_docs d WHERE d.wo_id = p_wo_id AND d.signoff_source_url = s.url
      ) THEN ' — needs signature' ELSE '' END
  FROM unnest(p_required_urls) WITH ORDINALITY AS s(url, ord)
  WHERE NOT EXISTS (
    SELECT 1 FROM job_docs d WHERE d.wo_id = p_wo_id AND d.signoff_source_url = s.url
      AND (NOT (s.url = ANY(p_signed_urls)) OR d.signoff_signed)
  )
  ORDER BY s.ord LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.missing_required_signoff_sheet(uuid, text[], text[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_required_signoff_sheets()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_missing text;
BEGIN
  IF NEW.wo_status = 'Work Done' AND OLD.wo_status IS DISTINCT FROM 'Work Done'
    AND cardinality(NEW.required_signoff_urls) > 0 AND tech_ctx() IS NOT NULL
  THEN
    v_missing := missing_required_signoff_sheet(NEW.id, NEW.required_signoff_urls, NEW.signed_signoff_urls);
    IF v_missing IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P1601', MESSAGE = v_missing;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_required_signoff_sheets() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS work_orders_required_signoff ON public.work_orders;
CREATE TRIGGER work_orders_required_signoff BEFORE UPDATE OF wo_status ON public.work_orders
  FOR EACH ROW EXECUTE FUNCTION public.check_required_signoff_sheets();

CREATE OR REPLACE FUNCTION public.update_portal_wo_status(p_token text, p_wo_id uuid, p_status text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_ctx jsonb;
  v_rows int;
  v_wo work_orders%ROWTYPE;
  v_missing text;
BEGIN
  v_ctx := portal_resolve(p_token);
  IF v_ctx IS NULL THEN RETURN FALSE; END IF;
  IF p_status NOT IN ('In Progress', 'Work Done') THEN RETURN FALSE; END IF;
  IF NOT portal_can(v_ctx, p_wo_id, 'status') THEN RETURN FALSE; END IF;

  IF p_status = 'Work Done' THEN
    SELECT * INTO v_wo FROM work_orders WHERE id = p_wo_id FOR UPDATE;
    v_missing := missing_required_signoff_sheet(v_wo.id, v_wo.required_signoff_urls, v_wo.signed_signoff_urls);
    IF v_missing IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P1601', MESSAGE = v_missing;
    END IF;
  END IF;

  UPDATE work_orders
     SET wo_status = p_status, updated_at = NOW()
   WHERE id = p_wo_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

COMMIT;
