#!/usr/bin/env bash
set -euo pipefail
: "${PORTAL_URL:?Set PORTAL_URL to the portal base URL}"
check() {
  local url=$1
  if ! curl --fail --silent --show-error --max-time 8 --retry 1 --retry-delay 2 --output /dev/null "$url"; then
    printf 'SchoolOps service check failed for %s\n' "$url" >&2
    return 1
  fi
}
check "${PORTAL_URL%/}/"
check "${PORTAL_URL%/}/api/ready"
if [[ -n ${OIDC_ISSUER:-} ]]; then
  check "${OIDC_ISSUER%/}/.well-known/openid-configuration"
fi
if [[ -n ${BACKUP_DESTINATION:-} ]]; then
  root=$(cd -- "$(dirname "$0")" && pwd)
  . "$root/backup-transport.sh"
  marker=$(mktemp)
  trap 'rm -f "$marker"' EXIT
  backup_get latest-complete "$marker"
  mark=$(cat "$marker")
  [[ $mark =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
  point=$(date -u -d "${mark:0:4}-${mark:4:2}-${mark:6:2}T${mark:9:2}:${mark:11:2}:${mark:13:2}Z" +%s)
  age_seconds=$(( $(date +%s)-point ))
  (( age_seconds >= 0 && age_seconds <= 3600 )) || { echo "Latest complete recovery point is outside the one-hour target." >&2; exit 1; }
fi
if [[ -n ${MONITOR_PGSERVICE:-} ]]; then
  # Use a read-only PG service file on a trusted monitoring host.
  result=$(PGSERVICE="$MONITOR_PGSERVICE" psql -XAtq -v ON_ERROR_STOP=1 -c "
    SELECT count(*) FROM jobs WHERE kind IN ('email','text','whatsapp','webhook','report-export')
    AND (state='failed' OR state='pending' AND available_at<now()-interval '5 minutes'
         OR state='running' AND claimed_at<now()-interval '5 minutes')")
  [[ $result == 0 ]] || { echo "$result background deliveries or exports need attention." >&2; exit 1; }
fi
