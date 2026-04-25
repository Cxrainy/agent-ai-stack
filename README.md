# AI Dev Console

AI Dev Console is a local integrated development environment for AI coding tools. It packages a dashboard, terminal access, file management, n8n, OpenClaw, and a CC Switch compatible proxy into one Docker Compose stack.

This repository is only an integration environment. It is not an official distribution, fork, or re-license of CC Switch, n8n, Claude Code, Codex, Gemini CLI, Aider, OpenClaw, File Browser, ttyd, or any other upstream project. Upstream projects keep their own copyright, trademarks, licenses, and usage terms.

## Features

- Dashboard at `http://localhost:8080`
- CC Switch compatible web UI and proxy takeover flow
- Default local proxy endpoint: `127.0.0.1:15721`
- SQLite SSOT for the CC Switch compatibility layer
- Live config takeover for Claude Code, Codex, Gemini CLI, and related CLI config files
- OpenClaw gateway integration
- n8n workflow automation container
- Root/admin web terminal through ttyd
- File Browser for shared project and volume access

## Quick Start

Requirements:

- Docker Desktop or Docker Engine with Compose
- Node.js 20+ only for running local Playwright checks

Setup:

```powershell
Copy-Item .env.example .env
docker compose up -d --build
```

Open:

- Dashboard: http://localhost:8080
- CC Switch proxy UI: http://localhost:8080, then open the CC Switch page
- n8n: http://localhost:5678 or the embedded n8n page
- File Browser: http://localhost:8082
- Terminal: http://localhost:7681 or the embedded Terminal page

Provider keys belong in local runtime configuration only. Do not commit `.env`, CC Switch databases, CLI config directories, or screenshots containing keys.

## Architecture

| Component | Port | Role |
| --- | ---: | --- |
| Dashboard | 8080 | Main web console, reverse proxy, config APIs |
| CC Switch compatible proxy | 15721 | Local provider proxy and CLI takeover endpoint |
| OpenClaw | 18789 | AI gateway |
| ttyd | 7681 | Web terminal |
| File Browser | 8082 | File management UI |
| n8n | 5678 | Workflow automation |

Important files:

- `dashboard/server.js`: dashboard APIs, reverse proxies, CC Switch compatible proxy, config persistence
- `dashboard/index.html`: dashboard UI and Help & Docs page
- `dashboard/ccswitch-dist/`: built CC Switch web assets used by the dashboard bridge
- `dashboard/patch-cli-ccswitch.sh`: CLI live config takeover helper
- `entrypoint.sh`: container startup and service wiring
- `docker-compose.yml`: service definitions, ports, and volumes
- `docs/USAGE.md`: detailed usage guide
- `docs/OPEN_SOURCE_NOTICES.md`: upstream project and license notes

## Open Source Notices

The stack integrates these upstream projects. This repository does not claim ownership over them and does not replace their licenses.

| Project | Repository | License / Terms | Integration note |
| --- | --- | --- | --- |
| CC Switch | https://github.com/farion1231/cc-switch | MIT | Uses built web assets and implements a dashboard bridge/proxy compatibility layer. MIT attribution retained in notices. |
| OpenClaw | https://github.com/openclaw/openclaw | MIT | Installed as a CLI/gateway in the Docker image. |
| n8n | https://github.com/n8n-io/n8n | Sustainable Use License / Enterprise License | Run as an unmodified official container service. Review n8n's license before commercial or customer-facing use. |
| Claude Code | https://docs.claude.com/en/docs/claude-code | See Anthropic package README and terms | Installed from `@anthropic-ai/claude-code`; this project only configures local CLI routing. |
| OpenAI Codex CLI | https://github.com/openai/codex | Apache-2.0 | Installed from `@openai/codex`. |
| Gemini CLI | https://github.com/google-gemini/gemini-cli | Apache-2.0 | Installed from `@google/gemini-cli`. |
| Aider | https://github.com/Aider-AI/aider | Apache-2.0 | Installed from `aider-chat`. |
| claude-code-templates / aitmpl | https://github.com/davila7/claude-code-templates | MIT | Used for MCP/agent/skill template installation. |
| ttyd | https://github.com/tsl0922/ttyd | MIT | Provides browser terminal access. |
| File Browser | https://github.com/filebrowser/filebrowser | Apache-2.0 | Run as an unmodified container service. |
| Playwright | https://github.com/microsoft/playwright | Apache-2.0 | Used for validation tests. |
| Express | https://github.com/expressjs/express | MIT | Dashboard HTTP server. |

More detail is in `docs/OPEN_SOURCE_NOTICES.md`.

## Security

- `.env`, `.mcp.json`, `.claude/`, `.cache/`, `.cc-switch/`, runtime databases, logs, reports, and local screenshots are ignored.
- The committed repo should not contain provider keys, OAuth tokens, vendor proxy URLs, or personal MCP routes.
- The local default `127.0.0.1:15721` is documented because it is part of the intended local proxy architecture.
- The web terminal runs with elevated permissions inside the container. Treat it as an admin shell for the stack.

Suggested scan:

```powershell
rg -n -i "(sk-ant|sk-[A-Za-z0-9_-]{20,}|AIza|ANTHROPIC_AUTH_TOKEN|api[_-]?key|token|secret|password|code\\.newcli\\.com)" -g "!node_modules/**" -g "!dashboard/node_modules/**" -g "!dashboard/ccswitch-dist/**"
```

## Development Checks

```powershell
npm.cmd run check
npm.cmd run test:dashboard
npm.cmd run test:feedback
npm.cmd run test:console
```

## License

This integration code is released under the MIT License. Upstream components remain under their own licenses and terms.
