#!/usr/bin/env bash
set -euo pipefail
umask 077

sha=${1:?Expected the tested commit SHA}
attempt=${2:?Expected a deployment attempt ID}
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$attempt" =~ ^[0-9]+-[0-9]+$ ]]
[[ "$(git rev-parse HEAD)" == "$sha" ]]
: "${VPS_SSH_PRIVATE_KEY:?Set the production VPS_SSH_PRIVATE_KEY secret}"
: "${VPS_SSH_KNOWN_HOSTS:?Set the production VPS_SSH_KNOWN_HOSTS secret}"
[[ "${VPS_HOST:-}" =~ ^[A-Za-z0-9][A-Za-z0-9.:-]*$ && "${VPS_USER:-}" =~ ^[A-Za-z_][A-Za-z0-9_-]*$ ]] || {
  echo 'Set VPS_HOST and VPS_USER in the production environment.' >&2
  exit 1
}
[[ "${VPS_PORT:-}" =~ ^[0-9]{1,5}$ && "${VPS_PROJECT_ROOT:-}" =~ ^/[A-Za-z0-9._/-]+$ ]]

work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/mduc247-deploy.XXXXXXXX")
cleanup() { rm -f -- "$work/key" "$work/known_hosts" "$work/source.tar.gz"; rmdir -- "$work"; }
trap cleanup EXIT
printf '%s\n' "$VPS_SSH_PRIVATE_KEY" > "$work/key"
printf '%s\n' "$VPS_SSH_KNOWN_HOSTS" > "$work/known_hosts"
unset VPS_SSH_PRIVATE_KEY VPS_SSH_KNOWN_HOSTS

git archive --format=tar.gz --output="$work/source.tar.gz" "$sha" -- .dockerignore Backend Frontend deploy/vps \
  ':(exclude,glob)**/.env' ':(exclude,glob)**/.env.*' \
  ':(exclude)Backend/assets/demo-products' ':(exclude)Backend/assets/catalog-1000'

bootstrap=$(cat <<'REMOTE'
set -euo pipefail
umask 077
bundle=$(mktemp)
cleanup() { rm -f -- "$bundle"; }
trap cleanup EXIT
cat > "$bundle"
tar -xzOf "$bundle" deploy/vps/deploy-release.sh | bash -s -- "$1" "$2" "$3" "$bundle"
REMOTE
)
ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o "UserKnownHostsFile=$work/known_hosts" -o ConnectTimeout=15 -o ServerAliveInterval=20 \
  -i "$work/key" -p "$VPS_PORT" -l "$VPS_USER" -- "$VPS_HOST" \
  "bash -c '$bootstrap' -- '$VPS_PROJECT_ROOT' '$sha' '$attempt'" < "$work/source.tar.gz"
