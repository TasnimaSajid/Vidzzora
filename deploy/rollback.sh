#!/bin/bash
# Goes back to the version that ran before the last update:  bash deploy/rollback.sh
# Accounts and videos stay as they are. Running it a second time brings the newer version back.
set -euo pipefail
cd "$(dirname "$0")"
for part in web backend engine; do
  docker image inspect "vidzzora-$part:previous" >/dev/null 2>&1 || { echo "There is no earlier version of $part on this server. Nothing was changed."; exit 1; }
done
for part in web backend engine; do
  docker tag "vidzzora-$part" "vidzzora-$part:newer"
  docker tag "vidzzora-$part:previous" "vidzzora-$part"
  docker tag "vidzzora-$part:newer" "vidzzora-$part:previous"
  docker rmi "vidzzora-$part:newer" >/dev/null
done
docker compose up -d --no-build
DOMAIN=$(sed -n "s/^DOMAIN='\(.*\)'$/\1/p" .env)
for _ in $(seq 1 40); do
  if docker compose exec -T web wget -qO- -T 5 http://127.0.0.1:8080/api/health/ready >/dev/null 2>&1; then
    printf '\nThe earlier version is running: https://%s\n' "$DOMAIN"
    echo 'If the update had also changed the database and something is missing now, put its copy back:'
    echo "  bash deploy/restore.sh deploy/$(ls -t backups/*-before-update.dump 2>/dev/null | head -1)"
    exit 0
  fi
  sleep 3
done
echo 'The site does not answer yet. Look at: cd ~/vidzzora/deploy && sudo docker compose logs --tail 50 backend'
exit 1
