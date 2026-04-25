import express from 'express';
import { createServer } from 'http';
import { request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { connect as netConnect } from 'net';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { execSync, execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 8080;
const CC_SWITCH_PROXY_PORT = parseInt(process.env.CC_SWITCH_PROXY_PORT || '15721', 10);
const CCSWITCH_UI_DIR = path.join(__dirname, 'ccswitch-dist');
app.use(express.json({ limit: '10mb' }));

const ENV_HOME_DIR = process.env.HOME || '/root';
const HOME_DIR = existsSync(path.join(ENV_HOME_DIR, '.cc-switch')) || !existsSync('/home/node') ? ENV_HOME_DIR : '/home/node';
const CONTAINER_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const CCSWITCH_CONFIG = path.join(HOME_DIR, '.cc-switch', 'proxy.json');
const CCSWITCH_PROXY_URL = `http://127.0.0.1:${CC_SWITCH_PROXY_PORT}`;
const CC_SWITCH_DIR = path.join(HOME_DIR, '.cc-switch');
const CC_SWITCH_DB = path.join(CC_SWITCH_DIR, 'cc-switch.db');
const proxyMetrics = {
  total_requests: 0,
  success_requests: 0,
  failed_requests: 0,
  active_connections: 0,
  last_request_at: null,
  last_error: null,
};

function ccSwitchDefaultConfig() {
  return {
    proxy: { host: '127.0.0.1', port: CC_SWITCH_PROXY_PORT },
    current: { claude: 'anthropic', codex: 'openai', gemini: 'gemini' },
    providers: {
      anthropic: {
        name: 'Anthropic',
        baseUrl: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
        apiKeyEnv: 'ANTHROPIC_API_KEY',
      },
      openai: {
        name: 'OpenAI',
        baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com',
        apiKeyEnv: 'OPENAI_API_KEY',
      },
      gemini: {
        name: 'Gemini',
        baseUrl: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com',
        apiKeyEnv: 'GOOGLE_API_KEY',
      },
    },
  };
}

function defaultCcSwitchProviders() {
  const now = Date.now();
  return {
    claude: {
      providers: {
        anthropic: {
          id: 'anthropic',
          name: 'Anthropic',
          category: 'official',
          icon: 'anthropic',
          sortIndex: 0,
          createdAt: now,
          settingsConfig: {
            env: {
              ANTHROPIC_BASE_URL: process.env.ANTHROPIC_UPSTREAM_BASE_URL || 'https://api.anthropic.com',
              ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
            },
          },
        },
      },
      current: 'anthropic',
    },
    codex: {
      providers: {
        openai: {
          id: 'openai',
          name: 'OpenAI',
          category: 'official',
          icon: 'openai',
          sortIndex: 0,
          createdAt: now,
          settingsConfig: {
            auth: { OPENAI_API_KEY: process.env.OPENAI_API_KEY || '' },
            config: [
              'model_provider = "openai"',
              '',
              '[model_providers.openai]',
              'name = "OpenAI"',
              'base_url = "' + (process.env.OPENAI_UPSTREAM_BASE_URL || 'https://api.openai.com/v1') + '"',
              'wire_api = "chat"',
            ].join('\n'),
          },
        },
      },
      current: 'openai',
    },
    gemini: {
      providers: {
        gemini: {
          id: 'gemini',
          name: 'Gemini',
          category: 'official',
          icon: 'gemini',
          sortIndex: 0,
          createdAt: now,
          settingsConfig: {
            env: {
              GOOGLE_GEMINI_BASE_URL: process.env.GEMINI_UPSTREAM_BASE_URL || 'https://generativelanguage.googleapis.com',
              GEMINI_API_KEY: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
            },
          },
        },
      },
      current: 'gemini',
    },
    opencode: { providers: {}, current: '' },
    openclaw: { providers: {}, current: '' },
    hermes: { providers: {}, current: '' },
  };
}

function sqlJson(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');
}

function sqliteExec(sql) {
  mkdirSync(CC_SWITCH_DIR, { recursive: true });
  execFileSync('sqlite3', [CC_SWITCH_DB, sql], { timeout: 5000, env: { ...process.env, PATH: CONTAINER_PATH } });
}

function sqliteQuery(sql) {
  mkdirSync(CC_SWITCH_DIR, { recursive: true });
  try {
    const out = execFileSync('sqlite3', ['-json', CC_SWITCH_DB, sql], { timeout: 5000, encoding: 'utf8', env: { ...process.env, PATH: CONTAINER_PATH } });
    return out.trim() ? JSON.parse(out) : [];
  } catch {
    return [];
  }
}

function ensureCcSwitchDb() {
  sqliteExec([
    'CREATE TABLE IF NOT EXISTS app_state (app TEXT PRIMARY KEY, current TEXT NOT NULL DEFAULT \'\');',
    'CREATE TABLE IF NOT EXISTS providers (app TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(app,id));',
    'CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
  ].join(' '));
  const cleanedTests = sqliteQuery("SELECT value FROM kv WHERE key='cleaned_test_seed_1' LIMIT 1;")[0]?.value;
  if (!cleanedTests) {
    sqliteExec([
      "DELETE FROM providers WHERE id GLOB 'test-[0-9]*';",
      "UPDATE app_state SET current='anthropic' WHERE app='claude' AND current GLOB 'test-[0-9]*';",
      "UPDATE app_state SET current='openai' WHERE app='codex' AND current GLOB 'test-[0-9]*';",
      "UPDATE app_state SET current='gemini' WHERE app='gemini' AND current GLOB 'test-[0-9]*';",
      "INSERT OR REPLACE INTO kv(key,value) VALUES('cleaned_test_seed_1','1');",
    ].join(' '));
  }
  const defaults = defaultCcSwitchProviders();
  for (const [appKey, appData] of Object.entries(defaults)) {
    const count = sqliteQuery(`SELECT COUNT(*) AS n FROM providers WHERE app='${appKey.replace(/'/g, "''")}';`)[0]?.n || 0;
    if (!count) Object.values(appData.providers || {}).forEach(provider => upsertProviderDb(appKey, provider));
    const current = sqliteQuery(`SELECT current FROM app_state WHERE app='${appKey.replace(/'/g, "''")}' LIMIT 1;`)[0]?.current;
    if (!current && appData.current) setCurrentProviderDb(appKey, appData.current);
  }
  const seeded = sqliteQuery("SELECT value FROM kv WHERE key='seeded' LIMIT 1;")[0]?.value;
  if (seeded) return;

  const legacyPath = path.join(CC_SWITCH_DIR, 'providers-v2.json');
  const legacy = readJsonFile(legacyPath, null);
  const source = {};
  APPS.forEach(appKey => {
    const legacyApp = legacy && typeof legacy === 'object' ? legacy[appKey] || {} : {};
    source[appKey] = {
      providers: { ...(defaults[appKey]?.providers || {}), ...(legacyApp.providers || {}) },
      current: legacyApp.current || defaults[appKey]?.current || '',
    };
  });
  for (const [appKey, appData] of Object.entries(source)) {
    const providers = Object.fromEntries(Object.entries(appData?.providers || {}).filter(([id]) => !/^test-\d+$/.test(id)));
    setCurrentProviderDb(appKey, /^test-\d+$/.test(appData?.current || '') ? defaults[appKey]?.current || '' : appData?.current || defaults[appKey]?.current || '');
    for (const [id, provider] of Object.entries(providers)) {
      upsertProviderDb(appKey, { ...provider, id: provider.id || id });
    }
  }
  sqliteExec("INSERT OR REPLACE INTO kv(key,value) VALUES('seeded','1');");
}

function cleanupTestProvidersForDashboardStatus() {
  ensureCcSwitchDb();
  sqliteExec([
    "DELETE FROM providers WHERE id GLOB 'test-[0-9]*';",
    "UPDATE app_state SET current='anthropic' WHERE app='claude' AND current GLOB 'test-[0-9]*';",
    "UPDATE app_state SET current='openai' WHERE app='codex' AND current GLOB 'test-[0-9]*';",
    "UPDATE app_state SET current='gemini' WHERE app='gemini' AND current GLOB 'test-[0-9]*';",
  ].join(' '));
}

function getProvidersDb(appKey) {
  ensureCcSwitchDb();
  const rows = sqliteQuery(`SELECT id,json FROM providers WHERE app='${appKey.replace(/'/g, "''")}' ORDER BY json_extract(json,'$.sortIndex'), id;`);
  const providers = {};
  rows.forEach(row => {
    try { providers[row.id] = JSON.parse(row.json); } catch {}
  });
  return providers;
}

function getCurrentProviderDb(appKey) {
  ensureCcSwitchDb();
  const row = sqliteQuery(`SELECT current FROM app_state WHERE app='${appKey.replace(/'/g, "''")}' LIMIT 1;`)[0];
  return row?.current || '';
}

function setCurrentProviderDb(appKey, id) {
  sqliteExec(`INSERT OR REPLACE INTO app_state(app,current) VALUES('${appKey.replace(/'/g, "''")}','${String(id || '').replace(/'/g, "''")}');`);
}

function upsertProviderDb(appKey, provider) {
  const id = provider.id;
  if (!id) return;
  sqliteExec(`INSERT OR REPLACE INTO providers(app,id,json) VALUES('${appKey.replace(/'/g, "''")}','${String(id).replace(/'/g, "''")}','${JSON.stringify(provider).replace(/'/g, "''")}');`);
}

function deleteProviderDb(appKey, id) {
  sqliteExec(`DELETE FROM providers WHERE app='${appKey.replace(/'/g, "''")}' AND id='${String(id).replace(/'/g, "''")}';`);
}

function updateProviderDb(appKey, id, updater) {
  const providers = getProvidersDb(appKey);
  const current = providers[id];
  if (!current) return null;
  const next = updater({ ...current });
  if (!next) return null;
  upsertProviderDb(appKey, { ...next, id: next.id || id });
  syncCcSwitchProxyConfig();
  return next;
}

function extractProviderTarget(appKey, provider) {
  const cfg = provider?.settingsConfig || {};
  if (appKey === 'claude') {
    return {
      baseUrl: cfg.env?.ANTHROPIC_BASE_URL || provider.baseUrl || 'https://api.anthropic.com',
      apiKey: cfg.env?.ANTHROPIC_AUTH_TOKEN || cfg.env?.ANTHROPIC_API_KEY || provider.apiKey || '',
      apiKeyEnv: 'ANTHROPIC_API_KEY',
    };
  }
  if (appKey === 'codex') {
    const toml = typeof cfg.config === 'string' ? cfg.config : '';
    const baseMatch = toml.match(/base_url\s*=\s*["']([^"']+)["']/);
    return {
      baseUrl: baseMatch?.[1] || provider.baseUrl || 'https://api.openai.com/v1',
      apiKey: cfg.auth?.OPENAI_API_KEY || provider.apiKey || '',
      apiKeyEnv: 'OPENAI_API_KEY',
    };
  }
  if (appKey === 'gemini') {
    return {
      baseUrl: cfg.env?.GOOGLE_GEMINI_BASE_URL || provider.baseUrl || 'https://generativelanguage.googleapis.com',
      apiKey: cfg.env?.GEMINI_API_KEY || cfg.env?.GOOGLE_API_KEY || provider.apiKey || '',
      apiKeyEnv: 'GOOGLE_API_KEY',
    };
  }
  return { baseUrl: provider?.baseUrl || '', apiKey: provider?.apiKey || '', apiKeyEnv: '' };
}

function syncCcSwitchProxyConfig() {
  const defaults = ccSwitchDefaultConfig();
  const current = { ...defaults.current };
  const providers = { ...defaults.providers };
  ['claude', 'codex', 'gemini'].forEach(appKey => {
    const id = getCurrentProviderDb(appKey);
    const appProviders = getProvidersDb(appKey);
    if (id) current[appKey] = id;
    Object.values(appProviders).forEach(provider => {
      const target = extractProviderTarget(appKey, provider);
      providers[provider.id] = {
        name: provider.name || provider.id,
        baseUrl: target.baseUrl,
        apiKey: target.apiKey,
        apiKeyEnv: target.apiKeyEnv,
      };
    });
  });
  writeJsonFile(CCSWITCH_CONFIG, { proxy: defaults.proxy, current, providers });
}

function writeCliLiveConfigs() {
  const proxy = CCSWITCH_PROXY_URL;
  const claudePath = path.join(HOME_DIR, '.claude', 'settings.json');
  const claude = readJsonFile(claudePath, {});
  const claudeProvider = getProvidersDb('claude')[getCurrentProviderDb('claude')];
  const claudeTarget = extractProviderTarget('claude', claudeProvider);
  claude.apiBaseUrl = proxy;
  claude.model = claude.model || 'claude-sonnet-4-6';
  claude.env = claude.env || {};
  claude.env.ANTHROPIC_BASE_URL = proxy;
  if (claudeTarget.apiKey) {
    claude.env.ANTHROPIC_API_KEY = claudeTarget.apiKey;
  }
  delete claude.env.ANTHROPIC_AUTH_TOKEN;
  writeJsonFile(claudePath, claude);

  const codexToml = path.join(HOME_DIR, '.codex', 'config.toml');
  mkdirSync(path.dirname(codexToml), { recursive: true });
  let raw = existsSync(codexToml) ? readFileSync(codexToml, 'utf8') : '';
  if (!/\[api\]/.test(raw)) {
    raw = raw.trimEnd() + `\n\n[api]\nbaseUrl = "${proxy}"\n`;
  } else {
    const lines = raw.split(/\r?\n/);
    const out = [];
    let inApi = false, wrote = false;
    lines.forEach(line => {
      if (/^\s*\[/.test(line)) {
        if (inApi && !wrote) { out.push(`baseUrl = "${proxy}"`); wrote = true; }
        inApi = line.trim() === '[api]';
      }
      if (inApi && /^\s*baseUrl\s*=/.test(line)) {
        out.push(`baseUrl = "${proxy}"`);
        wrote = true;
      } else {
        out.push(line);
      }
    });
    if (inApi && !wrote) out.push(`baseUrl = "${proxy}"`);
    raw = out.join('\n').trimEnd() + '\n';
  }
  writeFileSync(codexToml, raw, 'utf8');

  const geminiEnv = path.join(HOME_DIR, '.gemini', '.env');
  mkdirSync(path.dirname(geminiEnv), { recursive: true });
  const envLines = existsSync(geminiEnv)
    ? readFileSync(geminiEnv, 'utf8').split(/\r?\n/).filter(line => line && !line.startsWith('GEMINI_BASE_URL='))
    : [];
  envLines.push('GEMINI_BASE_URL=' + proxy);
  writeFileSync(geminiEnv, envLines.join('\n') + '\n', 'utf8');
}

function defaultCcSwitchSettings() {
  return {
    showInTray: false,
    minimizeToTrayOnClose: false,
    useAppWindowControls: false,
    enableClaudePluginIntegration: false,
    skipClaudeOnboarding: true,
    launchOnStartup: false,
    silentStartup: false,
    enableLocalProxy: true,
    proxyConfirmed: true,
    usageConfirmed: true,
    streamCheckConfirmed: true,
    enableFailoverToggle: false,
    failoverConfirmed: true,
    firstRunNoticeConfirmed: true,
    autoSyncConfirmed: true,
    commonConfigConfirmed: true,
    language: 'zh',
    visibleApps: { claude: true, codex: true, gemini: true, opencode: true, openclaw: true, hermes: true },
  };
}

function readCcSwitchSettings() {
  const cfg = readJsonFile(CC_CFG_PATH, {});
  return { ...defaultCcSwitchSettings(), ...(cfg.settings || cfg || {}) };
}

function writeCcSwitchSettings(settings) {
  const current = readJsonFile(CC_CFG_PATH, {});
  writeJsonFile(CC_CFG_PATH, { ...current, settings: { ...defaultCcSwitchSettings(), ...(settings || {}) } });
}

function defaultCcSwitchProxyState() {
  return {
    proxyEnabled: true,
    listenAddress: '127.0.0.1',
    listenPort: CC_SWITCH_PROXY_PORT,
    enableLogging: true,
    takeover: { claude: true, codex: true, gemini: true, opencode: false, openclaw: false, hermes: false },
    appConfig: {
      claude: { enabled: true },
      codex: { enabled: true },
      gemini: { enabled: true },
      opencode: { enabled: false },
      openclaw: { enabled: false },
      hermes: { enabled: false },
    },
  };
}

function readCcSwitchProxyState() {
  const cfg = readJsonFile(CC_CFG_PATH, {});
  const defaults = defaultCcSwitchProxyState();
  const saved = cfg.proxyState || {};
  return {
    ...defaults,
    ...saved,
    takeover: { ...defaults.takeover, ...(saved.takeover || {}) },
    appConfig: { ...defaults.appConfig, ...(saved.appConfig || {}) },
  };
}

function writeCcSwitchProxyState(updates) {
  const current = readJsonFile(CC_CFG_PATH, {});
  const previous = readCcSwitchProxyState();
  const next = {
    ...previous,
    ...(updates || {}),
    takeover: { ...previous.takeover, ...((updates || {}).takeover || {}) },
    appConfig: { ...previous.appConfig, ...((updates || {}).appConfig || {}) },
  };
  writeJsonFile(CC_CFG_PATH, { ...current, proxyState: next });
  return next;
}

function readCcSwitchConfig() {
  try {
    if (!existsSync(CCSWITCH_CONFIG)) syncCcSwitchProxyConfig();
    if (existsSync(CCSWITCH_CONFIG)) {
      const parsed = JSON.parse(readFileSync(CCSWITCH_CONFIG, 'utf8'));
      return {
        ...ccSwitchDefaultConfig(),
        ...parsed,
        proxy: { ...ccSwitchDefaultConfig().proxy, ...(parsed.proxy || {}) },
        current: { ...ccSwitchDefaultConfig().current, ...(parsed.current || {}) },
        providers: { ...ccSwitchDefaultConfig().providers, ...(parsed.providers || {}) },
      };
    }
  } catch {}
  return ccSwitchDefaultConfig();
}

function ccSwitchProviderForPath(pathname) {
  if (/\/v1beta\/models|:generate(Content|Answer|Message)|key=/.test(pathname)) return 'gemini';
  if (/\/v1\/(chat\/completions|responses|embeddings|models)/.test(pathname)) return 'openai';
  return 'anthropic';
}

function ccSwitchTargetUrl(reqUrl) {
  const cfg = readCcSwitchConfig();
  const kind = ccSwitchProviderForPath(reqUrl || '/');
  const providerId = cfg.current?.[kind === 'anthropic' ? 'claude' : kind] || kind;
  const provider = cfg.providers?.[providerId] || ccSwitchDefaultConfig().providers[kind];
  const base = new URL(provider.baseUrl || ccSwitchDefaultConfig().providers[kind].baseUrl);
  const incoming = new URL(reqUrl || '/', 'http://cc-switch.local');
  const target = new URL(base.href);
  const basePath = target.pathname.replace(/\/$/, '');
  const incomingPath = incoming.pathname;
  target.pathname = basePath && incomingPath.startsWith(basePath) ? incomingPath : basePath + incomingPath;
  target.search = incoming.search;

  const apiKey = provider.apiKey || process.env[provider.apiKeyEnv || ''] || '';
  if (kind === 'gemini' && apiKey && !target.searchParams.has('key')) target.searchParams.set('key', apiKey);
  return { kind, providerId, provider, target, apiKey };
}

function renderCcSwitchStatusHtml() {
  const cfg = readCcSwitchConfig();
  return '<!doctype html><html><head><meta charset="utf-8"><title>CC Switch Proxy</title>' +
    '<style>body{margin:0;background:#09090f;color:#eef0f6;font:14px system-ui;padding:24px}pre{background:#121220;border:1px solid #28284a;border-radius:8px;padding:16px;overflow:auto}.ok{color:#00d97e}.muted{color:#9ba3b8}</style></head><body>' +
    '<h2>CC Switch Proxy</h2><p class="ok">Listening on ' + CCSWITCH_PROXY_URL + '</p>' +
    '<p class="muted">Dashboard-hosted compatibility proxy. It follows CC Switch takeover style by pointing Claude/Codex/Gemini live configs at this local endpoint.</p>' +
    '<pre>' + JSON.stringify({ proxy: cfg.proxy, current: cfg.current, providers: Object.keys(cfg.providers || {}) }, null, 2).replace(/[<>&]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c])) + '</pre>' +
    '</body></html>';
}

function handleCcSwitchProxy(req, res) {
  if ((req.method === 'GET' || req.method === 'HEAD') && (req.url === '/' || req.url === '/status')) {
    const accept = req.headers.accept || '';
    if (accept.includes('text/html')) {
      const html = renderCcSwitchStatusHtml();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(html) });
      return res.end(req.method === 'HEAD' ? undefined : html);
    }
    const body = JSON.stringify({ ok: true, port: CC_SWITCH_PROXY_PORT, config: readCcSwitchConfig() });
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }

  let route;
  try { route = ccSwitchTargetUrl(req.url || '/'); }
  catch (e) {
    res.writeHead(500, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: e.message }));
  }

  const isHttps = route.target.protocol === 'https:';
  const doRequest = isHttps ? httpsRequest : httpRequest;
  const headers = { ...req.headers, host: route.target.host };
  delete headers['content-length'];
  if (route.kind === 'anthropic' && route.apiKey) headers['x-api-key'] = route.apiKey;
  if (route.kind === 'openai' && route.apiKey) headers.authorization = 'Bearer ' + route.apiKey;
  if (route.kind === 'gemini' && route.apiKey) headers['x-goog-api-key'] = route.apiKey;

  const chunks = [];
  req.on('data', chunk => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    if (body.length) headers['content-length'] = body.length;
    proxyMetrics.total_requests += 1;
    proxyMetrics.active_connections += 1;
    proxyMetrics.last_request_at = new Date().toISOString();
    let closed = false;
    const closeMetric = () => {
      if (closed) return;
      closed = true;
      proxyMetrics.active_connections = Math.max(0, proxyMetrics.active_connections - 1);
    };
    const proxyReq = doRequest({
      hostname: route.target.hostname,
      port: route.target.port || (isHttps ? 443 : 80),
      path: route.target.pathname + route.target.search,
      method: req.method,
      headers,
    }, proxyRes => {
      if ((proxyRes.statusCode || 500) < 500) proxyMetrics.success_requests += 1;
      else proxyMetrics.failed_requests += 1;
      const hdrs = { ...proxyRes.headers };
      res.writeHead(proxyRes.statusCode || 502, hdrs);
      proxyRes.pipe(res);
      proxyRes.on('end', closeMetric);
      proxyRes.on('close', closeMetric);
    });
    proxyReq.on('error', e => {
      proxyMetrics.failed_requests += 1;
      closeMetric();
      proxyMetrics.last_error = e.message;
      if (res.headersSent) return;
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e.message, provider: route.providerId, target: route.target.origin }));
    });
    proxyReq.setTimeout(120000, () => proxyReq.destroy());
    res.on('close', closeMetric);
    if (body.length) proxyReq.write(body);
    proxyReq.end();
  });
}

