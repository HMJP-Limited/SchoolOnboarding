# SchoolOnboarding (SchoolOps)

SchoolOps manages school applications, accounts, billing and support across nine African countries. By default, a school chooses its country and requests access. Once invited, it registers, verifies its contacts and works with reviewers until approval. The portal then assigns a permanent school ID and publishes the school’s status, education system and module entitlements to its assigned K–12 or higher-education deployment.

[Run the demo](#run-the-demo) · [Registration policies](docs/registration-policy.md) · [MCP administration guide](docs/mcp-administration.md) · [Supported countries](#supported-countries) · [School and invoice numbering](#school-and-invoice-number-formats) · [Institutional sign-in](docs/institutional-sign-in.md) · [Deploy on Hetzner](#deploy-on-hetzner) · [Academic system routing](#academic-system-routing)

## Screenshots

The gallery uses the disposable demo with sample schools, branding and financial records. Select a screenshot to see it at full size.

### Operations overview

Operators can see school counts, applications awaiting review, billing and support across their authorized markets.

[![Operations overview with school and review counts, overdue invoices and country summaries](docs/screenshots/operations-overview.webp)](docs/screenshots/operations-overview.webp)

### Register and sign in

Schools choose an enabled country, enter the registered institution name and work email, and request access. A private email receipt lets the representative verify the address, track the case and reply to a reviewer. Approval emails a single-use invitation. After redemption the school can complete the application. In the Kenya example, selecting Mombasa County loads its constituencies.

| Choose a country | Enter the registered location |
| --- | --- |
| [![Country-first registration wizard showing enabled markets and four application steps](docs/screenshots/school-registration.webp)](docs/screenshots/school-registration.webp) | [![Kenyan school details with Mombasa County and Changamwe constituency selected](docs/screenshots/registration-location.webp)](docs/screenshots/registration-location.webp) |

| Request access | Review registration requests |
| --- | --- |
| [![Kenyan school entering its registered name and work email to request access](docs/screenshots/request-access.webp)](docs/screenshots/request-access.webp) | [![Nigeria admissions queue showing school requests, reviewers, deadlines and actions](docs/screenshots/registration-requests.webp)](docs/screenshots/registration-requests.webp) |

Applicants return with a single-use email link. Approved school users and company staff can use the Google or Microsoft connections configured for their deployment. The institutional sign-in screenshot uses both connections in a local test configuration.

| Applicant sign-in | School and staff sign-in |
| --- | --- |
| [![Applicant sign-in form with Kenya selected and a field for the registered email](docs/screenshots/applicant-sign-in.webp)](docs/screenshots/applicant-sign-in.webp) | [![Portal sign-in with the Google and Microsoft buttons and their logos on one row](docs/screenshots/institutional-sign-in.webp)](docs/screenshots/institutional-sign-in.webp) |

<details>
<summary>Institutional sign-in on a phone</summary>

<a href="docs/screenshots/mobile-sign-in.webp"><img src="docs/screenshots/mobile-sign-in.webp" width="300" alt="Mobile sign-in page with Google and Microsoft displayed side by side"></a>

</details>

<details>
<summary>Application review, applicant workspace and onboarding guide</summary>

| Review before submitting | Track verification and reviewer requests |
| --- | --- |
| [![Review step for Cedar Grove Academy showing its Kenyan location, education system and requested modules](docs/screenshots/application-review.webp)](docs/screenshots/application-review.webp) | [![Applicant workspace after email verification with mobile verification outstanding](docs/screenshots/applicant-workspace.webp)](docs/screenshots/applicant-workspace.webp) |

Company owners can show or hide the registration guide under **Settings → General → School onboarding**.

[![Public onboarding guide with the registration instructions expanded](docs/screenshots/onboarding-guide.webp)](docs/screenshots/onboarding-guide.webp)

</details>

### Admission settings and MCP access

Company owners can change the default policy or override it for a country. The MCP access page lists the role and OAuth scope for each tool and documentation resource.

| Admission policy | MCP access for admission workflows |
| --- | --- |
| [![Company admission settings showing reviewed access with no registration charge](docs/screenshots/admission-policy.webp)](docs/screenshots/admission-policy.webp) | [![MCP access matrix filtered to admission tools, showing roles and required scopes](docs/screenshots/mcp-admission-access.webp)](docs/screenshots/mcp-admission-access.webp) |

### Country operations and numbering

Country operations staff can inspect routing and school activity by location. A company owner controls onboarding availability and chooses school ID and invoice formats independently.

| Country onboarding settings | Schools and collections by location |
| --- | --- |
| [![Kenya country editor showing the onboarding switch, signup status, currencies and hosting summary](docs/screenshots/country-onboarding.webp)](docs/screenshots/country-onboarding.webp) | [![Federal Capital Territory report with area council counts and collections in Nigerian naira](docs/screenshots/geographic-report.webp)](docs/screenshots/geographic-report.webp) |

<details>
<summary>Number formats, hosting assignments and billing</summary>

| School IDs and institution types | Invoice numbering |
| --- | --- |
| [![School registry settings previewing a country code followed by ten random digits](docs/screenshots/school-numbering.webp)](docs/screenshots/school-numbering.webp) | [![Company invoice settings with the default twelve-digit random format and example](docs/screenshots/invoice-numbering.webp)](docs/screenshots/invoice-numbering.webp) |

| Hosting by country and education system | Billing and receivables |
| --- | --- |
| [![Country placements grouped into K–12 and higher education cards with a missing placements filter](docs/screenshots/institution-routing.webp)](docs/screenshots/institution-routing.webp) | [![Billing workspace with balances grouped by currency and school invoices](docs/screenshots/school-billing.webp)](docs/screenshots/school-billing.webp) |

</details>

### Approved school profile

School owners and administrators can publish contacts for students and families and upload versions of the school logo for connected systems.

| School contact information | School logo variants |
| --- | --- |
| [![Palm Court Academy school workspace with enquiry emails, website, reception address and office hours](docs/screenshots/school-contacts.webp)](docs/screenshots/school-contacts.webp) | [![Uploaded Palm Court Academy marks previewed across the nine school logo slots](docs/screenshots/school-logos.webp)](docs/screenshots/school-logos.webp) |

### Registration workspace

School representatives can invite named collaborators, authorize agreements, resume document uploads and request registration for a network of institutions. Reviewers verify the institution against an independent source and handle existing-school claims. After approval the school can track its country- and sector-specific SIS handoff. [School and reviewer guide](docs/registration-workspace.md)

## Staff, support and webhooks

- **Company staff** lets owners invite operators, manage direct and group-based access, record a staff number, department, reporting line and induction, and review each person’s open support work. Offboarding revokes company grants and lets the owner hand open tickets to an eligible successor or return them to the queue.
- **The header account menu** opens personal details, time zone, notification preferences, access and security, guides and sign-out. Applicant accounts open their country-specific profile and security pages.
- **Support** gives each ticket an owner and collaborators. Staff can claim, hand off, release or leave a ticket and review the assignment history. The editor supports formatting, preview, private drafts, saved responses and attachments. Files are shared immediately with the audience selected in the composer.
- **Webhooks** manages the primary SIS receiver and additional subscriptions per country and institution deployment. Owners configure approved HTTPS destinations, select topics, send tests, pause delivery and rotate signing keys. The delivery log shows the event payload, individual attempts and transport results. Owners and country operations staff can replay a delivery.

Webhook delivery is at least once. Verify the timestamp and HMAC over the raw body, deduplicate by event ID, and use the tenant revision when applying changes. Rotation signs with the current key and also supplies a previous-key signature for 24 hours. Paused subscriptions retain queued events. Owners can retire a paused additional subscription to cancel its queue and retain delivery history. Transient failures retry up to eight attempts. Terminal failures create an email notification for eligible operations staff. Configure `APPROVED_INTEGRATION_HOSTS`, `PROVIDER_MASTER_KEY`, the worker and an email transport before connecting production receivers. See the [integration contract](reference/openapi.yaml) and [reference receiver](reference/consumer.ts).

## Shared design system

SchoolOnboarding uses the versioned [SchoolOps UI package](packages/school-ui/README.md) built on Astryx. The K–12 and higher education SIS can install the same package in their own repositories. School identity snapshots expose the approved institution’s logos, accent, typeface and colour mode. Company and country brand settings apply to public sign-in and registration.

| Workflow | How to use it |
| --- | --- |
| Staff admissions | Open **Applications → Registration requests**. Search by institution, email, payment reference or reviewer. Choose a country and status, open a case, and return to the filtered list. |
| School registration | Start at **/apply**, choose a country and follow the steps for that market. Completed steps can be revisited to make corrections. |
| School appearance | Open the approved school’s identity page to manage its marks and appearance. The integration snapshot carries the same settings to the assigned SIS. |
| Support | Open a ticket to see the conversation alongside the assignment and deadlines. The composer identifies who can read the message and its attachments. |
| Registration reporting | Open **Reports → Operations** and choose a date range, country and institution sector. The counts cover cases opened during that period. Unclassified registrations have their own sector filter. Operations exports and scheduled reports include counts for each country and sector. |

The repeatable admissions benchmark uses five fresh browser contexts and reports the median time until the table is visible and the encoded JavaScript downloaded. Run `node test/browser/measure-admissions.mjs` after a production build with the journey browser installed.

### Registration operations

Schools can resume a saved draft or interrupted document upload and open a requested correction directly from their application overview. Staff can save named views on the registration desk, see which school replied, and open the next case with the same filters. The operations overview places actionable exceptions before school totals. Hosting shows K–12 and higher education together for each country. Preview a routing change to see which schools and credentials it affects.

The registration progress report includes mobile verification, repeat document requests, time between milestones and approval to first authenticated SIS sign-in. Operations users can drill into the cases for a milestone. A downstream SIS reports a successful session through the scoped events endpoint using `kind=sign_in`. Cases with no reported sign-in remain outstanding. Use **Management → Country launches** to record controlled staging receipts for each offered sector. [Launch and rehearsal instructions](docs/launch-readiness.md)

## Run the demo

Install Node.js 24 and use two terminals from this directory.

```sh
npm ci
DEMO_MODE=true npm run api
```

```sh
npm run dev
```

Open the URL printed by Next.js. Use these paths on that host to explore the portal.

| Path | What to try |
| --- | --- |
| `/apply` | Choose any open demo country and complete the four-step registration. Follow the demo email link and verify the mobile number in the applicant workspace. |
| `/onboarding` | Return to a saved application using its country and work email. Open Documents or Reviewer messages to follow up. |
| `/guide` | Read the onboarding instructions when the company-wide guide is enabled. |
| `/sign-in` | Open the demo portal. A deployment with institutional identity configured shows its enabled sign-in providers here. |
| `/` | Switch between operations admin, Nigeria operator and school administrator using the account menu to explore their workspaces. |
| `/countries/KE` | Inspect Kenya’s onboarding switch, signup state, local currency and sector routing. |
| `/settings/school-registry` | Preview the seven school ID formats and manage institution types. |
| `/settings?tab=invoices` | Choose company-wide invoice numbering or select a country to configure its issuer and taxes. |
| `/reports/geography` | Select a country, then a region or state, to see local school counts and collections by currency. |
| `/schools/demo-school-1/identity` | Open the seeded school’s contact and logo editor as its school owner or an authorized operator. |

Demo data is stored under `.data/`. The demo simulates verification messages and skips delivery of emails and unconfigured webhooks. The production API requires PostgreSQL, Keycloak configuration and a signing secret. It ignores demo mode when `NODE_ENV=production`.

```sh
npm run typecheck
npm test
npm run build
```

The test suite uses embedded PostgreSQL by default. Set `TEST_DATABASE_URL` to run it against an **empty disposable PostgreSQL 17 database**. The tests create tables and records in the supplied database.

## Architecture

- Next.js serves the applicant, school administrator, and operator interfaces. NestJS handles the operations and module API. A separate worker sends notifications, issues invoices, processes lifecycle deadlines, and delivers webhooks.
- PostgreSQL stores tenant and country records, approvals, invoice snapshots, the durable job queue, and the webhook outbox. Composite foreign keys enforce country consistency on related records. The API applies tenant and country scope on each protected action. See [the SQL schema](server/schema.sql).
- Keycloak manages portal identities. Grants in PostgreSQL determine access to country operations and school accounts. Each SMS deployment manages sign-in for its module users. School users can use billing and support while module access is restricted.
- Create a country in **Countries**. Set its signup state, allowed currencies, invoice issuer, tax settings, terms, and deployment. Pilot signup inherits the approved email list unless a policy is configured. Operators pause a country to stop new applications. An institution with operations in multiple countries has a tenant in each country and can link those tenants through a school group.
- The reference SMS consumer verifies signed events and checks access with the portal. A live access request is required for a new session. Existing sessions can use a verified decision within the selected outage window. See the [OpenAPI contract](reference/openapi.yaml) and [reference configuration](deploy/compose.reference.yml). Set separate service tokens and signing secrets for each country and education system.

## Deploy on Hetzner

1. Create staging and production environments with distinct credentials and storage. For production, place the app VM and database VM on a Hetzner private network. Configure the private DB port for access only from the app VM. Copy `deploy/compose.database.yml` and `deploy/init-databases.sh` to the database host, then run Compose with `DB_BIND_IP`, `POSTGRES_PASSWORD`, `PORTAL_DB_PASSWORD`, and `IDENTITY_DB_PASSWORD`. For a single-host pilot, bind PostgreSQL to the VM interface reachable from its app containers and restrict access with the host firewall.
2. Put `compose.yml` and `deploy/` under `/srv/schoolops` on the app host. Set the Compose `.env`, `.env.api`, and `.env.identity` values from [the environment template](.env.example). Use a unique app database role and identity database role. Configure the portal and authentication DNS names, SMTP, private S3-compatible storage, and the authorized company owner email. The Keycloak realm import sets verified email and OTP enrollment for new users. Validate those flows and the owner grant in staging.
3. Configure GitHub environment secrets `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, and `DEPLOY_TARGET`. Give the deployment host permission to pull private GHCR images. Require environment approval for production. The release workflow tags an image with its commit and deploys it through [the release script](deploy/release.sh). Keep release metadata and deployment configuration on the app host. The script rolls back to the prior recorded image if health checks fail. Keep database changes compatible with the previous image.
4. Configure backup retention and restore monitoring before taking payments. Schedule [the encrypted backup script](deploy/backup.sh) on the database host with an age public recipient and restricted off-server S3 credentials. The script backs up the app and Keycloak databases. Configure object versioning and an independent backup for private documents. Run a restore drill into an isolated PostgreSQL host, check role ownership and row counts, start staging against the restored copies, and confirm portal login, school visibility, and invoice integrity.
5. Run the Nigeria and Ghana SMS stacks in their approved regions. Assign their endpoints and distinct credentials in the portal. Restrict `APPROVED_INTEGRATION_HOSTS` to the expected webhook and private merchant integration hostnames. Verify activation, suspension, and recovery for each country before enabling its paid modules.

## Payment integrations

Paystack and Flutterwave use provider checkout and server-side verification APIs. Paystack callbacks require the merchant signature. Flutterwave callbacks use the credential named by the route plus `_WEBHOOK` as the webhook secret reference. Set and verify the merchant’s webhook URL before using the route. Credentials and routing are separate for every merchant account.

Interswitch NGN card checkout in Nigeria uses the direct Web Checkout integration. Configure the merchant code, pay item ID, and environment. Set the secret reference to the Interswitch webhook signing secret. The browser return is a status hint. The portal requeries Interswitch and requires confirmed currency from the provider response or a signed webhook before allocating a payment.

CoralPay and other Interswitch routes use a **merchant integration service interface**. Deploy a provider-certified integration for each merchant before enabling those routes. Set its approved URL and Bearer credential. The service implements:

- `POST /checkout` with the merchant label, unique reference, currency, amount in minor units, method, customer email, return URL, and webhook URL. Respond with `{ "checkoutUrl": "https://…" }`.
- `POST /verify` with merchant label, provider, and reference. Respond with `{ "status": "paid", "reference": "…", "currency": "NGN", "amountMinor": 10000 }`. Use `pending` or `failed` when appropriate.
- Forward callbacks to the route-specific webhook with a hex HMAC-SHA256 of the raw body in `X-Merchant-Signature`. The portal still rechecks the payment against the merchant service before allocation.

Use a separate sandbox route for each country, merchant, and method. Test callback signatures, transaction verification, repeated callbacks, and wrong currency or amount. An unresolved online payment remains pending until merchant reconciliation. Finance can confirm reported transfers, apply credits, and record provider-confirmed refunds and reversals. Configure real issuers, country tax rules, approved hosting regions, merchant settlement access, and document retention before launch.

## Operations settings

**Settings** includes company defaults, country overrides, branding uploads, invoice profiles, payment routes, email and text providers, and access policies. Country configuration supplies the initial locale and timezone. Company policies provide shared defaults and explicit country overrides take precedence. Brand slots accept PNG and JPEG images up to 1 MB. Favicons also accept ICO. An issued invoice retains its original logo, issuer, tax breakdown, and calculation rules.

Create an effective-dated invoice profile for each country under **Invoices & tax**. Set the issuer and buyer details, document series, terms, and line tax treatments. The preview calculates inclusive and exclusive tax, discounts, withholding when selected, and rounding without issuing an invoice. Where a profile uses withholding, the invoice shows gross tax and the net amount due separately. Invoice PDFs, receipts for allocated cash payments, and linked credit notes are available from the Billing invoice view. Credit notes can use one original invoice line or be distributed across eligible lines. Confirm the required local invoice numbering, tax treatment, withholding, and filing rules before using a profile in production.

### Payments, email, and text messaging

- Payment profiles separate sandbox and live routing. The sandbox checkout action records an isolated test transaction and verifies its merchant response without applying a payment to a school invoice. A payment attempt retains its original merchant configuration through credential rotation, including its verification configuration.
- Configure email with an SMTP connection URL or a Postmark server token. Configure text messaging with a Twilio account SID, auth token, and approved E.164 sender. Enabled live profiles route first by matching country and then by priority. The global SMTP environment configuration serves as the email fallback when a live profile is absent. The sandbox test action restricts recipients to the address or number configured on the profile. The demo simulates delivery.
- The provider forms accept server secret references or write-only encrypted credentials. Set `PROVIDER_MASTER_KEY` to the same 32-byte hex key in the API and worker. Store a copy securely with your recovery material. Restore it with the database. Keep environment secret versions in place for any legacy routes awaiting reconciliation.
- Configure delivery callbacks at `/api/v1/communications/webhook/{providerId}`. Postmark Delivery and Bounce hooks use HTTP Basic authentication with username `schoolops` and the profile’s webhook password. Twilio requests are verified using its signature and the configured public URL. Enable transactional texts per country and record the school's opt-in and an E.164 phone number.
- To accept replies by email, set a dedicated `SUPPORT_REPLY_DOMAIN` and `SUPPORT_REPLY_SECRET`, route the domain to a Postmark inbound stream, and configure `/api/v1/communications/inbound/{providerId}` with the same Basic authentication. The reply address identifies its ticket and authorized school participants can reply. Repeated webhook deliveries produce one message.

### Reporting and support

The support inbox supports server-side conversation search, team and owner filters, business-hours response and resolution targets, escalation, agent-only canned responses, and published help articles. Response drafts from MCP appear in the author's reply composer. Staff can preview, edit and send the draft from the ticket.

Reports filter by country, currency, and date range. Operational totals show the current state, with new applications filtered by date. Invoices use issue dates, cash uses receipt dates, and adjustments use their recorded dates. Receivable balances show current allocations, with separate lines for credits, refunds, and cash. Exports are generated by the worker as PDF, XLSX, CSV, or JSON. Spreadsheet and detail exports preserve original currency minor units. The requester can download a file for 48 hours while retaining the necessary country access.

### Administration MCP

The Streamable HTTP endpoint is `/api/mcp`. It requires a Keycloak access token with the dedicated audience `schoolops-admin-mcp` (or the value of `MCP_AUDIENCE`) and `schoolops.read` scope. In Keycloak, configure an operator OAuth client with your MCP client's exact redirect URI, authorization code flow with PKCE, and an audience mapper for the MCP resource. Assign the optional `schoolops.request` scope to operators who may draft replies or submit approval requests. Operators need existing portal memberships. The endpoint advertises protected resource metadata in the authentication challenge.

Company owners can open **Integrations → Administration MCP → MCP features and access** at `/integrations/mcp`. The catalog is built from the tool registrations and lists the required OAuth scope and operator access for every tool. Use MCP `tools/list` to discover the exact input schema for each workflow and `resources/list` to find the OpenAPI contract.

| Token scope | Authority |
|---|---|
| `schoolops.read` | Required for the connection. Read records, authorized files, reports and configuration within the operator's grants. |
| `schoolops.request` | In addition to read access, save a ticket draft or request a reviewed financial or tenant-access change. The returned link opens the corresponding portal review. |
| `schoolops.manage` | In addition to read access, perform the permitted management workflows. Add this as an optional client scope in Keycloak and assign it explicitly to approved operator clients. |

The catalog covers onboarding and document review, geography, exports and scheduled reports, school identity, staff and access groups, market setup, payments, messaging, hosting, support, billing, operational tasks and integrations. Read and manage tools reuse portal authorization and record-ownership checks. A school authorizes support inspections, accepts its own agreements and signs off its own implementation steps. An operator reviews a drafted reply or financial or access approval in the portal. For a local demo, `DEMO_MCP_TOKEN` with `DEMO_MODE=true` grants read and request access.

**Settings changes through MCP.** A company owner with `schoolops.read` and `schoolops.manage` can read, change and verify settings. For admission changes, call `get_admission_policies`, pass the target scope’s current revision to `set_admission_policy`, then reread the effective country policy. General and brand settings use `get_portal_settings` and `update_portal_settings`. The static demo token grants read and request scopes.

| MCP resource | Contents |
| --- | --- |
| `schoolops://administration/guide` | Workflow decisions, permissions, settings and provider-specific prerequisites |
| `schoolops://administration/admissions` | All admission modes, charges, invitation transitions, refunds and example writes |
| `schoolops://administration/tools` | Every registered tool with its input schema, options, annotations, scope and role access |
| `schoolops://integrations/openapi` | Deployment REST endpoints and signed webhook contract |

The tool reference comes from live SDK discovery. Automated tests compare it to the running MCP server. [Administration guide](docs/mcp-administration.md) · [Tool reference](reference/administration-tools.json) · [Admission guide](docs/registration-policy.md)

### Team access groups

Open **Company staff → Access groups** or the school's **Team → Access groups**. A company owner manages company groups. A school owner manages their school's groups, and a company owner can administer a school team. Choose a group name, role, members and optional country. A group adds one role. A person may belong to several groups. A country-restricted membership keeps that restriction even in a company-wide group. Owner roles are granted through individual invitations. Direct role changes and revocation clear that membership's group assignments. Group changes take effect on the next authorized request, including requests made with an already issued MCP token.

### Registration protection

Open **Settings → General → Registration protection** under company-wide settings. Select Cloudflare Turnstile, Google reCAPTCHA v2 checkbox or hCaptcha. Register the portal hostname in the chosen vendor's console and enter the matching site key, hostname and secret. The server encrypts secrets using the configured provider master key. Switching providers retains their configurations. Existing installations start with challenges disabled.

When enabled, the server verifies a fresh token and hostname before accepting a registration, emailing a draft, recovering a tracking link or requesting applicant sign-in mail. Verification service failures leave those requests unprocessed and the applicant can retry. The challenge also protects access requests, code redemption and registration starts.

### Admission policies and registration payments

Open **Settings → Admission policy** to set a company default or a country override. Choose open registration, reviewed requests, invitation-only registration, an approved email list or paused intake. Set a separate charge for each policy. A paid registration can collect a nonrefundable fee or a deposit that credits the school’s invoices in the same currency. The built-in default is **Request access, then invitation** with **No charge**. Saved company and country policies take precedence. Pilots without a saved policy keep their approved email lists. Disabled countries remain closed.

Use **Applications → Registration requests** to approve requests, issue single-use invitations, verify payments or record completed refunds. Access follows each operator’s role and assigned countries. [School registration policies and payments](docs/registration-policy.md)

**MCP discovery example**

```sh
curl -H "Authorization: Bearer ${MCP_ACCESS_TOKEN}" \
  -H "Accept: application/json, text/event-stream" \
  -H "Content-Type: application/json" \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  "https://schools.example.com/api/mcp"
```

For verification against PostgreSQL, set `TEST_DATABASE_URL` and `UPGRADE_TEST_DATABASE_URL` to separate empty disposable databases before running the test suite.

## Country, routing, and team administration

- Use **Countries** to add and manage signup policies, currencies, and billing defaults on dedicated pages. Creating a country does not configure its deployment.
- Use **Hosting** to register approved infrastructure regions, then assign a deployment to each education system in the country. A routing change for a country with schools requires confirmation. Prepare the target infrastructure and data first. Each country and education system pair retains its own deployment ID. Use an approved host and provision the destination webhook signing secret before switching.
- Use **Payment routing** to create separate Paystack, Flutterwave, CoralPay, or Interswitch merchant accounts for specific countries and environments. Add rules for the currency and payment method. Lower priority numbers win among enabled accounts. An inactive account is skipped for new checkouts. Legacy routes keep working and can be linked to a saved account. Pending payment attempts retain the credential configuration used when checkout began.
- Use **Integrations** to issue time-limited read, readiness, or count-submission tokens for a deployment. Copy tokens at creation. Its connection endpoint is `GET /api/v1/sms-deployments/{id}/connection`. Keep the legacy token available during rotation and disable it after moving callers to scoped credentials. Use signed test events, attempt history, and replay to inspect deliveries. On replay the event ID stays the same and the delivery attempt ID changes. Consumers should deduplicate using the event ID. [Integration API contract](reference/openapi.yaml)
- Company owners can use **Company staff** to invite operations, finance, or support staff for a country or across the company. A school owner can use **Manage school team** to invite school owners, administrators, billing contacts, and support contacts. Each invitation expires after seven days and is accepted with the matching verified email. Managers can resend, change access, or revoke a grant. The last active owner is protected.
- **Settings → Branding** previews the logo, wordmark, and assembled portal header separately on light and dark backgrounds.

### Additional messaging providers

Select the adapter first. The profile form shows the credentials and sender fields relevant to that adapter. Email supports SMTP, Postmark, Amazon SES, Brevo, Google Workspace/Gmail, Twilio SendGrid, Resend, and Mailgun. Text messaging supports Twilio, Termii, Africa’s Talking, Amazon SNS, and Vonage.

For SES and SNS, choose an enabled AWS region and use either a scoped workload identity or an access key. With explicit AWS keys, the credential fields are the secret access key and optional session token. For a Google Workspace/Gmail sender, supply the mailbox, OAuth client ID, client secret, and refresh token authorized for SMTP. When using a server secret reference with AWS keys or Google OAuth, store a JSON value with `secret` and `extra` keys. A Google refresh token is required as `extra`. For AWS keys, `extra` supplies an optional session token. Verify sender identities, domain registration, and country coverage with the chosen provider. Postmark and Twilio have delivery callback processing. Other adapters show the provider’s acceptance result.

Use `ADMIN_TEST_DATABASE_URL` as a third empty disposable PostgreSQL database to include the administration workflow suite in a PostgreSQL verification run.

## Google and Microsoft sign-in

Approved school users and company staff can use Google, Google Workspace or Microsoft Entra through Keycloak. The deployment can require a specific Workspace domain or Entra tenant for individual schools and operations staff. Existing users link a provider through **Manage sign-in methods**. Applicants continue to use country-scoped email links. See the [setup, migration and pilot instructions](docs/institutional-sign-in.md).

## Using the portal guides

Company owners control guide visibility in **Settings → General → School onboarding**. When enabled, schools can read the searchable registration guide at `/guide` before signing in. In the applicant workspace, **Onboarding guide** opens the same instructions with links scoped to the selected application. After approval, **Portal guides** at `/help` covers the school team, agreements, implementation, billing and support. Operations staff see guides for their roles.

Applicants use single-use email links. Invited school users and operations staff use the hosted identity service. Its registration and update-password forms show an advisory strength meter and confirmation feedback. The estimator runs in the browser using the bundled [zxcvbn 4.4.2](https://www.npmjs.com/package/zxcvbn/v/4.4.2) and its [MIT license](deploy/themes/schoolops/login/resources/js/zxcvbn-LICENSE.txt). Keycloak enforces the realm's password policy. Registration, sign-in and password changes have individual show/hide buttons.

## Pilot onboarding

Schools start at `/apply`. The default admission step collects the registered name and work email for operations review. Once admitted, **Save draft** keeps a local copy and sends an expiring resume link when a valid work email is supplied. The emailed draft works across devices. Applicants select required documents again after resuming. Operations can list up to five required documents in each country editor. The application accepts PDFs, PNGs, and JPEGs totaling up to 2 MB. Production uploads require the configured private object store.

Saving an emailed draft or submitting registration creates a country-scoped applicant account. At `/onboarding`, schools request a single-use sign-in link using their country and work email. Links expire in 15 minutes. The initial verification email also signs the school into its application. From the workspace, schools can resume drafts, correct registration details, upload documents, replace individual files and reply to reviewer queries. Reviewers can see correspondence and earlier file versions. The onboarding sidebar links to dedicated school details, verification, documents, reviewer messages, saved drafts, profile, and sign-in security pages. Applicants can update their display name and job title, sign out on one device, or end all email-link sessions for their country account. Pre-approval sessions have access only to onboarding. Approval issues the school-owner invitation for the same email address.

Email verification and a six-digit SMS code are both required before approval. Codes expire in 10 minutes, allow five attempts and are limited per application and recipient. Configure an enabled live SMS provider for each market or a global fallback. API and worker processes must share `AUTH_SECRET`. Demo mode simulates deliveries and shows the SMS code in the applicant workspace. Existing pending applications also require mobile verification. Approved schools retain their existing access.

The verification email includes a status link. Applicants can request a replacement from `/application-status` without exposing whether an email has applied. Operators can see email activity and resend verification, status, and first-owner invitations from the application review. Invitation and verification links are renewed when resent. Enable a live email profile for each market or set the SMTP fallback. Configure Keycloak's SMTP separately for identity verification and password recovery.

Use `/sign-in` for returning users. First-time school owners open the invitation and sign in through Keycloak using the invited email. They can use an enabled institutional connection or register a local identity. Existing users can link a provider after signing in with their current method. The realm requires verified email and OTP enrollment. The identity service mounts the SchoolOps login theme from `deploy/themes/schoolops`. New realms select it during import. For an existing realm, select **schoolops** under **Realm settings → Themes → Login theme**, enable the **Update Password** required action and add the portal base URL to the client's valid post-logout redirect URIs. For each market being launched, validate its enabled education systems with distinct school accounts and a test inbox. Submit, verify the email and mobile number, approve, accept the invitation, sign in, start a trial or activate an agreement, and open the assigned school system after the deployment marks a module ready. Confirm that suspension hides the launch link and denies module access, and that one country's user and integration credential cannot access the other country's school.

Use **Billing → Reconcile settlements** to load bank or merchant statements. Choose the country and an account, then upload or paste plain CSV or tab-separated rows headed `payout,reference,date,currency,gross,fees`. Use ISO dates and currency codes. Amounts are whole minor units in the transaction currency. Each row represents one transaction within a payout. Imports match recorded payments by account or bank reference, amount, and currency. Importing or reviewing rows does not allocate payments. Use the finance approval flow for existing transfer reports, adjustments, and unapplied funds.

Under **Support → Routing and alerts**, configure an eligible assignee and deadline warning per country and team. Warnings go to the assignee and the configured support address. Setting the lead time to zero disables the advance warning for that team. The operations report groups the onboarding funnel by application country and intake date. Historical sign-in and activation counts include milestones recoverable from existing membership and tenant state. Precise timestamps are recorded going forward.

The integrations page shows database readiness, worker and scheduler heartbeats, and failed and delayed jobs for company owners. Point an uptime monitor at `/api/ready` or schedule [the monitor script](deploy/monitor.sh) from an independent host with `PORTAL_URL` and optional `OIDC_ISSUER`. Configure the scheduler to alert on nonzero exits. GitHub CI checks the project and runs the suite against PostgreSQL 17 when the repository is connected. `PILOT_TEST_DATABASE_URL` selects an empty disposable database for the pilot regression suite.

## Academic system routing

Schools select their country first, followed by their education system and institution type. Universities, polytechnics and colleges of education use higher education. Primary and secondary schools use K–12. Applicants selecting a vocational institution or another type explicitly choose their system. Applicants can correct the selection before approval. An approved school can wait for its matching placement while its owner uses the billing and support portal.

In **Hosting → Country placements**, open the K–12 or higher-education row for the market. Configure the region, portal URL and signed webhook. In **Integrations**, issue scoped service credentials for that deployment. Set `REFERENCE_EDUCATION_SECTOR=higher` on a higher-education reference consumer. For Ghana the default deployment IDs are `gh-sms` and `gh-higher`. Configure the real academic services at those endpoints. The portal only enables launch after the assigned service confirms module readiness and the school is eligible.

Use **Schools → Education system** to find higher institutions or legacy records requiring classification. A country operations user can open the school, select **Manage education system**, and record a reason. Reclassification clears old module readiness, signals removal to the previous deployment, and sends the new assignment to the matching deployment. Signed changes, access decisions, deployment identity, tenant snapshots, reports and the administration MCP carry the education system.

Existing country-only deployment IDs and credentials are retained as K–12 placements. The upgrade recognizes known institution types. Ambiguous existing tenants are disconnected from academic services pending operator classification. Review **Classification required** after upgrade. A route change updates routing and requires new readiness. Moving a live destination revokes its service credentials. Move or restore regional academic data, rotate the webhook signing key and issue new scoped tokens to the destination.

The release workflow installs the selected revision’s Compose file, Caddy configuration and identity theme under `/srv/schoolops/releases`. Secrets remain in the existing host environment files. Release verification checks portal registration, sign-in, identity discovery, login redirection and worker readiness through the configured portal and identity domains. Rehearse the first schema upgrade and recovery on staging before deploying it to schools. Keycloak realm import applies to new realms. Apply required changes separately to any existing realm.

### Notifications, reporting and invoice verification

In **Settings → Providers**, configure a country or company-wide profile for each channel. WhatsApp supports Meta Cloud API and Twilio. Both expect an approved template with one body variable for the message text. Configure the callback path shown on the profile to receive delivery updates. For school invoice and support notifications, enable the channel in general settings and record the school’s separate SMS or WhatsApp opt-in on its profile.

Each channel also supports a custom HTTPS JSON POST adapter. Add the destination hostname to `APPROVED_INTEGRATION_HOSTS` on both API and worker, select its authentication header and define the JSON payload. For example, `{"recipient":"{{to}}","from":"{{sender}}","message":"{{body}}"}` maps the portal’s fields to a provider request. Successful delivery responses can supply an external ID in `X-Message-Id` or a configurable JSON field such as `messages.0.id`. For delivery updates, POST `{"id":"provider-message-id","status":"delivered"}` to the profile callback with `X-Event-Timestamp` and `X-Event-Signature`, using the configured receipt secret and the timestamp/signature format in the integration contract.

Use **Reports → Schedule report** to choose a country scope, report, format, first period, cadence and delivery channels. The scheduled report uses the country and currency selected on the Reports page. Daily, weekly, monthly, quarterly, semiannual, annual and custom day intervals use UTC. A period includes its start date and ends the day before the next period starts. After export, the requesting operator receives a private download link by email, SMS or WhatsApp. Downloads expire after two days and recheck the operator’s permissions. PDF reports use the effective market logo, company name, address and contact details.

New invoice PDF downloads include a QR code pointing to `PUBLIC_URL`. Anyone holding the code can confirm the invoice number, issuer, billed school, dates, currency, total, amount applied, remaining balance and current ledger status. Re-download existing invoices to obtain a copy with a code.

Connected deployments can publish versioned module events via the REST API or a signed inbound webhook using the `events:write` scope. Retries reuse the same event ID. The operations overview refreshes every 30 seconds while visible, with balances by currency, readiness, delivery failures and recent events. Operator sessions can read the same data at `GET /api/v1/operations-overview?country=GH`. Administration MCP clients can call `get_operations_overview` and read the contract resource `schoolops://integrations/openapi`. [Deployment API and webhook contract](reference/openapi.yaml)

## Management workspace

Open **Management** in the portal sidebar. Company staff see the workspaces permitted by their role and country. School owners and administrators can open their own implementation plans and support authorizations.

| Workspace | Daily use |
|---|---|
| Work queue | Assign source-linked tasks, set UTC due dates and choose a staff escalation recipient. The worker reconciles application reviews, overdue invoices, pending provisioning, failed deliveries, overdue recovery and success follow-ups, and delayed first sign-ins. Resolution of the source closes the task. Recurrence opens a new task and preserves the previous resolution time. |
| Implementation | Set checklist templates per country and education system. Approval creates a school plan. Existing schools receive one on first use. Operations records evidence for each step, and the school signs off after all steps are complete. Staff sign-ins, module readiness and the first reported activity provide independent progress indicators. |
| Renewals and recovery | Review the renewal calendar, outstanding balances, promises and disputes. The 90-day next-bill forecast uses the last invoice in the same currency for each school with an upcoming bill. Estimates exclude schools without a matching invoice. Finance can request grace through a specified UTC date, up to 90 days ahead. Existing approval policy controls the decision. |
| Packages | Preview and publish versioned packages per market and education system, with required module dependencies. Retiring a package removes it from new offers. Accepted agreements and outstanding offers keep their original terms. Markets without a catalog retain their existing module choices. |
| Country launches | Choose the education systems offered, review configuration evidence, and record the verifier for each requirement. Configuration changes invalidate the corresponding verification. A company owner can open registration from a completed checklist. |
| School success | Assign an account manager and record milestones, training, escalations and dated follow-ups alongside operational activity. Schools awaiting their first staff sign-in after 14 days appear in the work queue. |
| Support access | A school administrator chooses an active support operator, a school or module scope, a reason and an expiry of 1–168 hours. The authorized operator can inspect provisioning and recent module events. Each inspection is logged and visible to the school. Revocation and expiry apply to subsequent requests. |

The management API is under `/api/v1/management`. All management mutations require an authenticated portal session and enforce the same role and country checks used by the pages.

## Country launch readiness

Operations staff can draft registration requirements for each country and education system under **Countries → Manage country → Registration requirements**. A company owner reviews the saved questions and document list, confirms country team sign-off, and publishes the version. Use **Management → Country launches** to verify the enabled sectors and open registration.

Run `npm run build` followed by `CHROMIUM_PATH=/path/to/chrome npm run test:journey` to exercise every enabled country and offered sector, including local geography, currency routing, contact verification and the assigned SIS. The rehearsal uses temporary local services, a test identity provider and synthetic contact details. GitHub verification also exercises PostgreSQL and an isolated restore. A production release promotes the staging image digest for the verified commit.

[Country sign-off, release evidence, backup and disaster recovery](docs/launch-readiness.md)

## School IDs, institution types and geographic reporting

### School and invoice number formats

A company owner chooses school IDs under **Settings → School IDs and institution types** and invoice numbers under **Settings → Invoices & tax → Company defaults**. Approval assigns the school ID. Invoice issuance assigns the invoice number. A format change affects future records. Existing schools keep their IDs if they move or change institution type.

| School ID format | Example | Invoice number format | Example |
| --- | --- | --- | --- |
| Tenant UUID (default) | `550e8400-e29b-41d4-a716-446655440000` | Random 12 digits (default) | `583104728691` |
| Random 8 digits | `58310472` | Country, configured series, year and serial | `NG-INV-2026-000001` |
| Country, approval year and serial | `GH-2026-000123` | Country, year and serial | `KE-2026-000001` |
| Country, region, type and serial | `NG-LA-PRI-000123` | School ID and invoice serial | `58310472-INV-000001` |
| Random 12 digits | `583104728691` | Country followed by 10 digits | `GH7818817617` |
| Country followed by 10 digits | `GH7818817617` | 10 digits followed by country | `2677818181NG` |
| 10 digits followed by country | `2677818181NG` | Invoice UUID | `5d922a52-4536-46a2-861f-aa82a2b4a635` |

School serials are company-wide. The location/type format uses `NA` for a missing region and `LEGACY` for an unmapped historical type. The school directory supports lookup by school ID. Integrations use the stable tenant UUID and receive the issued school ID in `schoolCode`.

On the registry page, owners can create institution types, edit their display names, map them to one or both education systems, and retire or reactivate them. Each type has a permanent code. Approved schools retain their recorded classification until an operator reclassifies them.

### Geographic reporting

Open **Overview → Schools by location** or **Reports → Schools and collections by location**. Select a state or region to see its local areas. Authorized operators see invoiced amounts, payments received, refunds and reversals, and net collections in each original currency. The date range filters financial activity. School counts include all approved accounts, including archived ones.

The dashboard uses each school’s current registered location. Older schools appear under **Location unrecorded** until a school administrator or operator updates **School details → Edit registered location**. The city and postal address have separate fields.

## Country onboarding and school identity

### Supported countries

The demo opens all nine markets. Each has a local default currency, USD as an additional currency, a timezone and a two-level location directory. Registration and geographic reports use the same directory. Selecting the first area limits the choices in the second field. [Directory sources and coverage](server/assets/geography/README.md)

| Country | Default currency | Registered location |
| --- | --- | --- |
| Cameroon | XAF | Region → department |
| Ghana | GHS | Region → metropolitan, municipal or district assembly |
| Kenya | KES | County → constituency |
| Liberia | LRD | County → district |
| Malawi | MWK | Region → district or city |
| Nigeria | NGN | State or Federal Capital Territory → LGA or area council |
| Sierra Leone | SLE | Province or Western Area → district |
| South Africa | ZAR | Province → district or metropolitan municipality |
| The Gambia | GMD | Local government area → district |

In **Countries → Manage country**, **Enable school onboarding** controls new submissions and final approvals, including applications already under review. Open markets use reviewed access by default. An explicit admission policy can override this choice, and pilots without a saved policy use the approved email list. Draft and paused markets are closed. Newly seeded production markets start in draft. Before opening a market, configure the operating company’s terms, invoice issuer, live providers and hosting destinations in the country launch checklist.

### School branding and family contacts

After approval, open **Schools**, choose the school, then select **School branding and contact information**. School owners, school administrators and authorized operations staff can publish enquiry and admissions emails, phone, WhatsApp, website, visitor address and office hours.

The nine image slots cover light and dark logos, light and dark horizontal and vertical layouts, a wordmark, a favicon and a school document logo. The authenticated tenant snapshot returns current asset URLs and contacts under `identity`. Resolve the URLs against the onboarding portal origin. Company invoice branding is managed in **Settings**. [Tenant snapshot API](reference/openapi.yaml)
