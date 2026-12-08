#!/usr/bin/env bash
set -euo pipefail
: "${BACKUP_DESTINATION:?Set the off-server S3 prefix}"
: "${BACKUP_AGE_IDENTITY:?Set the age key file}"
: "${BACKUP_OBJECT_ARCHIVE:?Set the encrypted private object archive}"
umask 077
root=$(cd -- "$(dirname "$0")" && pwd)
. "$root/backup-transport.sh"
start=$(date +%s)
scratch=$(mktemp -d)
container=
cleanup(){ if [[ -n $container ]]; then docker rm -fv "$container" >/dev/null; fi; rm -rf "$scratch"; }
trap cleanup EXIT
cd "$scratch"
backup_get latest-complete latest
mark=$(cat latest)
[[ $mark =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
snapshot=$(date -u -d "${mark:0:4}-${mark:4:2}-${mark:6:2}T${mark:9:2}:${mark:11:2}:${mark:13:2}Z" +%s)
fetch(){ backup_get "$1" "$2.age"; age -d -i "$BACKUP_AGE_IDENTITY" -o "$2" "$2.age"; }
fetch "$mark-recovery.age" recovery.tar
tar -xf recovery.tar SHA256SUMS objects.list
for db in schoolops identity; do fetch "$db-$mark.dump.age" "$db.dump"; done
sha256sum -c SHA256SUMS
mkdir objects
if [[ -s objects.list ]]; then
  rclone copy "$BACKUP_OBJECT_ARCHIVE" objects --files-from-raw objects.list
  (cd objects && find . -type f -printf '%P\n' | LC_ALL=C sort) > restored.list
  cmp objects.list restored.list
fi
# This database has no published ports or network and exists only for this drill.
container=$(docker run --detach --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17)
for attempt in {1..60}; do docker exec "$container" pg_isready -U postgres >/dev/null && break; sleep 1; done
for db in schoolops identity; do
  docker exec "$container" createuser -U postgres "$db"
  docker exec "$container" createdb -U postgres -O "$db" "$db"
  docker exec -i "$container" pg_restore --exit-on-error --single-transaction -U postgres -d "$db" < "$db.dump"
done
# Apply current holds and erasures before granting access to a recovered database.
fetch registration-privacy.age registration-privacy.csv
docker exec -i "$container" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d schoolops < "$root/../server/schema.sql" >/dev/null
docker cp registration-privacy.csv "$container:/tmp/registration-privacy.csv"
docker exec "$container" chown postgres:postgres /tmp/registration-privacy.csv
docker exec "$container" chmod 600 /tmp/registration-privacy.csv
docker exec -i "$container" psql -X -q -v ON_ERROR_STOP=1 -U schoolops -d schoolops < "$root/restore-registration-privacy.sql"
docker exec "$container" psql -X -At -v ON_ERROR_STOP=1 -U schoolops -c 'SELECT object_key FROM registration_erased_objects e WHERE NOT EXISTS (SELECT 1 FROM attachments a WHERE a.object_key=e.object_key)' > erased-objects.list
while IFS= read -r key; do
  [[ $key =~ ^[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+$ ]]
  rm -f -- "objects/$key"
done < erased-objects.list
docker exec "$container" psql -v ON_ERROR_STOP=1 -U schoolops -c 'SELECT (SELECT count(*) FROM tenants) AS schools,(SELECT count(*) FROM invoices) AS invoices,(SELECT count(*) FROM attachments) AS files'
docker exec "$container" psql -v ON_ERROR_STOP=1 -U identity -d identity -c 'SELECT count(*) AS realms FROM realm'
elapsed=$(( $(date +%s)-start )); gap=$(( start-snapshot ))
printf 'Recovered %s · %s private objects · snapshot age %ss · restore duration %ss\n' "$mark" "$(wc -l < objects.list)" "$gap" "$elapsed"
(( gap>=0 && gap<=3600 && elapsed<=14400 ))
