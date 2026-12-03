const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({ testDir: './tests', use: { baseURL: 'http://localhost:4174', channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' }, webServer: { command: 'npm run preview -- --port 4174 --host localhost', url: 'http://localhost:4174', reuseExistingServer: false } });
