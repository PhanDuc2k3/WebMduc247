#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ ! -f deploy/vps/.env ]]; then
  echo 'Missing deploy/vps/.env. Replace YOUR_DOMAIN in the following command:' >&2
  echo 'docker run --rm -v "$PWD:/workspace" -w /workspace node:22-bookworm-slim node deploy/vps/init-env.mjs YOUR_DOMAIN' >&2
  exit 1
fi
files=(-f Backend/docker-compose.yml -f Backend/compose.kafka.yaml -f deploy/vps/compose.vps.yaml)
if [[ -f deploy/vps/compose.release.yaml ]]; then
  files+=(-f deploy/vps/compose.release.yaml)
fi
exec docker compose -p mduc247-vps --env-file deploy/vps/.env "${files[@]}" "$@"
