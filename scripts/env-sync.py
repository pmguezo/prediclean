#!/usr/bin/env python3
"""Keep the shared AI settings (OPENROUTER_*, AI_*) identical in the dev and prod .env files.

Runs on the dev VPS (systemd user timer). Two-way, per key: a key changed on one side only is
copied to the other; a key changed on both sides since the last sync takes the value from the
file modified most recently. Removing a key on one side removes it on the other. Other lines
of each .env are never touched. The dev preview .env always receives the merged result.
A service is restarted only when its .env actually changed. See docs/env-sync.md.
"""
import json, os, re, shlex, subprocess, sys, time

SHARED = re.compile(r'^(OPENROUTER_[A-Z0-9_]*|AI_[A-Z0-9_]*)=(.*)$')
HOME = os.path.expanduser('~')
DEV = os.environ.get('ENVSYNC_DEV', f'{HOME}/dev/prediclean/.env')
PREVIEW = os.environ.get('ENVSYNC_PREVIEW', f'{HOME}/prediclean-preview/.env')
STATE = os.environ.get('ENVSYNC_STATE', f'{HOME}/.local/state/prediclean-env-sync.json')
PROD_HOST = os.environ.get('ENVSYNC_PROD_HOST', 'fedora@prediclean.com')
PROD_FILE = os.environ.get('ENVSYNC_PROD_FILE', '/home/fedora/prediclean-app/.env')
PROD_SERVICE = os.environ.get('ENVSYNC_PROD_SERVICE', 'prediclean')
PREVIEW_SERVICE = os.environ.get('ENVSYNC_PREVIEW_SERVICE', 'prediclean-preview')
SSH = ['ssh', '-i', f'{HOME}/.ssh/prediclean_envsync', '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', PROD_HOST]
DRY = '--dry-run' in sys.argv


def log(msg):
    print(time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), msg, flush=True)


def shared(text):
    out = {}
    for line in text.splitlines():
        m = SHARED.match(line)
        if m:
            out[m.group(1)] = m.group(2)
    return out


def apply(text, values):
    """Rewrite shared keys in place, drop removed ones, append new ones; keep everything else."""
    lines, seen = [], set()
    for line in text.splitlines():
        m = SHARED.match(line)
        if m:
            k = m.group(1)
            if k in values and k not in seen:
                lines.append(f'{k}={values[k]}')
                seen.add(k)
            continue
        lines.append(line)
    for k in sorted(values):
        if k not in seen:
            lines.append(f'{k}={values[k]}')
    return '\n'.join(lines) + '\n'


def ssh(cmd, data=None):
    return subprocess.run(SSH + [cmd], input=data, capture_output=True, text=True, timeout=60, check=True).stdout


def main():
    dev_text = open(DEV).read()
    dev_mtime = os.path.getmtime(DEV)
    out = ssh(f'stat -c %Y {shlex.quote(PROD_FILE)} && cat {shlex.quote(PROD_FILE)}')
    prod_mtime, prod_text = float(out.split('\n', 1)[0]), out.split('\n', 1)[1]
    try:
        last = json.load(open(STATE))
    except (OSError, ValueError):
        last = None  # first run: dev (the file the owner edits) wins conflicts
    d, p = shared(dev_text), shared(prod_text)
    merged = {}
    for k in sorted(set(d) | set(p) | set(last or {})):
        dv, pv, lv = d.get(k), p.get(k), (last or {}).get(k)
        if dv == pv:
            v = dv
        elif last is not None and dv == lv:
            v, why = pv, 'prod'
        elif last is not None and pv == lv:
            v, why = dv, 'dev'
        else:
            v, why = (pv, 'prod (newer)') if last is not None and prod_mtime > dev_mtime else (dv, 'dev')
        if dv != pv:
            log(f'{k}: taking {why} value')
        if v is not None:
            merged[k] = v
    targets = []
    if shared(dev_text) != merged:
        targets.append('dev')
    if shared(prod_text) != merged:
        targets.append('prod')
    prev_text = open(PREVIEW).read() if os.path.exists(PREVIEW) else None
    if prev_text is not None and shared(prev_text) != merged:
        targets.append('preview')
    if DRY:
        log(f'dry run: would update {targets or "nothing"}; keys {sorted(merged)}')
        return
    if 'dev' in targets:
        tmp = DEV + '.envsync'
        open(tmp, 'w').write(apply(dev_text, merged))
        os.chmod(tmp, os.stat(DEV).st_mode & 0o777)
        os.replace(tmp, DEV)
    if 'preview' in targets:
        tmp = PREVIEW + '.envsync'
        open(tmp, 'w').write(apply(prev_text, merged))
        os.chmod(tmp, 0o600)
        os.replace(tmp, PREVIEW)
        subprocess.run(['sudo', '-n', 'systemctl', 'restart', PREVIEW_SERVICE], check=True)
    if 'prod' in targets:
        f = shlex.quote(PROD_FILE)
        ssh(f'umask 077 && cp -p {f} {f}.bak-envsync && cat > {f}.envsync && mv {f}.envsync {f} && sudo -n systemctl restart {shlex.quote(PROD_SERVICE)}', apply(prod_text, merged))
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + '.tmp'
    with open(tmp, 'w') as fh:
        json.dump(merged, fh)
    os.chmod(tmp, 0o600)
    os.replace(tmp, STATE)
    if targets:
        log(f'updated {", ".join(targets)}; shared keys: {", ".join(sorted(merged))}')


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as e:
        log(f'failed: {e.cmd[-1][:80]!r} exited {e.returncode}: {e.stderr.strip()[:200]}')
        sys.exit(1)
