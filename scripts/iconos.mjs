#!/usr/bin/env node
// Genera los iconos de la web instalable (public/icons/*.png) a partir de la misma estrella ✦ del logotipo.
// Uso: node scripts/iconos.mjs   (los PNG generados se versionan; solo hace falta repetirlo si cambia el diseño)
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons')
mkdirSync(out, { recursive: true })

const BACKGROUND = [0x96, 0x3b, 0x28] // --accent
const STAR = [0xff, 0xfc, 0xf6] // --card

/** ¿El punto (x, y) en [-1, 1] cae dentro de la estrella de cuatro puntas? (curvas cóncavas como ✦). */
function inStar(x, y, size) {
  const ax = Math.abs(x) / size, ay = Math.abs(y) / size
  if (ax > 1 || ay > 1) return false
  // Astroide: |x|^p + |y|^p ≤ 1 con p < 1 da las puntas finas y los lados curvos.
  return ax ** 0.55 + ay ** 0.55 <= 1
}

function icon(px, { maskable = false } = {}) {
  const png = new PNG({ width: px, height: px })
  const samples = 4
  const star = maskable ? 0.52 : 0.66 // los maskable dejan margen de seguridad (círculo del 80 %)
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      let hits = 0
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = ((i + (sx + 0.5) / samples) / px) * 2 - 1
          const y = ((j + (sy + 0.5) / samples) / px) * 2 - 1
          if (inStar(x, y, star)) hits++
        }
      }
      const t = hits / samples ** 2
      const k = (j * px + i) * 4
      for (let c = 0; c < 3; c++) png.data[k + c] = Math.round(BACKGROUND[c] * (1 - t) + STAR[c] * t)
      png.data[k + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

writeFileSync(join(out, 'icon-192.png'), icon(192))
writeFileSync(join(out, 'icon-512.png'), icon(512))
writeFileSync(join(out, 'icon-maskable-512.png'), icon(512, { maskable: true }))
writeFileSync(join(out, 'apple-touch-icon.png'), icon(180))
writeFileSync(join(out, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#963b28"/><path d="M32 10 C34 26 38 30 54 32 C38 34 34 38 32 54 C30 38 26 34 10 32 C26 30 30 26 32 10 Z" fill="#fffcf6"/></svg>\n`)
console.log('Iconos en', out)
