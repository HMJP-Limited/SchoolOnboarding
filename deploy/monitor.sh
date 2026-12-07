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
