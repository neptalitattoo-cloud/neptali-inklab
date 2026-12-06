import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { hexToRgb, labToHex, rgbToLab } from '../src/core/color-space'
import { formatWhen, OWNED_ITEMS, RESERVA_LABEL, type InventoryItem } from '../src/core/inventory'
import { DEFAULT_CAMERA, DEFAULT_SETTINGS, PROJECT_VERSION, type Project } from '../src/core/model'
import { applicationOrder, canUndoLayer, layerProgress, setLayerDone } from '../src/core/order'
import { recommendLayerInks } from '../src/core/recommend'
import { MIN_GAIN } from '../src/core/ink-color'
import { buildMap, fragmentAt, mapPixels } from '../src/core/segment'
import { ProjectStore } from '../src/persistence'

function fixture(): Project {
  const data = Uint8ClampedArray.of(0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 0)
  return {
    version: PROJECT_VERSION, mode: 'grises', settings: DEFAULT_SETTINGS, widthCm: 7,
    original: { name: 'motivo.png', blob: new Blob([data]) },
    map: buildMap({ data, width: 4, height: 1 }, 'grises', DEFAULT_SETTINGS, 7),
    view: 'mapa', camera: DEFAULT_CAMERA, customInks: [], caps: [], progress: {}, log: [], selectedId: null,
  }
}

const [red, blue] = ['RADEVO30-BARRED', 'RADEVO30-NICBLU'].map((sku) => OWNED_ITEMS.find((item) => item.sku === sku)!)
const black = OWNED_ITEMS.find(({ name }) => /Union Black/.test(name))!
const white = OWNED_ITEMS.find(({ name }) => /Mixing White/.test(name))!
const solution = OWNED_ITEMS.find(({ name }) => /Shading Solution/.test(name))!

const color = (hex: string) => ({ kind: 'color' as const, hex, lab: rgbToLab(...hexToRgb(hex)) })
const colorInk = (id: string, approxHex: string): InventoryItem => ({ ...red, id, name: id, approxHex })
function between(first: InventoryItem, second: InventoryItem, ratio = .5) {
  const a = color(first.approxHex!).lab, b = color(second.approxHex!).lab
  const lab = { l: a.l * ratio + b.l * (1 - ratio), a: a.a * ratio + b.a * (1 - ratio), b: a.b * ratio + b.b * (1 - ratio) }
  return { kind: 'color' as const, hex: labToHex(lab), lab }
}

describe('Cuentagotas y tintas', () => {
  it('muestrea zonas separadas con la misma capa e ignora huecos y puntos fuera del mapa', () => {
    const { map } = fixture()
    const left = fragmentAt(map, 0.9, 0.5)
    const right = fragmentAt(map, 2.1, 0.5)
    expect(left?.id).not.toBe(right?.id)
    const layer = applicationOrder(map).find(({ index }) => index === left?.paletteIndex)
    expect(layer?.zoneIds).toEqual([left?.id, right?.id])
    expect(fragmentAt(map, 3.9, 0.5)).toBeUndefined()
    expect(fragmentAt(map, -0.01, 0.5)).toBeUndefined()
    expect(fragmentAt(map, 4, 0)).toBeUndefined()
  })

  it('convierte el color a gris con la misma luminosidad conservando las zonas y su alfa', () => {
    const data = Uint8ClampedArray.of(216, 76, 65, 200, 0, 0, 0, 0)
    const map = buildMap({ data, width: 2, height: 1 }, 'color', DEFAULT_SETTINGS, 7)
    const selected = fragmentAt(map, 0, 0)
    expect([...mapPixels(map, data).slice(0, 3)]).toEqual([216, 76, 65])
    const [r, g, b, alpha, , , , background] = mapPixels(map, data, true)
    expect([g, b, alpha, background]).toEqual([r, r, 200, 0])
    expect(fragmentAt(map, 0, 0)).toBe(selected)
  })

  it('ordena por ΔE00 solo los botes disponibles con referencia y ofrece hasta dos alternativas', () => {
    const wishlist: InventoryItem = { ...red, id: 'pedido', origin: 'wishlist' }
    const entry = color(red.approxHex!)
    const exact = recommendLayerInks(entry, [red, blue, black, white, wishlist])
    expect(exact.matches).toHaveLength(3)
    expect(exact.matches[0]).toMatchObject({ label: red.name, score: 0 })
    expect(exact.matches.some(({ approximate }) => approximate)).toBe(false)
    const scores = exact.matches.map(({ score }) => score!)
    expect(scores).toEqual([...scores].sort((a, b) => a - b))
    expect(recommendLayerInks(entry, [wishlist, solution])).toEqual({ matches: [], distant: true, neutral: false, hasRecommendation: false })
  })

  it('sugiere lavados y tintas neutras para grises y colores de croma bajo, ordenados por ΔE00 (A2)', () => {
    const gray = { kind: 'gris' as const, hex: '#777777', value: 5 }
    const items = [red, blue, black, white, solution]
    for (const entry of [gray, { ...color('#807C78'), lab: { l: 50, a: 3, b: 7 } }]) {
      const { matches, neutral } = recommendLayerInks(entry, items)
      expect(neutral).toBe(true)
      // Nunca un color en una capa neutra, y todas las sugerencias llevan su ΔE00.
      expect(matches.some(({ label }) => label === red.name || label === blue.name)).toBe(false)
      expect(matches.every(({ score }) => typeof score === 'number')).toBe(true)
      expect(matches.some(({ kind }) => kind === 'lavado')).toBe(true)
      expect(matches.filter(({ kind }) => kind === 'lavado').every(({ approximate }) => approximate)).toBe(true)
      // La primera es la de menor ΔE00 (un lavado solo pasa delante si mejora al bote en MIN_GAIN).
      const [first, ...rest] = matches
      expect(rest.every(({ score }) => score! >= first.score! - MIN_GAIN)).toBe(true)
      const scores = rest.map(({ score }) => score!)
      expect(scores).toEqual([...scores].sort((a, b) => a - b))
    }
    expect(recommendLayerInks(gray, [black, white]).matches.map(({ label }) => label).sort()).toEqual([black.name, white.name].sort())
    expect(recommendLayerInks({ ...gray, value: 0, hex: '#FFFFFF' }, items).matches[0])
      .toMatchObject({ label: RESERVA_LABEL, components: [] })
  })

  it('limita las mezclas a tonos vecinos y exige una mejora de al menos MIN_GAIN ΔE00 (M3)', () => {
    const orange = colorInk('Naranja', '#FF9700')
    const green = colorInk('Verde', '#25AE38')
    const accepted = recommendLayerInks(between(red, orange), [red, orange])
    const [mix, best] = accepted.matches
    expect(mix).toMatchObject({ kind: 'mezcla', approximate: true, score: expect.closeTo(0, 1) })
    expect(mix.label).toMatch(/gota.*aproximado/)
    expect(best.score! - mix.score!).toBeGreaterThanOrEqual(MIN_GAIN)

    const rejected = recommendLayerInks(between(red, green), [red, green])
    expect(rejected.matches.some(({ approximate }) => approximate)).toBe(false)
    const close = recommendLayerInks(between(red, orange, .97), [red, orange])
    expect(close.matches[0].kind).toBe('bote')
    expect(close.matches.some(({ approximate }) => approximate)).toBe(false)
  })

  it('admite blanco, negro o diluyente con referencia como ajuste de una tinta de color', () => {
    for (const neutral of [black, white, { ...solution, approxHex: '#FDFDFD' }]) {
      const withReference = { ...neutral, approxHex: neutral.approxHex ?? (neutral.role === 'negro' ? '#000000' : '#FFFFFF') }
      const { matches } = recommendLayerInks(between(red, withReference), [red, withReference])
      expect(matches.find(({ approximate }) => approximate)?.components.map(({ id }) => id)).toEqual([red.id, neutral.id])
    }
  })
})

