# Booking dispute refunds

In the admin **Disputes** queue, use **Booking refunds** for referred and approved refunds. Each case links to its original M-Pesa payment.

1. Start the dispute review and refer the proposed KES amount. The case requires one confirmed, reconcilable booking payment. The referral reserves the amount against other refunds for that booking.
2. Check the original payment and approve the proposed amount, or decline it with a reason both parties can read. Approval records the decision and keeps the case in the refund queue.
3. When an authorized finance operator has a completed refund in the payment provider’s records, match it to the original payment and recipient. Record the original and refund receipts, exact KES amount, recipient phone suffix, and completion time in EAT in **Record confirmed refund**. If the outcome is ambiguous or evidence is missing, leave the case in the queue while finance follows up.
4. After confirmation, record the dispute outcome. Customers and providers can see the refund status and confirmed amount and time on the booking issue. The admin case and audit timeline retain the approval and evidence record.

This workflow records externally confirmed refunds. Payment-provider authorization and execution happen in the authorized finance channel. Keep the original charge and provider settlement as historical records. Follow the existing finance accounting process for funding and adjustments, and use the case’s booking follow-up cue when the booking still shows as disputed.

Apply migrations `20261212011200` and `20261212011300` before deploying the matching app. The refund audit references the retained profiles of the approving and confirming admins. In nonproduction, run the booking dispute, refund outcome, audit, and payment reconciliation SQL suites against a synthetic confirmed payment. Check stale updates, exact retries, duplicate receipts, pending cases, and participant visibility. Existing approvals without an approval record and historical processed rows without confirmation require case review. Preserve established refund evidence when rolling application code back.
