BEGIN;

ALTER TABLE public.work_orders DROP CONSTRAINT IF EXISTS work_orders_capture_known;
ALTER TABLE public.work_orders ADD CONSTRAINT work_orders_capture_known CHECK (
  capture IS NULL OR capture <@ ARRAY['travel', 'lunch', 'odometer', 'receipts', 'photos', 'checklist',
    'questions', 'deliverables', 'signature', 'notes', 'materials', 'no-materials']::text[]);

COMMIT;
