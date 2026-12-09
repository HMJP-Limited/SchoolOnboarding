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

CREATE TABLE IF NOT EXISTS portal_settings (
  scope text PRIMARY KEY,
  general jsonb NOT NULL DEFAULT '{}', brand jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS brand_assets (
  id text PRIMARY KEY, scope text NOT NULL, slot text NOT NULL, object_key text NOT NULL,
  content_type text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS invoice_profiles (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code), effective_on date NOT NULL,
  revision int NOT NULL, config jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country,effective_on,revision)
);
CREATE TABLE IF NOT EXISTS document_sequences (
  country text NOT NULL REFERENCES countries(code), kind text NOT NULL, series text NOT NULL, year int NOT NULL,
  last_value bigint NOT NULL, PRIMARY KEY (country,kind,series,year)
);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS route_snapshot jsonb;
ALTER TABLE adjustments ADD COLUMN IF NOT EXISTS document jsonb;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS document jsonb;

CREATE TABLE IF NOT EXISTS communication_providers (
  id text PRIMARY KEY, country text NOT NULL DEFAULT '', channel text NOT NULL CHECK(channel IN ('email','text')),
  driver text NOT NULL, name text NOT NULL, mode text NOT NULL CHECK(mode IN ('test','live')),
  priority int NOT NULL, enabled boolean NOT NULL, config jsonb NOT NULL, credential_ref text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS provider_secrets (
  ref text PRIMARY KEY, ciphertext text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS communication_deliveries (
  id text PRIMARY KEY, job_id text UNIQUE NOT NULL REFERENCES jobs(id), country text,
  provider_id text REFERENCES communication_providers(id), channel text NOT NULL,
  external_id text, state text NOT NULL, error text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(provider_id,external_id)
);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS team text NOT NULL DEFAULT 'General';
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS first_response_at timestamptz;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolution_due_at timestamptz;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS last_activity_at timestamptz;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS escalated_at timestamptz;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS inbound_ref text UNIQUE;
CREATE INDEX IF NOT EXISTS support_activity ON tickets(country,team,state,last_activity_at);
CREATE TABLE IF NOT EXISTS support_content (
  id text PRIMARY KEY, country text NOT NULL, kind text NOT NULL CHECK(kind IN ('article','template')),
  title text NOT NULL, body text NOT NULL, published boolean NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS support_drafts (
  id text PRIMARY KEY, ticket_id text NOT NULL, tenant_id text NOT NULL, country text NOT NULL,
  subject text NOT NULL, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(ticket_id,tenant_id,country) REFERENCES tickets(id,tenant_id,country)
);
CREATE TABLE IF NOT EXISTS report_exports (
  id text PRIMARY KEY, subject text NOT NULL, country text, report text NOT NULL,
  format text NOT NULL, filters jsonb NOT NULL, state text NOT NULL,
  object_key text, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  error text
);
ALTER TABLE routes ADD COLUMN IF NOT EXISTS mode text;
UPDATE routes SET mode=CASE WHEN config->>'mode'='test' THEN 'test' ELSE 'live' END WHERE mode IS NULL;
ALTER TABLE routes ALTER COLUMN mode SET DEFAULT 'live';
ALTER TABLE routes ALTER COLUMN mode SET NOT NULL;
ALTER TABLE routes DROP CONSTRAINT IF EXISTS routes_country_currency_provider_merchant_method_key;
CREATE UNIQUE INDEX IF NOT EXISTS routes_country_mode_key ON routes(country,currency,provider,merchant,method,mode);
CREATE TABLE IF NOT EXISTS payment_route_tests (
  id text PRIMARY KEY, route_id text NOT NULL REFERENCES routes(id), reference text NOT NULL UNIQUE,
  country text NOT NULL REFERENCES countries(code), currency text NOT NULL, amount bigint NOT NULL,
  route_snapshot jsonb NOT NULL, state text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_accounts (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code), provider text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('test','live')), name text NOT NULL, merchant text NOT NULL,
  enabled boolean NOT NULL DEFAULT false, secret_ref text NOT NULL DEFAULT '',
  config jsonb NOT NULL DEFAULT '{}', revision int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,country)
);
ALTER TABLE routes ADD COLUMN IF NOT EXISTS account_id text REFERENCES payment_accounts(id);
CREATE INDEX IF NOT EXISTS routes_payment_account ON routes(account_id);
CREATE INDEX IF NOT EXISTS payment_accounts_market ON payment_accounts(country,provider,mode);
CREATE TABLE IF NOT EXISTS hosting_regions (
  id text PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, provider text NOT NULL,
  location text NOT NULL, state text NOT NULL CHECK(state IN ('active','maintenance','retired')),
  notes text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS hosting_region_id text REFERENCES hosting_regions(id);
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS configured_at timestamptz;
CREATE INDEX IF NOT EXISTS deployments_hosting_region ON deployments(hosting_region_id);
CREATE TABLE IF NOT EXISTS deployment_credentials (
  id text PRIMARY KEY, deployment_id text NOT NULL REFERENCES deployments(id), label text NOT NULL,
  token_hash text NOT NULL UNIQUE, scopes text[] NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  last_used_at timestamptz, revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS deployment_credentials_placement ON deployment_credentials(deployment_id);
CREATE TABLE IF NOT EXISTS integration_attempts (
  id text PRIMARY KEY, job_id text NOT NULL REFERENCES jobs(id), country text NOT NULL REFERENCES countries(code),
  deployment_id text NOT NULL, attempt int NOT NULL, state text NOT NULL,
  http_status int, duration_ms int NOT NULL, detail text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_attempts_job ON integration_attempts(job_id,created_at DESC);
CREATE INDEX IF NOT EXISTS integration_attempts_country ON integration_attempts(country,created_at DESC);
INSERT INTO hosting_regions(id,code,name,provider,location,state)
  SELECT DISTINCT 'legacy-'||md5(d.region),'legacy-'||substr(md5(d.region),1,12),d.region,'Existing infrastructure',d.region,'active'
  FROM deployments d WHERE d.hosting_region_id IS NULL AND trim(d.region) NOT IN ('','Unassigned','Demo region')
  ON CONFLICT DO NOTHING;
UPDATE deployments d SET hosting_region_id=r.id FROM hosting_regions r
  WHERE d.hosting_region_id IS NULL AND r.id='legacy-'||md5(d.region);
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS memberships_active_actor ON memberships(subject) WHERE revoked_at IS NULL;

ALTER TABLE applications ADD COLUMN IF NOT EXISTS status_hash text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS status_expires timestamptz;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS document_label text;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS first_seen_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS activated_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS applications_status_link ON applications(status_hash) WHERE status_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS applications_recipient ON applications(country,lower(email),created_at DESC);
CREATE TABLE IF NOT EXISTS application_drafts (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code), email text NOT NULL,
  secret_hash text NOT NULL UNIQUE, fields jsonb NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS intake_limits (
  key text PRIMARY KEY, window_ends timestamptz NOT NULL, uses integer NOT NULL
);
CREATE TABLE IF NOT EXISTS onboarding_messages (
  job_key text PRIMARY KEY REFERENCES jobs(key), application_id text NOT NULL REFERENCES applications(id),
  kind text NOT NULL CHECK (kind IN ('verification','invitation','status'))
);
CREATE INDEX IF NOT EXISTS onboarding_messages_application ON onboarding_messages(application_id,kind);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS response_alert_at timestamptz;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolution_alert_at timestamptz;
CREATE TABLE IF NOT EXISTS worker_heartbeat (
  component text PRIMARY KEY, checked_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS settlement_rows (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code), source text NOT NULL,
  payout_reference text NOT NULL, transaction_reference text NOT NULL, settled_on date NOT NULL,
  currency text NOT NULL, gross bigint NOT NULL CHECK (gross>0),
  fees bigint NOT NULL CHECK (fees>=0 AND fees<=gross), reviewed_by text, review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country,source,transaction_reference)
);
CREATE INDEX IF NOT EXISTS settlement_date ON settlement_rows(country,settled_on DESC);
CREATE TABLE IF NOT EXISTS support_routing_rules (
  country text NOT NULL REFERENCES countries(code), team text NOT NULL,
  owner text, warn_minutes integer NOT NULL DEFAULT 60 CHECK(warn_minutes BETWEEN 0 AND 1440),
  PRIMARY KEY(country,team)
);

CREATE TABLE IF NOT EXISTS applicant_accounts (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code), email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(country,email)
);
INSERT INTO applicant_accounts(id,country,email)
  SELECT md5(country||':'||lower(email)),country,lower(email) FROM applications GROUP BY country,lower(email)
  ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS applicant_signins (
  secret_hash text PRIMARY KEY, account_id text NOT NULL REFERENCES applicant_accounts(id), expires_at timestamptz NOT NULL
);
ALTER TABLE applications ADD COLUMN IF NOT EXISTS mobile_verified_at timestamptz;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS edit_revision integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS application_phone_challenges (
  application_id text PRIMARY KEY REFERENCES applications(id), nonce text NOT NULL, phone text NOT NULL,
  expires_at timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS application_messages (
  id text PRIMARY KEY, application_id text NOT NULL REFERENCES applications(id),
  sender text NOT NULL CHECK(sender IN ('reviewer','school')), body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS application_messages_thread ON application_messages(application_id,created_at);
INSERT INTO application_messages(id,application_id,sender,body)
  SELECT 'legacy-query:'||id,id,'reviewer',COALESCE(NULLIF(note,''),'Please respond to the review team’s request for more information.') FROM applications WHERE status='needs_info'
  AND NOT EXISTS (SELECT 1 FROM application_messages m WHERE m.application_id=applications.id AND m.sender='reviewer') ON CONFLICT DO NOTHING;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS replaces_id text UNIQUE REFERENCES attachments(id);

ALTER TABLE application_drafts ADD COLUMN IF NOT EXISTS workspace_hash text;
INSERT INTO applicant_accounts(id,country,email)
  SELECT md5(country||':'||lower(email)),country,lower(email) FROM application_drafts WHERE expires_at>now() GROUP BY country,lower(email)
  ON CONFLICT DO NOTHING;

ALTER TABLE applicant_accounts ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '';
ALTER TABLE applicant_accounts ADD COLUMN IF NOT EXISTS job_title text NOT NULL DEFAULT '';
ALTER TABLE applicant_accounts ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;

-- Country-only deployments predate separate academic platforms. Classify once on upgrade.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='tenants' AND column_name='education_sector') THEN
    ALTER TABLE deployments ADD COLUMN education_sector text NOT NULL DEFAULT 'k12' CHECK (education_sector IN ('k12','higher'));
    ALTER TABLE deployments DROP CONSTRAINT deployments_country_key;
    ALTER TABLE deployments ADD UNIQUE(country,education_sector), ADD UNIQUE(id,country,education_sector);
    ALTER TABLE tenants ADD COLUMN education_sector text CHECK (education_sector IN ('k12','higher'));
    UPDATE tenants SET education_sector=CASE
      WHEN lower(trim(profile->>'type')) IN ('k–12 school','k-12 school','primary school','secondary school','international school','early childhood centre') THEN 'k12'
      WHEN lower(trim(profile->>'type')) IN ('university','polytechnic','college of education','tertiary college') THEN 'higher'
    END;
    UPDATE grants SET readiness='pending',provision_revision=0 WHERE tenant_id IN
      (SELECT id FROM tenants WHERE education_sector IS DISTINCT FROM 'k12');
    UPDATE tenants SET deployment_id=NULL,revision=revision+1 WHERE deployment_id IS NOT NULL AND education_sector IS DISTINCT FROM 'k12';
    ALTER TABLE tenants ADD CHECK(deployment_id IS NULL OR education_sector IS NOT NULL),
      ADD FOREIGN KEY (deployment_id,country,education_sector) REFERENCES deployments(id,country,education_sector);
  END IF;
END $$;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS verification_token uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS invoice_verification_token ON invoices(verification_token);
ALTER TABLE communication_providers DROP CONSTRAINT IF EXISTS communication_providers_channel_check;
ALTER TABLE communication_providers ADD CONSTRAINT communication_providers_channel_check CHECK(channel IN ('email','text','whatsapp'));

CREATE TABLE IF NOT EXISTS report_schedules (
  id text PRIMARY KEY, subject text NOT NULL, country text, report text NOT NULL, format text NOT NULL,
  currency text, cadence text NOT NULL, interval_days int NOT NULL, anchor_day int NOT NULL,
  period_start date NOT NULL, next_run date NOT NULL, channels jsonb NOT NULL, phone text,
  enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_schedules_due ON report_schedules(next_run) WHERE enabled;
ALTER TABLE report_exports ADD COLUMN IF NOT EXISTS schedule_id text REFERENCES report_schedules(id);
CREATE TABLE IF NOT EXISTS module_events (
  deployment_id text NOT NULL REFERENCES deployments(id), event_id uuid NOT NULL, tenant_id text NOT NULL REFERENCES tenants(id),
  country text NOT NULL, module text NOT NULL, kind text NOT NULL, summary text NOT NULL,
  occurred_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(deployment_id,event_id)
);
CREATE INDEX IF NOT EXISTS module_events_country_received ON module_events(country,received_at DESC);

CREATE TABLE IF NOT EXISTS management_tasks (
 id text PRIMARY KEY, source text NOT NULL, source_key text NOT NULL, country text REFERENCES countries(code),
 tenant_id text REFERENCES tenants(id), title text NOT NULL, href text NOT NULL, assignee text REFERENCES memberships(id),
 opened_at timestamptz NOT NULL DEFAULT now(), due_on date NOT NULL, escalates_to text REFERENCES memberships(id),
 escalated_at timestamptz, closed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS management_active_task ON management_tasks(source,source_key) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS management_task_market ON management_tasks(country,closed_at,due_on);
CREATE TABLE IF NOT EXISTS recovery_entries (
 id text PRIMARY KEY, tenant_id text NOT NULL REFERENCES tenants(id), country text NOT NULL REFERENCES countries(code),
 invoice_id text NOT NULL REFERENCES invoices(id), kind text NOT NULL, note text NOT NULL, due_on date NOT NULL,
 amount bigint, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE TABLE IF NOT EXISTS implementation_templates (
 country text NOT NULL REFERENCES countries(code), sector text NOT NULL, steps jsonb NOT NULL, PRIMARY KEY(country,sector)
);
CREATE TABLE IF NOT EXISTS implementation_steps (
 id text PRIMARY KEY,tenant_id text NOT NULL REFERENCES tenants(id),position int NOT NULL,label text NOT NULL,
 signoff boolean NOT NULL,completed_at timestamptz,completed_by text,note text,archived_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS current_implementation_position ON implementation_steps(tenant_id,position) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS package_versions (
 id text PRIMARY KEY,country text NOT NULL REFERENCES countries(code),sector text NOT NULL,name text NOT NULL,version int NOT NULL,
 available boolean NOT NULL DEFAULT true,modules jsonb NOT NULL,dependencies jsonb NOT NULL,published_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(country,sector,name,version)
);
CREATE TABLE IF NOT EXISTS launch_scopes (country text PRIMARY KEY REFERENCES countries(code),sectors jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS reviewer_views (
 subject text NOT NULL,name text NOT NULL,filters jsonb NOT NULL,PRIMARY KEY(subject,name)
);
CREATE TABLE IF NOT EXISTS launch_rehearsals (
 country text NOT NULL REFERENCES countries(code),sector text NOT NULL CHECK(sector IN ('k12','higher')),
 fingerprint text NOT NULL,evidence jsonb NOT NULL,verified_by text NOT NULL,verified_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(country,sector)
);
CREATE TABLE IF NOT EXISTS launch_reviews (
 country text NOT NULL REFERENCES countries(code),item text NOT NULL,fingerprint text NOT NULL,verified_by text NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(country,item)
);
CREATE TABLE IF NOT EXISTS success_accounts (
 tenant_id text PRIMARY KEY REFERENCES tenants(id),manager_id text REFERENCES memberships(id)
);
CREATE TABLE IF NOT EXISTS success_entries (
 id text PRIMARY KEY,tenant_id text NOT NULL REFERENCES tenants(id),kind text NOT NULL,note text NOT NULL,due_on date,
 completed_at timestamptz,author text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS support_permissions (
 id text PRIMARY KEY,tenant_id text NOT NULL REFERENCES tenants(id),member_id text NOT NULL REFERENCES memberships(id),
 grantee_subject text NOT NULL,module text,reason text NOT NULL,granted_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,revoked_at timestamptz,revoked_by text
);
CREATE TABLE IF NOT EXISTS inspection_log (
 id text PRIMARY KEY,permission_id text NOT NULL REFERENCES support_permissions(id),actor text NOT NULL,
 action text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS intake_versions (
 country text NOT NULL REFERENCES countries(code), sector text NOT NULL CHECK(sector IN ('k12','higher')),
 version integer NOT NULL, rules jsonb NOT NULL, published_by text NOT NULL, published_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(country,sector,version)
);
CREATE TABLE IF NOT EXISTS intake_rule_drafts (
 country text NOT NULL REFERENCES countries(code), sector text NOT NULL CHECK(sector IN ('k12','higher')),
 rules jsonb NOT NULL, revision integer NOT NULL, PRIMARY KEY(country,sector)
);
ALTER TABLE application_drafts ADD COLUMN IF NOT EXISTS intake_snapshot jsonb;
CREATE TABLE IF NOT EXISTS intake_file_decisions (
 file_id text PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE, decision text NOT NULL CHECK(decision IN ('accepted','replace')),
 reason text NOT NULL, expires_on date, reviewer text NOT NULL, decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intake_decision_expiry ON intake_file_decisions(expires_on) WHERE expires_on IS NOT NULL;
CREATE OR REPLACE VIEW school_document_followup AS
 SELECT f.id AS file_id,t.id AS tenant_id,t.name,t.email,t.country,f.document_label,d.expires_on,
 EXISTS(SELECT 1 FROM attachments r WHERE r.replaces_id=f.id) AS replaced
 FROM intake_file_decisions d JOIN attachments f ON f.id=d.file_id JOIN tenants t ON t.application_id=f.application_id
 WHERE t.status<>'archived' AND d.decision='accepted' AND d.expires_on IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM attachments n JOIN intake_file_decisions nd ON nd.file_id=n.id
 WHERE n.application_id=f.application_id AND n.document_label=f.document_label AND nd.decision='accepted' AND nd.decided_at>d.decided_at);
CREATE OR REPLACE VIEW management_signals AS
 SELECT 'application'::text AS source,a.id AS source_key,a.country,NULL::text AS tenant_id,
 'Review application · '||a.name AS title,'/applications?review='||a.id AS href FROM applications a WHERE a.status IN ('submitted','needs_info')
 UNION ALL SELECT 'document',file_id,country,tenant_id,'Expired document · '||document_label||' · '||name,'/schools/'||tenant_id||'/documents'
 FROM school_document_followup WHERE expires_on<CURRENT_DATE
 UNION ALL SELECT 'document','review:'||f.id,t.country,t.id,'Review replacement · '||f.document_label||' · '||t.name,'/schools/'||t.id||'/documents'
 FROM attachments f JOIN tenants t ON t.application_id=f.application_id
 WHERE t.status<>'archived' AND f.replaces_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM intake_file_decisions d WHERE d.file_id=f.id)
 AND NOT EXISTS(SELECT 1 FROM attachments n WHERE n.replaces_id=f.id)
 UNION ALL SELECT 'invoice',i.id,i.country,i.tenant_id,'Recover overdue invoice · '||i.number,'/management/renewals?school='||i.tenant_id
 FROM invoices i WHERE i.amount>i.allocated AND i.due_on<CURRENT_DATE
 UNION ALL SELECT 'module',g.tenant_id||':'||g.module,g.country,g.tenant_id,g.module||' provisioning · '||t.name,'/schools/'||t.id
 FROM grants g JOIN tenants t ON t.id=g.tenant_id WHERE g.enabled AND g.readiness<>'ready' AND t.status<>'archived'
 UNION ALL SELECT 'delivery',j.id,j.country,NULL::text,'Failed '||j.kind||' delivery',
 CASE WHEN j.kind='webhook' THEN '/integrations/deliveries/'||j.id ELSE '/settings?tab=providers' END
 FROM jobs j WHERE j.kind IN ('email','text','whatsapp','webhook') AND j.state='failed'
 UNION ALL SELECT 'renewal',r.id,r.country,r.tenant_id,'Payment follow-up · '||i.number,'/management/renewals?school='||r.tenant_id
 FROM recovery_entries r JOIN invoices i ON i.id=r.invoice_id
 WHERE r.due_on<=CURRENT_DATE AND r.completed_at IS NULL AND i.allocated<i.amount
 UNION ALL SELECT 'success',e.id,t.country,t.id,'School follow-up · '||t.name,'/management/success?school='||t.id
 FROM success_entries e JOIN tenants t ON t.id=e.tenant_id WHERE e.due_on<=CURRENT_DATE AND e.completed_at IS NULL AND t.status<>'archived'
 UNION ALL SELECT 'adoption',t.id,t.country,t.id,'First staff sign-in overdue · '||t.name,'/management/success?school='||t.id
 FROM tenants t WHERE t.status<>'archived' AND t.created_at<=now()-interval '14 days'
 AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.tenant_id=t.id AND (m.first_seen_at IS NOT NULL OR m.subject IS NOT NULL));

CREATE TABLE IF NOT EXISTS institution_types (
 code text PRIMARY KEY, label text NOT NULL, sectors text[] NOT NULL CHECK(cardinality(sectors)>0 AND sectors <@ ARRAY['k12','higher']::text[]),
 active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS institution_type_label ON institution_types(lower(label));
INSERT INTO institution_types(code,label,sectors) VALUES
 ('K12','K–12 school','{k12}'),('ECE','Early childhood centre','{k12}'),('PRI','Primary school','{k12}'),
 ('SEC','Secondary school','{k12}'),('INT','International school','{k12}'),('UNI','University','{higher}'),
 ('POL','Polytechnic','{higher}'),('COE','College of education','{higher}'),('TER','Tertiary college','{higher}'),
 ('VOC','Vocational institution','{k12,higher}'),('OTH','Other','{k12,higher}') ON CONFLICT(code) DO NOTHING;
INSERT INTO controls(key,value) VALUES('school_id_format','"uuid"') ON CONFLICT DO NOTHING;
CREATE SEQUENCE IF NOT EXISTS school_code_serial;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS school_code text;
UPDATE tenants SET school_code=id WHERE school_code IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_school_code ON tenants(school_code);
CREATE OR REPLACE FUNCTION fill_school_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.school_code=COALESCE(NEW.school_code,NEW.id);
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER tenant_school_code_default BEFORE INSERT ON tenants FOR EACH ROW EXECUTE FUNCTION fill_school_code();
ALTER TABLE tenants ALTER COLUMN school_code SET NOT NULL;

INSERT INTO controls(key,value) VALUES('invoice_id_format','"random12"') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS issued_invoice_numbers(number text PRIMARY KEY);
CREATE SEQUENCE IF NOT EXISTS invoice_school_serial;

CREATE TABLE IF NOT EXISTS school_logos(
  tenant_id text NOT NULL REFERENCES tenants(id),slot text NOT NULL,id text NOT NULL UNIQUE,
  object_key text NOT NULL,content_type text NOT NULL,PRIMARY KEY(tenant_id,slot)
);

CREATE TABLE IF NOT EXISTS captcha_providers (
  provider text PRIMARY KEY CHECK (provider IN ('turnstile','recaptcha','hcaptcha')),
  site_key text NOT NULL, hostname text NOT NULL, secret_ref text NOT NULL REFERENCES provider_secrets(ref)
);

CREATE TABLE IF NOT EXISTS access_groups (
  id text PRIMARY KEY, tenant_id text REFERENCES tenants(id), country text REFERENCES countries(code),
  name text NOT NULL, role text NOT NULL, revision integer NOT NULL DEFAULT 1,
  CHECK ((tenant_id IS NULL AND role IN ('ops','finance','support'))
      OR (tenant_id IS NOT NULL AND country IS NOT NULL AND role IN ('school_admin','school_billing','school_support')))
);
CREATE UNIQUE INDEX IF NOT EXISTS access_groups_name ON access_groups (coalesce(tenant_id,''),lower(name));
CREATE TABLE IF NOT EXISTS access_group_members (
  group_id text NOT NULL REFERENCES access_groups(id) ON DELETE CASCADE,
  member_id text NOT NULL REFERENCES memberships(id) ON DELETE CASCADE, PRIMARY KEY(group_id,member_id)
);
CREATE INDEX IF NOT EXISTS access_group_member_idx ON access_group_members(member_id);
CREATE OR REPLACE VIEW effective_memberships AS
  SELECT id,subject,email,role,country,tenant_id,revoked_at FROM memberships
    WHERE revoked_at IS NULL AND subject IS NOT NULL
  UNION
  SELECT m.id,m.subject,m.email,g.role,coalesce(g.country,m.country),m.tenant_id,m.revoked_at
    FROM memberships m JOIN access_group_members gm ON gm.member_id=m.id JOIN access_groups g ON g.id=gm.group_id
    WHERE m.revoked_at IS NULL AND m.subject IS NOT NULL AND m.tenant_id IS NOT DISTINCT FROM g.tenant_id
      AND (g.country IS NULL OR m.country IS NULL OR m.country=g.country);

CREATE TABLE IF NOT EXISTS admission_policies (
  scope text PRIMARY KEY, policy jsonb NOT NULL, revision integer NOT NULL DEFAULT 1,
  changed_by text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS admission_cases (
  id text PRIMARY KEY, country text NOT NULL REFERENCES countries(code), institution text NOT NULL,
  email text NOT NULL, state text NOT NULL CHECK(state IN ('requested','invited','rejected','revoked','started','submitted')),
  invite_hash text UNIQUE, expires_at timestamptz, resume_hash text UNIQUE, policy jsonb,
  application_id text UNIQUE REFERENCES applications(id), note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS admission_pending_identity ON admission_cases(country,email,lower(institution)) WHERE state IN ('requested','invited');
CREATE INDEX IF NOT EXISTS admission_review ON admission_cases(country,state,created_at);
ALTER TABLE application_drafts ADD COLUMN IF NOT EXISTS admission_id text REFERENCES admission_cases(id);
CREATE UNIQUE INDEX IF NOT EXISTS admission_case_draft ON application_drafts(admission_id) WHERE admission_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS admission_payments (
  reference text PRIMARY KEY, case_id text NOT NULL REFERENCES admission_cases(id), route_id text NOT NULL REFERENCES routes(id),
  route_snapshot jsonb NOT NULL, currency text NOT NULL, amount bigint NOT NULL CHECK(amount>0),
  state text NOT NULL CHECK(state IN ('pending','paid','failed','exception')), checkout_url text,
  credited bigint NOT NULL DEFAULT 0, refunded bigint NOT NULL DEFAULT 0, refund_reference text, reported_amount bigint, reported_currency text,
  created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz,
  CHECK(credited>=0 AND refunded>=0 AND credited+refunded<=amount)
);
CREATE UNIQUE INDEX IF NOT EXISTS admission_active_payment ON admission_payments(case_id) WHERE state IN ('pending','paid','exception');
CREATE UNIQUE INDEX IF NOT EXISTS admission_refund_receipt ON admission_payments(route_id,refund_reference) WHERE refund_reference IS NOT NULL;

-- The dossier can precede an application and survives its transition into a school.
CREATE TABLE IF NOT EXISTS registration_dossiers (
  case_id text PRIMARY KEY REFERENCES admission_cases(id), locale text NOT NULL DEFAULT 'en',
  verified_at timestamptz, due_at timestamptz NOT NULL DEFAULT now()+interval '3 days', assignee text,
  authority text, registry_number text, evidence jsonb, prepared jsonb NOT NULL DEFAULT '{}',
  hold_reason text, closed_at timestamptz, erased_at timestamptz, network_id text,
  touched_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS registration_members (
  case_id text NOT NULL REFERENCES registration_dossiers(case_id), email text NOT NULL, role text NOT NULL
    CHECK(role IN ('lead','prepare','upload','authorize')), secret text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL, confirmed_at timestamptz, PRIMARY KEY(case_id,email)
);
CREATE UNIQUE INDEX IF NOT EXISTS registration_lead ON registration_members(case_id) WHERE role='lead';
CREATE TABLE IF NOT EXISTS registration_messages (
  id text PRIMARY KEY,case_id text NOT NULL REFERENCES registration_dossiers(case_id),sender text NOT NULL,
  body text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS registration_files (
  id text PRIMARY KEY,case_id text NOT NULL REFERENCES registration_dossiers(case_id),label text NOT NULL,filename text NOT NULL,
  mime text NOT NULL, size integer NOT NULL, checksum text NOT NULL, bytes bytea NOT NULL DEFAULT ''::bytea,
  clean boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(case_id,label)
);
CREATE TABLE IF NOT EXISTS registration_receipts (
  application_id text PRIMARY KEY REFERENCES applications(id),receipt jsonb NOT NULL,accepted_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS school_registry_evidence (
  country text NOT NULL,authority text NOT NULL,number text NOT NULL,tenant_id text UNIQUE NOT NULL REFERENCES tenants(id),
  PRIMARY KEY(country,authority,number)
);
CREATE TABLE IF NOT EXISTS registration_erasure_jobs (object_key text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS registration_alerts (key text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());

ALTER TABLE attachments ADD COLUMN IF NOT EXISTS scanned_at timestamptz;
ALTER TABLE registration_files ADD COLUMN IF NOT EXISTS linked_attachment text;
ALTER TABLE registration_dossiers ADD COLUMN IF NOT EXISTS claimed_school text;
CREATE TABLE IF NOT EXISTS registration_erased_objects (object_key text PRIMARY KEY,case_id text NOT NULL);
ALTER TABLE registration_dossiers ADD COLUMN IF NOT EXISTS signed_agreements jsonb;
CREATE OR REPLACE FUNCTION erase_registration_case(target text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE c admission_cases%ROWTYPE; d registration_dossiers%ROWTYPE; a applications%ROWTYPE; account text;
BEGIN
  SELECT * INTO c FROM admission_cases WHERE id=target FOR UPDATE;
  SELECT * INTO d FROM registration_dossiers WHERE case_id=target FOR UPDATE;
  IF d.case_id IS NULL OR d.erased_at IS NOT NULL OR d.hold_reason IS NOT NULL THEN RETURN false; END IF;
  IF c.application_id IS NOT NULL THEN
    SELECT * INTO a FROM applications WHERE id=c.application_id FOR UPDATE;
    IF a.status NOT IN ('withdrawn','unverified','rejected','needs_info') THEN RETURN false; END IF;
    INSERT INTO registration_erased_objects SELECT object_key,target FROM attachments WHERE application_id=a.id ON CONFLICT DO NOTHING;
    INSERT INTO registration_erasure_jobs SELECT object_key FROM registration_erased_objects WHERE case_id=target ON CONFLICT DO NOTHING;
    DELETE FROM attachments WHERE application_id=a.id;
    DELETE FROM registration_receipts WHERE application_id=a.id;
    DELETE FROM application_messages WHERE application_id=a.id;
    DELETE FROM application_phone_challenges WHERE application_id=a.id;
    UPDATE applications SET name='Erased',email='erased-'||a.id||'@invalid.test',profile='{}',status='withdrawn',owner=NULL,note=NULL,
      edit_hash=NULL,status_hash=NULL,verification_hash=NULL WHERE id=a.id;
  END IF;
  UPDATE jobs SET payload='{}',error=NULL,state='delivered' WHERE payload->>'registrationCaseId'=target
    OR key IN(SELECT job_key FROM onboarding_messages WHERE application_id=c.application_id)
    OR payload->>'applicationId'=c.application_id;
  DELETE FROM application_drafts WHERE admission_id=target;
  DELETE FROM registration_members WHERE case_id=target;
  DELETE FROM registration_messages WHERE case_id=target;
  DELETE FROM registration_files WHERE case_id=target;
  UPDATE registration_dossiers SET erased_at=now(),signed_agreements=NULL,prepared='{}',evidence=NULL,authority=NULL,registry_number=NULL,network_id=NULL,assignee=NULL,claimed_school=NULL WHERE case_id=target;
  UPDATE admission_cases SET email='erased-'||target||'@invalid.test',institution='Erased',invite_hash=NULL,resume_hash=NULL,state='revoked',note='' WHERE id=target;
  IF NOT EXISTS(SELECT 1 FROM applications WHERE country=c.country AND email=c.email) AND
     NOT EXISTS(SELECT 1 FROM admission_cases WHERE country=c.country AND email=c.email) AND
     NOT EXISTS(SELECT 1 FROM application_drafts WHERE country=c.country AND email=c.email) THEN
    SELECT id INTO account FROM applicant_accounts WHERE country=c.country AND email=c.email FOR UPDATE;
    DELETE FROM applicant_signins WHERE account_id=account;
    UPDATE applicant_accounts SET email='erased-'||account||'@invalid.test',display_name='',job_title='',session_version=session_version+1 WHERE id=account;
  END IF;
  INSERT INTO audit(id,actor,kind,detail,country) VALUES(gen_random_uuid()::text,'scheduler','registration.erased',target,c.country);
  RETURN true;
END $$;

ALTER TABLE registration_dossiers ADD COLUMN IF NOT EXISTS requires_check boolean NOT NULL DEFAULT true;
ALTER TABLE registration_dossiers ADD COLUMN IF NOT EXISTS invited_at timestamptz;
ALTER TABLE registration_dossiers ADD COLUMN IF NOT EXISTS started_at timestamptz;
-- Begin retention observation on upgrade. Historic decisions keep their original review rules.
INSERT INTO admission_cases(id,country,institution,email,state,application_id,created_at,updated_at)
  SELECT gen_random_uuid()::text,a.country,coalesce(a.profile->>'legalName',a.name),a.email,'submitted',a.id,a.created_at,a.updated_at
  FROM applications a WHERE NOT EXISTS(SELECT 1 FROM admission_cases c WHERE c.application_id=a.id)
  ON CONFLICT(application_id) DO NOTHING;
INSERT INTO registration_dossiers(case_id,requires_check,verified_at,started_at,invited_at)
  SELECT c.id,false,a.verified_at,CASE WHEN c.state IN ('started','submitted') THEN c.updated_at END,
    CASE WHEN c.state IN ('started','submitted','invited') THEN c.updated_at END
  FROM admission_cases c LEFT JOIN applications a ON a.id=c.application_id
  WHERE NOT EXISTS(SELECT 1 FROM registration_dossiers d WHERE d.case_id=c.id) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS portal_user_profiles (
  subject text PRIMARY KEY,display_name text NOT NULL DEFAULT '',job_title text NOT NULL DEFAULT '',
  timezone text NOT NULL DEFAULT 'UTC',ticket_updates boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS staff_records (
  email text PRIMARY KEY,employee_code text,department text NOT NULL DEFAULT '',manager_email text,start_date date,
  induction_at timestamptz,reviewed_at timestamptz,reviewed_by text,revision integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_employee_code ON staff_records(lower(employee_code)) WHERE employee_code IS NOT NULL;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS routing_revision integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS ticket_collaborators (
  ticket_id text NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,email text NOT NULL,added_by text NOT NULL,added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(ticket_id,email)
);
CREATE INDEX IF NOT EXISTS ticket_collaborators_email ON ticket_collaborators(email,ticket_id);
CREATE TABLE IF NOT EXISTS ticket_activity (
  id text PRIMARY KEY,ticket_id text NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,actor text NOT NULL,action text NOT NULL,
  detail text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ticket_activity_history ON ticket_activity(ticket_id,created_at);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'plain';
ALTER TABLE support_drafts ADD COLUMN IF NOT EXISTS internal boolean NOT NULL DEFAULT false;
ALTER TABLE support_drafts ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'plain';
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS webhook_paused boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id text PRIMARY KEY,deployment_id text NOT NULL REFERENCES deployments(id),label text NOT NULL,url text NOT NULL,
  topics jsonb NOT NULL,paused boolean NOT NULL DEFAULT false,signing_ref text NOT NULL,previous_ref text,previous_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),revision integer NOT NULL DEFAULT 1
);
ALTER TABLE webhook_endpoints ADD COLUMN IF NOT EXISTS retired_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS webhook_endpoint_destination ON webhook_endpoints(deployment_id,url) WHERE retired_at IS NULL;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS webhook_endpoint text REFERENCES webhook_endpoints(id);
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS webhook_destination text;
CREATE INDEX IF NOT EXISTS webhook_endpoint_jobs ON jobs(webhook_endpoint,state) WHERE kind='webhook';

ALTER TABLE deployments ADD COLUMN IF NOT EXISTS webhook_revision integer NOT NULL DEFAULT 0;
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS webhook_previous_ref text;
ALTER TABLE deployments ADD COLUMN IF NOT EXISTS webhook_previous_until timestamptz;
-- Pin existing deliveries before the first destination change on an upgraded installation.
UPDATE jobs j SET webhook_destination=coalesce(d.webhook_url,'') FROM deployments d WHERE j.kind='webhook'
  AND j.webhook_endpoint IS NULL AND j.webhook_destination IS NULL AND j.payload->>'deploymentId'=d.id AND j.country=d.country;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS client_key text;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_outcome text;
CREATE UNIQUE INDEX IF NOT EXISTS ticket_reply_client ON messages(ticket_id,client_key) WHERE client_key IS NOT NULL;

ALTER TABLE support_drafts ADD COLUMN IF NOT EXISTS files jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS files_hash text;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS message_id text REFERENCES messages(id);
ALTER TABLE application_messages ADD COLUMN IF NOT EXISTS reply_to text;
ALTER TABLE application_messages ADD COLUMN IF NOT EXISTS reply_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS application_query_reply ON application_messages(application_id,reply_to) WHERE reply_to IS NOT NULL;

CREATE INDEX IF NOT EXISTS module_events_first_sis_login ON module_events(tenant_id,occurred_at) WHERE module='SIS' AND kind='sign_in';
