#!/bin/bash
# Proves that the newest backup can be put back:  bash deploy/test-restore.sh [FILE.dump]
# It uses a throwaway database. The live one is not touched.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
file=$(realpath "${1:-$(ls -t "$here"/backups/*.dump | head -1)}")
echo "Testing $file"
box=$(docker run -d --rm --network none -e POSTGRES_USER=vidzzora -e POSTGRES_PASSWORD=test postgres:16)
trap 'docker rm -f "$box" >/dev/null 2>&1' EXIT
# The image starts PostgreSQL twice on its first run; only the second one listens on TCP.
ready=''
for _ in $(seq 1 60); do
  if docker exec "$box" pg_isready -q -h 127.0.0.1 -U vidzzora; then ready=yes; break; fi
  sleep 1
done
[ -n "$ready" ] || { echo 'The test database did not start.'; exit 1; }
docker exec -i "$box" pg_restore -U vidzzora -d vidzzora --no-owner --single-transaction --exit-on-error < "$file"
users=$(docker exec "$box" psql -U vidzzora -Atc 'SELECT COUNT(*) FROM users')
videos=$(docker exec "$box" psql -U vidzzora -Atc 'SELECT COUNT(*) FROM video_projects')
echo "Accounts: $users   Videos: $videos"
[ "$users" -gt 0 ] || { echo 'FAILED: the backup is empty.'; exit 1; }
echo 'The backup works.'
