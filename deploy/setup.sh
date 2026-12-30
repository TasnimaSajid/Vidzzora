#!/bin/bash
# Puts Vidzzora online on a fresh Ubuntu server:  sudo bash deploy/setup.sh
# Safe to run again: it keeps the answers and secrets in deploy/.env, and rebuilds after a code change.
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo 'Run it with sudo: sudo bash deploy/setup.sh'; exit 1; }

say() { printf '\n== %s\n' "$1"; }
umask 077
touch .env
have() { grep -q "^$1=." .env; }
# Single quotes: a $ or # in a password stays as it is.
save() { sed -i "/^$1=/d" .env; printf "%s='%s'\n" "$1" "$2" >> .env; }
ask() { # name, question, "optional" or "secret"
  have "$1" && return
  # A skipped question is not asked again either.
  if [ "${3:-}" = optional ] && grep -q "^$1=" .env; then return; fi
  local answer=''
  while true; do
    if [ "${3:-}" = secret ]; then read -rsp "$2: " answer; echo; else read -rp "$2: " answer; fi
    case "$answer" in *\'*) echo "It cannot contain the ' character."; continue ;; esac
    if [ -n "$answer" ] || [ "${3:-}" = optional ]; then break; fi
  done
  save "$1" "$answer"
}
make_secret() { have "$1" || save "$1" "$(openssl rand -hex 32)"; }

say 'Questions (each is asked once; change an answer later in deploy/.env)'
ask DOMAIN 'Your domain, for example vidzzora.com'
ask TUNNEL_TOKEN 'Cloudflare Tunnel token, or the whole command Cloudflare shows with it. It stays invisible' secret
ask OPERATOR_NAME 'Your name or company, shown in the privacy policy'
ask CONTACT_EMAIL 'Contact email, shown in the privacy policy'
ask ADMIN_EMAIL 'Your own email for the admin login. It is not shown on the site'
ask SMTP_HOST 'Email server, for example smtp-relay.brevo.com'
ask SMTP_USER 'Email server user name (Brevo: the "Login" on its SMTP page)'
ask SMTP_PASSWORD 'Email server password (Brevo: the SMTP key). It stays invisible while you type' secret
ask MAIL_FROM 'Emails come from, for example Vidzzora <hello@vidzzora.com>'
ask GOOGLE_CLIENT_ID 'Google client ID'
ask GOOGLE_CLIENT_SECRET 'Google client secret. It stays invisible' secret
ask GEMINI_API_KEY 'Gemini key for better scripts (Enter to skip)' optional
ask CLOUDFLARE_ACCOUNT_ID 'Cloudflare account ID for pictures (Enter to skip)' optional
ask CLOUDFLARE_API_TOKEN 'Cloudflare token for pictures (Enter to skip)' optional
have SCRIPT_PROVIDER || save SCRIPT_PROVIDER auto
for name in DB_PASSWORD JWT_SECRET TOKEN_ENCRYPTION_KEY VF_API_TOKEN; do make_secret "$name"; done
DOMAIN=$(sed -n "s/^DOMAIN='\(.*\)'$/\1/p" .env)
ADMIN_EMAIL=$(sed -n "s/^ADMIN_EMAIL='\(.*\)'$/\1/p" .env)
OPERATOR_NAME=$(sed -n "s/^OPERATOR_NAME='\(.*\)'$/\1/p" .env)
case "$DOMAIN" in *[!a-zA-Z0-9.-]*|*..*|.*) save DOMAIN ''; echo "\"$DOMAIN\" is not a domain. Type it without https:// and without a /. Run setup again."; exit 1 ;; esac
# From a pasted command, only the token itself is kept: the long word that starts with eyJ.
token=$(sed -n "s/^TUNNEL_TOKEN='\(.*\)'$/\1/p" .env | grep -oE 'eyJ[A-Za-z0-9_=-]{40,}' | tail -1 || true)
[ -n "$token" ] || { save TUNNEL_TOKEN ''; echo 'That was not a tunnel token. It is a long text that starts with eyJ. Run setup again.'; exit 1; }
save TUNNEL_TOKEN "$token"

if ! command -v docker >/dev/null; then
  say 'Installing Docker'
  curl -fsSL https://get.docker.com | sh
