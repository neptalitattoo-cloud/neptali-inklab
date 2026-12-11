// Regresiones de la cuarta auditoría del PR #8 (audit-heavy-flow-codex-4.md): Heavy Flow con el título completo
// del listado o un catalogId en mayúsculas (1), una ficha de otro producto con el nombre local «Heavy Flow» (2),
// presentaciones sin SKU de distinto tamaño (3), procedencia de fichas antiguas (4), color propio frente al valor
// de reserva de la migración (5), «Mis tintas» con nombre local y presentaciones (6) y etiquetas literales (7).
import 'fake-indexeddb/auto'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import { ALLERGY_NOTE, buildZoneCards, cardNotes, filterInkRows, inkRows, sourceText } from '../src/core/cards'
import { hexToRgb, rgbToLab } from '../src/core/color-space'
import { compareLayers, layerAssignments, parseCatalog, withCatalogReferences } from '../src/core/compare'
import { mergeInventoryIds, parseCatalogCsv, remapProjectInks } from '../src/core/import-catalog'
import {
  HEAVY_FLOW_HEX, inventoryItems, restoreInkLabels, restoreInventoryItem, type InventoryItem,
} from '../src/core/inventory'
import { DEFAULT_SETTINGS, PROJECT_VERSION, type FragmentMap, type PaletteEntry, type Project } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { decodeProjectFile, encodeProjectFile } from '../src/core/project-file'
import { recommendLayerInks } from '../src/core/recommend'
import { buildMap, segment } from '../src/core/segment'
import { ProjectStore } from '../src/persistence'

const catalog = parseCatalog(catalogSource)
const color = (hex: string): Extract<PaletteEntry, { kind: 'color' }> => ({ kind: 'color', hex, lab: rgbToLab(...hexToRgb(hex)) })
const at = '2026-12-05T10:00:00.000Z'

function mapOf(entries: PaletteEntry[]): FragmentMap {
  const indices = Int8Array.from(entries.flatMap((_, index) => [index, index]))
  return segment({ indices, palette: entries }, indices.length, 1, 7)
}

function project(): Project {
  const data = Uint8ClampedArray.of(194, 31, 46, 255, 194, 31, 46, 255, 240, 240, 240, 255, 240, 240, 240, 255)
  const map = buildMap({ data, width: 2, height: 2 }, 'color', DEFAULT_SETTINGS, 9.5)
  const png = new PNG({ width: 2, height: 2 })
  png.data.set(data)
  return {
    version: PROJECT_VERSION, mode: 'color', settings: DEFAULT_SETTINGS, widthCm: 9.5,
    original: { name: 'rojo.png', blob: new Blob([Uint8Array.from(PNG.sync.write(png))], { type: 'image/png' }) },
    map, view: 'mapa', camera: { zoom: 1, x: 0.5, y: 0.5 }, customInks: [], caps: [], progress: {}, log: [],
    selectedId: map.fragments[0].id,
  }
}

/** Proyecto con cap, zona y registro en `itemId`, guardado con `extras` y reabierto por IndexedDB. */
async function saveAndReopen(name: string, snapshot: Project, extras: InventoryItem[]) {
  await new ProjectStore(name).save(snapshot, extras)
  const store = new ProjectStore(name)
  return { back: (await store.load())!, items: await store.loadInventory() }
}

function withChoice(itemId: string, label: string): Project {
  const source = project()
  const zoneId = source.selectedId!
  source.caps = [{ id: 'cap-1', name: 'Cap', fillMl: 0.8, capacityMl: 1, inkId: itemId }]
  source.progress[zoneId] = { status: 'hecho', capId: 'cap-1', assignment: { kind: 'bote', itemId, label, at } }
  source.log = [
    { at, fragmentId: zoneId, zona: 'Zona 1', tinta: label, kind: 'bote', origin: 'imported' },
    { at, action: 'hecho', layer: source.map.fragments[0].paletteIndex, hex: HEAVY_FLOW_HEX, zoneIds: [zoneId], ink: { label, components: [{ id: itemId, parts: 1 }] } },
  ]
  return source
}

