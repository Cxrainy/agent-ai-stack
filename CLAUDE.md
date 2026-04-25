# AI Dev Console

## Current Architecture

| Service | Port | Purpose |
| --- | ---: | --- |
| Dashboard | 8080 | Main web console and reverse proxy |
| OpenClaw | 18789 | AI gateway |
| CC Switch compatible proxy | 15721 | Local CLI proxy takeover endpoint |
| Terminal | 7681 | Web terminal |
| FileBrowser | 8082 | Shared files |
| n8n | 5678 | Workflow automation |

CC Switch itself is a Tauri desktop app. This stack does not embed that desktop architecture directly. Instead, `dashboard/server.js` hosts a compatible local proxy on `127.0.0.1:15721` and the entrypoint patches live CLI config files in the same takeover style:

- Claude: `~/.claude/settings.json` with `apiBaseUrl`
- Codex: `~/.codex/config.toml` with `[api].baseUrl`
- Gemini: `~/.gemini/.env` with `GEMINI_BASE_URL`
- Proxy config: `~/.cc-switch/proxy.json`

## Important Files

- `dashboard/server.js`: Dashboard APIs, reverse proxies, and the CC Switch compatible proxy.
- `dashboard/index.html`: Dashboard UI.
- `dashboard/patch-cli-ccswitch.sh`: FAST MODE patch script for CLI live configs.
- `entrypoint.sh`: Container startup and initial CLI proxy wiring.
- `docker-compose.yml`: Port mappings and persistent volumes.
- `tests/`: Playwright regression coverage.

## Validation

Useful checks:

```bash
npm.cmd run check
npm.cmd run test:dashboard
npm.cmd run test:feedback
npm.cmd run test:console
```

Useful runtime probes:

```bash
docker compose ps
docker compose logs --tail=80 ai-stack
docker exec ai-stack sh -lc "grep -R \"15721\" ~/.claude ~/.codex ~/.gemini ~/.cc-switch 2>/dev/null"
```

## Notes

- n8n must stay behind `/proxy/n8n/`; dashboard CSS must not force `#n8n-app` to `display:flex`, because n8n relies on its native grid layout.
- The dashboard may retain some historical DOM ids for compatibility, but user-facing labels and backend routes use CC Switch / `ccswitch`.
