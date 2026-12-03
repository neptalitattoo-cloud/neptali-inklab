import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { hexToRgb, labToHex, rgbToLab } from '../src/core/color-space'
import { formatWhen, OWNED_ITEMS, type InventoryItem } from '../src/core/inventory'
import { DEFAULT_CAMERA, DEFAULT_SETTINGS, PROJECT_VERSION, type Project } from '../src/core/model'
import { applicationOrder, canUndoLayer, layerProgress, setLayerDone } from '../src/core/order'
import { recommendLayerInks } from '../src/core/recommend'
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
const solution = OWNED_ITEMS.find(({ role }) => role === 'diluyente')!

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
    const hex = red.approxHex!
    const entry = { kind: 'color' as const, hex, lab: rgbToLab(...hexToRgb(hex)) }
    const exact = recommendLayerInks(entry, [red, blue, black, white, wishlist])
    expect(exact.bottles).toHaveLength(3)
    expect(exact.bottles[0]).toMatchObject({ label: red.name, score: 0 })
    expect(exact.mix).toBeUndefined()
    const { bottles } = recommendLayerInks(entry, [blue, black, white, wishlist, solution])
    expect(bottles.map(({ score }) => score)).toEqual([...bottles].map(({ score }) => score).sort((a, b) => a - b))
    expect(bottles.flatMap(({ components }) => components.map(({ id }) => id))).toEqual(expect.arrayContaining([blue.id, black.id, white.id]))
    expect(recommendLayerInks(entry, [wishlist, solution])).toEqual({ bottles: [], mix: undefined })
  })

  it('propone una mezcla aproximada en Lab con partes de dos tintas propias si hace falta', () => {
    const gray = { kind: 'gris' as const, hex: '#777777', value: 5 }
    const { bottles, mix } = recommendLayerInks(gray, [black, white])
    expect(bottles[0].score).toBeGreaterThan(12)
    expect(mix?.score).toBeCloseTo(0)
    expect(mix).toMatchObject({ approximate: true, hex: labToHex({ l: 50, a: 0, b: 0 }) })
    expect(mix?.label).toMatch(/1:1, aproximado/)
    expect(mix?.components).toEqual(expect.arrayContaining([{ id: black.id, parts: 1 }, { id: white.id, parts: 1 }]))
    expect(recommendLayerInks(gray, [black, { ...white, origin: 'wishlist' }, solution]).mix).toBeUndefined()
  })
})

describe('Progreso por capa', () => {
  it('calcula el total, avanza en el orden de aplicación y vuelve a las capas pendientes', () => {
    let project = fixture()
    const layers = applicationOrder(project.map)
    const [dark, light] = layers
    expect(layerProgress(layers, project.progress)).toEqual({ done: new Set(), total: 2, next: dark })
    project = setLayerDone(project, light, 2, true)
    expect(layerProgress(layers, project.progress, light.index)).toEqual({ done: new Set([light.index]), total: 2, next: dark })
    project = setLayerDone(project, dark, 1, true)
    expect(layerProgress(layers, project.progress, dark.index)).toEqual({ done: new Set([light.index, dark.index]), total: 2, next: undefined })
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
    expect(restored.log).toEqual([{ action: 'hecho', layer: 1, hex: dark.entry.hex, zoneIds: dark.zoneIds, ink: savedInk, at }])
    expect(formatWhen(restored.log[0].at)).toContain('15:15')
    expect(layerProgress([dark], restored.progress).done.size).toBe(1)
    expect(canUndoLayer(dark, restored.progress)).toBe(true)
    await store.save(setLayerDone(restored, dark, 1, false, undefined, at))
    const undone = (await store.load())!
    expect(undone.progress).toEqual({})
    expect(undone.log.at(-1)).toMatchObject({ action: 'deshecho', layer: 1, zoneIds: dark.zoneIds, at })
  })
})
