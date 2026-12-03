#!/usr/bin/env bash
# Restores into new database names. Retains existing VPS databases and takes backups.
set -euo pipefail
umask 077
bundle="$(cd "$(dirname "$0")" && pwd)"
project_root="${1:-/opt/webmduc247}"
cd "$project_root"
[[ -f deploy/vps/.env && -f "$bundle/manifest.json" ]] || { echo 'Missing VPS .env or migration manifest.' >&2; exit 1; }
[[ ! -f "$bundle/RESTORED" ]] || { echo 'This export was already restored. Do not import it over newer changes.' >&2; exit 1; }
exec 9>/root/webmduc247-data-import.lock
flock -n 9 || { echo 'Another data import is running.' >&2; exit 1; }
run_id="$(date -u +%Y%m%d_%H%M%S)_$RANDOM"
pg_database="identity_import_$run_id"
mongo_database="chat_import_$run_id"
backup="/root/webmduc247-before-import-$run_id"
mkdir -m 700 "$backup"
compose() { bash deploy/vps/vps.sh "$@"; }
pg_container="$(compose ps -q identity-db)"
mongo_container="$(compose ps -q chat-mongo)"
[[ -n "$pg_container" && -n "$mongo_container" ]] || { echo 'Database containers are not running.' >&2; exit 1; }
network="$(docker inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}' "$pg_container")"
node_tool() {
  docker run --rm --network "$network" \
    --mount "type=bind,source=$bundle,target=/migration,readonly" \
    --mount "type=bind,source=$project_root,target=/workspace" \
    --entrypoint node mduc247/backend-vps:local /migration/migration.mjs "$@"
}
node_tool preflight
cp -p deploy/vps/.env "$backup/env.before"
cp -p deploy/vps/compose.vps.yaml "$backup/compose.before.yaml"
chmod 600 "$backup/env.before"
rollback() {
  trap - ERR
  set +e
  echo "Import failed. Restoring old configuration; backups are in $backup" >&2
  cp -p "$backup/env.before" deploy/vps/.env
  cp -p "$backup/compose.before.yaml" deploy/vps/compose.vps.yaml
  compose up -d --no-build
  echo 'Existing databases were retained. Save the error output for diagnosis.' >&2
  exit 1
}
trap rollback ERR
echo 'Temporarily stopping the six APIs. The web frontend and databases remain running.'
compose stop identity-service catalog-service order-service payment-service engagement-service chat-service
docker exec "$pg_container" pg_dumpall -U identity --no-role-passwords > "$backup/postgres-all.sql"
docker exec "$mongo_container" sh -c 'mongodump --host 127.0.0.1 --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive=/tmp/vps-before-import.archive.gz --gzip --quiet'
docker cp "$mongo_container:/tmp/vps-before-import.archive.gz" "$backup/mongo-all.archive.gz"
docker exec "$mongo_container" rm /tmp/vps-before-import.archive.gz
echo 'Backups saved. Restoring into new database names...'
node_tool databases "$pg_database" > "$backup/import-plan.tsv"
while IFS=$'\t' read -r source_archive target_database source_database; do
  [[ "$source_archive" =~ ^postgres(-[0-9]+)?\.dump$ && "$target_database" =~ ^identity_import_[0-9_]+$ ]] || { echo 'Invalid import plan' >&2; exit 1; }
  docker exec "$pg_container" createdb -U identity -T template0 "$target_database"
  docker cp "$bundle/$source_archive" "$pg_container:/tmp/vps-import.dump"
  docker exec "$pg_container" pg_restore -U identity -d "$target_database" --no-owner --no-acl --exit-on-error /tmp/vps-import.dump
  docker exec "$pg_container" rm /tmp/vps-import.dump
done < "$backup/import-plan.tsv"
docker cp "$bundle/mongo.archive.gz" "$mongo_container:/tmp/vps-import.archive.gz"
source_mongo="$(docker run --rm --mount "type=bind,source=$bundle,target=/migration,readonly" node:22-bookworm-slim node -e 'console.log(JSON.parse(require("fs").readFileSync("/migration/manifest.json")).mongoDatabase)')"
[[ "$source_mongo" =~ ^[a-zA-Z0-9_]+$ ]]
docker exec -e "SOURCE_DATABASE=$source_mongo" -e "IMPORT_DATABASE=$mongo_database" "$mongo_container" sh -c \
  'mongorestore --host 127.0.0.1 --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive=/tmp/vps-import.archive.gz --gzip --nsInclude "$SOURCE_DATABASE.*" --nsFrom "$SOURCE_DATABASE.*" --nsTo "$IMPORT_DATABASE.*" --stopOnError --quiet'
docker exec "$mongo_container" rm /tmp/vps-import.archive.gz
node_tool verify "$pg_database" "$mongo_database"
node_tool upload
cp "$bundle/compose.vps.yaml" deploy/vps/compose.vps.yaml
node_tool configure "$pg_database" "$mongo_database"
chmod 600 deploy/vps/.env
compose config --quiet
compose up -d --no-build --wait --wait-timeout 900
compose exec -T identity-service node -e 'const{Pool}=require("pg");const p=new Pool({connectionString:process.env.IDENTITY_DATABASE_URL});p.query("SELECT (SELECT count(*) FROM catalog.products) products,(SELECT count(*) FROM catalog.stores) stores,(SELECT count(*) FROM users) users").then(r=>console.log(r.rows[0])).finally(()=>p.end())'
printf '%s\n' "$backup" > "$bundle/RESTORED"
trap - ERR
echo "Import complete. Previous databases retained; backup/config are in $backup"
echo 'Open https://mduc247.site and sign in again with an existing local account.'
echo 'No Docker volumes or existing S3 objects were deleted. Do not run this export again after creating new data.'
