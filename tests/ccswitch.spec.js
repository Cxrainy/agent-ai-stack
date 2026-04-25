// @ts-check
/**
 * CC-Switch 供应商管理测试 (v2)
 * 核心验证：add_provider 不再报 invoke undefined 错误
 */
const { test, expect } = require('@playwright/test');
const CC_URL = 'http://localhost:5173';

test.skip(true, 'Desktop CC Switch UI is not embedded; dashboard-hosted proxy is covered by dashboard and feedback tests.');

// Tauri v2 bridge (在所有页面JS之前注入)
const BRIDGE_SCRIPT = () => {
  if (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.__bridge__) return;
  const DASHBOARD = 'http://localhost:8080';
  const _l = new Map(), _cm = new Map(), _cb = new Map();

  function tc(cb, once) {
    const id = crypto.getRandomValues(new Uint32Array(1))[0];
    const p = '_' + id;
    Object.defineProperty(window, p, { value(r) {
      if (once) { Reflect.deleteProperty(window, p); _cb.delete(id); }
      return cb && cb(r);
    }, writable: false, configurable: true });
    _cb.set(id, { prop: p }); return id;
  }
  function urc(id) { const e = _cb.get(id); if (e) { Reflect.deleteProperty(window, e.prop); _cb.delete(id); } }
  function cfs(p) { return p || ''; }

  function hp(cmd, args) {
    if (cmd === 'plugin:event|listen') {
      const id = crypto.getRandomValues(new Uint32Array(1))[0];
      const cb = window['_' + ((args || {}).handler)];
      const ev = (args || {}).event;
      if (cb) {
        if (!_l.has(ev)) _l.set(ev, new Set());
        _l.get(ev).add(cb); _cm.set(id, { event: ev, cb });
      }
      return id;
    }
    if (cmd === 'plugin:event|unlisten') {
      const en = _cm.get((args || {}).eventId);
      if (en) { _l.get(en.event)?.delete(en.cb); _cm.delete(args.eventId); }
      return undefined;
    }
    if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_filter') {
      (_l.get(args && args.event) || new Set()).forEach(h => h({ event: args.event, payload: args.payload }));
      return undefined;
    }
    if (cmd === 'plugin:window|is_maximized' || cmd === 'plugin:window|is_minimized' || cmd === 'plugin:window|is_fullscreen') return false;
    if (cmd === 'plugin:window|is_focused' || cmd === 'plugin:window|is_visible') return true;
    if (cmd.startsWith('plugin:window|') || cmd === 'set_window_theme') return undefined;
    if (cmd === 'plugin:app|version') return '1.0.0';
    if (cmd === 'plugin:app|name') return 'CC-Switch';
    if (cmd === 'plugin:app|tauri_version') return '2.8.0';
    if (cmd === 'plugin:updater|check') throw new Error('No update available');
    if (cmd.startsWith('plugin:path|')) return '__HTTP__';
    if (cmd === 'plugin:clipboard-manager|write_text') { try { navigator.clipboard?.writeText((args||{}).text||''); } catch(e) {} return undefined; }
    if (cmd === 'plugin:clipboard-manager|read_text') return '';
    if (cmd.startsWith('plugin:shell|')) return undefined;
    if (cmd.startsWith('plugin:dialog|')) return null;
    if (cmd.startsWith('plugin:fs|')) return '__HTTP__';
    if (cmd.startsWith('plugin:')) { console.info('[Bridge] noop:', cmd); return undefined; }
    return '__HTTP__';
  }

  async function iHTTP(cmd, args) {
    const r = await fetch(DASHBOARD + '/api/tauri/' + encodeURIComponent(cmd),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args != null ? args : {}) });
    if (!r.ok) throw new Error(await r.text());
    const t = await r.text();
    if (!t || t === 'null') return undefined;
    try { return JSON.parse(t); } catch(e) { return t; }
  }

  async function invoke(cmd, args, _opts) {
    try { const l = hp(cmd, args); if (l !== '__HTTP__') return l; return await iHTTP(cmd, args); }
    catch(e) { console.warn('[Bridge]', cmd, e.message); throw e; }
  }
  async function listen(ev, h) {
    if (!_l.has(ev)) _l.set(ev, new Set()); _l.get(ev).add(h);
    return () => _l.get(ev)?.delete(h);
  }
  async function emit(ev, pl) { (_l.get(ev)||new Set()).forEach(h=>h({event:ev,payload:pl})); }

  const internals = { __bridge__: true, invoke, transformCallback: tc, unregisterCallback: urc,
    convertFileSrc: cfs, listen, emit, ipc: invoke,
    metadata: { currentWindow: { label: 'main' }, windows: [{ label: 'main' }] } };
  try { window.__TAURI_INTERNALS__ = internals; }
  catch(e) { Object.defineProperty(window,'__TAURI_INTERNALS__',{value:internals,writable:true,configurable:true}); }
  window.__TAURI__ = { invoke, transformCallback: tc, unregisterCallback: urc, convertFileSrc: cfs,
    listen, emit, core: { invoke, transformCallback: tc, unregisterCallback: urc, convertFileSrc: cfs, listen, emit } };
  console.info('[Bridge] v2 installed');
};

