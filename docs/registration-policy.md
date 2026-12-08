# School registration policy

Company owners choose how schools enter registration in **Settings → Admission policy**. Select **Company default** or a country, choose its admission mode and charge, then save. The effective policy table shows which rule applies to each market. The change log identifies the operator and time. A country override takes precedence over the company default. **Use company default** removes that override. The built-in company default is **Request access, then invitation**, with **No charge**. An open market inherits it immediately. A pilot without a saved policy keeps its approved email list. Disabled, paused and draft countries stay closed.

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

For a paid market, select a supported currency, enter the amount the school should pay, and publish the payment and refund terms. Enter 25.00 for GH₵25.00. The API stores the corresponding 2500 pesewas. Configure an enabled merchant and payment rule under **Payment routing** for the country, currency, environment and method before accepting payments. Use the provider’s hosted checkout. Its return page lets the school check the payment status. The system checks the gateway reference, amount and currency, and accepts signed webhook notifications independently of the browser.

In **Registration requests**, finance can verify a pending payment, inspect a gateway mismatch or record a completed external refund using the gateway refund reference. Refund money through the merchant first. For a confirmed charge, record the full unallocated balance. For a mismatched charge, return the full amount reported by the gateway before recording its refund and allowing another attempt. Keep the payment reference for reconciliation. An allocated deposit appears in the invoice payment ledger with its receipt.

Company owners manage policies. Operations personnel handle invitations and decisions, and finance personnel reconcile funds. Country-scoped staff see their assigned markets. The same permissions protect the API and the seven admission MCP tools listed under **Integrations → MCP access**.

Configure CAPTCHA independently in **Settings → General → Registration protection**. A challenge applies to admission requests, code redemption, registration starts and the protected application and recovery forms.

## Administration through MCP

A company owner can call `get_admission_policies` with `{}` to read the built-in `defaultPolicy`, selected `companyDefault`, saved `policies`, effective `countries` and recent `changes`. The `companyDefault` object identifies its source, policy and write revision. A country’s `configuredPolicy` shows the selected terms before its launch switch is applied. Use the country’s effective `policy`, `source`, `closed`, `currencies` and `emails` when making a decision. For a write, take the revision from the row in `policies` for the exact scope being changed. A missing row starts at zero. A cleared row still has a revision.

The five mode values are `request` (review before invitation), `open` (self-service), `invite` (operator invitation), `allowlist` (approved work email) and `paused` (suspend new enquiries). Charge values are `none`, `deposit` and `fee`. Specify a positive integer amount, an enabled three-letter currency and public terms for a deposit or fee. A global paid policy must use a currency supported by every inheriting market. Set a country override when markets use different currencies.

For example, the following `tools/call` parameters set Ghana to reviewed, free intake. Replace the example revision with the current Ghana revision.

```json
{"name":"set_admission_policy","arguments":{"body":{"scope":"GH","revision":3,"policy":{"mode":"request","charge":"none","amount":0,"currency":"","terms":""}}}}
```

Use `scope: "global"` to set the company default. To restore inheritance in Ghana, pass `{"body":{"scope":"GH","revision":4,"policy":null}}` with the current revision. On a version conflict, reread the row, compare the intervening change and reassess the write. After success, reread the effective country policy. Omit `emails` to preserve the approved list. Sending it replaces the whole list for that country.

| Tool | When to use it | Result |
| --- | --- | --- |
| `list_admission_cases` | Read the queue for assigned markets. Optional `filters.country` and `filters.offset` narrow the result. | Up to 50 cases plus one look-ahead row. Advance by 50 when the extra row is present. |
| `issue_admission_invite` | Operations has authorized a named institution and contact. Supply `body.country`, `body.institution` and `body.email`. | Emails the code and returns the case ID and single-use code. Treat the returned code as private. |
| `review_admission_request` | Read the current case first. Pass `caseId` and `body.action`. Use `approve` or `reject` for requested cases and `reissue` or `revoke` for invited cases. | Approve and reissue send a new code. Reject and revoke email the required `body.reason`. Refresh the queue after a conflicting decision. |
| `verify_admission_payment` | Finance has a pending transaction or discrepancy. Supply its exact `reference`. | Confirms the payment against the gateway. A mismatch holds registration for resolution. |
| `record_admission_refund` | Finance has completed the external refund. Supply the original `reference` and gateway refund ID in `body.receipt`. | Records the external return against the ledger. A partially credited deposit permits only its unallocated balance. |

School users and applicants use the public registration and applicant pages. The administration MCP uses operator identities. Policy writes require a global owner with both `schoolops.read` and `schoolops.manage`. Queue reads and operational decisions respect the operator’s role and country.
