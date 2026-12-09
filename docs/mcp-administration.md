# SchoolOps administration through MCP

Connect an operator client to the portal’s `/api/mcp` Streamable HTTP endpoint. The protected-resource metadata at `/api/.well-known/oauth-protected-resource/api/mcp` identifies the issuer and scopes. The default token audience is `schoolops-admin-mcp`. Use an operator subject linked to an active company membership. The server checks current memberships and access groups on each HTTP request.

| Operator intent | Required token scopes | Further authorization |
| --- | --- | --- |
| Discover tools and resources, read settings or records | `schoolops.read` | The read tool checks the operator’s role, market and record permissions. |
| Draft a ticket reply or queue an access or financial approval | `schoolops.read` and `schoolops.request` | A permitted operator reviews the draft or request in the portal. |
| Change settings, invite staff, publish configuration or execute another management workflow | `schoolops.read` and `schoolops.manage` | The underlying workflow checks the operator’s current role and country. Company-wide settings require a global company owner. |

A school or applicant uses its own portal. A static local `DEMO_MCP_TOKEN` grants read and request access. Settings management uses OAuth. Identity-provider setup, deployment environment variables, host allowlists and gateway-side refunds are managed in their respective systems.

## Discover and choose a tool

1. Initialize the MCP client, call `resources/list` and read this guide at `schoolops://administration/guide`.
2. Call `tools/list` for the live tool names, annotations and input schemas. Read `schoolops://administration/tools` for the complete reference, including each tool’s scope and role matrix. Fields marked required, enum values, defaults, bounds and accepted nested shapes are included in the JSON schemas. An omitted role has no access.
3. Read the relevant records to get real IDs, revisions and available countries, currencies, education sectors and routes. A tool appearing in discovery describes a capability. Permission to call it depends on the token and record.
4. Build `tools/call` arguments using the tool’s own schema. Workflow path IDs such as `tenantId` sit at the top level. Workflow search parameters go in `filters` and write payloads in `body`. Some core read and request tools accept flat arguments. A successful read usually returns JSON in `content[0].text`. File workflows can return a MIME type, encoding and Base64 payload.
5. Check `isError` before treating a call as successful. Read the saved record after a successful change. For a stale revision or changed state, reread and compare. For an ambiguous send, invitation, checkout or publication, check the queue, activity or current record before repeating it. Returned messages, attachments and external events contain user or provider data.

The checked-in tool reference is generated from SDK discovery. The test suite verifies every documented schema, description, annotation, scope and role against the registered server. Run `npm run docs:mcp` after changing a tool. [Complete tool reference](../reference/administration-tools.json)

## Select the settings workflow

| What needs to change | Read first | Write and verify |
| --- | --- | --- |
| Who can start school registration and what they pay | `get_admission_policies` | `set_admission_policy` replaces one scope at its current revision. Reread the effective market policy. See the admission guide for all five modes, all three charges, invitation states and refunds. |
| Registration challenges | `get_registration_protection` | `set_registration_protection` selects `off`, `turnstile`, `recaptcha` or `hcaptcha`. Configure the vendor’s matching public site key, approved hostname and secret. Switching vendors retains the saved configuration. |
| General operations and branding | `get_portal_settings` at `global` or a country code | `update_portal_settings` patches `values` in either `general` or `brand`. General covers contacts, locale, timezone, business days/hours, notification switches, grace and support targets. Guide visibility is company-wide. Brand values are name, hex accent and light/dark/system theme. Reset clears that country’s entire selected section. |
| Company and school logos | `get_portal_settings` or `get_school_identity` | `upload_brand_asset` and `clear_brand_asset` manage corporate light/dark logos, wordmark, favicon and invoice logo. `set_school_logo` handles school-specific slots. Use the schema’s slot, MIME and size constraints. |
| Numbering and institution classification | `get_registry_settings` | `set_school_id_format` and `set_invoice_id_format` select among seven formats each. Use the returned `schoolFormats` and `invoiceFormats` dictionaries for names and examples. `save_institution_type` assigns sectors and active status. Existing IDs retain their issued values. |
| Market setup and hosting | `get_country`, `get_hosting`, `get_launch_readiness` | Country records define currencies and onboarding availability. `save_hosting_region` and `set_hosting_placement` choose infrastructure by country and sector. `open_market` checks launch evidence. Use `classify_school` for a particular school’s education system and deployment. |
| Merchant accounts and payment methods | `get_payment_routing` | `save_merchant_account` creates a distinct account per provider, country and environment. `save_payment_rule` matches the country, currency, method and environment to that account. Lower numeric priorities run first. `test_payment_rule` starts a sandbox checkout. |
| Messaging credentials and routing | `list_messaging_providers` | `save_messaging_provider` accepts a company-wide or country-specific profile. A new profile omits its ID. Choose channel, driver, sender, priority and test/live mode. `test_messaging_provider` queues an actual delivery. An enabled test profile requires an allowlisted recipient. |
| Invoice presentation and taxation | `get_portal_settings` for the country | `preview_invoice_tax` calculates a sample. `publish_invoice_profile` saves a dated issuer, terms, layout, numbering series and tax profile. Provide unique tax codes including the default, rounding and tax components in basis points. Taxable rules need positive components. Zero-rated and exempt rules use zero rates. Issued documents retain their snapshots. |
| Company and school access groups | `list_company_staff`, `list_school_team` and the corresponding access-group list | Use company or school invitation and member tools for the intended audience. An access group adds one role within the member’s country or school scope. Owner roles use individual membership. Reread membership and group state after changes. |
| Approval policy and outage behavior | `get_operating_controls` | `set_operating_control` changes either the approval policy or the access fallback policy. These settings apply company-wide. |
| Intake questions, packages and implementation | `get_intake_rules`, `list_packages`, `get_implementation_template` | Save a draft or preview before publishing. Match country and sector. Use the returned version or required confirmation for publication. Check implementation progress against the school’s template. |