// 内存 mock 数据库
function makeDB() {
  return {
    providers: { claude: { providers: {}, current: '' }, codex: { providers: {}, current: '' },
                 gemini: { providers: {}, current: '' }, omo: { providers: {}, current: '' } },
    settings: { showInTray: false, minimizeToTrayOnClose: false, skipClaudeOnboarding: true },
    snippets: {},
  };
}

async function setupPage(page) {
  const db = makeDB();
  await page.route('**/api/tauri/**', async route => {
    const cmd = decodeURIComponent(route.request().url().split('/api/tauri/')[1]);
    let args = {};
    try { args = JSON.parse(route.request().postData() || '{}'); } catch {}
    let result;
    switch (cmd) {
      case 'get_providers':           result = db.providers[args.app]?.providers || {}; break;
      case 'get_current_provider':    result = db.providers[args.app]?.current || ''; break;
      case 'add_provider': {
        const { provider, app } = args;
        if (!provider) { await route.fulfill({ status: 400, body: 'provider required' }); return; }
        if (!provider.id) provider.id = 'p-' + Date.now();
        if (!db.providers[app]) db.providers[app] = { providers: {}, current: '' };
        db.providers[app].providers[provider.id] = provider;
        if (!db.providers[app].current) db.providers[app].current = provider.id;
        result = true; break;
      }
      case 'update_provider': {
        const { provider, app, originalId } = args;
        if (db.providers[app]) {
          const oldId = originalId || provider.id;
          if (oldId !== provider.id) delete db.providers[app].providers[oldId];
          db.providers[app].providers[provider.id] = provider;
        }
        result = true; break;
      }
      case 'delete_provider': {
        const { id, app } = args;
        if (db.providers[app]) delete db.providers[app].providers[id];
        result = true; break;
      }
      case 'switch_provider': {
        const { id, app } = args;
        if (db.providers[app]) db.providers[app].current = id;
        result = { warnings: [] }; break;
      }
      case 'get_settings':            result = db.settings; break;
      case 'save_settings':           db.settings = {...db.settings,...(args.settings||{})}; result = true; break;
      case 'get_migration_result':
      case 'get_skills_migration_result':
      case 'get_init_error':          result = null; break;
      case 'check_env_conflicts':
      case 'check_env_conflict':
      case 'get_failover_queue':
      case 'get_available_providers_for_failover':
      case 'get_openclaw_live_provider_ids':
      case 'get_opencode_live_provider_ids':
      case 'scan_openclaw_config_health': result = []; break;
      case 'get_auto_failover_enabled':   result = false; break;
      case 'is_portable_mode':            result = false; break;
      case 'get_proxy_status':
      case 'get_proxy_takeover_status':
      case 'get_provider_health':         result = null; break;
      case 'plugin:path|home_dir':        result = '/root'; break;
      case 'plugin:path|app_config_dir':
      case 'get_config_dir':              result = '/root/.cc-switch'; break;
      case 'import_default_config':
        result = { success: true, provider: { id: 'imported-1', name: '导入的配置', settingsConfig: {}, sortIndex: 0, createdAt: Date.now() } };
        break;
      case 'get_circuit_breaker_config':  result = { enabled: false, threshold: 5, resetMs: 60000 }; break;
      case 'get_mcp_config':              result = {}; break;
      case 'list_sessions':               result = []; break;
      case 'update_tray_menu':
      case 'update_providers_sort_order':
      case 'apply_claude_onboarding_skip':
      case 'sync_current_providers_live':  result = true; break;
      case 'get_openclaw_default_model':   result = { primary: null, fallback: [] }; break;
      default: result = null;
    }
    const body = result === true ? 'true' : result === false ? 'false'
      : result == null ? 'null' : JSON.stringify(result);
    await route.fulfill({ status: 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      body });
  });
  await page.addInitScript(BRIDGE_SCRIPT);
  await page.goto(CC_URL);
  await page.waitForTimeout(1500);
  return db;
}