fi

say 'Voice model (about 350 MB, once)'
umask 022
mkdir -p ../engine/models/kokoro backups
chmod 700 backups
for file in kokoro-v1.0.onnx voices-v1.0.bin; do
  target="../engine/models/kokoro/$file"
  if [ ! -s "$target" ]; then
    curl -fL --progress-bar -o "$target.part" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/$file"
    mv "$target.part" "$target"
  fi
done

say 'Voice-cloning model (about 95 MB, once)'
python3 -I ../engine/src/vidforge/clone_model.py ../engine/models/pocket-tts || echo 'Copying a voice will not work until this is downloaded. Run setup again later.'

# Asks the running site from inside the server, without going through Cloudflare.
works_here() { docker compose exec -T web wget -qO- -T 5 http://127.0.0.1:8080/api/health/ready >/dev/null 2>&1; }
# What is inside an image. Its id is no use here: that changes with every build, even of the same code.
inside() { docker image inspect -f '{{json .RootFS}}{{json .Config}}' "$1" 2>/dev/null | sha256sum; }
parts='web backend engine'
update=''
before=''
if [ -n "$(docker compose ps -q db 2>/dev/null)" ]; then
  update=yes
  say 'Keeping a copy of the database from before this update'
  # Only a version that works is worth going back to.
  if works_here; then
    before=yes
    # Named before the build, because Docker removes an image as soon as nothing has its name.
    for part in $parts; do docker tag "vidzzora-$part" "vidzzora-$part:before" 2>/dev/null || before=''; done
  fi
  (umask 077; docker compose exec -T db pg_dump -U vidzzora -Fc --no-owner vidzzora > "backups/vidzzora-$(date -u +%Y-%m-%d-%H-%M)-before-update.dump")
fi

say 'Building Vidzzora (5 to 15 minutes the first time)'
docker compose build
# The version that ran until now stays on the server, so "bash deploy/rollback.sh" can bring it back.
if [ -n "$before" ]; then
  changed=''
  for part in $parts; do [ "$(inside "vidzzora-$part:before")" = "$(inside "vidzzora-$part")" ] || changed=yes; done
  if [ -n "$changed" ]; then for part in $parts; do docker tag "vidzzora-$part:before" "vidzzora-$part:previous"; done; fi
fi
docker compose up -d --wait db
say 'Admin account'
docker compose run --rm backend node dist/database/first-admin.js "$ADMIN_EMAIL" "$OPERATOR_NAME"
say 'Starting'
docker compose up -d --remove-orphans
# The new version runs, so the old one needs only its name "previous".
for part in $parts; do docker rmi "vidzzora-$part:before" >/dev/null 2>&1 || true; done
# Layers of versions older than the previous one, so updates do not fill the disk.
docker image prune -f >/dev/null
docker builder prune -f --filter until=336h >/dev/null

for _ in $(seq 1 60); do
  if curl -fsS --max-time 5 "https://$DOMAIN/api/health/ready" >/dev/null 2>&1; then
    printf '\nVidzzora is online: https://%s\n' "$DOMAIN"
    [ -z "$update" ] || printf '\nIf something is wrong with this update, go back with this, on your computer:\n  node scripts/deploy.mjs rollback\n'
    printf '\nCopy the file deploy/.env to a safe place that is not this server. Without its\nTOKEN_ENCRYPTION_KEY the saved YouTube and API keys in a backup cannot be read.\n'
    exit 0
  fi
  sleep 3
done
if works_here; then
  printf '\nVidzzora runs on this server, but https://%s does not reach it yet.\nIn Cloudflare, open Networking > Tunnels: the tunnel must be Healthy, with a route from %s to http://web:8080\nThen look at:\n  cd ~/vidzzora/deploy && sudo docker compose logs --tail 50 tunnel\n' "$DOMAIN" "$DOMAIN"
else
  printf '\nVidzzora did not start. Look at:\n  cd ~/vidzzora/deploy && sudo docker compose logs --tail 50 web backend\n'
fi
[ -z "$update" ] || printf '\nTo go back to the version from before this update, on your computer:\n  node scripts/deploy.mjs rollback\n'
exit 1