describe('Progreso por capa', () => {
  it('excluye el papel del contador y de las sugerencias, aunque esté marcado en un proyecto anterior', () => {
    let project = fixture()
    const layers = applicationOrder(project.map)
    const [dark, light] = layers
    expect(layerProgress(layers, project.progress)).toEqual({ done: new Set(), total: 1, next: dark })
    expect(setLayerDone(project, light, 2, true)).toBe(project)
    project.progress[light.zoneIds[0]] = { status: 'hecho', beforeLayerCheck: 'pendiente' }
    expect(layerProgress(layers, project.progress, light.index)).toEqual({ done: new Set(), total: 1, next: dark })
    project = setLayerDone(project, dark, 1, true)
    expect(layerProgress(layers, project.progress, dark.index)).toEqual({ done: new Set([dark.index]), total: 1, next: undefined })
    expect(setLayerDone(project, light, 2, false).progress[light.zoneIds[0]]).toBeUndefined()
    expect(layerProgress([], {})).toEqual({ done: new Set(), total: 0, next: undefined })
  })

  it('marca todas las zonas y deshace solo el trabajo del check, conservando caps y reservas', () => {
    const project = fixture()
    const [dark, light] = applicationOrder(project.map)
    const [left, right] = dark.zoneIds
    project.progress = { [left]: { status: 'hecho', reserve: true }, [right]: { status: 'en curso', capId: 'cap-1' } }
    const marked = setLayerDone(project, dark, 1, true)
    expect(marked.progress[left]).toEqual(project.progress[left])
    expect(marked.progress[right]).toEqual({ status: 'hecho', capId: 'cap-1', beforeLayerCheck: 'en curso' })
    expect(setLayerDone(marked, dark, 1, true)).toBe(marked)
    expect(canUndoLayer(light, marked.progress)).toBe(false)
    const undone = setLayerDone(marked, dark, 1, false)
    expect(undone.progress).toEqual(project.progress)
    expect(setLayerDone(undone, dark, 1, false)).toBe(undone)
  })

  it('recupera marca, zonas, partes y hora de Viena en IndexedDB, y puede deshacer tras recargar', async () => {
    const at = '2026-07-14T13:15:00.000Z'
    const project = fixture()
    const [dark] = applicationOrder(project.map)
    const savedInk = { label: 'Negro + blanco (2:1, aproximado)', components: [{ id: black.id, parts: 2 }, { id: white.id, parts: 1 }] }
    const store = new ProjectStore('progreso-capas')
    await store.save(setLayerDone(project, dark, 1, true, savedInk, at))
    const restored = (await new ProjectStore('progreso-capas').load())!
    expect(restored.log).toEqual([{ action: 'hecho', layer: 1, hex: dark.entry.hex, grayValue: 10, zoneIds: dark.zoneIds, ink: savedInk, at }])
    expect(formatWhen(restored.log[0].at)).toContain('15:15')
    expect(layerProgress([dark], restored.progress).done.size).toBe(1)
    expect(canUndoLayer(dark, restored.progress)).toBe(true)
    await store.save(setLayerDone(restored, dark, 1, false, undefined, at))
    const undone = (await store.load())!
    expect(undone.progress).toEqual({})
    expect(undone.log.at(-1)).toMatchObject({ action: 'deshecho', layer: 1, zoneIds: dark.zoneIds, at })
  })
})