function cardsFor(snapshot: Project, items: readonly InventoryItem[]) {
  const rows = applicationOrder(snapshot.map)
  const assignments = layerAssignments(rows, snapshot.map, snapshot.log, snapshot.progress)
  const index = snapshot.map.fragments[0].paletteIndex
  return [[], catalog].map((source) => {
    const options = { rows, map: snapshot.map, items: inventoryItems(items), catalog: source, assignments }
    return {
      zone: buildZoneCards(options).find((card) => card.index === index)!,
      layer: compareLayers(options).find((layer) => layer.index === index)!,
    }
  })
}

function expectRed(item: InventoryItem) {
  expect(item).toMatchObject({ role: 'color', approxHex: HEAVY_FLOW_HEX })
  const black = color('#151515')
  expect(recommendLayerInks(black, [item]).matches.flatMap(({ components }) => components.map(({ id }) => id))).not.toContain(item.id)
  const map = mapOf([black])
  for (const source of [[], catalog]) {
    const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [item], catalog: source })
    expect(zone.own?.itemId).not.toBe(item.id)
  }
  const red = mapOf([color(HEAVY_FLOW_HEX)])
  for (const source of [[], catalog]) {
    const [zone] = buildZoneCards({ rows: applicationOrder(red), map: red, items: [item], catalog: source })
    expect(zone.own).toMatchObject({ itemId: item.id, hex: HEAVY_FLOW_HEX, red: true })
    expect(cardNotes(zone, zone.own!)).toContain(ALLERGY_NOTE)
  }
}

describe('Alta 1: Heavy Flow con el título completo del listado o un catalogId en mayúsculas', () => {
  const listing = 'Quantum Tattoo Ink (Gold Label) - Heavy Flow 30 ml'

  it('el importador de 20067eb (rol negro, sin SKU) se restaura como rojo por JSON e IndexedDB', async () => {
    const legacy = { id: 'ink-quantum-tattoo-ink-gold-label-heavy-flow-30-ml', brand: 'Quantum', name: listing, role: 'negro', origin: 'imported' } as InventoryItem
    expectRed(restoreInventoryItem(legacy))
    const snapshot = withChoice(legacy.id, `Quantum ${listing}`)
    const file = JSON.parse(await encodeProjectFile(snapshot))
    file.inventory = { extras: [legacy] }
    const decoded = decodeProjectFile(JSON.stringify(file))
    expectRed(decoded.extras[0])
    await new ProjectStore('listado-completo').saveInventory([legacy])
    const [stored] = await new ProjectStore('listado-completo').loadInventory()
    expectRed(stored)
    for (const { zone, layer } of cardsFor(decoded.project, decoded.extras)) {
      expect(zone.own).toMatchObject({ itemId: legacy.id, hex: HEAVY_FLOW_HEX, assigned: true, red: true })
      expect(cardNotes(zone, zone.own!)).toContain(ALLERGY_NOTE)
      expect(layer.mine).toMatchObject({ hex: HEAVY_FLOW_HEX, assigned: true })
    }
  })

  it('un CSV con catalogId en mayúsculas o un catalogId que no es del catálogo no desactiva el reconocimiento', () => {
    const { items } = parseCatalogCsv(`brand,name,role,catalogId\nQuantum,Heavy Flow,negro, KI-QUANTUM-HEAVY-FLOW \nQuantum Gold Label,${listing},negro,mi-bote`)
    expect(items[0].catalogId).toBe('ki-quantum-heavy-flow')
    for (const item of items) expectRed(item)
    expectRed(restoreInventoryItem({ id: 'ink-x', brand: 'Quantum', name: 'Heavy Flow', role: 'negro', origin: 'imported', catalogId: 'KI-Quantum-Heavy-Flow' }))
  })
})