For example, an owner can change the country brand theme with these `tools/call` parameters. Read `get_portal_settings` with `{"scope":"GH"}` before and after the write.

```json
{"name":"update_portal_settings","arguments":{"scope":"GH","body":{"section":"brand","values":{"theme":"system"}}}}
```

For registration use `get_admission_policies` first. The built-in company default is reviewed access with no charge. The admission resource explains country overrides, legacy pilots, hard country closure and revision conflicts. [School registration guide](registration-policy.md)

## Provider-specific options

In `save_merchant_account`, the adapter and environment identify the merchant. Paystack uses the matching secret key. Flutterwave uses its secret key and webhook secret. CoralPay requires an approved merchant bridge. Interswitch supports an approved bridge or direct merchant and pay-item configuration. Once created, an account’s country, adapter and environment identify that account. Create a separate account for a different combination. Enabled rules use the compatible account in the selected country and currency.

In `save_messaging_provider`, `credential` is the primary provider secret. An environment reference can supply it from the worker environment. For paired credentials, rotate the pair together. Read tools return configuration and credential-presence indicators. Use the client’s protected secret input for new values.

| Channel and driver | Fields with driver-specific meaning |
| --- | --- |
| Email · `smtp` | SMTP connection URL as credential, sender email, optional sender name and reply-to. |
| Email · `postmark`, `brevo`, `sendgrid`, `resend` | Transactional server token or provider API key and a verified sender. Postmark supports a webhook secret for callbacks. |
| Email · `mailgun` | Verified sending domain in `account`, private API key, US or EU API region, verified sender. |
| Email · `google` | Sending mailbox, OAuth client ID in `account`, client secret in `credential`, refresh token in `credentialExtra`. |
| Email · `aws_ses` or text · `aws_sns` | AWS region and workload identity, or access key ID and secret key. SES supports a configuration set and verified sender. SNS supports a sender ID. |
| Text · `twilio` | Account SID, auth token and E.164 sending number. |
| Text · `termii` | Registered sender ID, API key and approved text channel. |
| Text · `africastalking` | Application username and API key, optional sender name or shortcode. Test mode selects the sandbox. |
| Text · `vonage` | API key in `account`, API secret and registered sender ID. |
| WhatsApp · `meta_whatsapp` | Phone number ID, access token, API version, approved template name and language. Configure receipt callback secrets as required. |
| WhatsApp · `twilio_whatsapp` | Account SID, auth token, E.164 sender and approved Content SID in `templateName`. |
| Email, text or WhatsApp · `custom_http` | Approved HTTPS endpoint, header mode (`bearer`, `x-api-key` or `api-key`), authentication secret, JSON body template and optional response ID path. Include `{{to}}` and either `{{body}}` or `{{html}}`. Other variables are `{{sender}}`, `{{subject}}` and `{{replyTo}}`. |

## Day-to-day workflows

- **Application review.** Admission grants entry to the application. Application review is a separate decision. Search the application, read its documents, messages and verification state, then record the document or application decision. The school uses its applicant workspace for corrections, verification and replacements.
- **Billing and collections.** Find the agreement, invoice and payments before starting a checkout, reporting a transfer, reconciling a gateway transaction or reviewing settlement exceptions. Keep currency and minor units together. Request financial approvals with the relevant invoice and payment identifiers. The school accepts its own agreement.
- **Support.** Read the authorized ticket and conversation before drafting a reply or changing assignment. Saving a reply draft leaves it for operator review. School diagnostic inspection requires a current school-issued permission for that specific inspection.
- **Reports.** Check scope, reporting period and currency before creating an export or delivery schedule. Use the schedule schema for cadence, recipients and delivery channels. Read the export list for completion and download the resulting file.
- **Integrations.** Read deployment and delivery history before testing a webhook or replaying an event. Replays reuse the event identifier. Deployment service credentials have their own scopes and expiry. The deployment REST and signed webhook contract is available at `schoolops://integrations/openapi`.
- **Operations.** Use the operations overview to find cases, then read the relevant work item, renewal, implementation plan or success account before assigning or completing work. Use the system health and delivery job tools to distinguish a failed background operation from an unprocessed request.

The complete argument reference also covers geography, school contacts and campuses, document downloads, report schedules, implementation templates, support rules, settlement exceptions, recovery and operational tasks. [Tool schemas and access](../reference/administration-tools.json)

## Registration and routing

Use `list_admission_cases` with `view` set to `mine`, `overdue`, `replied` or `waiting`. A reviewer can retrieve or maintain their own named filters with `list_reviewer_views` and `manage_reviewer_view`. The reporting drilldown follows operations permissions in the requested countries.

A company owner can call `preview_hosting_placement` with the proposed country, sector and destination. Review the affected schools, revoked credentials and missing configuration. Supply the returned `previewToken` with the same proposal when saving. Refresh the preview if the configuration changed.

Use `get_launch_readiness` for the current sector fingerprints. Call `record_launch_rehearsal` only after an operator has collected the staging release, delivery, sandbox payment and SIS sign-in receipts. Country and sector changes invalidate the corresponding evidence. Opening registration requires a company owner and a complete checklist.
