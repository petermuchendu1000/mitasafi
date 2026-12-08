# Security deposit collection

Landlords open **Rent overview → Security deposits** or enter from a lease in the directory. Tenants open **My home → Security deposit**. Each lease shows the agreed amount, payment status, the amount recorded as still held and any prior recorded refund. The portfolio groups balances by currency. A verified receipt is private to the authorized parties.

## Collect the deposit

- An active KES lease with a positive pending deposit and a linked renter can use the landlord’s verified Palpluss collection destination, including before its start date. The tenant sees the agreed amount, enters an M-Pesa number and requests the prompt. The full agreed amount must match at reservation. The payment remains unconfirmed until Palpluss supplies matching evidence. [Palpluss STK reference](https://docs.palpluss.com/api-reference/stk/initiate)
- Each payment reservation freezes the amount, destination and parties. If the request is interrupted, recovery looks up the existing payment reference. A late verified payment follows that reference. If lease or payer details change during collection, MitaSafi keeps the evidence for review before recording the deposit. The payment stays unconfirmed until the provider evidence matches and includes a receipt.
- Verification posts one deposit payment and records its liability against the lease. The receipt shows the amount received, unit, Nairobi payment date and M-Pesa receipt code. A deposit has its own ledger classification and does not pay down rent, create rent credit or enter the rent-only tax reports. [Buildium security deposit lifecycle](https://help.buildium.com/hc/s/article/Security-deposit-lifecycle-1557493000858)

## Older records and move-out

- Deposits previously marked held, partly refunded or refunded remain landlord records. The portal shows those statuses and any recorded refund without manufacturing an M-Pesa receipt. A pending lease with older deposit payment evidence is held for review to protect the tenant from paying twice.
- The landlord’s collection destination receives the funds. A recorded held balance represents the lease liability. Move-out deductions and disbursements require a separate workflow and an authorized refund funding source. Palpluss distinguishes collection from B2C payouts and its fee wallet. [Palpluss terms](https://www.palpluss.com/terms)

## Rollout checks

Apply migrations `20261208105100` through `20261208105300` before releasing the app. Verify the landlord’s existing Palpluss channel and test with an isolated account. Check a pending deposit, an older held deposit, two concurrent requests, confirmation after a timeout, a different tenant, a changed lease during payment, and the tenant and landlord receipt links. Compare the resulting lease deposit record and the existing rent balance. The existing Palpluss callback and recovery job process the new deposit references.
