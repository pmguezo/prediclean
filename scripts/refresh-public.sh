#!/usr/bin/env bash
# Weekly refresh of the regional public-data index (outside request paths).
set -euo pipefail
cd "${APP_DIR:-/home/ubuntu/prediclean-preview}"
node --env-file=.env scripts/import-public.ts all --dep "${DEP:-44}"
node --env-file=.env scripts/enrich-contacts.ts --syndics --etabs 120 || true
find "${DATA_DIR:-/home/ubuntu/prediclean-data}/sources" -name 'rnic-*.csv' -mtime +21 -delete
