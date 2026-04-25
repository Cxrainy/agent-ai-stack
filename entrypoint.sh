#!/bin/bash
set -e

export HOME=/home/node
mkdir -p "$HOME" /tmp/data /app/logs
mkdir -p "$HOME/.claude" "$HOME/.codex" "$HOME/.gemini" "$HOME/.openclaw" "$HOME/.n8n" "$HOME/workspace"

if ! command -v sudo >/dev/null 2>&1; then
  cat > /usr/local/bin/sudo <<'SUDO'
#!/bin/sh
if [ "$1" = "-E" ]; then shift; fi
if [ "$1" = "-n" ]; then shift; fi
if [ "$1" = "--" ]; then shift; fi
exec "$@"
SUDO
  chmod +x /usr/local/bin/sudo
fi

for d in "$HOME" /tmp/data /app/logs "$HOME/.openclaw" "$HOME/.n8n" "$HOME/workspace"; do
  chmod -R 777 "$d" 2>/dev/null || true
done

python3 - <<'PY'
import json, os, pathlib

home = pathlib.Path(os.environ.get('HOME', '/home/node'))
proxy = 'http://127.0.0.1:15721'

claude_path = home / '.claude' / 'settings.json'
claude_path.parent.mkdir(parents=True, exist_ok=True)
try:
    claude = json.loads(claude_path.read_text())
except Exception:
    claude = {}
claude.setdefault('model', 'claude-sonnet-4-6')
claude['apiBaseUrl'] = proxy
env = claude.setdefault('env', {})
env.pop('ANTHROPIC_BASE_URL', None)
env.pop('ANTHROPIC_AUTH_TOKEN', None)
claude_path.write_text(json.dumps(claude, indent=2) + '\n')

codex_path = home / '.codex' / 'config.toml'
codex_path.parent.mkdir(parents=True, exist_ok=True)
raw = codex_path.read_text() if codex_path.exists() else ''
if '[api]' not in raw:
    raw = raw.rstrip() + f'\n\n[api]\nbaseUrl = "{proxy}"\n'
else:
    lines, out, in_api, wrote = raw.splitlines(), [], False, False
    for line in lines:
        if line.strip().startswith('['):
            if in_api and not wrote:
                out.append(f'baseUrl = "{proxy}"')
                wrote = True
            in_api = line.strip() == '[api]'
        if in_api and line.strip().startswith('baseUrl'):
            out.append(f'baseUrl = "{proxy}"')
            wrote = True
            continue
        out.append(line)
    if in_api and not wrote:
        out.append(f'baseUrl = "{proxy}"')
    raw = '\n'.join(out) + '\n'
codex_path.write_text(raw)

gemini_env = home / '.gemini' / '.env'
gemini_env.parent.mkdir(parents=True, exist_ok=True)
lines = []
if gemini_env.exists():
    lines = [line for line in gemini_env.read_text().splitlines() if not line.startswith('GEMINI_BASE_URL=')]
lines.append('GEMINI_BASE_URL=' + proxy)
gemini_env.write_text('\n'.join(lines) + '\n')

ccs_path = home / '.cc-switch' / 'proxy.json'
ccs_path.parent.mkdir(parents=True, exist_ok=True)
if not ccs_path.exists():
    ccs_path.write_text(json.dumps({
        'proxy': {'host': '127.0.0.1', 'port': 15721},
        'current': {'claude': 'anthropic', 'codex': 'openai', 'gemini': 'gemini'},
        'providers': {
            'anthropic': {'name': 'Anthropic', 'baseUrl': 'https://api.anthropic.com', 'apiKeyEnv': 'ANTHROPIC_API_KEY'},
            'openai': {'name': 'OpenAI', 'baseUrl': 'https://api.openai.com', 'apiKeyEnv': 'OPENAI_API_KEY'},
            'gemini': {'name': 'Gemini', 'baseUrl': 'https://generativelanguage.googleapis.com', 'apiKeyEnv': 'GOOGLE_API_KEY'},
        },
    }, indent=2) + '\n')

print('[*] CLI live configs wired to CC Switch proxy at', proxy)
PY

