# Move-out statements

From **Rent overview → Security deposits → Move-out statements**, the landlord selects an ended lease with a held deposit and a linked tenant. The tenant opens the statement from **My home → Security deposit → Move-out statements** or from their in-app notification.

## Review and agree

1. Check the recorded held amount and lease end date. Add one line per deduction with a description, exact amount, and an optional private evidence reference such as an inspection report number. With no deductions, the full held balance appears as the proposed refund. The workflow uses the balance still held after any recorded earlier refund and preserves its currency. [Buildium lease ending workflow](https://help.buildium.com/hc/s/article/Suggested-steps-when-ending-a-lease-1557494405644)
2. Preview and share. The server checks the lease and outstanding deposit evidence again, sums the deductions, and saves a numbered statement. It prevents deductions exceeding the held balance. Each version preserves the amounts, evidence references, and notes as they were shared.
3. The tenant can accept the latest statement or ask for changes with a reason. The landlord receives the response in the app. A requested change unlocks a revised version, which the tenant reviews again. Earlier versions remain available to both authorized parties. A changed balance, changed occupancy, or unresolved deposit collection prevents acceptance against the stale review.
4. An agreement records the refund due and makes the review final. If the lease or deposit evidence later changes, the portal flags the refund for review while preserving the original agreement. Open the private statement document to save or print it. The held balance and payment ledger continue to reflect the actual financial records. The statement itself records the agreement and does not transfer or confirm funds.

The portal supports up to 20 itemized lines and 25 versions per lease. Store evidence references as plain text and share underlying documents with the authorized tenant through your established process. The workflow applies no default return deadline or charge. Actual deductions depend on the lease and supporting evidence. [Kenya Law tenancy dispute](https://new.kenyalaw.org/akn/ke/judgment/kehc/2026/2482/eng@2026-02-25)

## Payments after agreement

An online refund needs a verified landlord payout account with authorized funds and a verified tenant recipient. Palpluss collects deposits through STK and sends B2C payouts through its own payout flow. Its service wallet pays provider fees. A collection channel or the phone that approved the deposit cannot establish payout authority or beneficiary identity. [Palpluss B2C reference](https://docs.palpluss.com/api-reference/b2c/payout) · [Palpluss terms](https://www.palpluss.com/terms)

## Rollout checks

Apply `20261208105400` and `20261208105500` before releasing the app. Use isolated fixture accounts to exercise a full refund, itemized deductions, a changed lease, acceptance, a change request, a revised version, and both authorized document views. Confirm each new version and each response creates one in-app notice addressed to the correct party. The notice includes a signed-in link. It keeps the amount, notes and reasons inside the private statement. Duplicate requests should create no extra records or notices.
