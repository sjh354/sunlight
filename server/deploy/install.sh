#!/usr/bin/env bash
# First PostgreSQL cutover, invoked by infra deploy with the Sunlight service lock held.
set -euo pipefail
umask 077
srv="${SRV_ROOT:-/srv}"
infra="${INFRA_ROOT:?}"
release="$srv/state/releases/sunlight"
marker="$release/postgres-imported"
if [[ -f "$marker" ]]; then
  # Each pending migration runs once, in order, after a single backup.
  pending=()
  [[ -f "$release/catalog-v4" ]] || pending+=(catalog-v4:migrate-catalog.js)
  [[ -f "$release/identity-v1" ]] || pending+=(identity-v1:migrate-identity.js)
  [[ -f "$release/metadata-v1" ]] || pending+=(metadata-v1:migrate-metadata.js)
  # The web capture migration is cumulative and safe to rerun; v2 adds the structure column.
  [[ -f "$release/web-capture-v2" ]] || pending+=(web-capture-v2:migrate-web-capture.js)
  [[ -f "$release/ink-v1" ]] || pending+=(ink-v1:migrate-ink.js)
  [[ -f "$release/ink-style-v1" ]] || pending+=(ink-style-v1:migrate-ink-style.js)
  [[ -f "$release/reading-list-v1" ]] || pending+=(reading-list-v1:migrate-reading-list.js)
  [[ -f "$release/user-settings-v1" ]] || pending+=(user-settings-v1:migrate-user-settings.js)
  [[ -f "$release/folder-tree-v1" ]] || pending+=(folder-tree-v1:migrate-folder-tree.js)
  ((${#pending[@]})) || exit 0
  image="$(sed -n 's/^IMAGE_APP=//p' "$release/current.env")"
  [[ "$image" == ghcr.io/sjh354/sunlight@sha256:* ]] || { echo 'Invalid candidate image.' >&2; exit 1; }
  "$infra/scripts/backup.sh" --local-only --db sunlight
  owner_env="$(mktemp "$srv/secrets/sunlight-catalog.XXXXXX")"
  trap 'rm -f -- "$owner_env"' EXIT
  printf 'DATABASE_URL=postgresql://sunlight_migrator:%s@postgres:5432/sunlight\n' "$(<"$srv/secrets/db/sunlight_migrator.password")" > "$owner_env"
  for item in "${pending[@]}"; do
    docker run --rm --cpus 1 --memory 768m --network db_sunlight --env-file "$owner_env" "$image" node "server/db/${item#*:}"
    printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$release/${item%%:*}"
  done
  exit 0
fi
[[ "$(docker service inspect app-sunlight_sunlight --format '{{.Spec.Mode.Replicated.Replicas}}')" == 0 ]] || { echo 'Sunlight must be stopped before import.' >&2; exit 1; }
image="$(sed -n 's/^IMAGE_APP=//p' "$release/current.env")"
[[ "$image" == ghcr.io/sjh354/sunlight@sha256:* ]] || { echo 'Invalid candidate image.' >&2; exit 1; }
# The operator places this marker immediately after stopping writes and starts the
# root backup service. A successful later backup includes the stopped SQLite data.
stop_epoch="$(docker run --rm --cpus 1 --memory 768m --mount "type=bind,src=$srv/data/sunlight,dst=/data,readonly" "$image" sh -c 'cat /data/.postgres-maintenance-start')"
[[ "$stop_epoch" =~ ^[0-9]+$ ]] || { echo 'Maintenance marker missing.' >&2; exit 1; }
backup_state="$(systemctl show infra-backup.service -p Result --value)"
backup_start="$(systemctl show infra-backup.service -p ExecMainStartTimestamp --value)"
backup_epoch="$(date -d "$backup_start" +%s)"
[[ "$backup_state" == success && "$backup_epoch" -gt "$stop_epoch" && "$(systemctl is-active infra-backup.service || true)" == inactive ]] || { echo 'A successful off-server backup after the service stopped is required.' >&2; exit 1; }
"$infra/scripts/provision-db.sh" sunlight
exec 9>"$srv/state/locks/global.lock"
flock -w 300 9
existing="$(docker exec postgres psql -U postgres -d sunlight -Atqc "SELECT COALESCE(to_regclass('public.users')::text,'')")"
[[ -z "$existing" ]] || { echo 'Existing Sunlight database needs manual review.' >&2; exit 1; }
backup_dir="$srv/backups/sunlight-cutover-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -m 700 "$backup_dir"
cp -p "$srv/secrets/sunlight.env" "$backup_dir/sunlight.env"
docker run --rm --cpus 1 --memory 768m --mount "type=bind,src=$srv/data/sunlight,dst=/data,readonly" "$image" tar -C /data -cf - . > "$backup_dir/data.tar"
test -s "$backup_dir/data.tar"
(cd "$backup_dir" && sha256sum data.tar sunlight.env > SHA256SUMS)
owner_env="$(mktemp "$srv/secrets/sunlight-migrate.XXXXXX")"
app_env="$(mktemp "$srv/secrets/sunlight-app.XXXXXX")"
trap 'rm -f -- "$owner_env" "$app_env"' EXIT
printf 'DATABASE_URL=postgresql://sunlight_migrator:%s@postgres:5432/sunlight\n' "$(<"$srv/secrets/db/sunlight_migrator.password")" > "$owner_env"
cat "$srv/secrets/sunlight.env" > "$app_env"
if grep -q '^DATABASE_URL=' "$app_env"; then echo 'Existing DATABASE_URL requires manual review.' >&2; exit 1; fi
printf '\nDATABASE_URL=postgresql://sunlight_app:%s@postgres:5432/sunlight\n' "$(<"$srv/secrets/db/sunlight_app.password")" >> "$app_env"
docker run --rm --cpus 1 --memory 768m --network db_sunlight --env-file "$owner_env" --mount "type=bind,src=$srv/data/sunlight,dst=/data,readonly" "$image" node server/db/import-sqlite.js /data
chmod 600 "$app_env"
mv -f -- "$app_env" "$srv/secrets/sunlight.env"
printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$marker"
printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$release/catalog-v1"
printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$release/catalog-v2"
printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$release/catalog-v3"
printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$release/catalog-v4"
echo "Sunlight migration completed; snapshot stored in $backup_dir"
