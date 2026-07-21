#!/usr/bin/env bash
#
# Apply pending SQL migrations, then exit. Migrations are an explicit step —
# they are NOT run by `docker compose up` (see the `migrate` service comment in
# docker-compose.yml). Run this once on first setup, and again after pulling a
# change that adds a file under backend/shared/storage/sql/migrations/.
#
# Starts postgres if it isn't already up; the migrate entry point retries the
# connection, so a cold Postgres is fine.
#
#   scripts/migrate.sh
source "$(dirname "$0")/lib.sh"

log "Ensuring postgres is up"
docker compose up -d postgres

log "Applying migrations"
docker compose run --rm migrate

log "Migrations applied"
