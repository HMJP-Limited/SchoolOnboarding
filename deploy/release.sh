#!/bin/sh
set -eu
case "${1:-}" in ghcr.io/*:sha-*) ;; *) echo "Expected a versioned GHCR image" >&2; exit 2;; esac
image=$1
previous=$(cat .current-image 2>/dev/null || true)
export PORTAL_IMAGE="$image"
docker compose pull api web worker
if docker compose up -d --wait --wait-timeout 120; then
  printf '%s\n' "$image" > .current-image
else
  if [ -n "$previous" ]; then
    PORTAL_IMAGE="$previous" docker compose up -d --wait --wait-timeout 120
  fi
  exit 1
fi
