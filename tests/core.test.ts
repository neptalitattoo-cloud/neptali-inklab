import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { calculateCap } from '../src/core/caps'
import { CATALOG } from '../src/core/catalog'
import { cleanSpecks } from '../src/core/cleanup'
import { labDistanceSquared, lightness, rgbToLab } from '../src/core/color-space'
import {
  DEFAULT_CAMERA, DEFAULT_SETTINGS, getProgress, GRAY_LIMITS, pixelArea, PROJECT_VERSION, replaceMap, resizeProject, setProgress,
} from '../src/core/model'
import type { Formula, Project } from '../src/core/model'
import { grayAnchors, grayIndex, quantizeColor, quantizeGray } from '../src/core/quantize'
import type { Raster } from '../src/core/quantize'
import { buildMap, mapPixels, segment } from '../src/core/segment'

const raster = (width: number, height: number, paint: (x: number, y: number) => number[]): Raster => {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4)
  }
  return { width, height, data }
}
const gray = (value: number, alpha = 255) => [value, value, value, alpha]

describe('Grises', () => {
  it('linealiza sRGB y calcula L* con blanco D65', () => {
    expect(lightness(0, 0, 0)).toBe(0)
    expect(lightness(255, 255, 255)).toBeCloseTo(100, 8)
    expect(lightness(119, 119, 119)).toBeCloseTo(50.0344, 3)
    expect(lightness(255, 0, 0)).toBeCloseTo(53.2408, 3)
    expect(lightness(10, 10, 10)).toBeCloseTo(2.74175, 4)
  })

  it('distribuye cinco anclas uniformes y resuelve empates hacia el claro', () => {
    expect(grayAnchors(5)).toEqual([0, 2.5, 5, 7.5, 10])
    expect([100, 75, 50, 25, 0].map((l) => grayIndex(l, 5))).toEqual([0, 1, 2, 3, 4])
    expect(grayIndex(87.5, 5)).toBe(0)
    expect(grayIndex(62.5, 5)).toBe(1)
    expect(grayIndex(62.499, 5)).toBe(2)
  })

  it.each(GRAY_LIMITS)('respeta el máximo estricto de %i incluso con suavizado', (limit) => {
    const source = raster(256, 8, (x, y) => gray((x + y * 13) % 256))
    for (const smoothing of [false, true]) {
      const result = quantizeGray(source, limit, smoothing)
      expect(new Set(result.indices).size).toBe(limit)
      expect(result.palette).toHaveLength(limit)
      const map = buildMap(source, 'grises', { ...DEFAULT_SETTINGS, grayLimit: limit, smoothing }, 2)
      expect(new Set(map.fragments.map(({ paletteIndex }) => paletteIndex)).size).toBeLessThanOrEqual(limit)
    }
  })

  it('conserva los tres parches bloqueados y el canal alfa', () => {
    const source = raster(96, 42, (x, y) => {
      if (x < 4 || x >= 92 || y < 4 || y >= 38) return gray(122, 0)
      return gray(x < 32 ? 255 : x < 64 ? 119 : 0, y === 5 ? 122 : 255)
    })
    const untouched = source.data.slice()
    const result = buildMap(source, 'grises', { ...DEFAULT_SETTINGS, grayLimit: 3, smoothing: true }, 7)
    const mapped = mapPixels(result, source.data)
    expect(result.fragments.map(({ paletteIndex }) => paletteIndex)).toEqual([0, 1, 2])
    expect([...mapped.filter((_, i) => i % 4 === 3)]).toEqual([...source.data.filter((_, i) => i % 4 === 3)])
    expect(result.labels[0]).toBe(0)
    expect(source.data).toEqual(untouched)
  })

  it('un motivo monocromo ocupa un valor', () => {
    const source = raster(16, 16, () => gray(119))
    expect(new Set(quantizeGray(source, 11, true).indices)).toEqual(new Set([5]))
  })
})

