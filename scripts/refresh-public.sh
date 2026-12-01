#!/usr/bin/env bash
# Weekly refresh of the regional public-data index (outside request paths).
set -euo pipefail
cd /home/ubuntu/prediclean-preview
node --env-file=.env scripts/import-public.ts all --dep "${DEP:-44}"
find /home/ubuntu/prediclean-data/sources -name 'rnic-*.csv' -mtime +21 -delete
