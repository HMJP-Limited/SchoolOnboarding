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
