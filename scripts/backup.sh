#!/usr/bin/env bash
# Consistent online backup of the SQLite database (VACUUM INTO), 30 kept.
set -euo pipefail
DATA=${DATA_DIR:-/home/ubuntu/prediclean-data}
DEST=${BACKUP_DIR:-/home/ubuntu/backups/prediclean}
TAG=${1:-daily}
mkdir -p "$DEST"
chmod 700 "$DEST"
TS=$(date -u +%Y%m%dT%H%M%SZ)
OUT="$DEST/prediclean-$TAG-$TS.db"
node -e "
const D=require('/home/ubuntu/prediclean-preview/node_modules/better-sqlite3');
const db=new D(process.argv[1],{readonly:true});
db.exec(\"VACUUM INTO '\"+process.argv[2].replace(/'/g,\"''\")+\"'\");
" "$DATA/prediclean.db" "$OUT"
chmod 600 "$OUT"
gzip -f "$OUT"
ls -1t "$DEST"/prediclean-*.db.gz | tail -n +31 | xargs -r rm --
echo "$OUT.gz"
