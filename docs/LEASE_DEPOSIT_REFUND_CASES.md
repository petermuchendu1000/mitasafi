# Admin refund exception cases

Open **Deposit refund review** in Admin navigation or on **Provider payouts**. **Refund exception cases** opens to the unresolved queue. The queue brings together contradictory payment evidence, unresolved checks and payout requests that need investigation. Each case belongs to one refund authorization and links to that statement’s payment evidence.

Record a follow-up to keep work open. After handing the case to the provider or completing an internal review, choose that outcome and add a short note. The history records the administrator, time and note. Payment status, payout holds and deposit balances continue to follow verified evidence.

A newly recorded contradiction or dispatch exception can reopen a closed case. Routine checks that repeat the same result keep the earlier decision. If new evidence or another administrator changes a case while it is open, reload it before recording the outcome. The original submission remains safe to retry after a network interruption.

The case queue focuses on exception handling. The settlement guidance from Adyen similarly follows provider lifecycle events and accounting entries to establish where funds moved. [Adyen transfer tracking](https://docs.adyen.com/platforms/transfer-transactions/)

## Recover a request PalPluss did not send

When PalPluss rejects or expires the original approval, MitaSafi can verify the exact saved approval. It checks that the approval belongs to the bound credential and that the provider reports no execution and no result. An immediate rejection can also provide evidence when the original worker receives a supported definitive refusal from PalPluss. An interrupted response, a missing approval ID, an empty transaction search and an unspecified failure leave the request held. [PalPluss approval lookup](https://docs.palpluss.com/api-reference/approvals/get) [PalPluss B2C response codes](https://docs.palpluss.com/api-reference/b2c/payout)

For an older exception with a saved approval, choose **Check PalPluss again**. The dispatch worker reads the approval with the bound merchant credential. Return to the case for the result. The check never starts another payout. If the original credential is unavailable, keep the case open and use the approved provider support process to investigate.

When the case displays confirmed non-send evidence, an authorized admin can close the old request. The database checks the latest case version, the stored provider proof and other payment activity before retiring the authorization. The existing deposit remains held for the refund. The renter is still owed the agreed amount, and the landlord can review a new authorization with a new reference once current funding and recipient checks pass. Closing the case does not post a refund, generate a receipt or queue a transfer.

If contradictory payment evidence arrives, use the existing evidence review. A previously retired reference must stay retired.

## Verify in staging

Apply the dispatch and case migrations before `20261212010900`. Deploy the app and keep the configured [deposit refund worker](LEASE_DEPOSIT_REFUND_DISPATCH.md) available for the approved merchant. In an isolated environment, send simulated provider responses for an expired or rejected approval, a refused original request, a conflicting result and a lost response. Confirm that cases with missing proof stay held, a read-only recheck never submits a payout, and the same closure can be replayed without a second state change. Compare the original authorization and status in the admin, landlord and renter views. Confirm that the next authorization requires a fresh reference and that a late contradiction returns to review.

Before enabling the workflow, audit historical cancelled authorizations that had already started dispatch. Reconcile any later request for the same statement with the merchant's approval, transaction and wallet records. A legacy cancellation does not establish non-execution. Keep those statements in review until an operator has reconciled both references.

Pausing the scheduled worker suspends checks. Preserve the applied migration and evidence history during an app rollback so an already retired reference stays retired. No code rollback reverses an external transfer.
