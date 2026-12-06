// A1 / B16: el build publicado en GitHub Pages (base /neptali-inklab/) enlaza el manifiesto y los iconos
// con la base correcta y lleva la política de seguridad de contenido; el manifiesto usa rutas relativas.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import { CSP } from '../vite.config'

const root = new URL('..', import.meta.url).pathname
const outDir = mkdtempSync(join(tmpdir(), 'inklab-pages-'))
afterAll(() => rmSync(outDir, { recursive: true, force: true }))

describe('Build para GitHub Pages', () => {
  it('reescribe manifiesto e iconos con la base y añade la CSP', async () => {
    await build({ root, base: '/neptali-inklab/', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
    const html = readFileSync(join(outDir, 'index.html'), 'utf8')
    expect(html).toContain('<link rel="manifest" href="/neptali-inklab/manifest.webmanifest"')
    expect(html).toContain('href="/neptali-inklab/icons/icon.svg"')
    expect(html).toContain('href="/neptali-inklab/icons/apple-touch-icon.png"')
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${CSP}"`)
    const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.webmanifest'), 'utf8'))
    expect(manifest.start_url).toBe('./')
    expect(manifest.scope).toBe('./')
    for (const { src } of manifest.icons) {
      expect(src).not.toMatch(/^\//)
      expect(readFileSync(join(outDir, src)).length).toBeGreaterThan(1000)
    }
  }, 60_000)
})