describe('Alta 2: «Importar ficha» de otro producto con el nombre local «Heavy Flow»', () => {
  it('no convierte la elección roja guardada en Lining Black, también tras guardar y reabrir', async () => {
    const legacy = restoreInventoryItem({ id: 'ink-quantum-heavy-flow', brand: 'Quantum', name: 'Heavy Flow', role: 'negro', origin: 'imported' })
    expectRed(legacy)
    const { items: [lining] } = parseCatalogCsv('brand,name,catalogId,role,hex\nQuantum,Heavy Flow,ki-quantum-lining-black,negro,#141414')
    const { items: merged } = mergeInventoryIds([legacy], [lining])
    expect(merged).toHaveLength(2)
    expect(merged[0]).toEqual(legacy)
    expect(merged[1]).toMatchObject({ catalogId: 'ki-quantum-lining-black', approxHex: '#141414', role: 'negro' })
    expect(merged[1].id).not.toBe(legacy.id)
    expect(mergeInventoryIds(merged, [lining]).items).toEqual(merged)

    const { back, items } = await saveAndReopen('lining-heavy-flow', withChoice(legacy.id, 'Quantum Heavy Flow'), merged)
    expect(back.caps[0]).toMatchObject({ inkId: legacy.id })
    expect(items.find(({ id }) => id === legacy.id)).toMatchObject({ approxHex: HEAVY_FLOW_HEX, role: 'color' })
    for (const { zone, layer } of cardsFor(back, items)) {
      expect(zone.own).toMatchObject({ itemId: legacy.id, hex: HEAVY_FLOW_HEX, assigned: true, red: true })
      expect(layer.mine).toMatchObject({ hex: HEAVY_FLOW_HEX, assigned: true })
    }
  })
})

describe('Alta 3: presentaciones sin SKU de distinto tamaño', () => {
  const f15: InventoryItem = { id: 'ink-f15', brand: 'Quantum', name: 'Firestarter 15', size: '15ml', sku: 'F15', catalogId: 'ki-quantum-firestarter', role: 'color', origin: 'imported', approxHex: '#431A20', hexSource: 'propia', fromCatalog: false }
  const f30: InventoryItem = { id: 'ink-f30', brand: 'Quantum', name: 'Firestarter 30', size: '30ml', sku: 'F30', catalogId: 'ki-quantum-firestarter', role: 'color', origin: 'imported', approxHex: '#A01828', hexSource: 'propia', fromCatalog: false }
  /** Firestarter marcada en «Mis tintas» con a980a6c (sin fromCatalog ni hexSource). */
  const marked = {
    id: 'cat-ki-quantum-firestarter', brand: 'Quantum', name: 'Firestarter', size: '30 ml', role: 'color', origin: 'manual',
    approxHex: '#C21F2E', catalogId: 'ki-quantum-firestarter', searchUrl: 'https://www.killerinktattoo.de/search?sSearch=Firestarter',
  } as InventoryItem

  it.each([[[f15, f30]], [[f30, f15]]])('la copia de 30 ml va a la ficha de 30 ml sin tocar la de 15 ml (orden %#)', async (base) => {
    const snapshot = withChoice(marked.id, 'Quantum Firestarter · 30 ml')
    const file = decodeProjectFile(await encodeProjectFile(snapshot, [marked]))
    const fusion = mergeInventoryIds(base, file.extras)
    expect(fusion.ids.get(marked.id)).toBe('ink-f30')
    expect(fusion.items.find(({ id }) => id === 'ink-f15')).toEqual(f15)
    expect(fusion.items.find(({ id }) => id === 'ink-f30')).toMatchObject({ sku: 'F30', approxHex: '#A01828', hexSource: 'propia' })
    const { back, items } = await saveAndReopen('presentaciones-' + base[0].id, remapProjectInks(file.project, fusion.ids), fusion.items)
    expect(back.caps[0]).toMatchObject({ inkId: 'ink-f30' })
    expect(back.progress[back.selectedId!].assignment).toMatchObject({ itemId: 'ink-f30' })
    expect(items.find(({ id }) => id === 'ink-f15')).toEqual(f15)
  })

  it('sin tamaño y con varias presentaciones compatibles queda como ficha independiente', () => {
    const { size: _size, ...unsized } = marked
    const fusion = mergeInventoryIds([f15, f30], [unsized])
    expect(fusion.items).toHaveLength(3)
    expect(fusion.items.slice(0, 2)).toEqual([f15, f30])
    expect(fusion.ids.size).toBe(0)
  })

  it('un CSV con dos presentaciones sin SKU y tamaños distintos importa las dos', () => {
    const { items, errors } = parseCatalogCsv('brand,name,catalogId,size\nQuantum,Firestarter,ki-quantum-firestarter,15ml\nQuantum,Firestarter,ki-quantum-firestarter,30 ml')
    expect(errors).toEqual([])
    expect(items.map(({ size }) => size)).toEqual(['15ml', '30 ml'])
    expect(new Set(items.map(({ id }) => id)).size).toBe(2)
  })
})

