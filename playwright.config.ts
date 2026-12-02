import { defineConfig } from '@playwright/test'

const vertical = { viewport: { width: 834, height: 1194 } }
const horizontal = { viewport: { width: 1194, height: 834 } }

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: 2,
  use: {
    browserName: 'chromium',
    baseURL: 'http://127.0.0.1:4173',
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'vertical', use: vertical },
    { name: 'horizontal', use: horizontal },
    { name: 'webkit-vertical', use: { ...vertical, browserName: 'webkit' } },
    { name: 'webkit-horizontal', use: { ...horizontal, browserName: 'webkit' } },
  ],
  webServer: {
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173',
  },
})
