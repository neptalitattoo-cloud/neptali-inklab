import { defineConfig } from '@playwright/test'

const port = Number(process.env.INKLAB_E2E_PORT ?? 4173)
const baseURL = `http://127.0.0.1:${port}`

// Device matrix: iPad (portrait/landscape), iPhone-size, Android-size (portrait/landscape) and desktop,
// each in Chromium (Chrome/Android engine) and WebKit (Safari/iOS engine).
const devices = {
  vertical: { viewport: { width: 834, height: 1194 } },
  horizontal: { viewport: { width: 1194, height: 834 } },
  'iphone-vertical': { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
  'iphone-horizontal': { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2 },
  'android-vertical': { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 },
  'android-horizontal': { viewport: { width: 915, height: 412 }, deviceScaleFactor: 2 },
  escritorio: { viewport: { width: 1440, height: 900 }, isMobile: false },
} as const

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: 4,
  use: {
    browserName: 'chromium',
    baseURL,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  projects: Object.entries(devices).flatMap(([name, use]) => [
    { name, use: { ...use, browserName: 'chromium' as const } },
    { name: 'webkit-' + name, use: { ...use, browserName: 'webkit' as const } },
  ]),
  webServer: {
    command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${port}`,
    url: baseURL,
  },
})
