# AI Dev Console Usage

AI Dev Console is a local integration environment. It combines several AI development tools behind one dashboard; it is not a modified official release of those upstream tools.

## Start

```powershell
Copy-Item .env.example .env
docker compose up -d --build
```

Open `http://localhost:8080`.

## Dashboard

Use the Dashboard tab to check container health, resource usage, and entry points for services. Service cards open the embedded pages through the dashboard proxy.

## CC Switch

The CC Switch page maps the desktop application's provider-management idea into the web dashboard. The compatibility layer keeps provider state in SQLite and exposes a local proxy at `127.0.0.1:15721`.

Typical flow:

1. Open the CC Switch page.
2. Add or edit a provider.
3. Use settings or provider switching to choose the active provider.
4. Run CLI tools from the terminal. Their live config is wired to the local proxy.

The stack writes CLI live config files through the application flow. Do not manually edit committed repository files with provider keys.

## OpenClaw

OpenClaw runs as a local gateway on port `18789`. The dashboard can open the gateway UI, show status, and restart the service.

The default local token is `localdev`. Change `OPENCLAW_GATEWAY_TOKEN` in `.env` for a shared environment.

## Terminal

The Terminal page opens ttyd sessions inside the `ai-stack` container. These sessions are intended to behave like admin/root shells for the stack, so commands that need package or config permissions should be run there.

Installed tools include:

- `claude`
- `codex`
- `gemini`
- `aider`
- `openclaw`

## File Browser

File Browser exposes the main writable volumes:

- `/srv/project`: repository mounted into the container
- `/srv/home`: CLI home and generated config
- `/srv/data`: shared runtime data
- `/srv/logs`: service logs
- `/srv/openclaw`: OpenClaw data
- `/srv/n8n`: n8n data

Do not commit exported config files that include provider keys.

## n8n

n8n runs as a separate container and is embedded through the dashboard reverse proxy. The stack does not modify n8n source code; it only configures and proxies the service for local development.

Use n8n for local workflow automation and testing. Review n8n's license and commercial terms before exposing it to users or using it in a hosted product.

## Browser

The Browser page is a lightweight embedded browser surface for opening local services or external URLs. Some third-party sites block iframe embedding; use an external browser tab in that case.

## Settings

Settings are grouped by tool:

- General: container and environment status
- Claude Code: model, permissions, hooks, and raw config
- Codex: model, approvals, sandbox, history, shell environment, raw config
- Gemini: auth, model, tools, telemetry, raw config
- Aider: model and editing options
- OpenClaw: gateway and routing configuration
- CC Switch: proxy, providers, routing, and status
- n8n: generated environment snippets
- MCP / Agent / Skill: aitmpl template installation
- Service Control: service status, restarts, logs

## Security Checklist

Before publishing or sharing:

1. Keep `.env` local.
2. Do not commit `.cc-switch`, `.claude`, `.codex`, `.gemini`, runtime databases, logs, or screenshots with keys.
3. Search for provider key patterns and personal proxy URLs.
4. Keep real provider URLs in runtime provider configuration, not documentation examples.
5. Rotate any key that was pasted into screenshots, logs, terminal output, or issue reports.

## Upstream Projects

See `docs/OPEN_SOURCE_NOTICES.md` for repository links, licenses, and attribution notes.
