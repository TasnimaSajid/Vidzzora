#!/bin/bash
# Runs inside the "backup" container: one copy of the database a day, two weeks of them.
umask 077
while true; do
  file="/backups/vidzzora-$(date -u +%Y-%m-%d-%H-%M).dump"
  if pg_dump -Fc --no-owner -f "$file.part" && mv "$file.part" "$file"; then
    echo "saved $file"
    # Vidzzora reads the time of this file, and writes to the owner when it gets too old.
    touch /status/last-backup && chmod 644 /status/last-backup
    find /backups -name 'vidzzora-*.dump' -mtime +14 -delete
    sleep 86400
  else
    rm -f "$file.part"
    echo 'backup failed, trying again in 5 minutes'
    sleep 300
  fi
done
