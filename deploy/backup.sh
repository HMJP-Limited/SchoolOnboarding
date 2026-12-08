#!/bin/sh
set -eu
: "${BACKUP_DESTINATION:?Set an off-server S3 prefix or rclone destination}"
: "${BACKUP_AGE_RECIPIENT:?Set an age public recipient}"
umask 077
root=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
. "$root/backup-transport.sh"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mark=$(date -u +%Y%m%dT%H%M%SZ)
# Keep current deletion tombstones and holds independent of the selected recovery point.
docker compose -f "$root/compose.database.yml" exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U postgres -d schoolops -c \
  "COPY (SELECT d.case_id,c.application_id,d.erased_at IS NOT NULL AS erased,d.hold_reason FROM registration_dossiers d JOIN admission_cases c ON c.id=d.case_id WHERE d.erased_at IS NOT NULL OR d.hold_reason IS NOT NULL ORDER BY d.case_id) TO STDOUT WITH CSV" > "$scratch/registration-privacy.csv"
age -r "$BACKUP_AGE_RECIPIENT" -o "$scratch/registration-privacy.age" "$scratch/registration-privacy.csv"
backup_put "$scratch/registration-privacy.age" registration-privacy.age

if [ "${1:-}" = "--privacy-only" ]; then exit 0; fi
for database in schoolops identity; do
  outfile="$database-$mark.dump.age"
  docker compose -f "$root/compose.database.yml" exec -T postgres pg_dump -U postgres --format=custom "$database" > "$scratch/$database.dump"
  age -r "$BACKUP_AGE_RECIPIENT" -o "$scratch/$outfile" "$scratch/$database.dump"
  backup_put "$scratch/$outfile" "$outfile"
done

# Existing database-only installations continue to produce the two dumps.
# Publish a recovery point only after the matching private files are protected.
if [ -z "${BACKUP_OBJECT_SOURCE:-}" ] || [ -z "${BACKUP_OBJECT_ARCHIVE:-}" ]; then
  echo "Database dumps uploaded. Configure private object backup for a complete recovery point." >&2
  exit 0
fi
[ "$BACKUP_OBJECT_SOURCE" != "$BACKUP_OBJECT_ARCHIVE" ] || { echo "Use a separate private object archive." >&2; exit 1; }
docker compose -f "$root/compose.database.yml" exec -T postgres pg_restore --data-only \
  -t attachments -t brand_assets -t report_exports --file=- < "$scratch/schoolops.dump" > "$scratch/catalog.sql"
python3 "$root/object-inventory.py" < "$scratch/catalog.sql" > "$scratch/objects.list"
if [ -s "$scratch/objects.list" ]; then
  rclone copy "$BACKUP_OBJECT_SOURCE" "$BACKUP_OBJECT_ARCHIVE" --files-from-raw "$scratch/objects.list" --immutable
  rclone lsf "$BACKUP_OBJECT_ARCHIVE" -R --files-only --files-from-raw "$scratch/objects.list" > "$scratch/found"
  LC_ALL=C sort "$scratch/found" > "$scratch/found.sorted"
  cmp "$scratch/objects.list" "$scratch/found.sorted"
fi
(cd "$scratch" && sha256sum schoolops.dump identity.dump > SHA256SUMS && tar -cf recovery.tar SHA256SUMS objects.list)
age -r "$BACKUP_AGE_RECIPIENT" -o "$scratch/recovery.age" "$scratch/recovery.tar"
backup_put "$scratch/recovery.age" "$mark-recovery.age"
printf '%s\n' "$mark" > "$scratch/latest"
backup_put "$scratch/latest" latest-complete
