import { describe, expect, it, vi } from 'vitest'
import { deltaE2000, hexToRgb, labDistanceSquared, labToHex, rgbToLab } from '../src/core/color-space'
import { detectMode, detectionThumbnail, expandAccents } from '../src/core/detect'
import { DEFAULT_SETTINGS } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { isPaper, paperMask, quantizeColor, quantizeGray } from '../src/core/quantize'
import type { Raster } from '../src/core/quantize'
import { buildMap } from '../src/core/segment'
import type { MapRequest } from '../src/process.worker'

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

const phonePhoto = () => raster(40, 40, (x, y) => {
  if (x < 4 && y < 4) return [192, 189, 182, 255]
  if (x === 15 && y === 15) return [215, 212, 205, 255]
  if (x >= 10 && x < 30 && y >= 10 && y < 30) return [200, 28, 26, 255]
  const shade = (x + 2 * y) % 9 - 4
  return [215 + shade, 212 + shade, 205 + shade, 255]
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

  it('detecta Color si el 5 % del dibujo gris es rojo', () => {
    const source = raster(100, 100, (x, y) => x >= 20 && x < 45 && y >= 20 && y < 40
      ? [220, 30, 30, 255] : [90, 90, 90, 255])
    expect(detectMode(source)).toMatchObject({ mode: 'color', colorShare: 0.05 })
  })

  it('detecta Grises en un trazo negro sobre papel crema L* 85, b* 22', () => {
    const paper = hexToRgb(labToHex({ l: 85, a: 2, b: 22 }))
    const source = raster(100, 100, (x, y) => {
      if (x === 52 && y > 5 && y < 94) return [15, 15, 15, 255]
      return [...paper.map((channel) => channel + (x + y) % 5 - 2), 255]
    })
    expect(detectMode(source)).toMatchObject({ mode: 'grises', colorShare: 0 })
  })

  it('detecta Grises en una foto virada a sepia con croma visible', () => {
    const source = raster(100, 100, (x, y) => {
      const l = 25 + ((x * 3 + y * 5) % 51)
      return [...hexToRgb(labToHex({ l, a: 10, b: 24 + (x % 3) })), 255]
    })
    expect(detectMode(source)).toMatchObject({ mode: 'grises', colorShare: 1 })
  })

  it('detecta Color en una rosa roja saturada con pétalos de un solo tono', () => {
    const petals = [[255, 128, 128], [128, 0, 0], [225, 28, 35]]
    const source = raster(100, 100, (x, y) => {
      const petal = Math.hypot(x - 50, y - 45) < 43 && (x + y) % 8 !== 0
      return [...(petal ? petals[Math.floor((x + y) / 8) % 3] : [24, 24, 24]), 255]
    })
    expect(detectMode(source).colorShare).toBeGreaterThan(0.5)
    expect(detectMode(source).mode).toBe('color')
  })

  it('detecta Grises en un sepia con un 30 % de color y tonos atípicos', () => {
    const sepia = hexToRgb(labToHex({ l: 56, a: 10, b: 24 }))
    const source = raster(100, 100, (x) => {
      if (x === 29) return [178, 30, 180, 255]
      return x < 30 ? [...sepia, 255] : [90, 90, 90, 255]
    })
    expect(detectMode(source)).toMatchObject({ mode: 'grises', colorShare: 0.3 })
  })

  it('recupera un acento del 1 % en el mapa gris si la mancha mide al menos 1 mm²', () => {
    const highResolution = raster(400, 400, (x, y) => x >= 160 && x < 200 && y >= 160 && y < 200
      ? [225, 28, 35, 255] : [90, 90, 90, 255])
    const thumbnail = detectionThumbnail(highResolution)
    expect([thumbnail.width, thumbnail.height]).toEqual([256, 256])
    const { mode, colorShare, accents, balance } = detectMode(thumbnail)
    expect(mode).toBe('grises')
    expect(colorShare).toBeCloseTo(0.01, 3)
    expect(accents).toBeDefined()
    const fullMask = expandAccents(highResolution, thumbnail, accents!, balance)
    const map = buildMap(highResolution, mode, DEFAULT_SETTINGS, 7, fullMask)
    const expected = map.fragments.find(({ paletteIndex }) => map.palette[paletteIndex].kind === 'color')
    expect(expected?.areaMm2).toBeCloseTo(49, 0)
    expect(map.palette[expected!.paletteIndex]).toMatchObject({ hex: '#E11C23' })
    expect(detectMode(thumbnail, 0.6).accents).toBeUndefined()
  })

  it('un acento de color muy pequeño no convierte un dibujo gris en Color', () => {
    const result = detectMode(raster(100, 100, (x, y) => (x < 3 && y < 3 ? [255, 0, 0, 255] : [90, 90, 90, 255])))
    expect(result.mode).toBe('grises')
    expect(result.accents).toBeUndefined()
  })

  it('ignora píxeles transparentes y el papel blanco', () => {
    const transparent = detectMode(raster(50, 50, () => [255, 0, 0, 0]))
    expect(transparent).toMatchObject({ mode: 'grises', colorShare: 0, paperBackground: false })
    const white = detectMode(raster(50, 50, () => [255, 255, 255, 255]))
    expect(white.mode).toBe('grises')
  })

  it('reconoce papel casi blanco y neutro, no un tono claro con color', () => {
    expect(isPaper(255, 255, 255)).toBe(true)
    expect(isPaper(245, 246, 241)).toBe(true)
    expect(isPaper(250, 220, 200)).toBe(false)
    expect(isPaper(150, 150, 150)).toBe(false)
  })

  it('excluye el papel exterior del cálculo y conserva el blanco encerrado', () => {
    const source = raster(10, 10, (x, y) => {
      if (x < 2 || x > 7 || y < 2 || y > 7 || (x === 4 && y === 4)) return [255, 255, 255, 255]
      if (x === 5 && y === 5) return [200, 15, 20, 255]
      return [80, 80, 80, 255]
    })
    expect(detectMode(source).colorShare).toBe(1 / 36)
  })

  it('usa el mismo límite de alfa en detección y en ambos mapas', () => {
    const source = raster(4, 1, (x) => x < 2 ? [255, 0, 0, 127] : [70, 70, 70, 128])
    expect(detectMode(source).colorShare).toBe(0)
    for (const { indices } of [quantizeGray(source, 5, false), quantizeGray(source, 5, true), quantizeColor(source, 2, true)]) {
      expect([...indices.slice(0, 2)]).toEqual([-1, -1])
      expect(indices[2]).toBeGreaterThanOrEqual(0)
    }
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
    for (const [i, index] of indices.entries()) {
      const sample = rgbToLab(source.data[4 * i], source.data[4 * i + 1], source.data[4 * i + 2])
      const distances = palette.map((entry) => labDistanceSquared(sample, entry.kind === 'color' ? entry.lab : sample))
      expect(distances[index]).toBe(Math.min(...distances))
    }
  })

  it('«Ignorar blanco del papel» quita el fondo casi blanco conectado al borde', () => {
    const source = photo()
    const { indices } = quantizeColor(source, 4, true)
    expect(indices[0]).toBe(-1)
    expect(indices[40 * source.width + 40]).toBeGreaterThanOrEqual(0)
  })

  it('enmascara papel #F2F0EB con ruido de ±3 y conserva el blanco rodeado de tinta', () => {
    const source = raster(12, 12, (x, y) => {
      if (x === 5 && y === 5) return [255, 255, 255, 255]
      if (x > 2 && x < 9 && y > 2 && y < 9) return [90, 28, 26, 255]
      const noise = (x + 3 * y) % 7 - 3
      return [242 + noise, 240 + noise, 235 + noise, 255]
    })
    const mask = paperMask(source)
    expect(mask.reduce((sum, pixel) => sum + pixel, 0)).toBe(108)
    expect(mask[5 * source.width + 5]).toBe(0)
  })

  it('usa el papel estimado de una foto de móvil, sin eliminar áreas claras encerradas ni sombras oscuras', () => {
    const source = phonePhoto()
    expect(isPaper(215, 212, 205)).toBe(false)
    const { paperBackground, mode, paper } = detectMode(source)
    expect(paperBackground).toBe(true)
    expect(paper?.l).toBeGreaterThanOrEqual(80)
    expect(mode).toBe('color')
    const map = buildMap(source, mode, { ...DEFAULT_SETTINGS, ignoreWhite: true }, 7, undefined, paper)
    expect(map.labels[39]).toBe(0)
    expect(map.labels[0]).toBeGreaterThan(0)
    expect(map.labels[15 * 40 + 15]).toBeGreaterThan(0)
    expect(map.labels[18 * 40 + 18]).toBeGreaterThan(0)
  })

  it('el worker aplica el mismo filtro de papel al elegir Color o Automático', async () => {
    const worker = { postMessage: vi.fn(), onmessage: undefined as ((event: { data: MapRequest }) => void) | undefined }
    vi.stubGlobal('self', worker)
    try {
      await import('../src/process.worker')
      const request = { raster: phonePhoto(), settings: DEFAULT_SETTINGS, widthCm: 7, autoPaper: true }
      worker.onmessage!({ data: { ...request, mode: 'auto' } })
      worker.onmessage!({ data: { ...request, mode: 'color' } })
      const [[automatic], [manual]] = worker.postMessage.mock.calls
      expect(manual).toMatchObject({ mode: 'color', settings: { ignoreWhite: true } })
      expect(manual.map.labels[39]).toBe(0)
      expect(manual.map).toEqual(automatic.map)

      worker.onmessage!({ data: { ...request, mode: 'color', autoPaper: false } })
      expect(worker.postMessage.mock.lastCall?.[0].map.labels[39]).toBeGreaterThan(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('fusiona colores con ΔE2000 menor que 3 y conserva el color dominante', () => {
    const source = raster(8, 1, (x) => x < 4 ? [205, 41, 52, 255]
      : x < 7 ? [208, 43, 53, 255] : [60, 120, 35, 255])
    const { indices, palette } = quantizeColor(source, 3, false)
    expect(palette.map(({ hex }) => hex)).toEqual(['#3C7823', '#CD2934'])
    expect([...indices]).toEqual([1, 1, 1, 1, 1, 1, 1, 0])
  })

  it('resuelve hasta 40 colores y fusiona centros casi iguales en una foto', () => {
    const source = raster(100, 100, (x, y) => [120 + x, y < 50 ? 60 : 115, y % 50, 255])
    const small = quantizeColor(source, 2, false)
    const large = quantizeColor(source, 40, false)
    expect(small.palette).toHaveLength(2)
    expect(large.palette.length).toBeGreaterThan(16)
    expect(large.palette.length).toBeLessThan(40)
    const colors = large.palette.flatMap((entry) => entry.kind === 'color' ? [entry.lab] : [])
    for (const [i, color] of colors.entries()) {
      expect(colors.slice(0, i).every((other) => deltaE2000(color, other) >= 3)).toBe(true)
    }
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

  it('desempata por índice de paleta y conserva la primera zona si tienen la misma área', () => {
    const map = buildMap(raster(5, 1, (x) => x === 1 || x === 3 ? [255, 255, 255, 0] : [70, 70, 70, 255]),
      'grises', DEFAULT_SETTINGS, 7)
    map.palette = [
      { kind: 'color', hex: '#444444', lab: { l: 29, a: 10, b: -5 } },
      { kind: 'color', hex: '#555555', lab: { l: 29, a: 15, b: -10 } },
    ]
    map.fragments[0].paletteIndex = map.fragments[2].paletteIndex = 1
    map.fragments[1].paletteIndex = 0
    expect(applicationOrder(map).map(({ index, share, largestId }) => ({ index, share, largestId }))).toEqual([
      { index: 0, share: 1 / 3, largestId: 'F-0002' },
      { index: 1, share: 2 / 3, largestId: 'F-0001' },
    ])
  })
})
