# Dev preview auto-sync

The dev VPS (vps-623ea09f) follows `origin/main` on its own: every commit that lands on
`main` on GitHub (pushed from the prod server, merged from a PR, anything) is built and
deployed to the dev preview (`prediclean-preview`, port 3400) within about 2 minutes.

## How it works

A systemd **user** timer polls GitHub every 2 minutes and runs `scripts/sync-dev.sh`
(installed as `~/.local/bin/prediclean-sync-dev`). Polling was chosen over a webhook: the
repo is public, so no credentials or open endpoint are needed, and a missed event is
caught on the next tick.

1. **Build clone.** It builds from a dedicated clone, `~/prediclean-sync`, reset to the
   new `origin/main` commit, then runs the usual `scripts/deploy.sh` (pre-deploy backup,
   rsync to `~/prediclean-preview`, restart, `/api/health` check). The working dev checkout
   is never used for the build.
2. **Dev checkout, never clobbered.** `/home/ubuntu/dev/prediclean` is always fetched.
   Its `main` is fast-forwarded only when it is checked out on `main`, has no uncommitted
   changes to tracked files, and is strictly behind `origin/main`. On a feature branch,
   with local edits, or with local commits on `main`, it is left alone and the log says why.
   Untracked files are kept; git refuses the fast-forward if one would be overwritten.
3. **Only new commits.** The last deployed sha is kept in
   `~/.local/state/prediclean-sync/deployed`. A failed deploy is recorded in `failed` and
   not retried until a new commit lands (no rebuild loop every 2 minutes).
4. **Self-update.** After a successful deploy, the installed script is refreshed from the
   new revision.

The build runs with `MemoryMax=4G` (see the 2026-12-02 OOM incident) and one run at a
time (`flock`).

## Living with the env sync

`docs/env-sync.md` describes a second dev timer that copies the shared AI keys
(`OPENROUTER_*`, `AI_*`) into `~/prediclean-preview/.env` and restarts the preview. The two
jobs do different things and are kept separate, but they share one lock,
`~/.local/state/prediclean-preview.lock`: a code deploy waits for it (up to 10 minutes),
and the env sync skips its tick if a deploy holds it. This stops the env sync from
writing back an `.env` read before `deploy.sh` updated `APP_REVISION`. A code deploy
never replaces `.env` (only `build/`, `scripts/`, `src/lib/` and the package files), so
synced keys survive every redeploy.

## Everyday commands

```sh
journalctl --user -u prediclean-sync -n 50       # what happened
systemctl --user list-timers prediclean-sync.timer
systemctl --user start prediclean-sync.service   # sync now
touch ~/.local/state/prediclean-sync/paused      # pause (e.g. testing a branch on the preview)
rm ~/.local/state/prediclean-sync/paused         # resume
FORCE=1 ~/.local/bin/prediclean-sync-dev         # redeploy current main even if paused/failed
curl -s http://127.0.0.1:3400/api/health         # deployed revision
```

A branch deployed by hand with `scripts/deploy.sh` stays live until the next commit lands
on `main`. Pause the sync while testing a branch on the preview.

## Install (already done on the dev VPS)

```sh
git clone https://github.com/pmguezo/prediclean.git ~/prediclean-sync   # optional, created on first run
install -m 755 scripts/sync-dev.sh ~/.local/bin/prediclean-sync-dev
cp deploy/dev/prediclean-sync.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now prediclean-sync.timer
```

Requires lingering for `ubuntu` (already on) and passwordless `sudo systemctl restart
prediclean-preview` (used by `deploy.sh`).
