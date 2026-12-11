# Admin refund exception cases

Open **Payouts → Deposit refund funding → Refund payment review → Refund exception cases**. The queue brings together contradictory payment evidence, unresolved checks and payout requests that need investigation. Each case belongs to one refund authorization and links to that statement’s payment evidence.

Record a follow-up to keep work open. After handing the case to the provider or completing an internal review, choose that outcome and add a short note. The history records the administrator, time and note. Payment status, payout holds and deposit balances continue to follow verified evidence.

A newly recorded contradiction or dispatch exception can reopen a closed case. Routine checks that repeat the same result keep the earlier decision. If new evidence or another administrator changes a case while it is open, reload it before recording the outcome. The original submission remains safe to retry after a network interruption.

The case queue focuses on exception handling. The settlement guidance from Adyen similarly follows provider lifecycle events and accounting entries to establish where funds moved. [Adyen transfer tracking](https://docs.adyen.com/platforms/transfer-transactions/)

## Verify in staging

Apply migration `20261212010200` after the payout dispatch migration. Use a synthetic review with an open payment hold. Record follow-up, close the admin case, repeat the submission, and verify the actor and note appear once. Confirm the original refund state and hold in the landlord and renter views. Record new contradictory provider evidence and confirm the original case reopens with its history intact.
