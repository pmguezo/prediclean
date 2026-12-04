#!/usr/bin/env bash
# Build in the dev checkout and deploy to the preview service. Data lives outside the app dir.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
# Targets come from the environment (defaults: the preview VPS). See docs/deploy-fedora.md.
APP=${APP_DIR:-/home/ubuntu/prediclean-preview}
DATA=${DATA_DIR:-/home/ubuntu/prediclean-data}
SERVICE=${SERVICE:-prediclean-preview}
PORT=${PORT:-3400}
export APP_DIR=$APP DATA_DIR=$DATA
cd "$SRC"
REV=$(git rev-parse --short HEAD)
[ -z "$(git status --porcelain)" ] || REV="$REV-dirty"
npm run build
mkdir -p "$APP" "$DATA"
# pre-deploy backup (migrations also back up before changing an existing schema)
if [ -f "$DATA/prediclean.db" ]; then "$SRC/scripts/backup.sh" pre-deploy; fi
rsync -a --delete build/ "$APP/build/"
cp package.json package-lock.json "$APP/"
mkdir -p "$APP/scripts" "$APP/src/lib"
rsync -a --delete scripts/ "$APP/scripts/"
rsync -a --delete src/lib/ "$APP/src/lib/"
cd "$APP"
npm ci --omit=dev --no-audit --no-fund >/dev/null
# record revision for /api/health
if grep -q '^APP_REVISION=' .env; then sed -i "s/^APP_REVISION=.*/APP_REVISION=$REV/" .env; else echo "APP_REVISION=$REV" >> .env; fi
sudo systemctl restart "$SERVICE"
sleep 2
curl -fsS "http://127.0.0.1:$PORT/api/health" && echo
echo "deployed $REV"