describe('Limpieza de motas', () => {
  const source = raster(3, 3, (x, y) => gray(x === 1 && y === 1 ? 0 : 255))

  it('une una mota por debajo de 0,25 mm² y transfiere su área al vecino', () => {
    const widthCm = 0.1
    const mm2 = pixelArea(widthCm, source.width)
    const result = buildMap(source, 'grises', DEFAULT_SETTINGS, widthCm)
    expect(result.fragments).toHaveLength(1)
    expect(result.fragments[0]).toMatchObject({ paletteIndex: 0, pixelCount: 9, areaMm2: 9 * mm2 })
  })

  it('conserva la mota cuando el ancho real la deja por encima del mínimo', () => {
    const result = buildMap(source, 'grises', DEFAULT_SETTINGS, 0.2)
    expect(result.fragments).toHaveLength(2)
    expect(result.fragments[1].areaMm2).toBeGreaterThan(DEFAULT_SETTINGS.minAreaMm2)
  })

  it('brillo de ojo sobrevive', () => {
    const eye = raster(3, 3, (x, y) => gray(x === 1 && y === 1 ? 255 : 0))
    const result = buildMap(eye, 'grises', DEFAULT_SETTINGS, 0.1)
    expect(result.fragments).toHaveLength(2)
    const highlight = result.fragments[result.labels[4] - 1]
    expect(highlight.pixelCount).toBe(1)
    expect(highlight.areaMm2).toBeLessThan(DEFAULT_SETTINGS.minAreaMm2)
    expect(result.palette[highlight.paletteIndex]).toMatchObject({ kind: 'gris', value: 0 })
  })

  it('conserva todos los índices cuando el mínimo es cero', () => {
    const { indices } = quantizeGray(source, 5, false)
    expect(cleanSpecks(indices, 3, 0.1, 0)).toEqual(Int8Array.of(0, 0, 0, 0, 4, 0, 0, 0, 0))
  })

  it('conserva regiones aisladas que se tocan únicamente en diagonal', () => {
    const isolated = Int8Array.of(0, -1, -1, 2)
    expect(cleanSpecks(isolated, 2, 0.1, 0.25)).toEqual(isolated)
    const rasterWithAlpha = raster(2, 2, (x, y) => gray(x === 0 ? 255 : 0, x === y ? 255 : 0))
    expect([...buildMap(rasterWithAlpha, 'grises', DEFAULT_SETTINGS, 0.05).labels]).toEqual([1, 0, 0, 2])
  })

  it('elige al vecino con más borde compartido y desempata por el índice más bajo', () => {
    const longest = Int8Array.of(
      2, 2, 0,
      2, 4, 0,
      2, 2, 0,
    )
    expect(cleanSpecks(longest, 3, 1, 2)[4]).toBe(2)
    expect(longest[4]).toBe(4)

    const tied = Int8Array.of(
      2, 2, 0,
      2, 4, 0,
      2, 0, 0,
    )
    expect(cleanSpecks(tied, 3, 1, 2)[4]).toBe(0)
  })

  it('integra una cadena de tres motas aunque la zona unida siga por debajo del mínimo', () => {
    const chain = Int8Array.of(4, 4, 4, 4, 2, 1, 3)
    expect(cleanSpecks(chain, 7, 1, 4)).toEqual(Int8Array.of(4, 4, 4, 4, 4, 4, 4))
    expect(chain).toEqual(Int8Array.of(4, 4, 4, 4, 2, 1, 3))
  })

  it('resuelve un ciclo de motas con el menor índice y conserva el resultado aislado', () => {
    const cycle = Int8Array.of(3, 1, -1)
    const cleaned = cleanSpecks(cycle, 3, 1, 3)
    expect(cleaned).toEqual(Int8Array.of(1, 1, -1))
    expect(cleanSpecks(cleaned, 3, 1, 3)).toEqual(cleaned)
  })
})

