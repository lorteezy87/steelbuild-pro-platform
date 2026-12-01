#!/bin/sh
# Container entrypoint for self-hosted deployments (Railway, Docker).
# 1. Drops root (the data volume is handed to the unprivileged "node" user first).
# 2. Takes an off-site backup if this boot is about to change the schema.
# 3. Applies checked-in migrations (idempotent), then starts the production server.
set -e

# Shared hosting (several companies, one per hostname): each company has its own database, so there is
# no single DATABASE_URL, and sign-in is the company's OpenID Connect provider, never local passwords.
if [ "$SHARED_HOSTING" = "true" ]; then
  LOCAL_MODE=false
  export LOCAL_MODE
  : "${TENANTS_CONFIG_FILE:=${LOCAL_DATA_DIR:-/data}/private/tenants.json}"
  export TENANTS_CONFIG_FILE
elif [ -z "$DATABASE_URL" ]; then
  echo "DATABASE_URL is not set" >&2
  exit 1
fi
if [ "$LOCAL_MODE" = "true" ] && [ -z "$PUBLIC_ORIGIN" ]; then
  echo "PUBLIC_ORIGIN is not set; the server would only accept loopback requests." >&2
  exit 1
fi

DATA_DIR="${LOCAL_DATA_DIR:-/data}"
APP_USER="${APP_USER:-node}"
mkdir -p "$DATA_DIR"

# Run as an unprivileged user so a flaw in the app or a library cannot act as root inside the container.
# Hosts mount the volume owned by root, so hand it over first. Anything unexpected falls back to the previous
# behaviour (stay root, with a warning) rather than failing the boot. RUN_AS_ROOT=true skips this entirely.
AS_APP=""
if [ "$(id -u)" = "0" ] && [ "$RUN_AS_ROOT" != "true" ]; then
  if command -v setpriv >/dev/null 2>&1 && id "$APP_USER" >/dev/null 2>&1; then
    if [ -n "$(find "$DATA_DIR" ! -user "$APP_USER" -print -quit 2>/dev/null)" ]; then
      echo "[start] giving $DATA_DIR to user $APP_USER"
      chown -R "$APP_USER":"$APP_USER" "$DATA_DIR" || true
    fi
    DROP="setpriv --reuid=$APP_USER --regid=$APP_USER --init-groups --"
    if $DROP sh -c 'probe="$1/.write-check.$$" && : > "$probe" && rm -f "$probe"' _ "$DATA_DIR" 2>/dev/null; then
      AS_APP="$DROP"
      HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
      export HOME
      echo "[start] running as $APP_USER"
    else
      echo "[start] WARNING: $APP_USER cannot write to $DATA_DIR; staying root" >&2
    fi
  else
    echo "[start] WARNING: cannot drop root here (setpriv or user $APP_USER missing); staying root" >&2
  fi
fi

if [ "$SHARED_HOSTING" = "true" ]; then
  # Creates the company named by BOOTSTRAP_COMPANY_ID if it is new, then migrates every company's schema.
  # A company with a pending schema change is backed up off site first (hosted-bootstrap does it);
  # a failed backup stops the boot before the schema is touched. MIGRATE_WITHOUT_BACKUP=true overrides once.
  $AS_APP node dist/hosted-bootstrap.js
  exec $AS_APP node --enable-source-maps dist/index.js
fi

# Waits for MySQL (about 2 minutes), then backs up off site only when a schema change is pending.
# A failed backup stops the boot before the schema is touched; MIGRATE_WITHOUT_BACKUP=true overrides once.
$AS_APP node dist/pre-migration-backup.js

attempt=1
until $AS_APP node node_modules/drizzle-kit/bin.cjs migrate; do
  if [ "$attempt" -ge 24 ]; then
    echo "Migrations failed after $attempt attempts" >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  echo "Database not ready; retrying migrations in 5s ($attempt/24)"
  sleep 5
done

exec $AS_APP node --enable-source-maps dist/index.js