if [ ! -f "$HOME/.claude/CLAUDE.md" ]; then
  printf '# Global Claude Instructions\n\nAdd persistent instructions here.\n' > "$HOME/.claude/CLAUDE.md"
fi

mkdir -p /etc/profile.d
cat > /etc/profile.d/ai-stack.sh <<'PROFILE'
export CC_SWITCH_PROXY_URL="${CC_SWITCH_PROXY_URL:-http://127.0.0.1:15721}"
export ANTHROPIC_BASE_URL="${ANTHROPIC_BASE_URL:-$CC_SWITCH_PROXY_URL}"
export ANTHROPIC_API_URL="${ANTHROPIC_API_URL:-$ANTHROPIC_BASE_URL}"
export GEMINI_BASE_URL="${GEMINI_BASE_URL:-$CC_SWITCH_PROXY_URL}"
PROFILE
chmod +x /etc/profile.d/ai-stack.sh
. /etc/profile.d/ai-stack.sh

if [ ! -f "$HOME/.codex/config.json" ]; then
  printf '{\n  "model": "o4-mini",\n  "provider": "openai"\n}\n' > "$HOME/.codex/config.json"
fi

if [ ! -f "$HOME/.gemini/settings.json" ]; then
  printf '{\n  "theme": "Default",\n  "selectedAuthType": "api-key"\n}\n' > "$HOME/.gemini/settings.json"
fi

if [ ! -f "$HOME/.aider.conf.yml" ]; then
  printf '## Aider Configuration\n\n# model: claude-opus-4-5\n# auto-commits: true\n' > "$HOME/.aider.conf.yml"
fi

python3 - <<'PY'
import json, os

p = os.path.expanduser('~/.openclaw/openclaw.json')
try:
    with open(p) as f:
        cfg = json.load(f)
except Exception:
    cfg = {}
gw = cfg.setdefault('gateway', {})
gw.setdefault('port', 18789)
gw.setdefault('bind', 'loopback')
gw.setdefault('auth', {'mode': 'token', 'token': 'localdev'})
cu = gw.setdefault('controlUi', {})
allowed = cu.get('allowedOrigins') if isinstance(cu.get('allowedOrigins'), list) else []
for origin in ['http://localhost:8080', 'http://127.0.0.1:8080', 'http://localhost:18789', 'http://127.0.0.1:18789']:
    if origin not in allowed:
        allowed.append(origin)
cu['allowedOrigins'] = allowed
cfg.setdefault('logging', {}).setdefault('level', 'info')
cfg.setdefault('models', {}).setdefault('mode', 'merge')
os.makedirs(os.path.dirname(p), exist_ok=True)
with open(p, 'w') as f:
    json.dump(cfg, f, indent=2)
print('[*] Patched openclaw.json controlUi.allowedOrigins:', allowed)
PY

echo "[*] Starting OpenClaw gateway..."
openclaw gateway --allow-unconfigured >> /app/logs/openclaw.log 2>&1 &

echo "[*] CC Switch compatible proxy will be started by Dashboard on port 15721..."

if [ ! -f "$HOME/workspace/README.txt" ]; then
  cat > "$HOME/workspace/README.txt" <<'README'
Shared workspace: /home/node/workspace

- Web Terminal opens here by default.
- File Browser shows this directory under home/workspace.
- Files here persist across container restarts.
README
fi
ln -sfn "$HOME/workspace" /workspace 2>/dev/null || true

cat > /usr/local/bin/ai-stack-admin-shell <<'SHELL'
#!/bin/bash
set -e
cd /home/node/workspace
export HOME=/home/node
export USER=root
export LOGNAME=root
export SHELL=/bin/bash
exec /bin/bash --login
SHELL
chmod +x /usr/local/bin/ai-stack-admin-shell

echo "[*] Starting Web Terminal (ttyd) on port 7681..."
(
  cd "$HOME/workspace"
  ttyd -p 7681 -W /usr/local/bin/ai-stack-admin-shell \
    >/app/logs/ttyd.log 2>&1 &
)

echo "[*] Starting Dashboard on port 8080..."
cd /app/dashboard
node server.js
