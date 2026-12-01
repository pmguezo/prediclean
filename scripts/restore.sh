#!/usr/bin/env bash
# Restore a backup into a SEPARATE path (never over the live DB) and check it.
#   scripts/restore.sh /home/ubuntu/backups/prediclean/prediclean-daily-....db.gz /tmp/restore-check
set -euo pipefail
SRC=$1
DEST=${2:-/home/ubuntu/prediclean-restore-check}
mkdir -p "$DEST"
gunzip -c "$SRC" > "$DEST/prediclean.db"
node -e "
const D=require('/home/ubuntu/prediclean-preview/node_modules/better-sqlite3');
const db=new D(process.argv[1],{readonly:true});
const ok=db.pragma('integrity_check',{simple:true});
const n=(t)=>db.prepare('select count(*) n from '+t).get().n;
console.log(JSON.stringify({integrity:ok,users:n('\"user\"'),businesses:n('business'),sites:n('site'),contracts:n('contract'),visits:n('visit'),migrations:n('schema_migrations')}));
" "$DEST/prediclean.db"
echo "restored copy: $DEST/prediclean.db"
