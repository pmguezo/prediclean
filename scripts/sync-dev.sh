#!/usr/bin/env bash
# Keep the dev preview in step with origin/main (pushed from prod or anywhere else).
#
# Runs from a systemd user timer (deploy/dev/). It builds and deploys from a
# dedicated clean clone ($SYNC_DIR), never from the working dev checkout, so
# uncommitted work or a feature branch checked out in $DEV_DIR is never touched
# by the deploy. The dev checkout only gets a fast-forward of its `main` when it
# is safe: on main, clean, and strictly behind origin/main. Otherwise it is only
# fetched, and the log says why.
#
# State: $STATE_DIR/deployed (last deployed sha), $STATE_DIR/failed (sha whose
# deploy failed: not retried until a new commit lands). Pause with
# `touch $STATE_DIR/paused` (e.g. while a thread deploys a branch for testing).
set -euo pipefail
# The whole body is one { ... } block so bash parses it fully before running:
# the script may replace its own installed copy (step 4) while it runs.
{

REPO_URL=${REPO_URL:-https://github.com/pmguezo/prediclean.git}
BRANCH=${BRANCH:-main}
DEV_DIR=${DEV_DIR:-/home/ubuntu/dev/prediclean}
SYNC_DIR=${SYNC_DIR:-/home/ubuntu/prediclean-sync}
STATE_DIR=${STATE_DIR:-/home/ubuntu/.local/state/prediclean-sync}
FORCE=${FORCE:-0}
# Shared with the env-sync timer (deploy/dev/prediclean-env-sync.service): whoever
# writes ~/prediclean-preview/.env or restarts the preview holds this lock.
PREVIEW_LOCK=${PREVIEW_LOCK:-/home/ubuntu/.local/state/prediclean-preview.lock}

mkdir -p "$STATE_DIR"
log() { echo "$(date -u +%FT%TZ) $*"; }

# One run at a time (also guards against a manual run overlapping the timer).
exec 9>"$STATE_DIR/lock"
flock -n 9 || { log "another sync is running, skipping"; exit 0; }

if [ -e "$STATE_DIR/paused" ] && [ "$FORCE" != 1 ]; then
	log "paused ($STATE_DIR/paused exists), skipping"
	exit 0
fi

# 1. Dedicated build clone: created once, always reset to origin/$BRANCH.
if [ ! -d "$SYNC_DIR/.git" ]; then
	log "cloning $REPO_URL into $SYNC_DIR"
	git clone -q --branch "$BRANCH" "$REPO_URL" "$SYNC_DIR"
fi
git -C "$SYNC_DIR" fetch -q origin "$BRANCH"
REMOTE=$(git -C "$SYNC_DIR" rev-parse FETCH_HEAD)

# 2. Dev checkout: fetch always; fast-forward main only when nothing can be lost.
if [ -d "$DEV_DIR/.git" ]; then
	git -C "$DEV_DIR" fetch -q origin "$BRANCH" || log "dev checkout: fetch failed"
	cur=$(git -C "$DEV_DIR" symbolic-ref -q --short HEAD || echo DETACHED)
	if [ "$cur" != "$BRANCH" ]; then
		: # on a feature branch: leave it alone (origin/main is fetched)
	elif [ -n "$(git -C "$DEV_DIR" status --porcelain --untracked-files=no)" ]; then
		log "dev checkout: uncommitted changes on $BRANCH, not fast-forwarding"
	elif git -C "$DEV_DIR" merge-base --is-ancestor HEAD "origin/$BRANCH" \
		&& [ "$(git -C "$DEV_DIR" rev-parse HEAD)" != "$(git -C "$DEV_DIR" rev-parse "origin/$BRANCH")" ]; then
		git -C "$DEV_DIR" merge -q --ff-only "origin/$BRANCH" \
			&& log "dev checkout: fast-forwarded $BRANCH to $(git -C "$DEV_DIR" rev-parse --short HEAD)" \
			|| log "dev checkout: fast-forward refused (untracked files in the way?), left as is"
	elif ! git -C "$DEV_DIR" merge-base --is-ancestor HEAD "origin/$BRANCH"; then
		log "dev checkout: local $BRANCH has commits not on origin, not touching it"
	fi
fi

DEPLOYED=$(cat "$STATE_DIR/deployed" 2>/dev/null || true)
FAILED=$(cat "$STATE_DIR/failed" 2>/dev/null || true)
if [ "$FORCE" != 1 ]; then
	[ "$REMOTE" = "$DEPLOYED" ] && exit 0
	if [ "$REMOTE" = "$FAILED" ]; then exit 0; fi
fi

# 3. Build and deploy the new revision from the clean clone.
log "deploying ${REMOTE:0:7} (was ${DEPLOYED:0:7})"
git -C "$SYNC_DIR" checkout -q --force --detach "$REMOTE"
git -C "$SYNC_DIR" clean -q -fdx -e node_modules
cd "$SYNC_DIR"
if npm ci --no-audit --no-fund >/dev/null && flock -w 600 "$PREVIEW_LOCK" ./scripts/deploy.sh; then
	echo "$REMOTE" >"$STATE_DIR/deployed"
	rm -f "$STATE_DIR/failed"
	log "deployed ${REMOTE:0:7}"
	# 4. Self-update the installed copy (the timer runs ~/.local/bin/prediclean-sync-dev).
	SELF=${SELF:-/home/ubuntu/.local/bin/prediclean-sync-dev}
	if [ -f "$SELF" ] && [ -f scripts/sync-dev.sh ] && ! cmp -s scripts/sync-dev.sh "$SELF"; then
		install -m 755 scripts/sync-dev.sh "$SELF" && log "updated $SELF"
	fi
else
	echo "$REMOTE" >"$STATE_DIR/failed"
	log "deploy of ${REMOTE:0:7} FAILED; will retry on the next commit (or FORCE=1)"
	exit 1
fi
exit 0
}
