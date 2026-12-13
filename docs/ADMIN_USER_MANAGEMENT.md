# Admin account management

Administrators open **Admin → Users** to search by name, email, phone or exact account ID. They can combine an account category with a sign-in or privacy status, open the exact account, and return to the same results. Accounts can belong to several categories.

- Marketplace customers have recorded customer activity. Renters and property staff can appear through their actual landlord relationships. Landlords and providers can appear through their active role or existing marketplace records. Administrator access requires an active administrator role.
- The directory includes accounts without an assigned role and accounts that exist in Auth before profile setup. Erased accounts and records with missing authentication have their contact information withheld.
- Account details show assigned role status, portfolio and tenancy context, and the 20 most recent support or sign-in decisions. Providers link directly to the matching marketplace account. Accounts awaiting erasure link to the existing privacy case.
- Administrators can record a private support note for a live account. For eligible accounts they can block new sign-ins for one, seven or 30 days with a recorded reason, or restore a block entered through this workspace. Existing access tokens can remain usable until they expire. [Supabase user management](https://supabase.com/docs/guides/auth/managing-user-data)
- Sign-in controls protect the acting administrator, accounts with an administrator-role record, accounts in privacy review, and restrictions managed elsewhere. Actor eligibility is checked again inside PostgreSQL. Each successful action records one audit decision. Account erasure removes the associated support text.

## Interface decisions

Google Workspace opens an exact account record from search, which gives the operator a reliable place to confirm the selected person. Microsoft Entra puts account status next to role and identity context so the operator can review those facts before acting. Shopify offers independent search and filters for the user list. MitaSafi follows those patterns with its own category and status vocabulary and a detail view that keeps the directory filters intact. [Google Workspace user search](https://knowledge.workspace.google.com/admin/users/find-a-user-account) · [Microsoft Entra user management](https://learn.microsoft.com/entra/identity/users/users-search-enhanced) · [Shopify user filtering](https://help.shopify.com/en/manual/your-account/users/searching-and-filtering-users)

## Acceptance checks

- Find an account in every category, including an account with several categories, a renter without a marketplace role, property staff and an Auth-only account. Confirm that search and filters compose and that the back link restores the query and page.
- Verify an anonymous caller, a non-admin, and an inactive administrator cannot read or mutate accounts. Confirm the sign-in mutations protect self, other administrators, privacy cases, and outside restrictions.
- Block and restore a synthetic account, replay stale requests and check the history. Open the exact provider profile and verify that the provider's marketplace settings are independent of sign-in access. Exercise the account and directory layouts at mobile and desktop widths.
