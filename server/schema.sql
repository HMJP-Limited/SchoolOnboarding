CREATE TABLE IF NOT EXISTS countries (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'), name text NOT NULL,
  state text NOT NULL CHECK (state IN ('draft','pilot','open','paused')),
  config jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS deployments (
  id text PRIMARY KEY, country text NOT NULL UNIQUE REFERENCES countries(code),
  label text NOT NULL, region text NOT NULL, portal_url text, webhook_url text,
  credential_ref text NOT NULL, signing_ref text NOT NULL,
  UNIQUE (id,country)
);
CREATE TABLE IF NOT EXISTS school_groups (
  id text PRIMARY KEY, name text NOT NULL
);
CREATE TABLE IF NOT EXISTS applications (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code),
  name text NOT NULL, email text NOT NULL, status text NOT NULL,
  profile jsonb NOT NULL, verification_hash text, verification_expires timestamptz,
  verified_at timestamptz, terms_version text NOT NULL, owner text, note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id,country)
);
CREATE TABLE IF NOT EXISTS tenants (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code),
  application_id text UNIQUE, deployment_id text, group_id text REFERENCES school_groups(id),
  name text NOT NULL, email text NOT NULL, status text NOT NULL,
  profile jsonb NOT NULL DEFAULT '{}'::jsonb, hold text, access_until timestamptz,
  grace_until timestamptz, revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id,country),
  FOREIGN KEY (application_id,country) REFERENCES applications(id,country),
  FOREIGN KEY (deployment_id,country) REFERENCES deployments(id,country)
);
CREATE TABLE IF NOT EXISTS campuses (
  id text PRIMARY KEY, tenant_id text NOT NULL, country text NOT NULL,
  name text NOT NULL, address text NOT NULL,
  FOREIGN KEY (tenant_id,country) REFERENCES tenants(id,country)
);
CREATE TABLE IF NOT EXISTS memberships (
  id text PRIMARY KEY, subject text, email text NOT NULL, country text REFERENCES countries(code),
  tenant_id text, role text NOT NULL CHECK (role IN ('owner','ops','finance','support','school_owner','school_admin','school_billing','school_support')),
  invite_hash text, invite_expires timestamptz,
  FOREIGN KEY (tenant_id,country) REFERENCES tenants(id,country),
  CHECK (tenant_id IS NULL OR country IS NOT NULL),
  CHECK ((tenant_id IS NULL) = (role IN ('owner','ops','finance','support'))),
  UNIQUE NULLS NOT DISTINCT (email,country,tenant_id,role)
);
CREATE TABLE IF NOT EXISTS grants (
  tenant_id text NOT NULL, country text NOT NULL, module text NOT NULL,
  readiness text NOT NULL DEFAULT 'pending', enabled boolean NOT NULL DEFAULT true,
  provision_revision integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id,module),
  FOREIGN KEY (tenant_id,country) REFERENCES tenants(id,country)
);
CREATE TABLE IF NOT EXISTS agreements (
  id text PRIMARY KEY, tenant_id text NOT NULL, country text NOT NULL,
  version int NOT NULL, terms jsonb NOT NULL, state text NOT NULL,
  effective_on date NOT NULL, accepted_at timestamptz, accepted_by text,
  next_invoice_on date, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,version), UNIQUE (id,tenant_id,country),
  FOREIGN KEY (tenant_id,country) REFERENCES tenants(id,country)
);
CREATE TABLE IF NOT EXISTS student_counts (
  tenant_id text NOT NULL, country text NOT NULL, period date NOT NULL,
  revision integer NOT NULL, count integer NOT NULL CHECK (count >= 0),
  source text NOT NULL, observed_at timestamptz NOT NULL, approved boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id,period,revision),
  FOREIGN KEY (tenant_id,country) REFERENCES tenants(id,country)
);
CREATE TABLE IF NOT EXISTS invoices (
  id text PRIMARY KEY, tenant_id text NOT NULL, country text NOT NULL,
  agreement_id text NOT NULL, currency text NOT NULL, amount bigint NOT NULL CHECK (amount >= 0),
  allocated bigint NOT NULL DEFAULT 0 CHECK (allocated >= 0),
  state text NOT NULL, number text NOT NULL, period date NOT NULL, service_end date NOT NULL,
  due_on date NOT NULL, snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_id,period), UNIQUE (country,number), UNIQUE (id,country),
  FOREIGN KEY (agreement_id,tenant_id,country) REFERENCES agreements(id,tenant_id,country)
);
CREATE TABLE IF NOT EXISTS routes (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code),
  currency text NOT NULL, provider text NOT NULL, merchant text NOT NULL, method text NOT NULL,
  priority integer NOT NULL, enabled boolean NOT NULL DEFAULT false,
  secret_ref text NOT NULL, config jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (country,currency,provider,merchant,method), UNIQUE (id,country)
);
CREATE TABLE IF NOT EXISTS payments (
  id text PRIMARY KEY, invoice_id text NOT NULL, country text NOT NULL,
  route_id text, provider text NOT NULL, reference text NOT NULL,
  currency text NOT NULL, amount bigint NOT NULL CHECK (amount > 0),
  state text NOT NULL, detail text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (route_id,provider,reference),
  FOREIGN KEY (invoice_id,country) REFERENCES invoices(id,country),
  FOREIGN KEY (route_id,country) REFERENCES routes(id,country)
);
CREATE TABLE IF NOT EXISTS adjustments (
  id text PRIMARY KEY, payment_id text REFERENCES payments(id), invoice_id text NOT NULL,
  country text NOT NULL, kind text NOT NULL, amount bigint NOT NULL CHECK (amount > 0),
  reference text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id,reference),
  FOREIGN KEY (invoice_id,country) REFERENCES invoices(id,country)
);
CREATE TABLE IF NOT EXISTS tickets (
  id text PRIMARY KEY, tenant_id text NOT NULL, country text NOT NULL,
  title text NOT NULL, priority text NOT NULL, state text NOT NULL,
  owner text, due_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id,tenant_id,country),
  FOREIGN KEY (tenant_id,country) REFERENCES tenants(id,country)
);
CREATE TABLE IF NOT EXISTS messages (
  id text PRIMARY KEY, ticket_id text NOT NULL, tenant_id text NOT NULL, country text NOT NULL,
  author text NOT NULL, body text NOT NULL, internal boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (ticket_id,tenant_id,country) REFERENCES tickets(id,tenant_id,country)
);
CREATE TABLE IF NOT EXISTS attachments (
  id text PRIMARY KEY, tenant_id text, ticket_id text, application_id text, country text NOT NULL,
  object_key text NOT NULL, filename text NOT NULL, content_type text NOT NULL,
  internal boolean NOT NULL DEFAULT false,
  CHECK ((ticket_id IS NOT NULL AND tenant_id IS NOT NULL AND application_id IS NULL) OR
         (application_id IS NOT NULL AND ticket_id IS NULL AND tenant_id IS NULL)),
  FOREIGN KEY (ticket_id,tenant_id,country) REFERENCES tickets(id,tenant_id,country),
  FOREIGN KEY (application_id,country) REFERENCES applications(id,country)
);
CREATE TABLE IF NOT EXISTS controls (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS approvals (
  id text PRIMARY KEY, tenant_id text NOT NULL, country text NOT NULL,
  kind text NOT NULL, state text NOT NULL, mode text NOT NULL, reason text NOT NULL,
  payload jsonb NOT NULL, requested_by text NOT NULL, approved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,country) REFERENCES tenants(id,country)
);
CREATE TABLE IF NOT EXISTS audit (
  id text PRIMARY KEY, country text REFERENCES countries(code), tenant_id text,
  actor text NOT NULL, kind text NOT NULL, detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jobs (
  id text PRIMARY KEY, country text REFERENCES countries(code), kind text NOT NULL,
  key text UNIQUE NOT NULL, payload jsonb NOT NULL, state text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz, error text
);
CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(state,available_at);
CREATE INDEX IF NOT EXISTS applications_country ON applications(country,status,created_at DESC);
CREATE INDEX IF NOT EXISTS tenants_country ON tenants(country,status);
CREATE INDEX IF NOT EXISTS audit_country ON audit(country,created_at DESC);
CREATE INDEX IF NOT EXISTS tickets_country ON tickets(country,state,due_at);
CREATE INDEX IF NOT EXISTS invoices_tenant ON invoices(tenant_id,due_on);

ALTER TABLE applications ADD COLUMN IF NOT EXISTS edit_hash text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS edit_expires timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS exported_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS retain_until date;
