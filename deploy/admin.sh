#!/bin/bash
# Makes one account the only admin, with a password you choose:  sudo bash deploy/admin.sh
# Run it again to change the password, or to move the admin role to another email.
set -euo pipefail
cd "$(dirname "$0")"
now=$(sed -n "s/^ADMIN_EMAIL='\(.*\)'$/\1/p" .env)
read -rp "Email of the only admin [$now]: " email
email=${email:-$now}
case "$email" in *[\'\ ]*|'') echo 'That is not an email address. Nothing was changed.'; exit 1 ;; esac
while true; do
  read -rsp 'Choose a password (at least 12 characters, it stays invisible): ' password; echo
  read -rsp 'The same password again: ' again; echo
  [ "$password" = "$again" ] && break
  echo 'The two are not the same.'
done
name=$(sed -n "s/^OPERATOR_NAME='\(.*\)'$/\1/p" .env)
# Through a pipe, so the password is never part of a command that others can list or that is kept in a history.
printf '%s\n' "$password" | docker compose run --rm -T backend node dist/database/sole-admin.js "$email" "$name"
umask 077
sed -i '/^ADMIN_EMAIL=/d' .env
printf "ADMIN_EMAIL='%s'\n" "$email" >> .env
echo 'Use the same email in Cloudflare Access.'
