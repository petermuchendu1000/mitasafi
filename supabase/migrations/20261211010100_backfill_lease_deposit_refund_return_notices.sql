-- Catch up after installing the live trigger in the previous migration.
-- The lease lock precedes the eligibility check, as in a live return.
DO $backfill$
DECLARE
  candidate record;
BEGIN
  FOR candidate IN
    SELECT newest.authorization_id,newest.statement_id
    FROM (
      SELECT DISTINCT ON (proof.statement_id) proof.authorization_id,proof.statement_id
      FROM public.lease_deposit_refund_returned_attempts AS proof
      ORDER BY proof.statement_id,proof.recorded_at DESC,proof.authorization_id DESC
    ) AS newest
    WHERE NOT EXISTS (
      SELECT 1 FROM public.lease_deposit_refund_return_notice_marks AS mark WHERE mark.authorization_id=newest.authorization_id
    )
    ORDER BY newest.statement_id
  LOOP
    PERFORM public.lock_lease_deposit_refund(candidate.statement_id);
    PERFORM public.emit_lease_deposit_refund_return_notice(candidate.authorization_id);
  END LOOP;
END;
$backfill$;
