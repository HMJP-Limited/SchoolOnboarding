#!/usr/bin/env bash
# CI-only rehearsal with disposable PostgreSQL and synthetic documents.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
scratch=$(mktemp -d)
export COMPOSE_PROJECT_NAME="schoolops-drill-$$" DB_BIND_IP=127.0.0.1
export POSTGRES_PASSWORD=ci-local-only PORTAL_DB_PASSWORD=ci-portal-only IDENTITY_DB_PASSWORD=ci-identity-only
compose=(docker compose -f deploy/compose.database.yml)
cleanup(){ "${compose[@]}" down --volumes >/dev/null; rm -rf "$scratch"; }
trap cleanup EXIT
"${compose[@]}" up --wait --wait-timeout 120 -d
db(){ "${compose[@]}" exec -T postgres psql -X -v ON_ERROR_STOP=1 -U "$1" -d "$1"; }
db schoolops < server/schema.sql > /dev/null
db schoolops <<'SQL'
INSERT INTO countries VALUES('GH','Ghana','draft','{}');
INSERT INTO applications(id,country,name,email,status,profile,terms_version) VALUES('school','GH','Drill','school@example.test','approved','{}','1');
INSERT INTO applications(id,country,name,email,status,profile,terms_version) VALUES('old-claim','GH','Old claim','claim@example.test','rejected','{}','1');
INSERT INTO admission_cases(id,country,institution,email,state,application_id) VALUES('claim-case','GH','Old claim','claim@example.test','submitted','old-claim');
INSERT INTO registration_dossiers(case_id) VALUES('claim-case');
INSERT INTO attachments(id,country,application_id,object_key,filename,content_type) VALUES('claim-proof','GH','old-claim','GH/claim-proof','proof.pdf','application/pdf');
INSERT INTO tenants(id,country,name,email,status,application_id) VALUES('school','GH','Drill','school@example.test','active','school');
INSERT INTO attachments(id,country,application_id,object_key,filename,content_type) VALUES('receipt','GH','school','GH/receipt','receipt.pdf','application/pdf');
INSERT INTO report_exports(id,subject,report,format,filters,state,object_key,expires_at) VALUES('report','fixture','schools','pdf','{}','ready','GH/report',now()+interval '1 day');
INSERT INTO brand_assets(id,scope,slot,object_key,content_type) VALUES('brand','global','logo','global/logo','image/png');
SQL
db identity <<'SQL'
CREATE TABLE realm(id text PRIMARY KEY);
INSERT INTO realm VALUES('schoolops');
SQL
export BACKUP_DESTINATION="$scratch/offsite/db" BACKUP_OBJECT_SOURCE="$scratch/files" BACKUP_OBJECT_ARCHIVE='drillcrypt:'
export BACKUP_AGE_IDENTITY="$scratch/age-key" RCLONE_CONFIG="$scratch/rclone.conf"
mkdir -p "$BACKUP_OBJECT_SOURCE/GH" "$BACKUP_OBJECT_SOURCE/global" "$scratch/offsite/objects"
for key in GH/claim-proof GH/receipt GH/report global/logo; do printf 'Synthetic fixture %s\n' "$key" > "$BACKUP_OBJECT_SOURCE/$key"; done
age-keygen -o "$BACKUP_AGE_IDENTITY"
BACKUP_AGE_RECIPIENT=$(age-keygen -y "$BACKUP_AGE_IDENTITY"); export BACKUP_AGE_RECIPIENT
rclone config create drillcrypt crypt remote "$scratch/offsite/objects" password "$(rclone obscure 'synthetic-drill-only')" >/dev/null
deploy/backup.sh
db schoolops <<'SQL'
SELECT erase_registration_case('claim-case');
SQL
deploy/backup.sh --privacy-only
deploy/restore-drill.sh
rclone check --download "$BACKUP_OBJECT_SOURCE" "$BACKUP_OBJECT_ARCHIVE"
