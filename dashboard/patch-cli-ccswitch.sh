#!/bin/sh
set -e

for HOME_DIR in /home/node /root; do
  if [ -d "$HOME_DIR" ]; then
    break
  fi
done

python3 - "$HOME_DIR" <<'PY'
import json, os, pathlib, sys

home = pathlib.Path(sys.argv[1])
proxy = 'http://127.0.0.1:15721'

claude_path = home / '.claude' / 'settings.json'
claude_path.parent.mkdir(parents=True, exist_ok=True)
try:
    cfg = json.loads(claude_path.read_text())
except Exception:
    cfg = {}
cfg.setdefault('model', 'claude-sonnet-4-6')
cfg['apiBaseUrl'] = proxy
env = cfg.setdefault('env', {})
env.pop('ANTHROPIC_BASE_URL', None)
env.pop('ANTHROPIC_AUTH_TOKEN', None)
claude_path.write_text(json.dumps(cfg, indent=2) + '\n')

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

mkdir -p /etc/profile.d
cat > /etc/profile.d/ai-stack.sh <<'PROFILE'
export CC_SWITCH_PROXY_URL="${CC_SWITCH_PROXY_URL:-http://127.0.0.1:15721}"
export ANTHROPIC_BASE_URL="${ANTHROPIC_BASE_URL:-$CC_SWITCH_PROXY_URL}"
export ANTHROPIC_API_URL="${ANTHROPIC_API_URL:-$ANTHROPIC_BASE_URL}"
export GEMINI_BASE_URL="${GEMINI_BASE_URL:-$CC_SWITCH_PROXY_URL}"
PROFILE
chmod +x /etc/profile.d/ai-stack.sh
