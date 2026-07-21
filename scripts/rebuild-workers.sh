#!/usr/bin/env bash
#
# Stop, remove, and rebuild the pipeline workers, then bring them back up.
# Migrations are NOT applied here — run scripts/migrate.sh separately if the
# rebuild includes a new migration.
#
#   scripts/rebuild-workers.sh
source "$(dirname "$0")/lib.sh"

log "Stopping workers"
docker compose stop "${WORKERS[@]}"

log "Removing worker containers"
docker compose rm -f "${WORKERS[@]}"

log "Rebuilding worker images"
docker compose build "${WORKERS[@]}"

log "Starting workers"
docker compose up -d "${WORKERS[@]}"
