#!/bin/bash
# Puts a backup back:  bash deploy/restore.sh deploy/backups/vidzzora-2026-12-24-10-00.dump
set -euo pipefail
file=$(realpath "${1:?Say which backup to use, for example deploy/backups/vidzzora-2026-12-24-10-00.dump}")
cd "$(dirname "$0")"
read -rp "This replaces everything in the database with $(basename "$file"). Type restore to go on: " answer
[ "$answer" = restore ] || { echo 'Nothing was changed.'; exit 1; }
docker compose stop backend
trap 'docker compose start backend' EXIT
docker compose exec -T db pg_dump -U vidzzora -Fc --no-owner vidzzora > "backups/vidzzora-$(date -u +%Y-%m-%d-%H-%M)-before-restore.dump"
docker compose exec -T db pg_restore -U vidzzora -d vidzzora --clean --if-exists --no-owner --single-transaction < "$file"
echo 'Done.'
