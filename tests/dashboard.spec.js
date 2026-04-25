// @ts-check
const { test, expect } = require('@playwright/test');

const BASE_URL = 'http://localhost:8080';

test.describe('AI Dev Console', () => {

  test('页面标题正确', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page).toHaveTitle('AI Dev Console');
  });

  test('侧边栏显示品牌名和徽章', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('.sb-name')).toContainText('AI Console');
    await expect(page.locator('.sb-badge')).toContainText('DEV');
  });

  test('侧边栏包含所有导航项', async ({ page }) => {
    await page.goto(BASE_URL);
    const nav = page.locator('.sidebar .nav-item');
    // 概览：控制台 | 服务：OpenClaw/CC Switch/终端/文件管理/n8n/浏览器 | 管理：设置/帮助与文档 | 底部：主题切换
    await expect(nav).toHaveCount(10);
    await expect(page.locator('.nav-item', { hasText: '控制台' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'OpenClaw' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'CC Switch' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: '终端' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: '文件管理' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: 'n8n' })).toBeVisible();
    await expect(page.locator('.nav-item', { hasText: '设置' })).toBeVisible();
  });

  test('Header 显示 CPU / 内存 / 在线数 chip', async ({ page }) => {
    await page.goto(BASE_URL);
    const chips = page.locator('.hdr .hdr-chip');
    await expect(chips).toHaveCount(3);
    await expect(chips.nth(0)).toContainText('CPU');
    await expect(chips.nth(1)).toContainText('内存');
    await expect(chips.nth(2)).toContainText('在线');
  });

  test('控制台统计卡片显示 CPU / 内存 / 磁盘', async ({ page }) => {
    await page.goto(BASE_URL);
    const cards = page.locator('.stat-row .stat-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0)).toContainText('CPU');
    await expect(cards.nth(1)).toContainText('内存');
    await expect(cards.nth(2)).toContainText('磁盘');
  });

  test('首页显示 5 张服务卡片', async ({ page }) => {
    await page.goto(BASE_URL);
    const cards = page.locator('.svc-grid .svc-card');
    await expect(cards).toHaveCount(5);
  });

  test('服务计数徽章与实际卡片数一致', async ({ page }) => {
    await page.goto(BASE_URL);
    const badge = page.locator('#svc-count');
    await expect(badge).toHaveText('5 个服务');
  });

  test('OpenClaw 卡片内容正确', async ({ page }) => {
    await page.goto(BASE_URL);
    const card = page.locator('#card-openclaw');
    await expect(card).toContainText('OpenClaw');
    await expect(card).toContainText(':18789');
  });

  test('CC Switch 卡片内容正确', async ({ page }) => {
    await page.goto(BASE_URL);
    const card = page.locator('#card-ccr');
    await expect(card).toContainText('CC Switch');
    await expect(card).toContainText(':15721');
    await expect(card).toContainText('CLI Proxy');
  });

  test('终端 / 文件管理 / n8n 卡片显示', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('#card-terminal')).toContainText(':7681');
    await expect(page.locator('#card-filebrowser')).toContainText(':8082');
    await expect(page.locator('#card-n8n')).toContainText(':5678');
  });

  test('资源监控行显示 CPU / MEM / DISK', async ({ page }) => {
    await page.goto(BASE_URL);
    const rows = page.locator('.res-card .res-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('CPU');
    await expect(rows.nth(1)).toContainText('MEM');
    await expect(rows.nth(2)).toContainText('DISK');
  });

  test('/api/stats 返回有效 CPU/MEM/DISK 结构', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/stats`);
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    expect(json).toHaveProperty('cpu.percent');
    expect(json).toHaveProperty('mem.percent');
    expect(json).toHaveProperty('disk.percent');
  });

  test('/api/stats 返回非零内存（验证正则修复）', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/stats`);
    const json = await res.json();
    // 修复前 mem.total == "0 KB"；修复后应为 GB 级别
    expect(json.mem.total).not.toBe('0 KB');
    expect(json.mem.percent).toBeGreaterThan(0);
  });

  test('/api/health 返回所有服务状态', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/health`);
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    for (const key of ['openclaw', 'ccswitch', 'n8n', 'terminal', 'filebrowser']) {
      expect(json).toHaveProperty(key);
      expect(typeof json[key]).toBe('boolean');
    }
  });

  test('/api/config 返回端口配置', async ({ request }) => {
    const res = await request.get(`${BASE_URL}/api/config`);
    expect(res.ok()).toBeTruthy();
    const json = await res.json();
    expect(json.openclawPort).toBe(18789);
    expect(json.ccSwitchPort).toBe(15721);
    expect(json.terminalPort).toBe(7681);
    expect(json.fileBrowserPort).toBe(8082);
  });

  test('点击 OpenClaw 导航切换到 OpenClaw 视图', async ({ page }) => {
    await page.goto(BASE_URL);
    await page.locator('.nav-item', { hasText: 'OpenClaw' }).click();
    await expect(page.locator('.hdr-title')).toContainText('OpenClaw');
  });

  test('点击终端导航切换到 Terminal 视图', async ({ page }) => {
    await page.goto(BASE_URL);
    await page.locator('.nav-item', { hasText: '终端' }).click();
    await expect(page.locator('.hdr-title')).toContainText('Terminal');
  });

  test('主题切换：dark -> light', async ({ page }) => {
    await page.goto(BASE_URL);
    // 初始为 dark
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // 点击底部主题切换
    await page.locator('.sb-footer .nav-item').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

});
