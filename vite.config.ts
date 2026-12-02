import { defineConfig } from 'vitest/config'

export default defineConfig({
  build: { target: 'safari16' },
  server: { strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
})