describe('Fragmentación y progreso', () => {
  it('separa diagonales y no conecta filas por sus extremos', () => {
    const source = raster(2, 2, (x, y) => gray(119, x !== y ? 255 : 0))
    const result = buildMap(source, 'grises', DEFAULT_SETTINGS, 7)
    expect([...result.labels]).toEqual([0, 1, 2, 0])
    expect(result.fragments.map(({ id }) => id)).toEqual(['F-0001', 'F-0002'])
  })

  it('guarda ids deterministas, superficie, centroide y un punto interior', () => {
    const source = raster(5, 3, (x, y) => gray(119, x < 3 && !(x === 1 && y === 1) || x === 4 ? 255 : 0))
    const options = quantizeGray(source, 5, false)
    const result = segment(options, 5, 3, 7)
    const first = result.fragments[0]
    expect(result).toEqual(segment(options, 5, 3, 7))
    expect(first).toMatchObject({
      id: 'F-0001', paletteIndex: 2, pixelCount: 8, areaMm2: 8 * 14 ** 2,
      bbox: { x: 0, y: 0, width: 3, height: 3 }, centroid: { x: 1.5, y: 1.5 },
    })
    expect(result.labels[Math.floor(first.label.y) * 5 + Math.floor(first.label.x)]).toBe(1)
    expect(result.fragments[1]).toMatchObject({ id: 'F-0002', paletteIndex: 2 })
  })

  it('cambia solo el fragmento activo aunque ambos compartan tono y cap', () => {
    const source = raster(3, 1, (x) => gray(119, x === 1 ? 0 : 255))
    const map = buildMap(source, 'grises', DEFAULT_SETTINGS, 7)
    const project: Project = {
      version: PROJECT_VERSION, mode: 'grises', settings: DEFAULT_SETTINGS, widthCm: 7,
      original: { name: 'sombras.png', blob: new Blob() }, map, customInks: [],
      caps: [{ id: 'cap-1', name: 'Sombra', capacityMl: 1, fillMl: 0.8, inkId: 'sumi-1' }],
      progress: { 'F-0001': { status: 'pendiente', capId: 'cap-1' }, 'F-0002': { status: 'pendiente', capId: 'cap-1' } },
      log: [], selectedId: 'F-0001', view: 'mapa', camera: DEFAULT_CAMERA,
    }
    const updated = setProgress(project, 'F-0001', { status: 'hecho' })
    expect(getProgress(updated, 'F-0001')).toEqual({ status: 'hecho', capId: 'cap-1' })
    expect(getProgress(updated, 'F-0002')).toEqual({ status: 'pendiente', capId: 'cap-1' })
    expect(setProgress(updated, 'F-0002', { status: 'hecho' })).toBe(updated)
    expect(project.progress['F-0001'].status).toBe('pendiente')
    expect(resizeProject(updated, 14).map.fragments[0].areaMm2).toBeCloseTo(4 * map.fragments[0].areaMm2)

    const unchanged = replaceMap(updated, 'grises', DEFAULT_SETTINGS, buildMap(source, 'grises', DEFAULT_SETTINGS, 7))
    expect(unchanged.progress).toEqual(updated.progress)
    expect(unchanged.selectedId).toBe(updated.selectedId)

    const joined = raster(3, 1, () => gray(119))
    const changed = replaceMap(updated, 'grises', DEFAULT_SETTINGS, buildMap(joined, 'grises', DEFAULT_SETTINGS, 7))
    expect(changed.progress).toEqual({})
    expect(changed.selectedId).toBeNull()
  })
})

describe('Calculadora', () => {
  const greywash = [{ name: 'Negro', parts: 1 }, { name: 'Solución', parts: 3 }]

  it.each([[0.80, 0.20, 0.60], [0.60, 0.15, 0.45], [1.00, 0.25, 0.75]])(
    'divide %s ml en 1 parte de negro y 3 de solución',
    (fill, black, solution) => {
      const result = calculateCap(fill, 1, greywash)
      expect(result[0].ml).toBeCloseTo(black, 10)
      expect(result[1].ml).toBeCloseTo(solution, 10)
      expect(result.every(({ drops }) => drops === undefined)).toBe(true)
    },
  )

  it('calcula 2/5/1 partes con una fórmula ficticia de demostración', () => {
    const formula: Formula = {
      name: 'Prueba ficticia', origin: 'demostración',
      ingredients: [{ name: 'Negro', parts: 2 }, { name: 'Blanco', parts: 5 }, { name: 'Diluyente', parts: 1 }],
    }
    const results = calculateCap(0.8, 1, formula.ingredients)
    for (const [i, expected] of [0.2, 0.5, 0.1].entries()) expect(results[i].ml).toBeCloseTo(expected, 10)
  })

  it('duplica cada componente al duplicar el llenado', () => {
    const a = calculateCap(0.4, 1, greywash)
    expect(calculateCap(0.8, 1, greywash).map(({ ml }) => ml)).toEqual(a.map(({ ml }) => 2 * ml))
  })

  it('rechaza sobrellenado, cero, negativos y suma cero', () => {
    expect(() => calculateCap(1.01, 1, greywash)).toThrow(/supera/)
    expect(() => calculateCap(0, 1, greywash)).toThrow(/mayor que cero/)
    expect(() => calculateCap(-0.2, 1, greywash)).toThrow(/mayor que cero/)
    expect(() => calculateCap(0.5, 1, [{ name: 'A', parts: -1 }, { name: 'B', parts: 2 }])).toThrow(/no negativos/)
    expect(() => calculateCap(0.5, 1, [{ name: 'A', parts: 0 }])).toThrow(/suma/)
  })

  it('estima gotas únicamente para un componente con calibración', () => {
    const calibrated = [{ ...greywash[0], mlPerDrop: 0.05 }, greywash[1]]
    const result = calculateCap(0.8, 1, calibrated)
    expect(result[0].drops).toBeCloseTo(4)
    expect(result[1].drops).toBeUndefined()
    expect(() => calculateCap(0.8, 1, [{ ...greywash[0], mlPerDrop: 0 }])).toThrow(/calibración/)
  })
})

