#!/usr/bin/env bash
set -euo pipefail
umask 077

project_root=$(realpath -- "${1:?Expected the VPS project root}")
sha=${2:?Expected the tested commit SHA}
attempt=${3:?Expected a deployment attempt ID}
bundle=${4:?Expected a source archive}
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$attempt" =~ ^[0-9]+-[0-9]+$ && -f "$bundle" ]]
env_file="$project_root/deploy/vps/.env"
[[ -f "$env_file" && -f "$project_root/deploy/vps/vps.sh" ]] || {
  echo 'The existing VPS Compose installation and deploy/vps/.env are required.' >&2
  exit 1
}

state="$project_root/.deploy"
mkdir -p -- "$state/releases"
exec 9>"$state/deploy.lock"
flock -n 9 || { echo 'Another deployment is active.' >&2; exit 1; }

release_id="$sha-$attempt"
release="$state/releases/$release_id"
active="$state/current"
previous="$project_root"
if [[ -L "$active" ]]; then
  previous=$(realpath -- "$active")
  [[ "$previous" == "$state/releases/"* && -f "$previous/deploy/vps/vps.sh" ]]
elif [[ -e "$active" ]]; then
  echo 'Unexpected file at .deploy/current.' >&2
  exit 1
fi
mkdir -- "$release"
tar --no-same-owner --no-same-permissions -xzf "$bundle" -C "$release"
ln -s -- "$env_file" "$release/deploy/vps/.env"

backend_services=(identity-service catalog-service order-service payment-service engagement-service chat-service api-gateway)
app_services=("${backend_services[@]}" web)
file="$release/deploy/vps/compose.release.yaml"
{
  printf 'services:\n'
  for service in "${backend_services[@]}"; do
    printf '  %s:\n    image: mduc247/backend-vps:%s\n' "$service" "$release_id"
  done
  printf '  web:\n    image: mduc247/web-vps:%s\n' "$release_id"
} > "$file"

old_compose() { bash "$previous/deploy/vps/vps.sh" "$@"; }
new_compose() { bash "$release/deploy/vps/vps.sh" "$@"; }

old_services=$(old_compose config --services)
running=()
newly_started=()
rollback_file="$release/compose.rollback.yaml"
printf 'services:\n' > "$rollback_file"
for service in "${app_services[@]}"; do
  if grep -Fxq -- "$service" <<< "$old_services"; then
    container=$(old_compose ps -q --status running "$service")
    if [[ -n "$container" ]]; then
      image=$(docker inspect --format '{{.Image}}' "$container")
      [[ "$image" =~ ^sha256:[0-9a-f]{64}$ ]]
      printf '  %s:\n    image: "%s"\n' "$service" "$image" >> "$rollback_file"
      running+=("$service")
      continue
    fi
  fi
  newly_started+=("$service")
done
if [[ ! " ${running[*]} " =~ [[:space:]]web[[:space:]] ]]; then
  echo 'Start the existing VPS web stack before enabling release deployment.' >&2
  exit 1
fi

new_compose config --quiet
new_compose build identity-service web

smoke_check() {
  local domain path
  domain=$(new_compose exec -T web printenv PUBLIC_DOMAIN) || return 1
  [[ "$domain" =~ ^([A-Za-z0-9-]+\.)+[A-Za-z]{2,63}$ ]] || return 1
  for path in / /api-docs /api-docs/openapi/catalog.json; do
    curl --fail --silent --show-error --retry 3 --retry-all-errors --max-time 15 \
      --output /dev/null "https://$domain$path" || return 1
  done
}

restore_previous() {
  trap - HUP INT TERM
  if [[ -L "$active" && "$(readlink -- "$active")" == "$release" ]]; then return; fi
  echo 'Release failed. Restoring the previous application images.' >&2
  if ((${#newly_started[@]})); then new_compose stop "${newly_started[@]}" || true; fi
  if ! old_compose -f "$rollback_file" up -d --no-build --no-deps --pull never --wait --wait-timeout 240 "${running[@]}"; then
    echo 'Rollback failed. Inspect the Compose service status on the VPS.' >&2
  fi
}

next="$state/current-$release_id"
trap 'restore_previous; exit 129' HUP
trap 'restore_previous; exit 130' INT
trap 'restore_previous; exit 143' TERM
if new_compose up -d --no-build --no-deps --pull never --wait --wait-timeout 240 "${app_services[@]}" &&
   smoke_check && ln -s -- "$release" "$next" && mv -Tf -- "$next" "$active"; then
  trap - HUP INT TERM
  printf 'Deployed %s to mduc247-vps.\n' "$sha"
else
  restore_previous
  exit 1
fi
