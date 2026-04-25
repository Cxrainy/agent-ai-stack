// @ts-check
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  timeout: 30000,
  retries: 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: 'http://localhost:8080',
    headless: true,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium-dashboard',
      testMatch: 'dashboard.spec.js',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'feedback-validation',
      testMatch: 'feedback-validation.spec.js',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'console-errors',
      testMatch: 'console-errors.spec.js',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
