# Record agreed security deposit deductions

On **Security deposits → Move-out statements**, open the tenant’s agreed statement and select **Record agreed deductions**. MitaSafi records the itemized amount already accepted on that statement. A lease can have one recorded deduction entry. Both parties see the recorded date and the remaining held balance.

The held balance equals the original deposit less recorded refunds and recorded deductions. A deduction is a change to the lease’s held deposit liability. The action creates no payment, receipt, rent credit, or tax invoice. A verified payout and its reversal affect the refund separately. This is consistent with the distinction between withholding and moving funds in property accounting software. [Buildium move-out workflow](https://help.buildium.com/hc/s/article/Suggested-steps-when-ending-a-lease-1557494405644)

## Rollout checks

Apply migration `20261212010100`. On a scoped test lease, post an agreed partial deduction before a refund and verify the saved refund authorization still works. For a historical verified refund, post the remaining deductions and check that the deposit is settled. Verify that reversing the payout restores only the refund amount. An agreed full deduction settles the deposit without a payout.

Verify both roles see the same amounts, an exact posting retry returns the existing outcome, and a changed deposit or conflicting payment evidence prevents posting. Check any historical deductions recorded only as free-form entries before posting through the new workflow.
