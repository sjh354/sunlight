#!/usr/bin/env bash
set -euo pipefail
umask 077
srv="${SRV_ROOT:-/srv}"
infra="${INFRA_ROOT:?}"
release="$srv/state/releases/sunlight"
[[ -f "$release/postgres-imported" ]] || { echo "PostgreSQL migration marker missing; manual review required." >&2; exit 1; }
  pending=()
  [[ -f "$release/catalog-v4" ]] || pending+=("catalog-v4:migrate.js catalog-migration.sql registry-migration.sql")
  [[ -f "$release/identity-v1" ]] || pending+=("identity-v1:migrate.js identity-migration.sql")
  [[ -f "$release/metadata-v1" ]] || pending+=("metadata-v1:migrate.js metadata-migration.sql")
  [[ -f "$release/web-capture-v2" ]] || pending+=("web-capture-v2:migrate.js web-capture-migration.sql")
  [[ -f "$release/ink-v1" ]] || pending+=("ink-v1:migrate.js ink-migration.sql")
  [[ -f "$release/ink-style-v1" ]] || pending+=("ink-style-v1:migrate.js ink-style-migration.sql")
  [[ -f "$release/reading-list-v1" ]] || pending+=("reading-list-v1:migrate-reading-list.js")
  [[ -f "$release/user-settings-v1" ]] || pending+=("user-settings-v1:migrate.js user-settings-migration.sql")
  [[ -f "$release/folder-tree-v1" ]] || pending+=("folder-tree-v1:migrate.js folder-tree-migration.sql")
  [[ -f "$release/folder-suggestion-v1" ]] || pending+=("folder-suggestion-v1:migrate.js folder-suggestion-migration.sql")
  [[ -f "$release/saved-link-v1" ]] || pending+=("saved-link-v1:migrate.js saved-link-migration.sql")
  [[ -f "$release/folder-background-v1" ]] || pending+=("folder-background-v1:migrate.js folder-background-migration.sql")
  [[ -f "$release/folder-suggestion-status-v1" ]] || pending+=("folder-suggestion-status-v1:migrate.js folder-suggestion-status-migration.sql")
  [[ -f "$release/summary-keyword-v1" ]] || pending+=("summary-keyword-v1:migrate.js summary-keyword-migration.sql")
  [[ -f "$release/folder-suggestion-dismissed-drop-v1" ]] || pending+=("folder-suggestion-dismissed-drop-v1:migrate.js folder-suggestion-dismissed-drop-migration.sql")
  ((${#pending[@]})) || exit 0
  image="$(sed -n 's/^IMAGE_APP=//p' "$release/current.env")"
  [[ "$image" == ghcr.io/sjh354/sunlight@sha256:* ]] || { echo 'Invalid candidate image.' >&2; exit 1; }
  "$infra/scripts/backup.sh" --local-only --db sunlight
  owner_env="$(mktemp "$srv/secrets/sunlight-catalog.XXXXXX")"
  trap 'rm -f -- "$owner_env"' EXIT
  printf 'DATABASE_URL=postgresql://sunlight_migrator:%s@postgres:5432/sunlight\n' "$(<"$srv/secrets/db/sunlight_migrator.password")" > "$owner_env"
  for item in "${pending[@]}"; do
    read -r -a command <<< "${item#*:}"
    docker run --rm --cpus 1 --memory 768m --network db_sunlight --env-file "$owner_env" "$image" node "server/db/${command[0]}" "${command[@]:1}"
    printf '%s %s\n' "$(date -u +%FT%TZ)" "$1" > "$release/${item%%:*}"
  done
  exit 0