// 鈹€鈹€ n8n absolute-path fallback (MUST be before express.static / default 404) 鈹€
// n8n's Vite-built SPA loads chunks via native ES-module dynamic import() with
// absolute URLs like "/assets/Chunk-XYZ.js". Those bypass the fetch/XHR runtime
// rewriter we inject for the iframe, so without this route they would fall
// through to Express's default 404 (which returns text/html and causes the
// browser's "MIME type" console errors). The dashboard itself uses none of the
// paths listed here (verified by grep), so forwarding is unconditional 鈥?no
// Referer check, which would fail anyway because n8n ships Referrer-Policy:
// no-referrer (helmet default). `forwardToN8n` is hoisted (function decl).
const N8N_FALLBACK_PATHS = [
  /^\/assets\//, /^\/rest(\/|$)/, /^\/types(\/|$)/,
  /^\/webhook(\/|$)/, /^\/webhook-test(\/|$)/, /^\/static\//,
  /^\/form(\/|$)/, /^\/icons\//, /^\/fonts\//, /^\/favicon\./,
];
app.use((req, res, next) => {
  const p = req.path || '';
  if (!N8N_FALLBACK_PATHS.some(rx => rx.test(p))) return next();
  forwardToN8n(req, res, req.url, false);
});

app.use(express.static(__dirname));

