# School registration policy

Company owners choose how schools enter registration in **Settings → Admission policy**. Select **Company default** or a country, choose its admission mode and charge, then save. The effective policy table shows which rule applies to each market. The change log identifies the operator and time. A country override takes precedence over the company default. **Use company default** removes that override. Without an explicit policy, an open market uses open registration and a pilot uses its existing approved email list.

## Admission modes

| Mode | What a new school does | When to use it |
| --- | --- | --- |
| Open registration | Chooses a country and starts the application. A paid open market first sends an invitation to verify the payment contact. | Public recruitment where staff can review the expected volume. |
| Request access, then invitation | Sends its registered name and work email. Operations reviews the request and emails an invitation on approval. | Recommended for a public launch that needs screening before document review. It adds a staff decision to each new request. |
| Invitation or code only | Redeems a code issued by operations. | Partner rollouts and pilots with a known list of schools. Prospects need an outside contact to obtain a code. |
| Approved email list | Requests an invitation at a work email on the country’s list, then redeems it. Manage one address per line in the country policy. | Small cohorts with named contacts. The list needs maintenance as contacts change. |
| Intake paused | New schools wait. Holders of a valid invitation, private resume link or existing server-issued draft can continue under their terms. | Temporary capacity limits. Use the country onboarding switch to close the country to submission and approval. |

**Applications → Registration requests** is the operations and finance workspace. Operations can approve or reject a request, issue a direct invitation or revoke and reissue an unused code within its assigned countries. Rejections and revocations require a reason that is emailed to the institution. Only an approved address can receive an invitation in an allowlisted country.

Invitations expire after 14 days and bind to the country, registered institution name and contact email. Redeeming one reserves one registration. Reopening the private resume link continues it on another device. An invitation retains the policy offered at issue. Explicit reissue replaces the old code with a new offer under current terms. Free open applications retain their policy after the school details step. An existing server-issued draft can also continue. Applicants still complete email and mobile verification and application review before receiving school portal access.

## Registration charges

| Charge | Effect |
| --- | --- |
| No charge | Registration continues after admission. This is the recommended starting choice for most markets. |
| Deposit | The gateway must confirm payment before the applicant continues. After approval the deposit credits issued invoices for that school in the same currency. Any unused balance carries forward. |
| Nonrefundable registration fee | The gateway must confirm the fee before registration continues. Fees are separate from invoice payments. |

For a paid market, enter the amount in the currency’s minor units, select a currency supported by the country, and publish the payment and refund terms. For example, 2500 in GHS is GH₵25.00. Configure an enabled merchant and payment rule under **Payment routing** for the country, currency, environment and method before accepting payments. Use the provider’s hosted checkout. Its return page lets the school check the payment status. The system checks the gateway reference, amount and currency, and accepts signed webhook notifications independently of the browser.

In **Registration requests**, finance can verify a pending payment, inspect a gateway mismatch or record a completed external refund using the gateway refund reference. Refund money through the merchant first. For a confirmed charge, record the full unallocated balance. For a mismatched charge, return the full amount reported by the gateway before recording its refund and allowing another attempt. Keep the payment reference for reconciliation. An allocated deposit appears in the invoice payment ledger with its receipt.

Company owners manage policies. Operations personnel handle invitations and decisions, and finance personnel reconcile funds. Country-scoped staff see their assigned markets. The same permissions protect the API and the seven admission MCP tools listed under **Integrations → MCP access**.

Configure CAPTCHA independently in **Settings → General → Registration protection**. A challenge applies to admission requests, code redemption, registration starts and the protected application and recovery forms.
