import { describe, expect, it } from 'vitest'
import { detectMode } from '../src/core/detect'
import { DEFAULT_SETTINGS } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { isPaper, quantizeColor } from '../src/core/quantize'
import type { Raster } from '../src/core/quantize'
import { buildMap } from '../src/core/segment'

const raster = (width: number, height: number, paint: (x: number, y: number) => number[]): Raster => {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4)
  }
  return { width, height, data }
}

// A "photo" on off-white paper: three colored blobs with noise, more distinct colors than the cap.
const photo = () => raster(120, 120, (x, y) => {
  const n = (x * 7 + y * 13) % 9
  if (Math.hypot(x - 40, y - 40) < 18) return [200 + n, 40 + n, 20, 255]
  if (Math.hypot(x - 80, y - 45) < 16) return [60, 150 + n, 50 + n, 255]
  if (Math.hypot(x - 60, y - 85) < 20) return [230, 150 + n, 60, 255]
  return [244 - (n % 3), 245 - (n % 3), 240, 255]
})

describe('Detección automática Color / Grises', () => {
  it('una imagen a color se detecta como Color', () => {
    const result = detectMode(photo())
    expect(result.mode).toBe('color')
    expect(result.colorShare).toBeGreaterThan(0.3)
    expect(result.paperBackground).toBe(true)
  })

  it('un dibujo en grises (aunque tenga ruido JPEG leve) se queda en Grises', () => {
    const result = detectMode(raster(100, 100, (x, y) => {
      const v = (x * 2 + y) % 255
      return [v + 3, v, v - 2 < 0 ? 0 : v - 2, 255]
    }))
    expect(result.mode).toBe('grises')
    expect(result.colorShare).toBeLessThan(0.04)
  })

  it('un acento de color muy pequeño no convierte un dibujo gris en Color', () => {
    const result = detectMode(raster(100, 100, (x, y) => (x < 3 && y < 3 ? [255, 0, 0, 255] : [90, 90, 90, 255])))
    expect(result.mode).toBe('grises')
  })

  it('ignora píxeles transparentes y el papel blanco', () => {
    const transparent = detectMode(raster(50, 50, () => [255, 0, 0, 0]))
    expect(transparent).toMatchObject({ mode: 'grises', colorShare: 0, paperBackground: true })
    const white = detectMode(raster(50, 50, () => [255, 255, 255, 255]))
    expect(white.mode).toBe('grises')
  })

  it('reconoce papel casi blanco y neutro, no un tono claro con color', () => {
    expect(isPaper(255, 255, 255)).toBe(true)
    expect(isPaper(245, 246, 241)).toBe(true)
    expect(isPaper(250, 220, 200)).toBe(false)
    expect(isPaper(150, 150, 150)).toBe(false)
  })
})

describe('Cuantización de fotos a color', () => {
  it('cada píxel recibe el color más cercano (el fondo claro no se pinta de rojo)', () => {
    const source = photo()
    const { indices, palette } = quantizeColor(source, 4, false)
    const at = (x: number, y: number) => palette[indices[y * source.width + x]].hex
    const lab = (x: number, y: number) => {
      const entry = palette[indices[y * source.width + x]]
      return entry.kind === 'color' ? entry.lab : { l: 0, a: 0, b: 0 }
    }
    expect(lab(2, 2).l).toBeGreaterThan(90)
    expect(lab(40, 40).a).toBeGreaterThan(30) // rojo
    expect(lab(80, 45).a).toBeLessThan(-20) // verde
    expect(new Set([at(2, 2), at(40, 40), at(80, 45), at(60, 85)]).size).toBe(4)
  })

  it('«Ignorar blanco del papel» quita el fondo casi blanco conectado al borde', () => {
    const source = photo()
    const { indices } = quantizeColor(source, 4, true)
    expect(indices[0]).toBe(-1)
    expect(indices[40 * source.width + 40]).toBeGreaterThanOrEqual(0)
  })
})

describe('Orden de aplicación', () => {
  it('ordena los colores de oscuro a claro con su porcentaje y su zona más grande', () => {
    const map = buildMap(photo(), 'color', { ...DEFAULT_SETTINGS, colorLimit: 4, minAreaMm2: 0 }, 5)
    const rows = applicationOrder(map)
    expect(rows).toHaveLength(4)
    const ls = rows.map((row) => (row.entry.kind === 'color' ? row.entry.lab.l : 0))
    expect([...ls].sort((a, b) => a - b)).toEqual(ls)
    expect(rows.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1, 6)
    for (const row of rows) {
      const largest = map.fragments.find((fragment) => fragment.id === row.largestId)!
      expect(largest.paletteIndex).toBe(row.index)
      expect(map.fragments.filter((f) => f.paletteIndex === row.index).every((f) => f.pixelCount <= largest.pixelCount)).toBe(true)
    }
  })
})