// 鈹€鈹€ Config API 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
app.get('/api/config', (req, res) => {
  res.json({
    openclawToken: process.env.OPENCLAW_GATEWAY_TOKEN || '',
    openclawPort: 18789,
    ccSwitchPort: CC_SWITCH_PROXY_PORT,
    terminalPort: 7681,
    fileBrowserPort: 8082,
  });
});

// 鈹€鈹€ System stats 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
let lastCpu = readCpuStat();
function readCpuStat() {
  try {
    const line = readFileSync('/proc/stat', 'utf8').split('\n')[0];
    const vals = line.split(/\s+/).slice(1).map(Number);
    return { idle: vals[3] + (vals[4] || 0), total: vals.reduce((a, b) => a + b, 0) };
  } catch { return { idle: 0, total: 1 }; }
}
function getCpuPercent() {
  const curr = readCpuStat();
  const idleDelta = curr.idle - lastCpu.idle;
  const totalDelta = curr.total - lastCpu.total;
  lastCpu = curr;
  return totalDelta > 0 ? Math.round((1 - idleDelta / totalDelta) * 100) : 0;
}
function getMemInfo() {
  try {
    const raw = readFileSync('/proc/meminfo', 'utf8');
    const p = k => { const m = raw.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm')); return m ? parseInt(m[1]) * 1024 : 0; };
    const total = p('MemTotal'), available = p('MemAvailable'), used = total - available;
    return { total, used, percent: total > 0 ? Math.round((used / total) * 100) : 0 };
  } catch { return { total: 0, used: 0, percent: 0 }; }
}
function getDiskInfo() {
  try {
    const out = execSync('df -B1 /tmp/data 2>/dev/null || df -B1 / 2>/dev/null', { timeout: 2000 }).toString();
    const parts = out.split('\n')[1].trim().split(/\s+/);
    const total = parseInt(parts[1]), used = parseInt(parts[2]);
    return { total, used, percent: total > 0 ? Math.round((used / total) * 100) : 0 };
  } catch { return { total: 0, used: 0, percent: 0 }; }
}
function fmtBytes(b) {
  if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB';
  if (b >= 1e6) return (b / 1e6).toFixed(1) + ' MB';
  return (b / 1e3).toFixed(0) + ' KB';
}
app.get('/api/health', (req, res) => {
  const services = [
    { id: 'openclaw',    host: 'localhost', port: 18789 },
    { id: 'ccswitch',    host: 'localhost', port: CC_SWITCH_PROXY_PORT },
    { id: 'n8n',         host: 'n8n',       port: 5678 },
    { id: 'terminal',    host: 'localhost', port: 7681 },
    { id: 'filebrowser', host: 'filebrowser', port: 80 },
  ];
  const results = {};
  let pending = services.length;
  const done = new Set();
  function settle(id, up) {
    if (done.has(id)) return;
    done.add(id);
    results[id] = up;
    if (--pending === 0) res.json(results);
  }
  services.forEach(svc => {
    const r = httpRequest({ hostname: svc.host, port: svc.port, path: '/', method: 'HEAD' }, () => settle(svc.id, true));
    r.on('error', () => settle(svc.id, false));
    r.setTimeout(2000, () => { r.destroy(); settle(svc.id, false); });
    r.end();
  });
});

app.get('/api/stats', (req, res) => {
  const mem = getMemInfo(), disk = getDiskInfo(), cpu = getCpuPercent();
  res.json({
    cpu: { percent: cpu },
    mem: { percent: mem.percent, used: fmtBytes(mem.used), total: fmtBytes(mem.total) },
    disk: { percent: disk.percent, used: fmtBytes(disk.used), total: fmtBytes(disk.total) },
  });
});

// 鈹€鈹€ Settings / Config File API 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
const SETTINGS_FILES = {
  claude:        path.join(HOME_DIR, '.claude', 'settings.json'),
  'claude-md':   path.join(HOME_DIR, '.claude', 'CLAUDE.md'),
  codex:         path.join(HOME_DIR, '.codex', 'config.json'),
  gemini:        path.join(HOME_DIR, '.gemini', 'settings.json'),
  openclaw:      path.join(HOME_DIR, '.openclaw', 'openclaw.json'),
  aider:         path.join(HOME_DIR, '.aider.conf.yml'),
  'claude-mcp':  path.join(HOME_DIR, '.claude', 'claude_mcp_config.json'),
  'codex-mcp':   path.join(HOME_DIR, '.codex', 'mcp.json'),
  'gemini-mcp':  path.join(HOME_DIR, '.gemini', 'mcp.json'),
  ccswitch:      CCSWITCH_CONFIG,
  'n8n-env':     path.join(HOME_DIR, '.n8n', 'dashboard.env'),
};

const SETTINGS_DEFAULTS = {
  claude:  '{\n  "model": "claude-opus-4-5",\n  "temperature": 0,\n  "maxTokens": 8096\n}',
  'claude-md': '# Global Claude Instructions\n\nAdd persistent instructions here.\n',
  codex:   '{\n  "model": "gpt-4o",\n  "provider": "openai",\n  "approvalPolicy": "auto"\n}',
  gemini:  '{\n  "model": "gemini-2.0-flash",\n  "temperature": 0.7\n}',
  openclaw: '{\n  "gateway": {\n    "port": 18789,\n    "bind": "loopback",\n    "auth": {\n      "mode": "token",\n      "token": "localdev"\n    },\n    "controlUi": {\n      "allowedOrigins": [\n        "http://localhost:8080",\n        "http://127.0.0.1:8080",\n        "http://localhost:18789",\n        "http://127.0.0.1:18789"\n      ]\n    }\n  },\n  "logging": {\n    "level": "info"\n  },\n  "models": {\n    "mode": "auto"\n  }\n}',
  aider:   '## Aider configuration\n## https://aider.chat/docs/config/aider_conf.html\n\n# model: gpt-4o\n# auto-commits: true\n# stream: true\n# dark-mode: true\n',
  'claude-mcp':  '{\n  "mcpServers": {}\n}',
  'codex-mcp':   '{\n  "mcpServers": {}\n}',
  'gemini-mcp':  '{\n  "mcpServers": {}\n}',
  ccswitch:      JSON.stringify(ccSwitchDefaultConfig(), null, 2),
  'n8n-env':     '# n8n environment variables 鈥?copy into docker-compose environment: or .env\n',
};

app.get('/api/settings/:tool', (req, res) => {
  const filePath = SETTINGS_FILES[req.params.tool];
  if (!filePath) return res.status(404).json({ error: 'Unknown tool: ' + req.params.tool });
  try {
    if (existsSync(filePath)) {
      res.json({ content: readFileSync(filePath, 'utf8'), exists: true, path: filePath });
    } else {
      res.json({ content: SETTINGS_DEFAULTS[req.params.tool] || '{}', exists: false, path: filePath });
    }
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/settings/:tool', (req, res) => {
  const filePath = SETTINGS_FILES[req.params.tool];
  if (!filePath) return res.status(404).json({ error: 'Unknown tool: ' + req.params.tool });
  const { content } = req.body;
  if (typeof content !== 'string') return res.status(400).json({ error: 'content must be string' });
  try {
    if (filePath.endsWith('.json')) JSON.parse(content);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, 'utf8');
    res.json({ success: true, path: filePath });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// 鈹€鈹€ Container info 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
app.get('/api/container/info', (req, res) => {
  try {
    const uptimeRaw = parseFloat(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
    const hostname  = execSync('hostname 2>/dev/null || echo container', { timeout: 1000 }).toString().trim();
    const osRelease = existsSync('/etc/os-release')
      ? readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="(.+)"/m)?.[1] || 'Linux'
      : 'Linux';
    const ocCfg = readJsonFile(path.join(HOME_DIR, '.openclaw', 'openclaw.json'), {});
    const ocToken = process.env.OPENCLAW_GATEWAY_TOKEN || ocCfg?.gateway?.token || '';
    res.json({
      hostname, uptime: uptimeRaw, os: osRelease,
      node: process.version, ports: [8080, 18789, CC_SWITCH_PROXY_PORT, 7681, 8082],
      token: ocToken,
      env: {
        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ? '***set***' : '',
        OPENAI_API_KEY:    process.env.OPENAI_API_KEY    ? '***set***' : '',
        GOOGLE_API_KEY:    process.env.GOOGLE_API_KEY    ? '***set***' : '',
      },
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// 鈹€鈹€ Log viewer 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
app.get('/api/logs/:service', (req, res) => {
  const logFiles = {
    openclaw: '/app/logs/openclaw.log',
    ccswitch: '/app/logs/ccswitch.log',
    ttyd:     '/app/logs/ttyd.log',
  };
  const logPath = logFiles[req.params.service];
  if (!logPath) return res.status(404).json({ error: 'Unknown service' });
  try {
    if (existsSync(logPath)) {
      const content = readFileSync(logPath, 'utf8');
      const lines = content.split('\n');
      res.json({ content: lines.slice(-200).join('\n'), lines: lines.length });
    } else {
      res.json({ content: '(log file not found: ' + logPath + ')', lines: 0 });
    }
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// 鈹€鈹€ Service control 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
app.post('/api/service/restart', (req, res) => {
  const { service } = req.body || {};
  try {
    if (service === 'ccswitch') {
      return res.json({ success: true, service, note: 'CC Switch proxy is hosted by the dashboard process' });
    }
    const cmds = {
      openclaw: `pkill -f "openclaw gateway" 2>/dev/null; sleep 0.5; HOME=${HOME_DIR} openclaw gateway --allow-unconfigured >> /app/logs/openclaw.log 2>&1 &`,
      ttyd:     'pkill -x ttyd 2>/dev/null || true; cd /home/node/workspace && nohup ttyd -p 7681 -W /usr/local/bin/ai-stack-admin-shell >> /app/logs/ttyd.log 2>&1 &',
    };
    if (!cmds[service]) return res.status(400).json({ error: 'Unknown service' });
    execSync(cmds[service], { timeout: 5000, shell: '/bin/sh' });
    res.json({ success: true, service });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/ccswitch/status', (req, res) => {
  try { cleanupTestProvidersForDashboardStatus(); syncCcSwitchProxyConfig(); } catch {}
  const out = {};
  out.listening = true;
  out.http_code = '200';
  out.config_exists = existsSync(CCSWITCH_CONFIG);
  out.db_exists = existsSync(CC_SWITCH_DB);
  out.proxy_url = CCSWITCH_PROXY_URL;
  out.providers = Object.keys(readCcSwitchConfig().providers || {});
  out.ok = out.listening && out.http_code && out.http_code !== '000';
  res.json(out);
});

function sendCcSwitchUi(req, res) {
  try {
    let html = readFileSync(path.join(CCSWITCH_UI_DIR, 'index.html'), 'utf8');
    const inject = '<base href="/proxy/ccswitch/"><script src="/ccswitch-bridge.js"></script>';
    html = html.replace('<head>', '<head>' + inject);
    html = html.replace(/<title>.*?<\/title>/, '<title>CC Switch</title>');
    res.type('html').send(html);
  } catch (e) {
    res.status(500).type('html').send(renderCcSwitchStatusHtml() + '<pre>' + String(e.message || e) + '</pre>');
  }
}

app.use('/proxy/ccswitch/assets', express.static(path.join(CCSWITCH_UI_DIR, 'assets')));
app.get(/^\/proxy\/ccswitch$/, (req, res) => res.redirect('/proxy/ccswitch/'));
app.get(/^\/proxy\/ccswitch\/$/, sendCcSwitchUi);
app.get('/proxy/ccswitch/*', sendCcSwitchUi);

app.get('/ccswitch/status', (req, res) => {
  res.type('html').send(renderCcSwitchStatusHtml());
});

// 鈹€鈹€ MCP Catalog & Install API 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
const MCP_CATALOG = {
  'github': { pkg: '@modelcontextprotocol/server-github', desc: 'GitHub repository management', env: ['GITHUB_PERSONAL_ACCESS_TOKEN'] },
  'gitlab': { pkg: '@modelcontextprotocol/server-gitlab', desc: 'GitLab integration', env: ['GITLAB_PERSONAL_ACCESS_TOKEN'] },
  'filesystem': { pkg: '@modelcontextprotocol/server-filesystem', desc: 'Filesystem access', args: ['/'] },
  'memory': { pkg: '@modelcontextprotocol/server-memory', desc: 'Persistent memory', env: [] },
  'postgres': { pkg: '@modelcontextprotocol/server-postgres', desc: 'PostgreSQL database', env: ['POSTGRES_CONNECTION_STRING'] },
  'sqlite': { pkg: '@modelcontextprotocol/server-sqlite', desc: 'SQLite database', args: ['db.sqlite'] },
  'brave-search': { pkg: '@modelcontextprotocol/server-brave-search', desc: 'Brave search', env: ['BRAVE_API_KEY'] },
  'fetch': { pkg: '@modelcontextprotocol/server-fetch', desc: 'HTTP fetch', env: [] },
  'puppeteer': { pkg: '@modelcontextprotocol/server-puppeteer', desc: 'Puppeteer browser automation', env: [] },
  'playwright': { pkg: '@playwright/mcp', desc: 'Playwright browser automation', env: [] },
  'slack': { pkg: '@modelcontextprotocol/server-slack', desc: 'Slack integration', env: ['SLACK_BOT_TOKEN'] },
  'google-drive': { pkg: '@modelcontextprotocol/server-gdrive', desc: 'Google Drive access', env: [] },
  'aws-kb': { pkg: '@modelcontextprotocol/server-aws-kb-retrieval', desc: 'AWS knowledge base retrieval', env: ['AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY'] },
  'docker': { pkg: 'mcp-server-docker', desc: 'Docker management', env: [] },
  'redis': { pkg: 'mcp-server-redis', desc: 'Redis access', env: ['REDIS_URL'] },
};

app.post('/api/aitmpl/install', (req, res) => {
  const { type, name, cli } = req.body || {};
  if (!type || !name) return res.status(400).json({ error: 'type and name required' });
  if (type !== 'mcp') return res.json({ success: false, error: 'Only MCP install is supported' });

  const key = name.toLowerCase().replace(/.*\//,'');
  const entry = MCP_CATALOG[key];
  if (!entry) return res.json({ success: false, error: `Unknown MCP: ${name}. Add it manually in the config editor.` });

  try {
    const mcpCfg = readJsonFile(SETTINGS_FILES['claude-mcp'], { mcpServers: {} });
    if (!mcpCfg.mcpServers) mcpCfg.mcpServers = {};
    mcpCfg.mcpServers[key] = {
      command: 'npx', args: ['-y', entry.pkg, ...(entry.args || [])],
      ...(entry.env && entry.env.length ? { env: Object.fromEntries(entry.env.map(k => [k, ''])) } : {})
    };
    mkdirSync(path.dirname(SETTINGS_FILES['claude-mcp']), { recursive: true });
    writeFileSync(SETTINGS_FILES['claude-mcp'], JSON.stringify(mcpCfg, null, 2), 'utf8');
    const targetClis = (cli === 'all') ? ['codex-mcp','gemini-mcp'] : (cli !== 'claude' ? [cli + '-mcp'] : []);
    targetClis.forEach(k => {
      const p = SETTINGS_FILES[k]; if (!p) return;
      const c2 = readJsonFile(p, { mcpServers: {} });
      c2.mcpServers[key] = mcpCfg.mcpServers[key];
      mkdirSync(path.dirname(p), { recursive: true });
      writeFileSync(p, JSON.stringify(c2, null, 2), 'utf8');
    });
    // Actually install the npm package globally so it's available at runtime
    let installOut = '';
    try {
      installOut = execSync(`npm install -g ${entry.pkg} 2>&1`, { timeout: 60000, encoding: 'utf8' });
    } catch(ie) { installOut = (ie.stderr || ie.stdout || ie.message || '').toString().slice(0, 300); }
    const envNote = entry.env && entry.env.length ? '\nRequired env vars: ' + entry.env.join(', ') : '';
    res.json({ success: true, output: `Installed and configured ${key} (${entry.pkg}).${envNote}\n${installOut}`.trim() });
  } catch (e) { res.json({ success: false, error: e.message }); }
});

app.get('/api/aitmpl/installed', (req, res) => {
  const result = { mcps: {}, agents: [], skills: [] };
  try { const cfg = JSON.parse(readFileSync(SETTINGS_FILES['claude-mcp'], 'utf8')); result.mcps = cfg.mcpServers || {}; } catch {}
  try {
    const agentDir = path.join(HOME_DIR, '.claude', 'agents');
    if (existsSync(agentDir)) result.agents = execSync(`ls "${agentDir}" 2>/dev/null`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  } catch {}
  try {
    const skillDir = path.join(HOME_DIR, '.claude', 'skills');
    if (existsSync(skillDir)) result.skills = execSync(`ls "${skillDir}" 2>/dev/null`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  } catch {}
  res.json(result);
});

app.post('/api/aitmpl/remove-mcp', (req, res) => {
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name required' });
  try {
    const mcpPath = SETTINGS_FILES['claude-mcp'];
    if (existsSync(mcpPath)) {
      const cfg = JSON.parse(readFileSync(mcpPath, 'utf8'));
      if (cfg.mcpServers && cfg.mcpServers[name]) {
        delete cfg.mcpServers[name];
        writeFileSync(mcpPath, JSON.stringify(cfg, null, 2), 'utf8');
        ['codex-mcp','gemini-mcp'].forEach(k => {
          const p = SETTINGS_FILES[k];
          if (p && existsSync(p)) {
            try { const c2 = JSON.parse(readFileSync(p, 'utf8')); if (c2.mcpServers?.[name]) { delete c2.mcpServers[name]; writeFileSync(p, JSON.stringify(c2,null,2),'utf8'); } } catch {}
          }
        });
        res.json({ success: true });
      } else { res.json({ success: false, error: 'MCP server not found: ' + name }); }
    } else { res.json({ success: false, error: 'MCP config not found' }); }
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// 鈹€鈹€ MCP search (catalog-based) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
app.get('/api/aitmpl/search', (req, res) => {
  const q = (req.query.q || '').trim().toLowerCase();
  if (!q) return res.json({ results: [] });
  const results = Object.entries(MCP_CATALOG)
    .filter(([k, v]) => k.includes(q) || v.desc.includes(q) || v.pkg.includes(q))
    .slice(0, 10)
    .map(([k, v]) => ({ name: k, desc: v.desc + ' (' + v.pkg + ')' }));
  res.json({ results });
});

// 鈹€鈹€ Tauri Bridge API for CC-Switch 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
// CC-Switch is a Tauri desktop app; this endpoint emulates Tauri IPC
// commands so the web version can function normally.
const CC_CFG_PATH = path.join(HOME_DIR, '.cc-switch', 'config.json');

const APPS = ['claude', 'codex', 'gemini', 'opencode', 'openclaw', 'hermes'];

function readJsonFile(p, fallback) {
  try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback; } catch { return fallback; }
}
function writeJsonFile(p, data) {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
}

// Apply provider env variables when a provider is activated
function applyProviderEnv(provider, appKey = 'claude') {
  if (!provider) return;
  const mappings = {
    anthropic:  'ANTHROPIC_API_KEY',
    openai:     'OPENAI_API_KEY',
    google:     'GOOGLE_API_KEY',
    gemini:     'GOOGLE_API_KEY',
    openrouter: 'OPENROUTER_API_KEY',
    groq:       'GROQ_API_KEY',
    mistral:    'MISTRAL_API_KEY',
    azure:      'AZURE_OPENAI_API_KEY',
    xai:        'XAI_API_KEY',
    deepseek:   'DEEPSEEK_API_KEY',
  };
  const target = extractProviderTarget(appKey, provider);
  if (target.apiKey) {
    const envKey = mappings[(provider.name || provider.id || '').toLowerCase()] || mappings[(provider.type || '').toLowerCase()];
    if (envKey) process.env[envKey] = target.apiKey;
    if (target.apiKeyEnv) process.env[target.apiKeyEnv] = target.apiKey;
  }
  if (target.baseUrl) {
    if (appKey === 'claude') process.env.ANTHROPIC_UPSTREAM_BASE_URL = target.baseUrl;
    if (appKey === 'codex') process.env.OPENAI_UPSTREAM_BASE_URL = target.baseUrl;
    if (appKey === 'gemini') process.env.GEMINI_UPSTREAM_BASE_URL = target.baseUrl;
  }
}

app.post('/api/tauri/:cmd', (req, res) => {
  const cmd = decodeURIComponent(req.params.cmd);
  const args = req.body || {};

  // --- Provider commands (v2 keyed-object model) ---
  if (cmd === 'get_providers' || cmd === 'load_providers') {
    const appKey = args.app || 'claude';
    return res.json({ providers: getProvidersDb(appKey), current: getCurrentProviderDb(appKey) });
  }
  if (cmd === 'get_current_provider') {
    const appKey = args.app || 'claude';
    return res.json(getCurrentProviderDb(appKey));
  }
  if (cmd === 'add_provider') {
    const appKey = args.app || 'claude';
    const p = args.provider || args;
    if (!p || !p.id) return res.json(false);
    upsertProviderDb(appKey, p);
    if (!getCurrentProviderDb(appKey)) setCurrentProviderDb(appKey, p.id);
    syncCcSwitchProxyConfig();
    return res.json(true);
  }
  if (cmd === 'update_provider') {
    const appKey = args.app || 'claude';
    const p = args.provider || args;
    const origId = args.originalId || (p && p.id);
    if (!p || !origId) return res.json(false);
    if (origId !== p.id) deleteProviderDb(appKey, origId);
    upsertProviderDb(appKey, p);
    if (getCurrentProviderDb(appKey) === origId) setCurrentProviderDb(appKey, p.id);
    syncCcSwitchProxyConfig();
    return res.json(true);
  }
  if (cmd === 'delete_provider' || cmd === 'remove_provider') {
    const appKey = args.app || 'claude';
    const id = args.id || args.name;
    if (!id) return res.json(false);
    deleteProviderDb(appKey, id);
    if (getCurrentProviderDb(appKey) === id) {
      const remaining = Object.keys(getProvidersDb(appKey));
      setCurrentProviderDb(appKey, remaining[0] || '');
    }
    syncCcSwitchProxyConfig();
    return res.json(true);
  }
  if (cmd === 'switch_provider') {
    const appKey = args.app || 'claude';
    const id = args.id || args.provider;
    if (id) {
      setCurrentProviderDb(appKey, id);
      const p = getProvidersDb(appKey)[id];
      if (p) applyProviderEnv(p, appKey);
    }
    syncCcSwitchProxyConfig();
    writeCliLiveConfigs();
    return res.json({ warnings: [] });
  }
  if (cmd === 'save_providers' || cmd === 'set_providers') {
    const appKey = args.app || 'claude';
    const providers = args.providers || args.data || {};
    Object.values(providers).forEach(p => upsertProviderDb(appKey, p));
    syncCcSwitchProxyConfig();
    return res.json(true);
  }

  // --- Config commands ---
  if (cmd === 'get_config' || cmd === 'load_config' || cmd === 'read_config') {
    return res.json(readJsonFile(CC_CFG_PATH, {}));
  }
  if (cmd === 'save_config' || cmd === 'write_config' || cmd === 'set_config') {
    const cfg = args.config || args;
    writeJsonFile(CC_CFG_PATH, cfg);
    return res.json(null);
  }

  // --- CLI config read/write ---
  if (cmd === 'read_cli_config' || cmd === 'get_cli_config') {
    const tool = args.tool || args.cli || 'claude';
    const key = SETTINGS_FILES[tool];
    if (key && existsSync(key)) return res.json(JSON.parse(readFileSync(key, 'utf8')));
    return res.json({});
  }
  if (cmd === 'write_cli_config' || cmd === 'set_cli_config') {
    const tool = args.tool || args.cli || 'claude';
    const key = SETTINGS_FILES[tool];
    if (key) {
      mkdirSync(path.dirname(key), { recursive: true });
      const data = typeof args.config === 'string' ? args.config : JSON.stringify(args.config || args.data || {}, null, 2);
      writeFileSync(key, data, 'utf8');
    }
    return res.json(null);
  }

  // --- System info ---
  if (cmd === 'get_system_info' || cmd === 'system_info') {
    return res.json({ os: 'linux', arch: process.arch, node: process.version, home: HOME_DIR });
  }

  // --- Env vars ---
  if (cmd === 'get_env' || cmd === 'read_env') {
    const key = args.key || args.name;
    return res.json(key ? (process.env[key] || '') : null);
  }
  if (cmd === 'set_env' || cmd === 'write_env') {
    if (args.key) process.env[args.key] = args.value || '';
    return res.json(null);
  }

  if (cmd === 'get_settings') return res.json(readCcSwitchSettings());
  if (cmd === 'save_settings') {
    writeCcSwitchSettings(args.settings || args);
    return res.json(true);
  }
  if (cmd === 'restart_app' || cmd === 'check_for_updates') return res.json(true);
  if (cmd === 'get_auto_launch_status') return res.json(false);
  if (cmd === 'set_auto_launch') return res.json(true);
  if (cmd === 'open_external' || cmd === 'open_config_folder' || cmd === 'open_app_config_folder') return res.json(null);
  if (cmd === 'get_app_config_path') return res.json(CC_CFG_PATH);
  if (cmd === 'get_app_config_dir_override') return res.json(null);
  if (cmd === 'set_app_config_dir_override') return res.json(true);
  if (cmd === 'get_tool_versions') return res.json([]);
  if (cmd === 'get_rectifier_config') return res.json({ enabled: false, requestThinkingSignature: false, requestThinkingBudget: false });
  if (cmd === 'set_rectifier_config') return res.json(true);
  if (cmd === 'get_optimizer_config') return res.json({ enabled: false, thinkingOptimizer: false, cacheInjection: false, cacheTtl: '' });
  if (cmd === 'set_optimizer_config') return res.json(true);
  if (cmd === 'get_log_config') return res.json({ enabled: true, level: 'info' });
  if (cmd === 'set_log_config') return res.json(true);

  // --- Proxy and takeover commands used by the CC Switch UI ---
  if (cmd === 'get_proxy_status') {
    const cfg = readCcSwitchConfig();
    const proxyState = readCcSwitchProxyState();
    const activeTargets = ['claude', 'codex', 'gemini'].map(appKey => ({
      app_type: appKey,
      provider_id: cfg.current?.[appKey] || null,
      provider_name: cfg.providers?.[cfg.current?.[appKey]]?.name || cfg.current?.[appKey] || '',
    }));
    return res.json({
      running: !!proxyState.proxyEnabled,
      address: proxyState.listenAddress || '127.0.0.1',
      port: Number(proxyState.listenPort) || CC_SWITCH_PROXY_PORT,
      active_connections: proxyMetrics.active_connections,
      total_requests: proxyMetrics.total_requests,
      success_requests: proxyMetrics.success_requests,
      failed_requests: proxyMetrics.failed_requests,
      success_rate: proxyMetrics.total_requests ? (proxyMetrics.success_requests / proxyMetrics.total_requests) * 100 : 100,
      uptime_seconds: Math.floor(process.uptime()),
      current_provider: cfg.current?.claude || null,
      current_provider_id: cfg.current?.claude || null,
      last_request_at: proxyMetrics.last_request_at,
      last_error: proxyMetrics.last_error,
      failover_count: 0,
      active_targets: activeTargets,
    });
  }
  if (cmd === 'is_proxy_running') return res.json(!!readCcSwitchProxyState().proxyEnabled);
  if (cmd === 'is_live_takeover_active') {
    const proxyState = readCcSwitchProxyState();
    return res.json(!!proxyState.proxyEnabled && Object.values(proxyState.takeover || {}).some(Boolean));
  }
  if (cmd === 'start_proxy_server') {
    const proxyState = writeCcSwitchProxyState({ proxyEnabled: true });
    syncCcSwitchProxyConfig();
    writeCliLiveConfigs();
    return res.json({ address: proxyState.listenAddress || '127.0.0.1', port: Number(proxyState.listenPort) || CC_SWITCH_PROXY_PORT, started_at: new Date().toISOString() });
  }
  if (cmd === 'stop_proxy_with_restore') {
    writeCcSwitchProxyState({ proxyEnabled: false });
    return res.json(null);
  }
  if (cmd === 'switch_proxy_provider') {
    if (args.appType && args.providerId) setCurrentProviderDb(args.appType, args.providerId);
    syncCcSwitchProxyConfig();
    writeCliLiveConfigs();
    return res.json(null);
  }
  if (cmd === 'get_proxy_takeover_status') {
    return res.json(readCcSwitchProxyState().takeover);
  }
  if (cmd === 'set_proxy_takeover_for_app') {
    const appType = args.appType || args.app_type || 'claude';
    const enabled = args.enabled !== false;
    writeCcSwitchProxyState({ takeover: { [appType]: enabled }, appConfig: { [appType]: { ...(readCcSwitchProxyState().appConfig?.[appType] || {}), enabled } } });
    if (enabled) writeCliLiveConfigs();
    return res.json(null);
  }
  if (cmd === 'get_proxy_config') {
    const proxyState = readCcSwitchProxyState();
    return res.json({ listen_address: proxyState.listenAddress || '127.0.0.1', listen_port: Number(proxyState.listenPort) || CC_SWITCH_PROXY_PORT, max_retries: 2, request_timeout: 120, enable_logging: proxyState.enableLogging !== false, live_takeover_active: Object.values(proxyState.takeover || {}).some(Boolean), streaming_first_byte_timeout: 120, streaming_idle_timeout: 120, non_streaming_timeout: 120 });
  }
  if (cmd === 'update_proxy_config') {
    writeCcSwitchProxyState({ listenAddress: args.listen_address || args.listenAddress || '127.0.0.1', listenPort: Number(args.listen_port || args.listenPort || CC_SWITCH_PROXY_PORT), enableLogging: args.enable_logging ?? args.enableLogging ?? true });
    return res.json(null);
  }
  if (cmd === 'get_global_proxy_config') {
    const proxyState = readCcSwitchProxyState();
    return res.json({ proxyEnabled: !!proxyState.proxyEnabled, listenAddress: proxyState.listenAddress || '127.0.0.1', listenPort: Number(proxyState.listenPort) || CC_SWITCH_PROXY_PORT, enableLogging: proxyState.enableLogging !== false });
  }
  if (cmd === 'update_global_proxy_config') {
    writeCcSwitchProxyState({ proxyEnabled: args.proxyEnabled !== false, listenAddress: args.listenAddress || '127.0.0.1', listenPort: Number(args.listenPort || CC_SWITCH_PROXY_PORT), enableLogging: args.enableLogging !== false });
    return res.json(null);
  }
  if (cmd === 'get_proxy_config_for_app') {
    const appType = args.appType || 'claude';
    const appConfig = readCcSwitchProxyState().appConfig?.[appType] || {};
    return res.json({ appType, enabled: appConfig.enabled !== false, autoFailoverEnabled: false, maxRetries: 2, streamingFirstByteTimeout: 120, streamingIdleTimeout: 120, nonStreamingTimeout: 120, circuitFailureThreshold: 5, circuitSuccessThreshold: 2, circuitTimeoutSeconds: 60, circuitErrorRateThreshold: 50, circuitMinRequests: 10 });
  }
  if (cmd === 'update_proxy_config_for_app') {
    const appType = args.appType || 'claude';
    writeCcSwitchProxyState({ appConfig: { [appType]: args }, takeover: { [appType]: args.enabled !== false } });
    return res.json(null);
  }
  if (cmd === 'get_global_proxy_url') return res.json(process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '');
  if (cmd === 'set_global_proxy_url') {
    process.env.HTTP_PROXY = args.url || '';
    process.env.HTTPS_PROXY = args.url || '';
    return res.json(null);
  }
  if (cmd === 'test_proxy_url') return res.json({ success: true, message: 'Proxy URL accepted by dashboard bridge' });
  if (cmd === 'get_upstream_proxy_status') return res.json({ enabled: !!(process.env.HTTP_PROXY || process.env.HTTPS_PROXY), url: process.env.HTTPS_PROXY || process.env.HTTP_PROXY || null });
  if (cmd === 'scan_local_proxies') return res.json([]);
  if (cmd === 'sync_current_providers_live') {
    syncCcSwitchProxyConfig();
    writeCliLiveConfigs();
    return res.json({ success: true, message: 'Live configs point to ' + CCSWITCH_PROXY_URL });
  }

  if (cmd === 'get_custom_endpoints') {
    const appKey = args.app || 'claude';
    const providerId = args.providerId || args.provider_id;
    const provider = providerId ? getProvidersDb(appKey)[providerId] : null;
    const endpoints = provider?.meta?.custom_endpoints || {};
    return res.json(Object.values(endpoints).filter(Boolean));
  }
  if (cmd === 'add_custom_endpoint') {
    const appKey = args.app || 'claude';
    const providerId = args.providerId || args.provider_id;
    const url = String(args.url || '').trim().replace(/\/+$/, '');
    if (!providerId || !url) return res.json(null);
    updateProviderDb(appKey, providerId, provider => {
      provider.meta = provider.meta || {};
      provider.meta.custom_endpoints = provider.meta.custom_endpoints || {};
      provider.meta.custom_endpoints[url] = { url, addedAt: Date.now() };
      return provider;
    });
    return res.json(null);
  }
  if (cmd === 'remove_custom_endpoint') {
    const appKey = args.app || 'claude';
    const providerId = args.providerId || args.provider_id;
    const url = String(args.url || '').trim().replace(/\/+$/, '');
    if (!providerId || !url) return res.json(null);
    updateProviderDb(appKey, providerId, provider => {
      if (provider.meta?.custom_endpoints) delete provider.meta.custom_endpoints[url];
      return provider;
    });
    return res.json(null);
  }
  if (cmd === 'update_endpoint_last_used') {
    const appKey = args.app || 'claude';
    const providerId = args.providerId || args.provider_id;
    const url = String(args.url || '').trim().replace(/\/+$/, '');
    if (!providerId || !url) return res.json(null);
    updateProviderDb(appKey, providerId, provider => {
      provider.meta = provider.meta || {};
      provider.meta.custom_endpoints = provider.meta.custom_endpoints || {};
      provider.meta.custom_endpoints[url] = { ...(provider.meta.custom_endpoints[url] || { url }), url, lastUsedAt: Date.now() };
      return provider;
    });
    return res.json(null);
  }
  if (cmd === 'test_api_endpoints') {
    const urls = Array.isArray(args.urls) ? args.urls : [];
    const timeoutMs = Math.max(1000, Number(args.timeoutSecs || 8) * 1000);
    const checks = urls.map(rawUrl => new Promise(resolve => {
      const started = Date.now();
      let parsed;
      try { parsed = new URL(String(rawUrl)); }
      catch (e) { return resolve({ url: String(rawUrl), latency: null, status: 0, error: e.message }); }
      const client = parsed.protocol === 'http:' ? httpRequest : httpsRequest;
      const req = client({
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: parsed.pathname + parsed.search,
        method: 'HEAD',
        timeout: timeoutMs,
        headers: { 'user-agent': 'AI-Stack-CCSwitch/1.0' },
      }, upstream => {
        upstream.resume();
        upstream.on('end', () => resolve({ url: String(rawUrl).replace(/\/+$/, ''), latency: Date.now() - started, status: upstream.statusCode || 0, error: null }));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', err => resolve({ url: String(rawUrl).replace(/\/+$/, ''), latency: null, status: 0, error: err.message }));
      req.end();
    }));
    return Promise.all(checks).then(results => res.json(results));
  }

  // --- Stub commands required by CC-Switch ---
  const nullCmds = ['get_provider_health','get_migration_result','get_skills_migration_result','get_init_error'];
  if (nullCmds.includes(cmd)) return res.json(null);

  const emptyCmds = ['check_env_conflicts','check_env_conflict','get_failover_queue','get_available_providers_for_failover','get_openclaw_live_provider_ids','get_opencode_live_provider_ids','scan_openclaw_config_health','list_sessions'];
  if (emptyCmds.includes(cmd)) return res.json([]);

  const trueCmds = ['update_tray_menu','update_providers_sort_order','apply_claude_onboarding_skip'];
  if (trueCmds.includes(cmd)) return res.json(true);

  if (cmd === 'get_auto_failover_enabled') return res.json(false);
  if (cmd === 'is_portable_mode') return res.json(false);
  if (cmd === 'get_circuit_breaker_config') return res.json({ enabled: false, threshold: 5, resetMs: 60000 });
  if (cmd === 'get_mcp_config') return res.json({});
  if (cmd === 'get_openclaw_default_model') return res.json({ primary: null, fallback: [] });
  if (cmd === 'import_default_config') return res.json({ success: true, provider: { id: 'imported-1', name: 'Imported config', settingsConfig: {}, sortIndex: 0, createdAt: Date.now() } });
  if (cmd === 'plugin:path|home_dir') return res.json('/root');
  if (cmd === 'plugin:path|app_config_dir' || cmd === 'get_config_dir') return res.json(CC_SWITCH_DIR);

  // --- Fallback ---
  console.log('[TauriBridge] unhandled cmd:', cmd, JSON.stringify(args).slice(0,200));
  res.json(null);
});

app.use('/proxy/openclaw', (req, res) => {
  // Pre-serialize body so we can set a correct Content-Length when forwarding
  let bodyBuf = null;
  if (req.body && req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      const s = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      bodyBuf = Buffer.from(s, 'utf8');
    } catch { bodyBuf = null; }
  }

  const target = { hostname: 'localhost', port: 18789, path: req.url || '/', method: req.method };
  target.headers = { ...req.headers, host: 'localhost:18789' };
  delete target.headers['accept-encoding'];
  delete target.headers['if-none-match'];
  delete target.headers['if-modified-since'];
  // Normalize Origin/Referer so OpenClaw's CORS check sees a same-origin request
  target.headers['origin']  = 'http://localhost:18789';
  target.headers['referer'] = 'http://localhost:18789/';
  const gwToken = process.env.OPENCLAW_GATEWAY_TOKEN || 'localdev';
  if (gwToken) target.headers['authorization'] = 'Bearer ' + gwToken;
  if (bodyBuf) {
    target.headers['content-length'] = bodyBuf.length;
    if (!target.headers['content-type']) target.headers['content-type'] = 'application/json';
  }

  const proxyReq = httpRequest(target, (proxyRes) => {
    if ([301,302,307,308].includes(proxyRes.statusCode) && proxyRes.headers.location) {
      let loc = proxyRes.headers.location;
      if (loc.startsWith('http://localhost:18789')) loc = loc.replace('http://localhost:18789', '/proxy/openclaw');
      else if (loc.startsWith('/')) loc = '/proxy/openclaw' + loc;
      return res.redirect(proxyRes.statusCode, loc);
    }
    const hdrs = { ...proxyRes.headers };
    delete hdrs['x-frame-options'];
    delete hdrs['content-security-policy'];
    delete hdrs['content-security-policy-report-only'];
    delete hdrs['x-content-type-options'];
    hdrs['access-control-allow-origin'] = '*';

    const ct = (hdrs['content-type'] || '').toLowerCase();
    if (ct.includes('text/html')) {
      delete hdrs['content-length'];
      delete hdrs['transfer-encoding'];
      const chunks = [];
      proxyRes.on('data', c => chunks.push(c));
      proxyRes.on('end', () => {
        let body = Buffer.concat(chunks).toString('utf8');
        // Rewrite HTTP URLs
        body = body.replace(/https?:\/\/localhost:18789/g, '/proxy/openclaw');
        body = body.replace(/https?:\/\/127\.0\.0\.1:18789/g, '/proxy/openclaw');
        // Rewrite WebSocket URLs: browser connects directly to :18789 (WS can't HTTP-proxy)
        body = body.replace(/wss?:\/\/localhost:18789/g, 'ws://localhost:8080/proxy/openclaw');
        // Auto-inject: set WS URL, fill token, and click connect using React-compatible setter
        const autoScript = '<script>(function(){' +
          'var tk="' + gwToken.replace(/"/g, '\\"') + '";' +
          'var wsUrl="ws://localhost:8080/proxy/openclaw";' +
          'function setVal(inp,val){' +
            'var nativeSetter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,"value").set;' +
            'nativeSetter.call(inp,val);' +
            'inp.dispatchEvent(new Event("input",{bubbles:true}));' +
            'inp.dispatchEvent(new Event("change",{bubbles:true}));' +
          '}' +
          'function tryAuto(){' +
            'var inputs=document.querySelectorAll("input");' +
            'inputs.forEach(function(inp){' +
              'var ph=(inp.placeholder||"").toLowerCase();' +
              'var nm=(inp.name||"").toLowerCase();' +
              'var tp=inp.type||"";' +
              'var cv=(inp.value||"").toLowerCase();' +
              'if(cv.indexOf("ws://")>=0||cv.indexOf("wss://")>=0||ph.indexOf("websocket")>=0||ph.indexOf("url")>=0){setVal(inp,wsUrl);}' +
              'else if(ph.indexOf("token")>=0||nm.indexOf("token")>=0||(tp==="password"&&ph.indexOf("\u53ef\u9009")>=0)){setVal(inp,tk);}' +
            '});' +
            'try{localStorage.setItem("gateway_token",tk);localStorage.setItem("token",tk);localStorage.setItem("ws_url",wsUrl);}catch(e){}' +
            'setTimeout(function(){' +
              'var btns=document.querySelectorAll("button");' +
              'btns.forEach(function(btn){' +
                'var t=(btn.textContent||"").trim();' +
                'if(t==="\u8fde\u63a5"||t==="Connect"||t==="Login"){btn.click();}' +
              '});' +
            '},500);' +
          '}' +
          'setTimeout(tryAuto,800);setTimeout(tryAuto,2000);setTimeout(tryAuto,4000);' +
          '})();<\/script>';
        if (!body.includes('<base ')) body = body.replace('<head>', '<head><base href="/proxy/openclaw/">');
        body = body.replace('</head>', autoScript + '</head>');
        res.writeHead(proxyRes.statusCode, hdrs);
        res.end(body);
      });
    } else {
      res.writeHead(proxyRes.statusCode, hdrs);
      proxyRes.pipe(res, { end: true });
    }
  });
  proxyReq.on('error', () => {
    if (res.headersSent) return;
    res.status(200).send('<html><body style="background:#09090f;color:#555;font-family:monospace;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:3em">&#x26A0;</div><p style="color:#aaa">OpenClaw Gateway is starting on :18789</p><p style="font-size:12px;color:#777">Refresh this page in a moment.</p></div></body></html>');
  });
  proxyReq.setTimeout(10000, () => { proxyReq.destroy(); });
  if (req.body && req.method !== 'GET' && req.method !== 'HEAD') {
    try { proxyReq.write(JSON.stringify(req.body)); } catch {}
  }
  proxyReq.end();
});

// 鈹€鈹€ n8n reverse proxy 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
// Try Docker service name 'n8n', then 'host.docker.internal', then 'localhost'.
// n8n is an SPA built with Vite using base '/'. Its HTML references assets at
// absolute paths like /assets/*, /rest/*, /webhook/* 鈥?we strip x-frame-options
// + CSP, rewrite HTML so the initial script tags carry the /proxy/n8n prefix,
// and inject a runtime fetch/XHR rewriter for SPA API calls. DYNAMIC import()
// calls inside the bundle use absolute paths that bypass fetch/XHR 鈥?those are
// handled by a separate root-level fallback (`forwardN8nAbsolute` below).
const N8N_HOSTS = (process.env.N8N_HOST_ADDR || 'n8n,host.docker.internal,localhost').split(',');
const N8N_PERSONAL_PROJECT_ID = process.env.N8N_PERSONAL_PROJECT_ID || 'personal';
const N8N_PROJECT_SCOPES = [
  'workflow:create', 'workflow:read', 'workflow:update', 'workflow:delete',
  'credential:create', 'credential:read', 'credential:update', 'credential:delete',
  'project:create', 'project:list', 'project:read', 'project:update', 'project:delete',
  'user:list', 'user:read',
];
function n8nPersonalProject() {
  const now = new Date(0).toISOString();
  return {
    id: N8N_PERSONAL_PROJECT_ID,
    name: 'Personal',
    icon: { type: 'icon', value: 'user' },
    type: 'personal',
    description: null,
    createdAt: now,
    updatedAt: now,
    relations: [],
    role: 'project:admin',
    scopes: N8N_PROJECT_SCOPES,
  };
}
function sendN8nJson(res, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(200, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}
function sendN8nProjectMock(req, res, targetUrl) {
  const pathOnly = targetUrl.split('?')[0];
  const project = n8nPersonalProject();
  if (/\/rest\/projects\/count$/.test(pathOnly)) {
    sendN8nJson(res, { data: { personal: 1, team: 0, public: 0 } });
    return true;
  }
  if (/\/rest\/projects\/personal$/.test(pathOnly)) {
    sendN8nJson(res, { data: project });
    return true;
  }
  if (new RegExp('/rest/projects/' + N8N_PERSONAL_PROJECT_ID + '$').test(pathOnly)) {
    sendN8nJson(res, { data: project });
    return true;
  }
  if (/\/rest\/projects\/my-projects$/.test(pathOnly)) {
    sendN8nJson(res, { data: [project] });
    return true;
  }
  if (/\/rest\/projects$/.test(pathOnly) && req.method === 'GET') {
    const wantsSearchShape = targetUrl.includes('?');
    sendN8nJson(res, wantsSearchShape ? { data: [project], count: 1 } : { data: [project] });
    return true;
  }
  return false;
}

// Shared forwarder so both /proxy/n8n and the root-level fallback share logic.
function forwardToN8n(req, res, targetUrl, rewriteHtml) {
  const n8nPort = parseInt(process.env.N8N_PORT) || 5678;
  let hostIdx = 0;

  let bodyBuf = null;
  if (req.body && req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      const s = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      bodyBuf = Buffer.from(s, 'utf8');
    } catch { bodyBuf = null; }
  }

  function attempt() {
    const host = N8N_HOSTS[hostIdx] || 'n8n';
    const target = { hostname: host, port: n8nPort, path: targetUrl, method: req.method };
    const n8nHostHeader = process.env.N8N_PROXY_HOST || 'n8n:' + n8nPort;
    target.headers = { ...req.headers, host: n8nHostHeader };
    delete target.headers.origin;
    delete target.headers.Origin;
    delete target.headers.referer;
    delete target.headers.Referer;
    delete target.headers.cookie;
    delete target.headers.Cookie;
    target.headers['x-forwarded-host'] = n8nHostHeader;
    target.headers['x-forwarded-proto'] = req.headers['x-forwarded-proto'] || 'http';
    delete target.headers['accept-encoding'];
    delete target.headers['if-none-match'];
    delete target.headers['if-modified-since'];
    if (bodyBuf) {
      target.headers['content-length'] = bodyBuf.length;
      if (!target.headers['content-type']) target.headers['content-type'] = 'application/json';
    }
    const proxyReq = httpRequest(target, (proxyRes) => {
      if ([301,302,307,308].includes(proxyRes.statusCode) && proxyRes.headers.location) {
        let loc = proxyRes.headers.location;
        if (loc.startsWith('/') && !loc.startsWith('/proxy/n8n')) loc = '/proxy/n8n' + loc;
        return res.redirect(proxyRes.statusCode, loc);
      }
      const hdrs = { ...proxyRes.headers };
      delete hdrs['x-frame-options'];
      delete hdrs['content-security-policy'];
      delete hdrs['content-security-policy-report-only'];
      delete hdrs['x-content-type-options'];
      delete hdrs['referrer-policy'];

      const ct = (hdrs['content-type'] || '').toLowerCase();

      if (/\/static\/base-path\.js($|\?)/.test(targetUrl)) {
        const body = "window.BASE_PATH = '/proxy/n8n/';\n";
        res.writeHead(200, {
          'content-type': 'text/javascript',
          'content-length': Buffer.byteLength(body),
          'cache-control': 'no-store',
        });
        return res.end(body);
      }

      // Server-side intercept: mock /rest/login and /rest/me so n8n skips auth entirely
      if (/\/rest\/(login|me)($|\?)/.test(targetUrl)) {
        const mockUser = JSON.stringify({data:{id:'1',email:'admin@n8n.io',firstName:'Admin',lastName:'User',role:'global:owner',globalRole:{name:'owner',scope:'global'},globalScopes:N8N_PROJECT_SCOPES,isPending:false,isOwner:true,signInType:'email',settings:{userActivated:true,enabled:true}}});
        res.writeHead(200, {'content-type':'application/json','content-length':Buffer.byteLength(mockUser)});
        return res.end(mockUser);
      }

      // Intercept /types/credentials 鈥?return empty array to avoid "Could not fetch credential types"
      if (/\/types\/credentials(\.json)?($|\?)/.test(targetUrl)) {
        const empty = JSON.stringify([]);
        res.writeHead(200, {'content-type':'application/json','content-length':Buffer.byteLength(empty)});
        return res.end(empty);
      }

      if (/\/rest\/module-settings($|\?)/.test(targetUrl)) {
        return sendN8nJson(res, { data: {} });
      }

      if (/\/rest\/users($|\?)/.test(targetUrl)) {
        return sendN8nJson(res, { data: { items: [], count: 0 } });
      }

      if (/\/rest\/node-translation-headers($|\?)/.test(targetUrl)) {
        return sendN8nJson(res, { data: {} });
      }

      // Intercept all /rest/* and /types/* 401s 鈥?return empty success so SPA doesn't throw
      if (/\/(rest|types)\//.test(targetUrl) && proxyRes.statusCode === 401) {
        if (sendN8nProjectMock(req, res, targetUrl)) return;
        const empty = JSON.stringify({data:[]});
        res.writeHead(200, {'content-type':'application/json','content-length':Buffer.byteLength(empty)});
        return res.end(empty);
      }

      // Server-side intercept: patch /rest/settings 鈥?add missing fields n8n v2 removed
      if (/\/rest\/settings($|\?)/.test(targetUrl) && ct.includes('application/json')) {
        const chunks = [];
        proxyRes.on('data', c => chunks.push(c));
        proxyRes.on('end', () => {
          try {
            const d = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (d && d.data) {
              if (!d.data.license) d.data.license = {planName:'Community',consumerId:''};
              if (d.data.userManagement && d.data.userManagement.enabled === undefined)
                d.data.userManagement.enabled = true;
              if (!d.data.security) d.data.security = {blockFileAccessToN8nFiles:false};
              if (!d.data.publicApi) d.data.publicApi = {enabled:false,endpoint:'api',path:'/api/',swaggerUi:{enabled:false}};
              else if (!d.data.publicApi.swaggerUi) d.data.publicApi.swaggerUi = {enabled:false};
              if (!d.data.enterprise) d.data.enterprise = {};
              if (!d.data.enterprise.projects) d.data.enterprise.projects = {team:{limit:0}};
              if (!d.data.posthog) d.data.posthog = {enabled:false};
              if (!d.data.telemetry) d.data.telemetry = {enabled:false};
              if (!d.data.banners) d.data.banners = {endpoint:'',enabled:false,dismissed:[]};
              else if (!d.data.banners.dismissed) d.data.banners.dismissed = [];
              if (!d.data.dynamicBanners) d.data.dynamicBanners = {endpoint:'',enabled:false};
              if (!d.data.versionNotifications) d.data.versionNotifications = {enabled:false,endpoint:'',infoUrl:''};
              if (!d.data.versionCli) d.data.versionCli = '1.0.0';
              if (!d.data.deployment) d.data.deployment = {type:'default'};
              delete d.data.blockFileAccessToN8nFiles;
            }
            const patched = JSON.stringify(d);
            delete hdrs['content-length'];
            res.writeHead(proxyRes.statusCode, {...hdrs,'content-type':'application/json'});
            res.end(patched);
          } catch { res.writeHead(proxyRes.statusCode, hdrs); res.end(Buffer.concat(chunks)); }
        });
        return;
      }
      // Patch n8n JS bundles: fix banners.dismissed undefined crash in router guard
      if (ct.includes('javascript') && /router-/.test(targetUrl)) {
        delete hdrs['content-length'];
        delete hdrs['transfer-encoding'];
        hdrs['cache-control'] = 'no-store';
        delete hdrs['etag'];
        const chunks = [];
        proxyRes.on('data', c => chunks.push(c));
        proxyRes.on('end', () => {
          let body = Buffer.concat(chunks).toString('utf8');
          body = body.replace(/s\.settings\.banners\.dismissed\.includes/g, '(s.settings.banners.dismissed||[]).includes');
          res.writeHead(proxyRes.statusCode, hdrs);
          res.end(body);
        });
        return;
      }
      if (rewriteHtml && ct.includes('text/html')) {
        delete hdrs['content-length'];
        delete hdrs['transfer-encoding'];
        const chunks = [];
        proxyRes.on('data', c => chunks.push(c));
        proxyRes.on('end', () => {
          let body = Buffer.concat(chunks).toString('utf8');
          // Drop any <meta name="referrer"> tag that would re-impose no-referrer
          body = body.replace(/<meta[^>]+name=["']referrer["'][^>]*>/gi, '');
          body = body.replace(new RegExp('https?://localhost:' + n8nPort, 'g'), '/proxy/n8n');
          body = body.replace(/(src|href)="\//g, '$1="/proxy/n8n/');
          body = body.replace('/proxy/n8n/static/base-path.js"', '/proxy/n8n/static/base-path.js?dashboard-proxy=1"');
          // Runtime fetch/XHR/WebSocket rewriter for SPA absolute paths
          const n8nRewriter = '<script>(function(){' +
            'var PFX="/proxy/n8n";' +
            'var PATHS=[/^\\/rest(\\/|$|\\?)/,/^\\/types(\\/|$|\\?)/,/^\\/webhook(\\/|$|\\?)/,/^\\/webhook-test(\\/|$|\\?)/,/^\\/api(\\/|$|\\?)/,/^\\/assets(\\/|$|\\?)/,/^\\/static(\\/|$|\\?)/,/^\\/form(\\/|$|\\?)/];' +
            'function rewrite(u){' +
              'if(typeof u!=="string")return u;' +
              'if(u.indexOf(PFX)===0)return u;' +
              'for(var i=0;i<PATHS.length;i++){if(PATHS[i].test(u))return PFX+u;}' +
              'return u;' +
            '}' +
            'var of=window.fetch;' +
            'window.fetch=function(input,init){' +
              'if(typeof input==="string")input=rewrite(input);' +
              'else if(input&&input.url){try{' +
                'var u=new URL(input.url,location.href);' +
                'var p=u.pathname+u.search;' +
                'var r=rewrite(p);' +
                'if(r!==p)input=new Request(u.origin+r,input);' +
              '}catch(e){}}' +
              'return of.call(this,input,init);' +
            '};' +
            'var ox=XMLHttpRequest.prototype.open;' +
            'XMLHttpRequest.prototype.open=function(m,u){' +
              'arguments[1]=rewrite(u);' +
              'return ox.apply(this,arguments);' +
            '};' +
            'if(window.WebSocket){var OW=window.WebSocket;' +
              'window.WebSocket=function(url,proto){' +
                'try{var uu=new URL(url,location.href);' +
                  'if(uu.port==="5678"||uu.pathname.indexOf("/rest/push")===0){' +
                    'var scheme=location.protocol==="https:"?"wss:":"ws:";' +
                    'url=scheme+"//"+location.host+PFX+uu.pathname+uu.search;' +
                  '}' +
                '}catch(e){}' +
                'return proto?new OW(url,proto):new OW(url);' +
              '};' +
              'window.WebSocket.prototype=OW.prototype;' +
              'window.WebSocket.CONNECTING=OW.CONNECTING;' +
              'window.WebSocket.OPEN=OW.OPEN;' +
              'window.WebSocket.CLOSING=OW.CLOSING;' +
              'window.WebSocket.CLOSED=OW.CLOSED;' +
            '}' +
            '})();<\/script>';
          const n8nAuthFix = '<script>(function(){' +
            'var MOCK_SETTINGS={data:{settingsMode:"regular",defaultLocale:"en",userManagement:{authenticationMethod:"email",showSetupOnFirstLoad:false,smtpSetup:false,enabled:true},sso:{saml:{enabled:false},ldap:{enabled:false}},authCookie:{secure:false},previewMode:false,enterprise:{sharing:false,ldap:false,saml:false,logStreaming:false,advancedExecutionFilters:false,variables:false,sourceControl:false,auditLogs:false,externalSecrets:false,showNonProdBanner:false,workflowHistory:false,debugInEditor:false,binaryDataS3:false,workerView:false,advancedPermissions:false,projects:{team:{limit:0}}},communityNodesEnabled:false,license:{planName:"Community",consumerId:""},security:{blockFileAccessToN8nFiles:false},publicApi:{enabled:false,endpoint:"api",path:"/api/",swaggerUi:{enabled:false}},posthog:{enabled:false},telemetry:{enabled:false},banners:{endpoint:"",enabled:false,dismissed:[]},dynamicBanners:{endpoint:"",enabled:false},versionNotifications:{enabled:false,endpoint:"",infoUrl:""},versionCli:"1.0.0",deployment:{type:"default"}}}; ' +
            'var PROJECT_SCOPES=["workflow:create","workflow:read","workflow:update","workflow:delete","credential:create","credential:read","credential:update","credential:delete","project:create","project:list","project:read","project:update","project:delete","user:list","user:read"];' +
            'var MOCK_PROJECT={id:"personal",name:"Personal",icon:{type:"icon",value:"user"},type:"personal",description:null,createdAt:"1970-01-01T00:00:00.000Z",updatedAt:"1970-01-01T00:00:00.000Z",relations:[],role:"project:admin",scopes:PROJECT_SCOPES}; ' +
            'var MOCK_USER={data:{id:"1",email:"admin@n8n.io",firstName:"Admin",lastName:"User",role:"global:owner",globalRole:{name:"owner",scope:"global"},globalScopes:PROJECT_SCOPES,isPending:false,isOwner:true,signInType:"email",settings:{userActivated:true,enabled:true}}}; ' +
            'var _f=window.fetch;' +
            'window.fetch=function(u,o){' +
              'var s=typeof u==="string"?u:(u&&u.url)||"";' +
              'var p=s.replace(/^https?:\\/\\/[^\\/]+/,"");' +
              'if(/\\/rest\\/(login|me)($|[?#])/.test(p)){' +
                'return Promise.resolve(new Response(JSON.stringify(MOCK_USER),{status:200,headers:{"Content-Type":"application/json"}}));' +
              '}' +
              'if(/\\/rest\\/settings($|[?#])/.test(p)){' +
                'return Promise.resolve(new Response(JSON.stringify(MOCK_SETTINGS),{status:200,headers:{"Content-Type":"application/json"}}));' +
              '}' +
              'if(/\\/rest\\/projects\\/count($|[?#])/.test(p))return Promise.resolve(new Response(JSON.stringify({data:{personal:1,team:0,public:0}}),{status:200,headers:{"Content-Type":"application/json"}}));' +
              'if(/\\/rest\\/projects\\/personal($|[?#])/.test(p))return Promise.resolve(new Response(JSON.stringify({data:MOCK_PROJECT}),{status:200,headers:{"Content-Type":"application/json"}}));' +
              'if(/\\/rest\\/projects\\/my-projects($|[?#])/.test(p))return Promise.resolve(new Response(JSON.stringify({data:[MOCK_PROJECT]}),{status:200,headers:{"Content-Type":"application/json"}}));' +
              'if(/\\/rest\\/projects($|[?#])/.test(p))return Promise.resolve(new Response(JSON.stringify(p.indexOf("?")>=0?{data:[MOCK_PROJECT],count:1}:{data:[MOCK_PROJECT]}),{status:200,headers:{"Content-Type":"application/json"}}));' +
              'return _f.apply(this,arguments);' +
            '};' +
            // Patch pinia store after it initializes to fix banners.dismissed
            'var _raf=window.requestAnimationFrame;' +
            'function patchPinia(){' +
              'try{' +
                'var p=window.__pinia;' +
                'if(!p)return setTimeout(patchPinia,50);' +
                'Object.values(p.state.value).forEach(function(s){' +
                  'if(s&&s.settings){' +
                    'if(!s.settings.banners)s.settings.banners={endpoint:"",enabled:false,dismissed:[]};' +
                    'else if(!s.settings.banners.dismissed)s.settings.banners.dismissed=[];' +
                    'if(!s.settings.versionNotifications)s.settings.versionNotifications={enabled:false,endpoint:"",infoUrl:""};' +
                    'if(!s.settings.versionCli)s.settings.versionCli="1.0.0";' +
                  '}' +
                '});' +
              '}catch(e){}' +
            '}' +
            'setTimeout(patchPinia,0);setTimeout(patchPinia,100);setTimeout(patchPinia,300);' +
          '})();<\/script>';
          const n8nLayoutFix = '<style id="dashboard-n8n-layout-fix">html,body,#app,#n8n-app{width:100%;height:100%;min-width:0;min-height:0;overflow:hidden}#n8n-app{display:grid!important;grid-template-areas:"banners banners banners" "sidebar header aside" "sidebar content aside"!important;grid-template-columns:auto 1fr auto!important;grid-template-rows:auto auto 1fr!important}.el-drawer__body{min-width:0}</style>';
          body = body.replace('</head>', n8nLayoutFix + n8nAuthFix + n8nRewriter + '</head>');
          res.writeHead(proxyRes.statusCode, hdrs);
          res.end(body);
        });
      } else {
        res.writeHead(proxyRes.statusCode, hdrs);
        proxyRes.pipe(res, { end: true });
      }
    });
    proxyReq.on('error', () => {
      if (res.headersSent) return;
      hostIdx++;
      if (hostIdx < N8N_HOSTS.length) { attempt(); return; }
      res.status(502).send('<html><body style="background:#09090f;color:#555;font-family:monospace;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:3em">&#x26A0;</div><p style="color:#aaa">n8n unreachable on :' + n8nPort + '</p><p style="font-size:12px">Ensure n8n container is running: docker compose up -d n8n</p></div></body></html>');
    });
    proxyReq.setTimeout(8000, () => { proxyReq.destroy(); });
    if (bodyBuf) proxyReq.write(bodyBuf);
    proxyReq.end();
  }
  attempt();
}

app.use('/proxy/n8n', (req, res) => {
  forwardToN8n(req, res, req.url || '/', true);
});
// (The root-level fallback for /assets /rest /webhook etc. is registered
//  near the top of this file, above express.static.)

// 鈹€鈹€ General Web Proxy 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
app.use('/proxy/web', (req, res) => {
  const targetUrl = req.query.url;
  if (!targetUrl) return res.status(400).send('Missing ?url= parameter');

  let parsed;
  try { parsed = new URL(targetUrl); } catch {
    return res.status(400).send('Invalid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return res.status(400).send('Only http/https URLs are supported');
  }

  const isHttps = parsed.protocol === 'https:';
  const doRequest = isHttps ? httpsRequest : httpRequest;

  const opts = {
    hostname: parsed.hostname,
    port: parsed.port || (isHttps ? 443 : 80),
    path: parsed.pathname + parsed.search,
    method: req.method,
    headers: { ...req.headers, host: parsed.host, referer: targetUrl, origin: parsed.origin },
  };
  delete opts.headers['accept-encoding'];
  delete opts.headers['if-none-match'];
  delete opts.headers['if-modified-since'];

  const proxyReq = doRequest(opts, (proxyRes) => {
    if ([301, 302, 307, 308].includes(proxyRes.statusCode) && proxyRes.headers.location) {
      let loc = proxyRes.headers.location;
      try { loc = new URL(loc, targetUrl).href; } catch {}
      return res.redirect(proxyRes.statusCode, '/proxy/web?url=' + encodeURIComponent(loc));
    }

    const hdrs = { ...proxyRes.headers };
    delete hdrs['x-frame-options'];
    delete hdrs['content-security-policy'];
    delete hdrs['content-security-policy-report-only'];
    delete hdrs['x-content-type-options'];

    const contentType = (hdrs['content-type'] || '').toLowerCase();
    const isHtml = contentType.includes('text/html');

    if (isHtml) {
      delete hdrs['content-length'];
      delete hdrs['transfer-encoding'];
      const chunks = [];
      proxyRes.on('data', c => chunks.push(c));
      proxyRes.on('end', () => {
        let body = Buffer.concat(chunks).toString('utf8');
        const baseTag = '<base href="' + parsed.origin + parsed.pathname.replace(/\/[^/]*$/, '/') + '">';
        if (body.includes('<head>')) {
          body = body.replace('<head>', '<head>' + baseTag);
        } else if (body.includes('<head ')) {
          body = body.replace(/<head\s[^>]*>/, '$&' + baseTag);
        } else if (body.includes('<html')) {
          body = body.replace(/<html[^>]*>/, '$&<head>' + baseTag + '</head>');
        } else {
          body = baseTag + body;
        }
        body = body.replace(
          /(<a\s[^>]*href=["'])((?:https?:)?\/\/[^"']+)(["'])/gi,
          (m, pre, url, post) => {
            try {
              const abs = new URL(url, targetUrl).href;
              return pre + '/proxy/web?url=' + encodeURIComponent(abs) + post;
            } catch { return m; }
          }
        );
        body = body.replace(
          /(<form\s[^>]*action=["'])((?:https?:)?\/\/[^"']+)(["'])/gi,
          (m, pre, url, post) => {
            try {
              const abs = new URL(url, targetUrl).href;
              return pre + '/proxy/web?url=' + encodeURIComponent(abs) + post;
            } catch { return m; }
          }
        );
        res.writeHead(proxyRes.statusCode, hdrs);
        res.end(body);
      });
    } else {
      res.writeHead(proxyRes.statusCode, hdrs);
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('error', (e) => {
    res.status(502).send('Proxy error: ' + e.message);
  });

  if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
});

// 鈹€鈹€ WebSocket upgrade proxy 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
// Express' HTTP proxies above don't handle WebSocket upgrades, so apps that
// depend on WS inside an iframe (n8n push notifications, embedded UI updates,
// OpenClaw gateway control socket) would break with "Could not connect to
// server". This attaches a raw socket handler to forward Upgrade requests.
const WS_ROUTES = [
  { prefix: '/proxy/n8n',      hosts: (process.env.N8N_HOST_ADDR || 'n8n,host.docker.internal,localhost').split(','), port: parseInt(process.env.N8N_PORT) || 5678 },
  { prefix: '/proxy/openclaw', hosts: ['localhost'], port: 18789 },
];

function tryUpgrade(req, clientSocket, head, route, hostIdx) {
  if (hostIdx >= route.hosts.length) { try { clientSocket.destroy(); } catch {} return; }
  const host = route.hosts[hostIdx];
  const targetPath = req.url.slice(route.prefix.length) || '/';
  const upstream = netConnect(route.port, host, () => {
    let headerLines = req.method + ' ' + targetPath + ' HTTP/1.1\r\n';
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === 'host') continue;
      if (Array.isArray(v)) v.forEach(vv => { headerLines += k + ': ' + vv + '\r\n'; });
      else headerLines += k + ': ' + v + '\r\n';
    }
    headerLines += 'Host: ' + host + ':' + route.port + '\r\n\r\n';
    upstream.write(headerLines);
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  upstream.on('error', () => {
    // Host unreachable: try the next one in the list (n8n has a fallback chain)
    try { upstream.destroy(); } catch {}
    tryUpgrade(req, clientSocket, head, route, hostIdx + 1);
  });
  clientSocket.on('error', () => { try { upstream.destroy(); } catch {} });
}

// 鈹€鈹€ Start server 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log('Dashboard running on http://0.0.0.0:' + PORT);
});

const ccSwitchProxyServer = createServer(handleCcSwitchProxy);
ccSwitchProxyServer.listen(CC_SWITCH_PROXY_PORT, '0.0.0.0', () => {
  console.log('CC Switch proxy running on http://0.0.0.0:' + CC_SWITCH_PROXY_PORT);
});

server.on('upgrade', (req, clientSocket, head) => {
  const route = WS_ROUTES.find(r => req.url && req.url.startsWith(r.prefix));
  if (!route) { try { clientSocket.destroy(); } catch {} return; }
  tryUpgrade(req, clientSocket, head, route, 0);
});
