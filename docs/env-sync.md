# Shared settings between dev and prod

The AI settings must be the same on both servers: every key starting with `OPENROUTER_` or `AI_`
(`OPENROUTER_API_KEY`, `AI_MODELS`, `AI_MONTHLY_CAP_CENTS`, …). Everything else in each `.env`
(auth secret, origin, data paths, encryption key, revision) is server-specific and is never synced.

| Side | File |
| --- | --- |
| dev (the file you edit) | `/home/ubuntu/dev/prediclean/.env` |
| dev preview service | `/home/ubuntu/prediclean-preview/.env` (always receives the merged result) |
| prod | `/home/fedora/prediclean-app/.env` on prediclean.com |

## How it works

`scripts/env-sync.py` runs on the dev VPS every 5 minutes (user timer `prediclean-env-sync.timer`).
For each shared key it compares dev, prod and the last synced value (`~/.local/state/prediclean-env-sync.json`):

- changed on one side only → copied to the other side;
- changed on both sides → the most recently modified file wins;
- removed on one side → removed on the other.

A service (`prediclean-preview` on dev, `prediclean` on prod) is restarted only when its file changed.
Before writing prod it keeps `/home/fedora/prediclean-app/.env.bak-envsync`.

So: edit the key on either server, save, and within about 5 minutes both servers use it.

It shares `~/.local/state/prediclean-preview.lock` with the code auto-deploy
(`docs/dev-sync.md`) and skips a tick while a deploy holds it.

## Access

Dev reaches prod over SSH as `fedora` with the dedicated key `~/.ssh/prediclean_envsync`
(authorized on prod with `restrict`). Prod needs passwordless `sudo systemctl restart prediclean`.

## Install / operate (dev VPS)

```sh
install -m 755 scripts/env-sync.py ~/.local/bin/prediclean-env-sync
cp deploy/dev/prediclean-env-sync.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now prediclean-env-sync.timer
python3 ~/.local/bin/prediclean-env-sync --dry-run    # show what would change
journalctl --user -u prediclean-env-sync -n 20        # last runs
```
