#!/usr/bin/env bash
# Consistent online backup of the SQLite database (VACUUM INTO), 30 kept.
set -euo pipefail
# Paths come from the environment (defaults: the preview VPS). See docs/deploy-fedora.md.
APP=${APP_DIR:-/home/ubuntu/prediclean-preview}
DATA=${DATA_DIR:-/home/ubuntu/prediclean-data}
DEST=${BACKUP_DIR:-/home/ubuntu/backups/prediclean}
TAG=${1:-daily}
mkdir -p "$DEST"
chmod 700 "$DEST"
TS=$(date -u +%Y%m%dT%H%M%SZ)
OUT="$DEST/prediclean-$TAG-$TS.db"
node -e "
const D=require(process.argv[3]);
const db=new D(process.argv[1],{readonly:true});
db.exec(\"VACUUM INTO '\"+process.argv[2].replace(/'/g,\"''\")+\"'\");
" "$DATA/prediclean.db" "$OUT" "$APP/node_modules/better-sqlite3"
chmod 600 "$OUT"
gzip -f "$OUT"
ls -1t "$DEST"/prediclean-*.db.gz | tail -n +31 | xargs -r rm --
echo "$OUT.gz"
