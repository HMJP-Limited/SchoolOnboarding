# SchoolOps

SchoolOps runs school onboarding, subscriptions, support, and tenant access from one portal. Start with Nigeria and Ghana. Each country has a dedicated SMS assignment, market settings, and independent payment routes. Country teams see schools within their grants. Authorized headquarters users can view reports across markets, with separate totals for each currency.

## Run the demo

Install Node.js 24 and use two terminals from this directory.

```sh
npm ci
DEMO_MODE=true npm run api
```

```sh
npm run dev
```

Open the URL printed by Next.js. Demo data is stored under `.data/`. The account menu switches between operations admin, Nigeria operator, and school administrator. Public signup is at `/apply`. Verification links appear in the demo so you can test onboarding without SMTP. Demo mode skips delivery of emails and unconfigured webhooks. The production API requires PostgreSQL, Keycloak configuration, and a secret, and ignores demo mode when `NODE_ENV=production`.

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
- Create a country in **Countries**. Set its signup state, allowed currencies, invoice issuer, tax settings, terms, and deployment. Pilot signup uses an email allowlist. Operators pause a country to stop new applications. An institution with operations in multiple countries has a tenant in each country and can link those tenants through a school group.
- The reference SMS consumer verifies signed events and checks access with the portal. A live access request is required for a new session. Existing sessions can use a verified decision within the selected outage window. See the [OpenAPI contract](reference/openapi.yaml) and [reference configuration](deploy/compose.reference.yml). Set separate service tokens and signing secrets for each country.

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
