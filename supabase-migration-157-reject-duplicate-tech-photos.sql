-- A technician may add several photos, but cannot reuse the same source image
-- on one work order. The source hash is calculated before the visible job/GPS
-- stamp is added, so stamping the same phone photo again cannot evade the rule.
ALTER TABLE public.wo_photos ADD COLUMN IF NOT EXISTS content_hash text;

ALTER TABLE public.wo_photos
  DROP CONSTRAINT IF EXISTS wo_photos_wo_id_content_hash_key;
ALTER TABLE public.wo_photos
  ADD CONSTRAINT wo_photos_wo_id_content_hash_key UNIQUE (wo_id, content_hash);

DROP FUNCTION IF EXISTS public.wf_tech_add_photo(text, text, text, timestamptz, double precision, double precision, double precision, text, text);
CREATE FUNCTION public.wf_tech_add_photo(
  p_wo_number text,
  p_path text,
  p_url text,
  p_taken_at timestamptz,
  p_lat double precision,
  p_lng double precision,
  p_accuracy double precision,
  p_source text,
  p_label text DEFAULT NULL,
  p_content_hash text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_ctx jsonb := tech_ctx();
  v_target jsonb := wf_tech_photo_target(p_wo_number);
  v_wo uuid;
  v_hash text := NULLIF(lower(btrim(coalesce(p_content_hash, ''))), '');
  v_pos boolean := p_lat IS NOT NULL AND p_lng IS NOT NULL
                   AND p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180;
BEGIN
  IF v_target IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'closed_or_not_yours'); END IF;
  v_wo := (v_target ->> 'wo_id')::uuid;
  IF p_path !~ ('^wo_' || v_wo::text || '/tech_[0-9a-z_-]+\.jpg$') OR right(p_url, length(p_path)) <> p_path THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_file');
  END IF;
  IF v_hash IS NOT NULL AND v_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_content_hash');
  END IF;
  IF v_hash IS NOT NULL AND EXISTS (SELECT 1 FROM wo_photos WHERE wo_id = v_wo AND content_hash = v_hash) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'duplicate_photo');
  END IF;

  INSERT INTO wo_photos (
    user_id, wo_id, wo_number, contractor_name, path, url, taken_at,
    lat, lng, accuracy, source, label, content_hash
  )
  VALUES (
    (v_ctx ->> 'owner_id')::uuid, v_wo, p_wo_number, v_ctx ->> 'contractor_name', p_path, p_url,
    wf_trusted_time(p_taken_at),
    CASE WHEN v_pos THEN p_lat END, CASE WHEN v_pos THEN p_lng END,
    CASE WHEN v_pos AND p_accuracy >= 0 THEN p_accuracy END,
    CASE WHEN p_source = 'library' THEN 'library' ELSE 'camera' END,
    NULLIF(left(btrim(coalesce(p_label, '')), 80), ''),
    v_hash
  );

  UPDATE work_orders
     SET doc_urls = array_append(COALESCE(doc_urls, ARRAY[]::text[]), p_url), updated_at = now()
   WHERE id = v_wo AND NOT (p_url = ANY(COALESCE(doc_urls, ARRAY[]::text[])));
  RETURN jsonb_build_object('ok', true);
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'duplicate_photo');
END;
$function$;

REVOKE ALL ON FUNCTION public.wf_tech_add_photo(text, text, text, timestamptz, double precision, double precision, double precision, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wf_tech_add_photo(text, text, text, timestamptz, double precision, double precision, double precision, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.wf_tech_job_photos(p_wo_number text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path TO 'public'
AS $$
DECLARE
  v_ctx jsonb := tech_ctx();
  v_name text;
BEGIN
  IF v_ctx IS NULL THEN RETURN '[]'::jsonb; END IF;
  v_name := v_ctx ->> 'contractor_name';
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id,
      'url', p.url,
      'taken_at', p.taken_at,
      'lat', p.lat,
      'lng', p.lng,
      'by', p.contractor_name,
      'content_hash', p.content_hash
    ) ORDER BY p.taken_at DESC)
      FROM wo_photos p JOIN work_orders w ON w.id = p.wo_id
     WHERE p.wo_number = p_wo_number AND w.user_id = (v_ctx ->> 'owner_id')::uuid
       AND (w.contractor_name = v_name OR v_name = ANY(COALESCE(w.contractor_names, ARRAY[]::text[]))
            OR w.lead_contractor_name = v_name)
  ), '[]'::jsonb);
END;
$$;