describe('Media 4: procedencia de fichas antiguas', () => {
  const merged46 = { id: 'cat-ki-quantum-firestarter', brand: 'Quantum', name: 'Mi bote', role: 'color', origin: 'manual', catalogId: 'ki-quantum-firestarter', approxHex: '#A01828' } as InventoryItem

  it('una ficha fusionada en 46ed4cb conserva su color, sin «Versión UE» y con aviso REACH (JSON e IndexedDB)', async () => {
    const decoded = decodeProjectFile(await encodeProjectFile(project(), [merged46]))
    await new ProjectStore('procedencia-46ed4cb').saveInventory([merged46])
    const stored = await new ProjectStore('procedencia-46ed4cb').loadInventory()
    for (const [item] of [decoded.extras, stored]) {
      expect(item.fromCatalog).toBe(false)
      expect(withCatalogReferences([item], catalog)[0].approxHex).toBe('#A01828')
      const map = mapOf([color('#A01828')])
      for (const source of [[], catalog]) {
        const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [item], catalog: source })
        expect(zone.own).toMatchObject({ hex: '#A01828', source: 'propia', euVersion: false, reach: 'añadida' })
      }
    }
  })

  it('un alta antigua de «Mis tintas» (con el enlace de la tienda) sigue siendo de Killer Ink DE', () => {
    const item = restoreInventoryItem({ ...merged46, name: 'Firestarter', approxHex: '#C21F2E', searchUrl: 'https://www.killerinktattoo.de/x' })
    expect(item.fromCatalog).toBe(true)
    const map = mapOf([color('#C21F2E')])
    const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [item], catalog })
    expect(zone.own).toMatchObject({ euVersion: true })
  })

  it('Azalea con su #E87694 indicado a mano en a980a6c sigue como «Color indicado por ti» al cargar el catálogo', () => {
    const azalea = restoreInventoryItem({ id: 'ink-world-famous-limitless-azalea', brand: 'World Famous Limitless', name: 'Azalea', role: 'color', origin: 'manual', approxHex: '#E87694' })
    const map = mapOf([color('#E87694')])
    for (const source of [[], catalog]) {
      const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: withCatalogReferences([azalea], source), catalog: source })
      expect(sourceText(zone.own!)).toBe('Color indicado por ti (aprox.)')
    }
  })
})

