BEGIN;

ALTER TABLE public.work_orders ADD COLUMN IF NOT EXISTS required_signoff_urls text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.job_docs ADD COLUMN IF NOT EXISTS signoff_source_url text;
ALTER TABLE public.work_orders ADD CONSTRAINT work_orders_signoff_urls_attached
  CHECK (required_signoff_urls <@ COALESCE(doc_urls, ARRAY[]::text[]));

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
      'signoff_returned', EXISTS (
        SELECT 1 FROM job_docs d WHERE d.wo_id = w.id AND d.signoff_source_url = u.url
      )
    ) ORDER BY u.ord)
    FROM work_orders w, unnest(COALESCE(w.doc_urls, ARRAY[]::text[])) WITH ORDINALITY AS u(url, ord)
    WHERE w.id = v_wo AND u.url LIKE '%/storage/v1/object/public/deliverables/wo-docs/%'
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.check_required_signoff_sheets()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.wo_status = 'Work Done' AND OLD.wo_status IS DISTINCT FROM 'Work Done'
    AND cardinality(NEW.required_signoff_urls) > 0 AND tech_ctx() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM unnest(NEW.required_signoff_urls) AS s(url)
      WHERE NOT EXISTS (
        SELECT 1 FROM job_docs d WHERE d.wo_id = NEW.id AND d.signoff_source_url = s.url
      )
    ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P1601', MESSAGE = 'Send the required sign-off sheets under Scope of work before finishing the job.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_required_signoff_sheets() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS work_orders_required_signoff ON public.work_orders;
CREATE TRIGGER work_orders_required_signoff BEFORE UPDATE OF wo_status ON public.work_orders
  FOR EACH ROW EXECUTE FUNCTION public.check_required_signoff_sheets();

COMMIT;
