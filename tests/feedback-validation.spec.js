// @ts-check
const { test, expect } = require('@playwright/test');

const BASE = 'http://localhost:8080';

// ─── Test Point 1: UI/Interface ───────────────────────────────────────────────
test('TP1: page title is "AI Dev Console"', async ({ page }) => {
  await page.goto(BASE);
  await expect(page).toHaveTitle('AI Dev Console');
});

test('TP1: navigation sidebar shows Chinese text', async ({ page }) => {
  await page.goto(BASE);
  const sidebar = page.locator('.sidebar');
  for (const label of ['控制台', 'OpenClaw', 'CC Switch', '终端', '文件管理', '浏览器', '设置', '帮助与文档']) {
    await expect(sidebar.getByText(label, { exact: false })).toBeVisible();
  }
});

test('TP1: body font-size >= 14px', async ({ page }) => {
  await page.goto(BASE);
  const fontSize = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.body).fontSize)
  );
  expect(fontSize).toBeGreaterThanOrEqual(14);
});

// ─── Test Point 2: OpenClaw ───────────────────────────────────────────────────
test('TP2: OpenClaw iframe loads', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-openclaw').click();
  const iframe = page.locator('#fr-openclaw');
  // iframe exists in DOM (src may be about:blank until loaded)
  await expect(iframe).toBeAttached();
});

test('TP2: Settings > OpenClaw tab shows config fields', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-settings').click();
  await page.locator('#sn-openclaw-cfg').click();
  const tab = page.locator('#stab-openclaw-cfg');
  await expect(tab).toBeVisible();
  const text = await tab.textContent();
  expect(text).toMatch(/port|token|auth/i);
});

test('TP2: Settings > Environment shows OPENCLAW_GATEWAY_TOKEN as 已设置', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-settings').click();
  await page.locator('#sn-env').click();
  const tab = page.locator('#stab-env');
  await expect(tab).toBeVisible();
  // #ev-octoken shows badge 已设置 or 未设置 for OPENCLAW_GATEWAY_TOKEN
  await expect(tab.locator('#ev-octoken')).toBeVisible();
  const text = await tab.locator('#ev-octoken').textContent();
  expect(text).toContain('已设置');
});

// ─── Test Point 3: CLI Tools Settings ────────────────────────────────────────
test('TP3: Settings > Claude tab shows model input', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-settings').click();
  await page.locator('#sn-claude').click();
  const tab = page.locator('#stab-claude');
  await expect(tab).toBeVisible();
  await expect(tab.locator('#claude-model')).toBeVisible();
  await expect(tab.locator('#claude-model')).toHaveAttribute('placeholder', /claude|sonnet/i);
});

test('TP3: Settings > Codex tab shows model options', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-settings').click();
  await page.locator('#sn-codex').click();
  const tab = page.locator('#stab-codex');
  await expect(tab).toBeVisible();
  const text = await tab.textContent();
  expect(text).toMatch(/model|codex/i);
});

test('TP3: Settings > MCP tab has search input and catalog buttons', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-settings').click();
  await page.locator('#sn-mcp').click();
  const tab = page.locator('#stab-mcp');
  await expect(tab).toBeVisible();
  await expect(tab.locator('input').first()).toBeVisible();
  await expect(tab.locator('button').first()).toBeVisible();
});

test('TP3: MCP search API returns results for "playwright"', async ({ request }) => {
  const res = await request.get(`${BASE}/api/aitmpl/search?q=playwright`);
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(Array.isArray(body) ? body.length : Object.keys(body).length).toBeGreaterThan(0);
});

test('TP3: MCP install API works', async ({ request }) => {
  const res = await request.post(`${BASE}/api/aitmpl/install`, {
    data: { type: 'mcp', name: 'github', cli: 'claude' }
  });
  expect([200, 201]).toContain(res.status());
});

// ─── Test Point 4: Browser Page ───────────────────────────────────────────────
test('TP4: Browser page has URL input and bookmark buttons', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-browser').click();
  await expect(page.locator('#br-url')).toBeVisible();
  for (const port of ['18789', '15721', '7681', '8082']) {
    await expect(page.locator(`.br-bk[data-url*="${port}"]`)).toBeVisible();
  }
});

test('TP4: Entering URL and clicking Go sets iframe src to proxy', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-browser').click();
  await page.locator('#br-url').fill('http://localhost:8080');
  await page.locator('#br-go').click();
  await page.waitForTimeout(300);
  const src = await page.locator('#fr-browser').getAttribute('src');
  expect(src).toContain('/proxy/web');
});

// ─── Test Point 5: CC Switch / legacy bridge API ──────────────────────────────
test('TP5: CC Switch view loads and back button visible', async ({ page }) => {
  await page.goto(BASE);
  await page.locator('#nav-ccr').click();
  const view = page.locator('#view-ccr');
  await expect(view).toBeVisible();
  // Back button contains ← 返回
  await expect(view.getByText('返回', { exact: false })).toBeVisible();
});

test('TP5: GET /api/ccswitch/status returns expected shape', async ({ request }) => {
  const res = await request.get(`${BASE}/api/ccswitch/status`);
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body).toHaveProperty('listening');
  expect(body).toHaveProperty('config_exists');
  expect(body).toHaveProperty('ok');
});

test('TP5: POST /api/tauri/check_env_conflicts returns []', async ({ request }) => {
  const res = await request.post(`${BASE}/api/tauri/check_env_conflicts`, { data: {} });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(Array.isArray(body)).toBeTruthy();
  expect(body.length).toBe(0);
});

test('TP5: POST /api/tauri/get_providers returns expected shape', async ({ request }) => {
  const res = await request.post(`${BASE}/api/tauri/get_providers`, {
    data: { app: 'claude' }
  });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body).toHaveProperty('providers');
  expect(body).toHaveProperty('current');
});

test('TP5: add_provider then get_providers returns added provider', async ({ request }) => {
  const id = `test-${Date.now()}`;
  const addRes = await request.post(`${BASE}/api/tauri/add_provider`, {
    data: { app: 'claude', provider: { id, name: 'Test Provider', baseUrl: 'https://example.com', apiKey: 'test-key' } }
  });
  expect(addRes.ok()).toBeTruthy();

  const getRes = await request.post(`${BASE}/api/tauri/get_providers`, {
    data: { app: 'claude' }
  });
  expect(getRes.ok()).toBeTruthy();
  const body = await getRes.json();
  expect(body.providers).toHaveProperty(id);
});
