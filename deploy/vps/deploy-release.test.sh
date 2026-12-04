#!/usr/bin/env bash
set -euo pipefail

source_dir=$(cd "$(dirname "$0")" && pwd)
fixture=$(mktemp -d "${TMPDIR:-/tmp}/mduc247-deploy-test.XXXXXXXX")
trap 'rm -rf -- "$fixture"' EXIT

project="$fixture/project"
export DEPLOY_TEST_LOG="$fixture/commands.log"
mkdir -p "$project/deploy/vps" "$fixture/source/deploy/vps" "$fixture/bin"
cp "$source_dir/vps.sh" "$project/deploy/vps/vps.sh"
cp "$source_dir/vps.sh" "$fixture/source/deploy/vps/vps.sh"
printf 'CI_SENTINEL=existing-configuration\n' > "$project/deploy/vps/.env"
tar -czf "$fixture/source.tar.gz" -C "$fixture/source" deploy

cat > "$fixture/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
printf '%s | %s\n' "$PWD" "$*" >> "$DEPLOY_TEST_LOG"
if [[ "$1" == inspect ]]; then
  printf 'sha256:%064d\n' 1
  exit 0
fi
[[ "$1" == compose ]]
shift
while [[ "$1" == -* ]]; do shift 2; done
case "$1" in
  config)
    if [[ "$2" == --services ]]; then
      printf '%s\n' identity-service catalog-service order-service payment-service engagement-service chat-service web
      if [[ -f deploy/vps/compose.release.yaml ]]; then printf '%s\n' api-gateway; fi
    fi
    ;;
  ps) printf 'test-container\n' ;;
  build) [[ "${DEPLOY_TEST_FAIL_BUILD:-false}" != true ]] ;;
  up|stop) ;;
  exec) printf 'ci.example.test\n' ;;
  *) exit 2 ;;
esac
STUB
cat > "$fixture/bin/curl" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
printf 'smoke | %s\n' "${!#}" >> "$DEPLOY_TEST_LOG"
[[ "${DEPLOY_TEST_FAIL_SMOKE:-false}" != true ]]
STUB
chmod +x "$fixture/bin/docker" "$fixture/bin/curl"
export PATH="$fixture/bin:$PATH"

first=1111111111111111111111111111111111111111
second=2222222222222222222222222222222222222222
third=3333333333333333333333333333333333333333
deploy() {
  bash "$source_dir/deploy-release.sh" "$project" "$1" "$2" "$fixture/source.tar.gz"
}

# The first CD release keeps the original environment and container project.
deploy "$first" 11-1
active="$project/.deploy/current"
release=$(readlink -- "$active")
[[ "$release" == "$project/.deploy/releases/$first-11-1" ]]
[[ "$(realpath "$release/deploy/vps/.env")" == "$project/deploy/vps/.env" ]]
grep -Fxq 'CI_SENTINEL=existing-configuration' "$project/deploy/vps/.env"
grep -q "mduc247/backend-vps:$first-11-1" "$release/deploy/vps/compose.release.yaml"
grep -Fq 'https://ci.example.test/api-docs/openapi/catalog.json' "$DEPLOY_TEST_LOG"

# A failed smoke check rolls back to the active release and its exact image IDs.
if DEPLOY_TEST_FAIL_SMOKE=true deploy "$second" 12-1; then
  echo 'Expected the failed smoke check to fail the release.' >&2
  exit 1
fi
[[ "$(readlink -- "$active")" == "$release" ]]
rollback_file="$project/.deploy/releases/$second-12-1/compose.rollback.yaml"
grep -Fq "image: \"sha256:$(printf '%064d' 1)\"" "$rollback_file"
grep -Fq "$rollback_file up -d --no-build --no-deps --pull never" "$DEPLOY_TEST_LOG"

# A build failure happens before any production container updates.
: > "$DEPLOY_TEST_LOG"
if DEPLOY_TEST_FAIL_BUILD=true deploy "$third" 13-1; then
  echo 'Expected the failed build to fail the release.' >&2
  exit 1
fi
[[ "$(readlink -- "$active")" == "$release" ]]
if grep -Fq ' up -d ' "$DEPLOY_TEST_LOG"; then
  echo 'The failed build attempted to update containers.' >&2
  exit 1
fi
echo 'VPS CD tests passed: release activation, rollback, and pre-switch build failure.'
