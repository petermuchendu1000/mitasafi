-- Retain the actor references for an approval and a recorded confirmation.
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.booking_dispute_refund_outcomes'::regclass
      AND conname = 'booking_dispute_refund_outcomes_approved_by_fkey'
  ) THEN
    ALTER TABLE public.booking_dispute_refund_outcomes
      ADD CONSTRAINT booking_dispute_refund_outcomes_approved_by_fkey
      FOREIGN KEY (approved_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.booking_dispute_refund_outcomes'::regclass
      AND conname = 'booking_dispute_refund_outcomes_confirmed_by_fkey'
  ) THEN
    ALTER TABLE public.booking_dispute_refund_outcomes
      ADD CONSTRAINT booking_dispute_refund_outcomes_confirmed_by_fkey
      FOREIGN KEY (confirmed_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;
  END IF;
END
$migration$;