describe('Color', () => {
  it('mantiene los tres colores exactos y los dos fragmentos carbón del control', () => {
    const png = PNG.sync.read(readFileSync(new URL('../test-assets/Control_tres_colores.png', import.meta.url)))
    const source = { width: png.width, height: png.height, data: Uint8ClampedArray.from(png.data) }
    const result = buildMap(source, 'color', { ...DEFAULT_SETTINGS, colorLimit: 3, ignoreWhite: true }, 7)
    expect(result.palette.map(({ hex }) => hex)).toEqual(['#24272A', '#3D8C82', '#D84C41'])
    expect(result.palette[0]).toMatchObject({ kind: 'color', lab: rgbToLab(36, 39, 42) })
    expect(result.labels[0]).toBe(0)
    const charcoal = result.fragments.filter(({ paletteIndex }) => paletteIndex === 0)
    expect(charcoal).toHaveLength(2)
    expect(charcoal[0].id).not.toBe(charcoal[1].id)
    expect(Math.max(...charcoal.map(({ pixelCount }) => pixelCount))).toBeGreaterThan(50_000)
    expect(Math.min(...charcoal.map(({ pixelCount }) => pixelCount))).toBeLessThan(500)
    const dot = charcoal.find(({ pixelCount }) => pixelCount < 500)!
    expect(dot.areaMm2).toBeGreaterThan(DEFAULT_SETTINGS.minAreaMm2)
    expect(dot.areaMm2).toBeCloseTo(2.64, 2)
  })

  it('reduce una paleta amplia en Lab de forma determinista', () => {
    const source = raster(96, 48, (x, y) => [(x * 19) % 256, (y * 17) % 256, (x * y * 3) % 256, x === 0 ? 0 : 255])
    const first = quantizeColor(source, 8, false)
    expect(first).toEqual(quantizeColor(source, 8, false))
    expect(first.palette).toHaveLength(8)
    expect(new Set(first.indices).size).toBe(9)
    expect(first.indices[0]).toBe(-1)
    for (const entry of first.palette) {
      expect(entry.kind).toBe('color')
      if (entry.kind === 'color') expect(labDistanceSquared(entry.lab, rgbToLab(0, 0, 0))).toBeGreaterThan(0)
    }
    // Default "Cuántos colores" is 10, as in Tinta Exacta.
    const result = buildMap(source, 'color', DEFAULT_SETTINGS, 2)
    expect(DEFAULT_SETTINGS.colorLimit).toBe(10)
    expect(result.palette).toHaveLength(10)
    expect(new Set(result.fragments.map(({ paletteIndex }) => paletteIndex)).size).toBeLessThanOrEqual(10)
  })

  it('conserva el blanco encerrado y excluye el papel exterior y alfa cero', () => {
    const source = raster(5, 5, (x, y) => {
      if (x === 0 && y === 0) return gray(140, 0)
      return gray(x === 0 || y === 0 || x === 4 || y === 4 || x === 2 && y === 2 ? 255 : 0)
    })
    expect(quantizeColor(source, 3, false).indices[1]).toBe(1)
    const result = quantizeColor(source, 3, true)
    expect(result.indices[0]).toBe(-1)
    expect(result.indices[1]).toBe(-1)
    expect(result.indices[12]).toBe(1)
    expect(quantizeColor(raster(2, 2, () => gray(255)), 3, true).palette).toEqual([])
  })

  it('usa el inventario propio de Killer Ink y reserva, sin muestras medidas', () => {
    expect(CATALOG.some(({ nombre }) => /Union Black/i.test(nombre))).toBe(true)
    expect(CATALOG.some(({ nombre }) => /SUMI/i.test(nombre))).toBe(false)
    expect(CATALOG.find(({ id }) => id === 'reserva')?.tipo).toBe('reserva')
    expect(CATALOG.filter(({ tipo }) => tipo !== 'reserva').every((ink) => ink.evidencia === 'catálogo' && ink.muestras === undefined)).toBe(true)
  })
})