// ── 测试套件 ─────────────────────────────────────────────────────
test.describe('CC-Switch 供应商管理', () => {

  test.describe('Bug 修复验证 — invoke undefined', () => {

    test('window.__TAURI_INTERNALS__ 正确安装（含 Tauri v2 必需方法）', async ({ page }) => {
      await page.addInitScript(BRIDGE_SCRIPT);
      await page.goto(CC_URL);
      await page.waitForTimeout(500);
      const r = await page.evaluate(() => {
        const ti = window.__TAURI_INTERNALS__;
        return {
          exists: !!ti, isBridge: !!(ti && ti.__bridge__),
          hasInvoke: typeof (ti && ti.invoke) === 'function',
          hasTransformCallback: typeof (ti && ti.transformCallback) === 'function',
          hasUnregisterCallback: typeof (ti && ti.unregisterCallback) === 'function',
          hasConvertFileSrc: typeof (ti && ti.convertFileSrc) === 'function',
          core_invoke: typeof (window.__TAURI__?.core?.invoke) === 'function',
        };
      });
      expect(r.exists, '__TAURI_INTERNALS__ must exist').toBe(true);
      expect(r.isBridge, '__bridge__ flag must be set').toBe(true);
      expect(r.hasInvoke, 'invoke must be function').toBe(true);
      expect(r.hasUnregisterCallback, 'unregisterCallback must be function (Tauri v2)').toBe(true);
      expect(r.hasConvertFileSrc, 'convertFileSrc must be function').toBe(true);
      expect(r.core_invoke, '__TAURI__.core.invoke must be function').toBe(true);
    });

    test('直接调用 invoke(add_provider) 不抛 TypeError', async ({ page }) => {
      await setupPage(page);
      const result = await page.evaluate(async () => {
        try {
          const res = await window.__TAURI_INTERNALS__.invoke('add_provider', {
            app: 'claude',
            provider: { id: 'direct-test-001', name: 'Anthropic 直接测试',
              category: 'custom', sortIndex: 0,
              settingsConfig: { apiKey: 'test-anthropic-key-direct' },
              createdAt: Date.now() }
          });
          return { ok: true, result: res };
        } catch(e) { return { ok: false, error: e.message }; }
      });
      expect(result.error || '', '不应报 undefined invoke 错误').not.toContain('Cannot read properties of undefined');
      expect(result.ok, 'invoke 应成功返回 true').toBe(true);
    });

    test('UI 操作添加供应商无 invoke 错误', async ({ page }) => {
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await setupPage(page);

      const addBtn = page.locator('button').filter({ hasText: /添加供应商/ }).first();
      await expect(addBtn).toBeVisible({ timeout: 5000 });
      await addBtn.click();
      await page.waitForTimeout(500);

      // 填写名称
      const inputs = page.locator('input[type="text"], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
      if (await inputs.count() > 0) await inputs.first().fill('Anthropic 官方 Claude');

      // 填写 API Key
      const apiInput = page.locator('input[type="password"], input[placeholder*="key" i], input[placeholder*="API" i]').first();
      if (await apiInput.count() > 0) await apiInput.fill('test-anthropic-key-placeholder');

      // 填写 Base URL (如果有)
      const urlInput = page.locator('input[placeholder*="url" i], input[placeholder*="URL"], input[placeholder*="endpoint" i]').first();
      if (await urlInput.count() > 0) await urlInput.fill('https://api.anthropic.com');

      // 提交
      const submitBtn = page.locator('button').filter({ hasText: /^(确认|保存|添加|确定|Save|Submit|Add|Confirm)$/i }).last();
      const altBtn = page.locator('button[type="submit"]').last();
      if (await submitBtn.count() > 0) { await submitBtn.click(); }
      else if (await altBtn.count() > 0) { await altBtn.click(); }
      await page.waitForTimeout(1000);

      const fatal = errors.filter(e => e.includes("Cannot read properties of undefined (reading 'invoke')"));
      expect(fatal, '不应出现 invoke undefined 错误：' + fatal.join('; ')).toHaveLength(0);
    });
  });

  test.describe('UI 功能验证', () => {

    test('初始渲染正常，添加供应商按钮可见', async ({ page }) => {
      await setupPage(page);
      await expect(page.locator('button').filter({ hasText: /添加供应商/ })).toBeVisible({ timeout: 5000 });
    });

    test('点击添加供应商打开对话框', async ({ page }) => {
      await setupPage(page);
      await page.locator('button').filter({ hasText: /添加供应商/ }).first().click();
      await expect(
        page.locator('[role="dialog"], [data-radix-dialog-content], form, .modal, .dialog').first()
      ).toBeVisible({ timeout: 4000 });
    });

    test('填写完整字段后提交成功', async ({ page }) => {
      await setupPage(page);
      await page.locator('button').filter({ hasText: /添加供应商/ }).first().click();
      await page.waitForTimeout(400);

      const inputs = page.locator('input[type="text"], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
      if (await inputs.count() > 0) await inputs.first().fill('测试供应商-完整流程');

      const apiInput = page.locator('input[type="password"], input[placeholder*="key" i]').first();
      if (await apiInput.count() > 0) await apiInput.fill('test-anthropic-key-complete');

      const btn = page.locator('button').filter({ hasText: /确认|保存|添加|确定|Save|Submit|Add/i }).last();
      if (await btn.count() > 0) await btn.click();
      await page.waitForTimeout(1000);

      const nameVisible = await page.locator('text=测试供应商-完整流程').isVisible().catch(() => false);
      const dialogClosed = await page.locator('[role="dialog"]').count().then(n => n === 0).catch(() => true);
      expect(nameVisible || dialogClosed, '供应商出现在列表或弹窗关闭').toBe(true);
    });

    test('可切换工具标签（Codex/Gemini）', async ({ page }) => {
      await setupPage(page);
      for (const name of ['Codex', 'Gemini', 'Omo']) {
        const tab = page.locator('button, [role="tab"]').filter({ hasText: new RegExp(name, 'i') }).first();
        if (await tab.count() > 0) {
          await tab.click();
          await page.waitForTimeout(300);
          await expect(page.locator('button').filter({ hasText: /添加供应商/ })).toBeVisible({ timeout: 3000 });
        }
      }
    });
  });
});
