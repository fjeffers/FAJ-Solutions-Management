BEGIN;

CREATE OR REPLACE FUNCTION public.wf_owner_edit_expense_category(p_id uuid, p_category text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT is_business_owner(auth.uid()) THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM expense_categories WHERE key = p_category AND active) THEN RETURN false; END IF;

  UPDATE job_expenses
  SET category = p_category
  WHERE id = p_id AND user_id = auth.uid();

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.wf_owner_edit_expense_category(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wf_owner_edit_expense_category(uuid, text) TO authenticated;

COMMIT;
