# Deploying Prediclean on Fedora (production)

These notes cover a Fedora server: user `fedora`, a git checkout in `/home/fedora/prediclean`, Caddy for HTTPS. The files to copy are in `deploy/fedora/`. The preview VPS (Ubuntu) keeps using `deploy/prediclean-preview.service` and the script defaults.

## Layout

| Path | What |
| --- | --- |
| `/home/fedora/prediclean` | git checkout (source); `scripts/deploy.sh` builds here |
| `/home/fedora/prediclean-app` | what runs: `build/`, `scripts/`, `src/lib/`, production `node_modules`, `.env` (mode 600) |
| `/home/fedora/prediclean-data` | SQLite database, secrets, public-data sources, pre-migration copies (`backups/`) |
| `/home/fedora/backups/prediclean` | daily, pre-deploy and manual backups (`*.db.gz`, 30 kept) |

The app listens on 127.0.0.1:3400 only. Caddy is the only thing exposed.

## 1. Packages

```sh
sudo dnf install -y git rsync gzip caddy nodejs24 nodejs24-npm
# make Node 24 the `node` and `npm` commands (check what --allowerasing would remove before confirming)
sudo dnf install nodejs24-bin nodejs24-npm-bin --allowerasing
node -v   # must be 24.x: scripts rely on TypeScript type stripping
```

- **Node version.** The `-bin` packages decide which version owns `/usr/bin/node`. If Fedora already defaults to Node 24, the second command does nothing.
- **better-sqlite3.** The package ships its native binaries (`prebuilds/linux-x64.node`, `linux-arm64.node`), and install scripts are disabled (`allowScripts`), so no compiler is needed. Check with `node -e "require('better-sqlite3')"` in the app folder.

## 2. Firewall and SELinux

```sh
sudo firewall-cmd --permanent --add-service=http --add-service=https
sudo firewall-cmd --reload
```

Caddy has to connect to 127.0.0.1:3400. On SELinux-enforcing Fedora, a web server in the `httpd_t` domain cannot open outbound connections by default.
1. Check Caddy's domain with `ps -eZ | grep caddy`.
2. If Caddy shows up as `httpd_t` and the site answers 502, run:

```sh
sudo setsebool -P httpd_can_network_connect on
# narrower alternative: allow only the app port
# sudo semanage port -a -t http_port_t -p tcp 3400
```

If a check fails, look at `sudo ausearch -m avc -ts recent`. The app itself runs from `/home/fedora` under systemd and needs no SELinux change. Units must start an interpreter from `/usr/bin` (`/usr/bin/node`, `/usr/bin/bash <script>`), never a script in `/home/fedora` directly: SELinux denies `init_t` executing `user_home_t` files, and the unit fails with `status=203/EXEC ... Permission denied`.

## 3. First install

```sh
git clone https://github.com/pmguezo/prediclean.git /home/fedora/prediclean
mkdir -p /home/fedora/prediclean-app /home/fedora/prediclean-data /home/fedora/backups/prediclean
chmod 700 /home/fedora/prediclean-data /home/fedora/backups/prediclean
cp /home/fedora/prediclean/deploy/fedora/env.example /home/fedora/prediclean-app/.env
chmod 600 /home/fedora/prediclean-app/.env
# fill in ORIGIN, BETTER_AUTH_SECRET (openssl rand -hex 32), APP_ENCRYPTION_KEY, TESTER_EMAIL, TESTER_NAME
```

Install the service, timers and Caddy site:

```sh
sudo cp /home/fedora/prediclean/deploy/fedora/prediclean*.service /home/fedora/prediclean/deploy/fedora/prediclean*.timer /etc/systemd/system/
sudo cp /home/fedora/prediclean/deploy/fedora/Caddyfile /etc/caddy/Caddyfile   # or add the block to the existing one
sudo systemctl daemon-reload
sudo systemctl enable prediclean prediclean-backup.timer prediclean-refresh.timer
sudo systemctl enable --now caddy
```

Then deploy the first build (step 4). On first start the app creates the database and runs every migration.

Create the tester account. It is printed nowhere; the password goes to `prediclean-data/secrets/tester-credentials.txt`:

