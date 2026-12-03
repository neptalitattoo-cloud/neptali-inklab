import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: process.env.BASE_PATH || '/',
  build: { target: 'safari15.4' },
  server: { strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
})
