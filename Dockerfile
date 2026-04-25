FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache bash curl git python3 py3-pip make g++ sqlite ca-certificates

ARG CACHE_BUST=2026-04-24

ENV NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_PROGRESS=false \
    NPM_CONFIG_LOGLEVEL=error

RUN npm install -g pnpm@latest serve@latest
RUN echo "[dockerfile] CACHE_BUST=${CACHE_BUST}"

RUN npm install -g @anthropic-ai/claude-code@latest || echo "WARN: claude-code install failed"
RUN npm install -g @openai/codex@latest             || echo "WARN: codex install failed"
RUN npm install -g @google/gemini-cli@latest        || echo "WARN: gemini-cli install failed"

RUN pip install --break-system-packages --no-cache-dir --upgrade aider-chat \
 || pip install --break-system-packages --no-cache-dir aider-chat \
 || echo "WARN: aider install failed"

RUN npm install -g openclaw@latest --legacy-peer-deps \
 || npm install -g openclaw@latest \
 || echo "WARN: openclaw install failed"

RUN npm install -g claude-code-templates@latest || echo "WARN: aitmpl install failed"

RUN curl -fsSL https://github.com/tsl0922/ttyd/releases/latest/download/ttyd.x86_64 \
      -o /usr/local/bin/ttyd \
 && chmod +x /usr/local/bin/ttyd \
 || (curl -fsSL https://github.com/tsl0922/ttyd/releases/download/1.7.7/ttyd.x86_64 \
      -o /usr/local/bin/ttyd && chmod +x /usr/local/bin/ttyd)

RUN echo "=== installed tool versions ===" \
 && (claude --version 2>/dev/null || echo "claude: not installed") \
 && (codex --version 2>/dev/null || echo "codex: not installed") \
 && (gemini --version 2>/dev/null || echo "gemini: not installed") \
 && (aider --version 2>/dev/null || echo "aider: not installed") \
 && (openclaw --version 2>/dev/null || echo "openclaw: not installed") \
 && (ttyd --version 2>&1 | head -1 || echo "ttyd: not installed") \
 && (node --version) \
 && echo "================================"

COPY dashboard/ /app/dashboard/
RUN cd /app/dashboard && npm install

RUN mkdir -p /tmp/data /app/logs

EXPOSE 8080 3001 15721 7681 18789

COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

ENTRYPOINT ["/app/entrypoint.sh"]
