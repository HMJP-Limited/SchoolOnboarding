#!/bin/sh
set -eu
image=${1:?Supply the release image}
tag=${image%@*}
revision=${tag##*:sha-}
case "$image" in ghcr.io/*:sha-*) ;; *) echo "Expected a versioned GHCR image" >&2; exit 2;; esac
case "$revision" in ''|*[!a-f0-9]*) echo "Invalid image revision" >&2; exit 2;; esac
root=$(pwd -P)
previous=$(cat .current-image 2>/dev/null || true)
use_release() {
  export PORTAL_IMAGE="$1"
  release_tag=${1%@*}
  release_dir="$root/releases/${release_tag##*:sha-}"
  if [ -f "$release_dir/compose.yml" ]; then
    manifest="$release_dir/compose.yml"
    export SCHOOLOPS_DEPLOY_DIR="$release_dir/deploy"
  else
    manifest="$root/compose.yml"
    export SCHOOLOPS_DEPLOY_DIR="$root/deploy"
  fi
}
compose() {
  docker compose --project-directory "$root" -f "$manifest" "$@"
}
verify() {
  compose exec -T api node --input-type=module -e '
    const root=new URL(process.env.PUBLIC_URL), issuer=new URL(process.env.OIDC_ISSUER);
    const get=async url=>fetch(url,{redirect:"manual",signal:AbortSignal.timeout(5000)});
    const ready=await get(new URL("/api/ready",root));
    if(!ready.ok||(await ready.json()).status!=="ok")process.exit(1);
    for(const path of ["/sign-in","/apply"])if(!(await get(new URL(path,root))).ok)process.exit(1);
    const identity=await get(issuer.href.replace(/\/$/,"")+"/.well-known/openid-configuration");
    if(!identity.ok||(await identity.json()).issuer!==issuer.href.replace(/\/$/,""))process.exit(1);
    const auth=await get(new URL("/api/auth/login",root));
    if(![302,303,307].includes(auth.status)||new URL(auth.headers.get("location")).origin!==issuer.origin)process.exit(1);
  '
}
activate() {
  compose up -d --wait --wait-timeout 120 || return 1
  for attempt in 1 2 3 4 5 6; do
    if verify; then return 0; fi
    sleep 5
  done
  return 1
}
use_release "$image"
compose pull api web worker
if activate; then
  printf '%s\n' "$image" > .current-image.tmp
  mv .current-image.tmp .current-image
else
  if [ -n "$previous" ]; then
    use_release "$previous"
    activate || echo "Prior release requires operator attention." >&2
  fi
  exit 1
fi
