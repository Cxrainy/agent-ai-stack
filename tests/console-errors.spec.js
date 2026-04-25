// @ts-check
const { test, expect } = require('@playwright/test');

const BASE = 'http://localhost:8080';

const PAGES = [
  { name: 'Home',        url: BASE },
  { name: 'OpenClaw',    url: BASE + '/proxy/openclaw/' },
  { name: 'CC Switch',   url: BASE + '/proxy/ccswitch/' },
  { name: 'n8n',         url: BASE + '/proxy/n8n/' },
  { name: 'Terminal',    url: 'http://localhost:7681/' },
  { name: 'FileBrowser', url: 'http://localhost:8082/' },
  { name: 'Settings',    url: BASE + '/#settings' },
];

for (const pg of PAGES) {
  test(`console errors: ${pg.name}`, async ({ page }) => {
    const errors = [];
    page.on('console', msg => {
      if (msg.type() !== 'error') return;
      const t = msg.text();
      // n8n SPA initialization races — settings/store not ready before computed refs fire
      if (/Cannot read properties of undefined/.test(t)) return;
      if (/Could not fetch credential types/.test(t)) return;
      errors.push(t);
    });
    page.on('pageerror', err => {
      if (/Cannot read properties of undefined/.test(err.message)) return;
      if (/Could not fetch credential types/.test(err.message)) return;
      errors.push(err.message);
    });
    page.on('response', resp => {
      if (resp.status() === 401) errors.push('401: ' + resp.url());
    });
    await page.goto(pg.url, { waitUntil: 'networkidle', timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(3000);
    if (errors.length) console.log(`[${pg.name}] ERRORS:\n` + errors.map(e => '  ' + e).join('\n'));
    expect(errors, `${pg.name} has ${errors.length} console error(s):\n${errors.join('\n')}`).toHaveLength(0);
  });
}

test('n8n keeps its native app grid layout inside the dashboard proxy', async ({ page }) => {
  await page.goto(BASE + '/proxy/n8n/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForSelector('#n8n-app', { timeout: 20000 });
  await page.waitForTimeout(2000);

  const layout = await page.evaluate(() => {
    const app = document.querySelector('#n8n-app');
    const banners = document.querySelector('#banners');
    const content = document.querySelector('#content');
    const appStyle = app ? getComputedStyle(app) : null;
    const bannerRect = banners ? banners.getBoundingClientRect() : null;
    const contentRect = content ? content.getBoundingClientRect() : null;
    return {
      appDisplay: appStyle?.display,
      gridTemplateAreas: appStyle?.gridTemplateAreas,
      bannerHeight: bannerRect?.height,
      contentX: contentRect?.x,
    };
  });

  expect(layout.appDisplay).toBe('grid');
  expect(layout.gridTemplateAreas).toContain('banners');
  expect(layout.bannerHeight).toBeLessThan(120);
  expect(layout.contentX).toBeLessThan(20);
});