describe('Media 5: un colorPending antiguo no borra un color propio actual', () => {
  it('conserva #A01828 al importar la copia de a980a6c del mismo bote, también tras reabrir', async () => {
    const own: InventoryItem = { id: 'ink-quantum-heavy-flow', brand: 'Quantum', name: 'Heavy Flow', role: 'color', origin: 'manual', approxHex: '#A01828', hexSource: 'propia', fromCatalog: false }
    const legacy = { id: own.id, brand: 'Quantum', name: 'Heavy Flow', role: 'color', origin: 'manual', colorPending: true } as InventoryItem
    const snapshot = withChoice(own.id, 'Quantum Heavy Flow · color por confirmar')
    const file = JSON.parse(await encodeProjectFile(snapshot))
    file.inventory = { extras: [legacy] }
    const decoded = decodeProjectFile(JSON.stringify(file))
    expect(decoded.extras[0]).toMatchObject({ approxHex: HEAVY_FLOW_HEX, hexSource: 'estimado' })
    const fusion = mergeInventoryIds([own], decoded.extras)
    expect(fusion.items).toMatchObject([{ id: own.id, approxHex: '#A01828', hexSource: 'propia' }])
    const { back, items } = await saveAndReopen('color-propio-pendiente', remapProjectInks(decoded.project, fusion.ids), fusion.items)
    for (const { zone } of cardsFor(back, items)) {
      expect(zone.own).toMatchObject({ itemId: own.id, hex: '#A01828', assigned: true })
      expect(sourceText(zone.own!)).toBe('Color indicado por ti (aprox.)')
    }
  })
})

describe('Media 6: «Mis tintas» con nombre local y varias presentaciones', () => {
  const q15: InventoryItem = { id: 'ink-q15', brand: 'Quantum', name: 'Mi bote de viaje', size: '15ml', sku: 'Q15', catalogId: 'ki-quantum-heavy-flow', role: 'color', origin: 'imported', approxHex: '#A01828', hexSource: 'propia', fromCatalog: false }
  const q30: InventoryItem = { ...q15, id: 'ink-q30', size: '30ml', sku: 'Q30' }

  it('se encuentra por el nombre local antes y después de cargar el catálogo', () => {
    for (const source of [[], catalog]) {
      expect(filterInkRows(inkRows(source, [q15], []), 'viaje').map(({ item }) => item?.id)).toEqual(['ink-q15'])
    }
  })

  it('cada presentación muestra su tamaño y su SKU y se busca por el SKU', () => {
    for (const source of [[], catalog]) {
      const rows = inkRows(source, [q15, q30], []).filter(({ item }) => item)
      expect(rows.map(({ presentation }) => presentation).sort()).toEqual(['15ml · Q15', '30ml · Q30'])
      expect(filterInkRows(rows, 'q30').map(({ item }) => item?.id)).toEqual(['ink-q30'])
    }
    expect(inkRows(catalog, [q15], []).find(({ item }) => item)?.presentation).toBeUndefined()
  })
})

describe('Baja 7: la limpieza del historial respeta las etiquetas literales de otra tinta', () => {
  it('conserva «Heavy Flow · color por confirmar» de una tinta manual y limpia la histórica de Heavy Flow', () => {
    const literal: InventoryItem = { id: 'ink-literal', brand: 'Quantum', name: 'Heavy Flow · color por confirmar', role: 'color', origin: 'manual', approxHex: '#3A6BA5', hexSource: 'propia', fromCatalog: false }
    const log = [
      { at, fragmentId: 'F-1', zona: 'F-1', tinta: 'Quantum Heavy Flow · color por confirmar', kind: 'bote' as const, origin: 'manual' as const },
      { at, fragmentId: 'F-2', zona: 'F-2', tinta: 'Quantum Gold Label Heavy Flow · 30ml · QUAGL30-HEAFLOV2 · color por confirmar', kind: 'bote' as const, origin: 'owned' as const },
    ]
    const progress = { 'F-1': { status: 'pendiente' as const, assignment: { kind: 'bote' as const, itemId: literal.id, label: 'Quantum Heavy Flow · color por confirmar', at } } }
    const restored = restoreInkLabels(progress, log, [literal])
    expect(restored.log.map((entry) => 'tinta' in entry ? entry.tinta : undefined)).toEqual(['Quantum Heavy Flow · color por confirmar', 'Quantum Gold Label Heavy Flow · 30ml · QUAGL30-HEAFLOV2'])
    expect(restored.progress['F-1'].assignment?.label).toBe('Quantum Heavy Flow · color por confirmar')
  })
})
