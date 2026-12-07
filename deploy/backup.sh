#!/bin/sh
set -eu
: "${BACKUP_DESTINATION:?Set an s3:// bucket/prefix outside the database host}"
: "${BACKUP_AGE_RECIPIENT:?Set an age public recipient}"
umask 077
root=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mark=$(date -u +%Y%m%dT%H%M%SZ)
for database in schoolops identity; do
  outfile="$database-$mark.dump.age"
  docker compose -f "$root/compose.database.yml" exec -T postgres pg_dump -U postgres --format=custom "$database" > "$scratch/$database.dump"
  age -r "$BACKUP_AGE_RECIPIENT" -o "$scratch/$outfile" "$scratch/$database.dump"
  aws s3 cp "$scratch/$outfile" "${BACKUP_DESTINATION%/}/$outfile" --only-show-errors
done