```sh
cd /home/fedora/prediclean-app && node --env-file=.env scripts/tester.ts provision
```

Import the public data for the region (Loire-Atlantique, takes a few minutes):

```sh
cd /home/fedora/prediclean-app && node --env-file=.env scripts/import-public.ts all --dep 44
```

## 4. Every deployment

`scripts/deploy.sh` does the whole deployment:
1. builds the checked-out revision;
2. takes a `pre-deploy` backup;
3. syncs `build/`, `scripts/` and `src/lib/` to the app folder;
4. runs `npm ci --omit=dev`;
5. records the revision in `.env`;
6. restarts the service;
7. calls `/api/health`.

```sh
cd /home/fedora/prediclean && git pull
npm ci && npx svelte-check && npx vitest run
APP_DIR=/home/fedora/prediclean-app DATA_DIR=/home/fedora/prediclean-data \
BACKUP_DIR=/home/fedora/backups/prediclean SERVICE=prediclean PORT=3400 \
scripts/deploy.sh
```

It ends with `{"ok":true,"revision":"<commit>"}`. Migrations run automatically at start. Each one first takes a `VACUUM INTO` copy in `prediclean-data/backups/pre-migration-*`.

Put the five variables in `~/.config/prediclean.env` and `source` it before deploying, so a deployment is two commands. The `fedora` user needs sudo for `systemctl restart prediclean` only.

**Before a release with a new migration** (see `docs/migration-v*.md`):
1. Take a manual backup with `scripts/backup.sh pre-vX`.
2. Restore it elsewhere with `scripts/restore.sh <file> /tmp/restore-check` (it prints the integrity check and row counts).
3. Run the new build against that copy before deploying.

## 5. Backups and restore

- **Daily backup.** `prediclean-backup.timer` runs at 03:17. Check it with `systemctl list-timers prediclean*` and `journalctl -u prediclean-backup`.
- **Weekly public-data refresh.** `prediclean-refresh.timer` runs Monday 04:30 and is capped at 4 GB of memory.
- **Restore** always goes to a separate path first:

```sh
APP_DIR=/home/fedora/prediclean-app scripts/restore.sh /home/fedora/backups/prediclean/prediclean-daily-….db.gz /home/fedora/restore-check
```

To actually roll back:
1. `sudo systemctl stop prediclean`.
2. Move the live `prediclean.db*` files aside.
3. Copy the restored `prediclean.db` in, owned by `fedora` and mode 600.
4. `sudo systemctl start prediclean`.

Copy backups off the server too (another host or object storage): the timer keeps them on the same disk.

## 6. Checks after a deployment

From any machine with the repository and Playwright:

```sh
node tests/e2e/v3-landing.mjs https://prediclean.example.fr            # anonymous, 35 checks
node tests/e2e/v2-smoke.mjs https://prediclean.example.fr <credentials-file>   # example workspace only
node tests/e2e/v2-team-pages.mjs https://prediclean.example.fr <credentials-file>
```

Never run `v3-profiles.mjs`, `v3-net.mjs`, `v3-onboarding.mjs` or `v2-roles.mjs` against production. They change the tester's own workspace or create accounts, so they are for a rehearsal copy only.

## 7. What the app needs from the network

| Service | When | Needed? |
| --- | --- | --- |
| data.geopf.fr (IGN tiles, geocoding, routing) | on demand | No. Routes fall back to labelled estimates. `PROVIDERS_OFFLINE=1` simulates an outage. |
| recherche-entreprises.api.gouv.fr, Overpass mirrors | on demand (company and contact lookup) | No. |
| data.gouv.fr | weekly public-data refresh | No. The last import stays. |
| openrouter.ai | only if an AI key is entered | No. |

No other outbound traffic. Nothing is paid.

## 8. Things that differ from the preview VPS

- systemd timers replace the preview's crontab (`crontab -l` on the preview shows the same two jobs).
- The service adds `MemoryMax=3G` and `ProtectHome=read-only`, with the data and backup folders writable. The preview once ran out of memory during a benchmark.
- Choose a real domain name, then set it in `ORIGIN` and in the Caddyfile. The two must match exactly, or sign-in fails.
- Remove the `X-Robots-Tag` header only if the site should be indexed. Leave it while access is invitation-only.
