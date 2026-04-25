# Open Source Notices

This project is an integration environment. It does not claim ownership of upstream projects, does not remove upstream notices, and does not change upstream licenses.

## Integrated Projects

| Project | Repository | License / Terms | How it is used |
| --- | --- | --- | --- |
| CC Switch | https://github.com/farion1231/cc-switch | MIT | Built web assets are served by the dashboard. The stack adds a web bridge, SQLite SSOT, and compatible local proxy behavior for this environment. |
| OpenClaw | https://github.com/openclaw/openclaw | MIT | Installed in the Docker image and launched as a gateway service. |
| n8n | https://github.com/n8n-io/n8n | Sustainable Use License / Enterprise License | Run as an unmodified `n8nio/n8n` container. The dashboard only embeds/proxies it for local development. |
| Claude Code | https://docs.claude.com/en/docs/claude-code | See Anthropic package README and service terms | Installed from npm and configured to use the local proxy. |
| OpenAI Codex CLI | https://github.com/openai/codex | Apache-2.0 | Installed from npm and configured for local use. |
| Gemini CLI | https://github.com/google-gemini/gemini-cli | Apache-2.0 | Installed from npm and configured for local use. |
| Aider | https://github.com/Aider-AI/aider | Apache-2.0 | Installed from PyPI as `aider-chat`. |
| claude-code-templates / aitmpl | https://github.com/davila7/claude-code-templates | MIT | Used to browse/install MCP servers, agents, and skills. |
| ttyd | https://github.com/tsl0922/ttyd | MIT | Downloaded from upstream releases for browser terminal access. |
| File Browser | https://github.com/filebrowser/filebrowser | Apache-2.0 | Run as an unmodified container image. |
| Playwright | https://github.com/microsoft/playwright | Apache-2.0 | Used for browser automation and regression tests. |
| Express | https://github.com/expressjs/express | MIT | Used by the dashboard server. |
| Node Docker image | https://github.com/nodejs/docker-node | MIT and upstream Node.js licenses | Base image for the custom stack container. |

## Modification Notes

- CC Switch: the stack does not run the Tauri desktop application directly. It serves CC Switch web assets and provides dashboard-side bridge routes, provider persistence, and proxy compatibility. These integration files are part of this repository's MIT-licensed code; CC Switch upstream code remains under its own MIT license.
- n8n: the stack does not modify n8n source. It runs the official container and uses reverse proxy handling so the UI can appear inside the dashboard.
- CLI tools: Claude Code, Codex, Gemini CLI, Aider, OpenClaw, and aitmpl are installed as upstream packages or command-line tools. The stack only writes local runtime configuration to route them through the local proxy.
- File Browser and ttyd: used as external services without source modifications.

## Redistribution

When redistributing this repository:

- Keep this notice file and the project `LICENSE`.
- Keep upstream license notices for bundled third-party assets, especially the `dashboard/ccswitch-dist/` assets.
- Do not imply that this repository is endorsed by upstream projects.
- Review n8n's license before commercial distribution, managed service use, or customer-facing deployment.
