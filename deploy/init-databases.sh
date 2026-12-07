#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 -v portal_password="$PORTAL_DB_PASSWORD" -v identity_password="$IDENTITY_DB_PASSWORD" -U "$POSTGRES_USER" <<'SQL'
CREATE ROLE schoolops LOGIN PASSWORD :'portal_password';
CREATE ROLE identity LOGIN PASSWORD :'identity_password';
CREATE DATABASE schoolops OWNER schoolops;
CREATE DATABASE identity OWNER identity;
REVOKE CONNECT ON DATABASE schoolops FROM PUBLIC;
REVOKE CONNECT ON DATABASE identity FROM PUBLIC;
SQL
