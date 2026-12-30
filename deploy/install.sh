#!/bin/bash
# Run by scripts/deploy.mjs from a freshly unpacked copy:  sudo bash vidzzora.new/deploy/install.sh
# Puts the new code in ../vidzzora and starts setup. Files that were deleted from the code disappear there too.
# What belongs to the server stays: deploy/.env, deploy/backups and the voice model.
set -euo pipefail
new=$(cd "$(dirname "$0")/.." && pwd)
live="$(dirname "$new")/vidzzora"
[ "$new" != "$live" ] || { echo 'Run this from the new copy, not from the running one.'; exit 1; }
for part in backend frontend engine docs; do [ -d "$new/$part" ] || { echo "The new copy has no $part folder. Nothing was changed."; exit 1; }; done

mkdir -p "$live/deploy" "$live/engine"
find "$live/engine" -mindepth 1 -maxdepth 1 ! -name models -exec rm -rf {} +
find "$live/deploy" -mindepth 1 -maxdepth 1 ! -name .env ! -name backups -exec rm -rf {} +
rm -rf "$live/backend" "$live/frontend" "$live/docs"
cp -a "$new/." "$live/"
cd "$live"
rm -rf "$new"
exec bash deploy/setup.sh
