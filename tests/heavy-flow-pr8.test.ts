// Regresiones de la auditoría del PR #8 (Quantum Heavy Flow es roja): inventarios antiguos sin SKU (1),
// fusión de ids al importar un proyecto (2), botes desmarcados hoy que no son «Por comprar» (3), alergia en
// mezclas (4), recorte solo de etiquetas históricas (5), confianza sin catálogo y en el PNG (6) y «más
// cercana» con los mismos candidatos que el catálogo (7).
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import { ALLERGY_NOTE, buildZoneCards, cardNotes, sourceText } from '../src/core/cards'
import { hexToRgb, rgbToLab } from '../src/core/color-space'
import { compareLayers, layerAssignments, minePick, parseCatalog, withCatalogReferences } from '../src/core/compare'
import { mergeInventoryIds, parseCatalogCsv, parseCatalogJson, remapProjectInks } from '../src/core/import-catalog'
import {
  HEAVY_FLOW_HEX, HEAVY_FLOW_ID, inventoryItems, OWNED_ITEMS, restoreInkLabels, restoreInventoryItem, type InventoryItem,
} from '../src/core/inventory'
import { DEFAULT_SETTINGS, PROJECT_VERSION, type FragmentMap, type PaletteEntry, type Project } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { decodeProjectFile, encodeProjectFile } from '../src/core/project-file'
import { recommendLayerInks } from '../src/core/recommend'
import { buildMap } from '../src/core/segment'
import { ProjectStore } from '../src/persistence'

const catalog = parseCatalog(catalogSource)
const references = withCatalogReferences(OWNED_ITEMS, catalog)
const heavyFlow = OWNED_ITEMS.find(({ id }) => id === HEAVY_FLOW_ID)!
const unionBlack = OWNED_ITEMS.find(({ name }) => /union black/i.test(name))!
const color = (hex: string): Extract<PaletteEntry, { kind: 'color' }> => ({ kind: 'color', hex, lab: rgbToLab(...hexToRgb(hex)) })

function mapOf(entries: PaletteEntry[]): FragmentMap {
  const data = Uint8ClampedArray.from(entries.flatMap(({ hex }) => [...hexToRgb(hex), 255, ...hexToRgb(hex), 255]))
  return buildMap({ data, width: entries.length * 2, height: 1 }, 'color', { ...DEFAULT_SETTINGS, colorLimit: 40, minAreaMm2: 0 }, 7)
}

/** Heavy Flow tal como la guardaba el importador de 20067eb: sin SKU, id por el nombre y rol negro. */
const legacyImported = { id: 'ink-heavy-flow', brand: 'Quantum Gold Label', name: 'Heavy Flow', role: 'negro', origin: 'imported' } as InventoryItem

/** Comprueba que una Heavy Flow resuelta nunca se sugiere en negros ni grises y sí en un rojo. */
function expectRedNeverBlack(item: InventoryItem) {
  expect(item).toMatchObject({ role: 'color', approxHex: HEAVY_FLOW_HEX })
  for (const entry of [color('#151515'), { kind: 'gris', value: 5, hex: '#777777' } as PaletteEntry]) {
    expect(recommendLayerInks(entry, [item]).matches.flatMap(({ components }) => components.map(({ id }) => id))).not.toContain(item.id)
    const map = mapOf([entry])
    for (const source of [[], catalog]) {
      const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [item], catalog: source })
      expect(zone.own?.itemId).not.toBe(item.id)
      expect(zone.buy?.catalogId).not.toBe('ki-quantum-heavy-flow')
    }
  }
  const map = mapOf([color('#C21F2E')])
  for (const source of [[], catalog]) {
    const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [item], catalog: source })
    expect(zone.own).toMatchObject({ itemId: item.id, hex: HEAVY_FLOW_HEX, source: 'estimado', confidence: 'baja', red: true })
    expect(zone.own!.lab).not.toEqual(rgbToLab(...hexToRgb('#151515')))
  }
}

function project(): Project {
  const data = Uint8ClampedArray.of(194, 31, 46, 255, 194, 31, 46, 255, 240, 240, 240, 255, 240, 240, 240, 255)
  const map = buildMap({ data, width: 2, height: 2 }, 'color', DEFAULT_SETTINGS, 9.5)
  return {
    version: PROJECT_VERSION, mode: 'color', settings: DEFAULT_SETTINGS, widthCm: 9.5,
    original: { name: 'rojo.png', blob: new Blob([Uint8Array.of(137, 80, 78, 71, 1, 2, 3)], { type: 'image/png' }) },
    map, view: 'mapa', camera: { zoom: 1, x: 0.5, y: 0.5 }, customInks: [], caps: [], progress: {}, log: [],
    selectedId: map.fragments[0].id,
  }
}

describe('Hallazgo 1: Heavy Flow sin SKU de inventarios y proyectos antiguos', () => {
  it('el ítem del importador antiguo (rol negro) se restaura como rojo con su id histórico', () => {
    const restored = restoreInventoryItem(legacyImported)
    expect(restored.id).toBe('ink-heavy-flow')
    expectRedNeverBlack(restored)
    // También cuando llega al inventario sin pasar por la restauración.
    expect(inventoryItems([legacyImported]).find(({ id }) => id === 'ink-heavy-flow')).toMatchObject({ role: 'color', approxHex: HEAVY_FLOW_HEX })
  })

  it('un CSV o JSON con role=negro (con o sin SKU) importa Heavy Flow como rojo', () => {
    const csv = parseCatalogCsv('brand,name,role,sku\nQuantum Gold Label,Heavy Flow,negro,\nQuantum,Bote,negro,QUAGL30-HEAFLOV2').items
    const json = parseCatalogJson('[{"brand":"Quantum","name":"Heavy Flow 30 ml","role":"negro","hex":"#151515"}]').items
    expect(csv).toHaveLength(2)
    for (const item of [...csv, ...json]) expectRedNeverBlack(item)
    // Un color propio no neutro indicado por ti se respeta.
    const [own] = parseCatalogJson('[{"brand":"Quantum","name":"Heavy Flow","hex":"#a01828"}]').items
    expect(own).toMatchObject({ role: 'color', approxHex: '#A01828' })
  })

  it('restaura desde IndexedDB el inventario antiguo (rol negro y colorPending sin hex)', async () => {
    const pending = { id: 'cat-ki-quantum-heavy-flow', brand: 'Quantum Gold Label', name: 'Heavy Flow', role: 'color', origin: 'manual', catalogId: 'ki-quantum-heavy-flow', colorPending: true } as InventoryItem
    await new ProjectStore('heavy-flow-legacy').saveInventory([legacyImported, pending])
    const restored = await new ProjectStore('heavy-flow-legacy').loadInventory()
    expect(restored.map(({ id }) => id)).toEqual(['ink-heavy-flow', 'cat-ki-quantum-heavy-flow'])
    for (const item of restored) {
      expect(item).not.toHaveProperty('colorPending')
      expectRedNeverBlack(item)
    }
  })

  it('restaura desde el JSON del proyecto y la elección de un extra con colorPending sin hex no se ignora sin catálogo', async () => {
    const original = project()
    const id = original.selectedId!
    const at = '2026-12-05T10:00:00.000Z'
    const label = 'Quantum Gold Label Heavy Flow'
    original.progress[id] = { status: 'pendiente', assignment: { kind: 'bote', itemId: 'ink-heavy-flow', label, at } }
    const file = JSON.parse(await encodeProjectFile(original))
    file.inventory = { extras: [legacyImported, { ...legacyImported, id: 'ink-heavy-flow-pendiente', role: 'color', colorPending: true }] }
    const { project: back, extras } = decodeProjectFile(JSON.stringify(file))
    expect(extras.map(({ id }) => id)).toEqual(['ink-heavy-flow', 'ink-heavy-flow-pendiente'])
    for (const item of extras) expectRedNeverBlack(item)
    const items = inventoryItems(extras)
    const pick = minePick(color('#C21F2E'), items, { label, components: [{ id: 'ink-heavy-flow-pendiente', parts: 1 }] })
    expect(pick).toMatchObject({ assigned: true, hex: HEAVY_FLOW_HEX })
    expect(pick.ignoredChoice).toBeUndefined()
    expect(back.progress[id].assignment).toMatchObject({ itemId: 'ink-heavy-flow', label })
  })
})

describe('Hallazgo 2: importar un proyecto cuyas tintas se fusionan con otro id local', () => {
  it('traduce cap, zona y registro al id local y la carta conserva la elección', async () => {
    const original = project()
    const id = original.selectedId!
    const at = '2026-12-05T10:00:00.000Z'
    const label = 'Quantum Gold Label Heavy Flow'
    const ink = { label, components: [{ id: 'ink-heavy-flow', parts: 1 }] }
    original.customInks = []
    original.caps = [{ id: 'cap-1', name: 'Rojo', fillMl: 0.8, capacityMl: 1, inkId: 'ink-heavy-flow' }]
    original.progress[id] = { status: 'hecho', capId: 'cap-1', assignment: { kind: 'bote', itemId: 'ink-heavy-flow', label, at } }
    original.log = [
      { at, fragmentId: id, zona: 'Zona 1', tinta: label, kind: 'bote', origin: 'imported' },
      { at, action: 'hecho', layer: original.map.fragments[0].paletteIndex, hex: '#C21F2E', zoneIds: [id], ink },
    ]
    const decoded = decodeProjectFile(await encodeProjectFile(original, [legacyImported]))
    const local = restoreInventoryItem({ id: 'ink-quantum-gold-label-heavy-flow', brand: 'Quantum Gold Label', name: 'Heavy Flow', role: 'color', origin: 'imported' })

    const { items: merged, ids } = mergeInventoryIds([local], decoded.extras)
    expect(merged.map(({ id }) => id)).toEqual([local.id])
    expect(ids.get('ink-heavy-flow')).toBe(local.id)
    const imported = remapProjectInks(decoded.project, ids)
    expect(imported.caps[0]).toMatchObject({ inkId: local.id })
    expect(imported.progress[id].assignment).toMatchObject({ itemId: local.id, label })
    expect(imported.log[1]).toMatchObject({ ink: { label, components: [{ id: local.id, parts: 1 }] } })
    // Sin traducción, la elección apuntaría a un bote inexistente.
    expect(remapProjectInks(decoded.project, new Map())).toBe(decoded.project)

    const items = inventoryItems(merged)
    const rows = applicationOrder(imported.map)
    const assignments = layerAssignments(rows, imported.map, imported.log, imported.progress)
    for (const source of [[], catalog]) {
      const zone = buildZoneCards({ rows, map: imported.map, items, catalog: source, assignments })
        .find(({ index }) => index === imported.map.fragments[0].paletteIndex)!
      expect(zone.choice).toMatchObject({ kind: 'tinta', ignored: false })
      expect(zone.own).toMatchObject({ itemId: local.id, assigned: true, hex: HEAVY_FLOW_HEX })
    }
  })
})

describe('Hallazgo 3: un bote propio desmarcado hoy nunca sale «Por comprar»', () => {
  const firestarter: InventoryItem = { id: 'ink-quantum-gold-label-firestarter', brand: 'Quantum Gold Label', name: 'Firestarter', role: 'color', origin: 'manual', approxHex: '#8F1627' }
  const map = mapOf([color('#C21F2E')])
  const rows = applicationOrder(map)
  const available = [firestarter]
  const inventory = [...OWNED_ITEMS, firestarter]

  it('en las cartas', () => {
    // Antes del arreglo (solo lo disponible hoy) proponía comprar Heavy Flow.
    expect(buildZoneCards({ rows, map, items: available, catalog })[0].buy?.catalogId).toBe('ki-quantum-heavy-flow')
    const [zone] = buildZoneCards({ rows, map, items: available, catalog, inventory })
    expect(zone.own?.itemId).toBe(firestarter.id)
    expect(zone.buy?.catalogId).not.toBe('ki-quantum-heavy-flow')
    expect(zone.buy?.name ?? '').not.toMatch(/heavy flow|barcelona red/i)
  })

  it('en la comparación', () => {
    expect(compareLayers({ rows, map, items: available, catalog })[0].catalog.catalog?.id).toBe('ki-quantum-heavy-flow')
    const [layer] = compareLayers({ rows, map, items: available, catalog, inventory })
    expect(layer.catalog.catalog?.id).not.toBe('ki-quantum-heavy-flow')
    expect(layer.catalog.label).not.toMatch(/heavy flow|barcelona red/i)
  })
})

describe('Hallazgo 4: aviso de alergia en mezclas con un componente rojo', () => {
  it('2 gotas Gold Member + 1 gota Heavy Flow (capa #C47617 del osito) lleva el aviso en la receta y en el PNG', () => {
    const map = mapOf([color('#C47617')])
    const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: references, catalog })
    const parts = zone.mix!.mix.parts.map(({ ink, drops }) => [ink.label, drops])
    expect(parts).toEqual(expect.arrayContaining([['Gold Member', 2], ['Heavy Flow', 1]]))
    expect(zone.own).toMatchObject({ name: 'Gold Member', red: false })
    expect(zone.mix!.red).toBe(true)
    expect(cardNotes(zone, zone.own!)).toContain(ALLERGY_NOTE)
    expect(cardNotes(zone, zone.own!).filter((note) => note === ALLERGY_NOTE)).toHaveLength(1)
  })

  it('una mezcla sin rojos no lleva el aviso', () => {
    const map = mapOf([{ kind: 'gris', value: 5, hex: '#777777' }])
    const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: references, catalog })
    expect(zone.mix?.red).toBeUndefined()
    if (zone.own) expect(cardNotes(zone, zone.own)).not.toContain(ALLERGY_NOTE)
  })
})

describe('Hallazgo 5: el recorte « · color por confirmar» solo en etiquetas históricas de Heavy Flow', () => {
  it('conserva el sufijo en otras tintas y lo quita en Heavy Flow (por id o por su etiqueta)', () => {
    const at = '2026-12-05T10:00:00.000Z'
    const other = 'Prueba Rojo de prueba · color por confirmar'
    const heavy = 'Quantum Gold Label Heavy Flow · color por confirmar'
    const { progress, log } = restoreInkLabels(
      {
        a: { status: 'hecho', assignment: { kind: 'bote', itemId: 'ink-prueba-rojo', label: other, at } },
        b: { status: 'hecho', assignment: { kind: 'bote', itemId: HEAVY_FLOW_ID, label: heavy, at } },
        c: { status: 'hecho', assignment: { kind: 'bote', itemId: 'ink-heavy-flow', label: 'Quantum Gold Label Heavy Flow · 30ml · color por confirmar', at } },
      },
      [
        { at, fragmentId: 'a', zona: 'a', tinta: other, kind: 'bote' },
        { at, fragmentId: 'b', zona: 'b', tinta: heavy, kind: 'bote' },
        { at, action: 'hecho', layer: 1, hex: '#C21F2E', zoneIds: ['a'], ink: { label: other, components: [{ id: 'ink-prueba-rojo', parts: 1 }] } },
        { at, action: 'hecho', layer: 2, hex: '#C21F2E', zoneIds: ['b'], ink: { label: heavy, components: [{ id: HEAVY_FLOW_ID, parts: 1 }] } },
      ],
      [restoreInventoryItem(legacyImported)],
    )
    expect(progress.a.assignment!.label).toBe(other)
    expect(progress.b.assignment!.label).toBe('Quantum Gold Label Heavy Flow')
    expect(progress.c.assignment!.label).toBe('Quantum Gold Label Heavy Flow · 30ml')
    expect(log.map((entry) => entry.action ? entry.ink!.label : entry.tinta)).toEqual([
      other, 'Quantum Gold Label Heavy Flow', other, 'Quantum Gold Label Heavy Flow',
    ])
  })
})

describe('Hallazgo 6: procedencia con y sin catálogo', () => {
  it('la carta del bote de los pedidos muestra «Estimado · confianza baja» sin catálogo y con él', () => {
    const map = mapOf([color('#C21F2E')])
    for (const source of [[], catalog]) {
      const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [heavyFlow], catalog: source })
      expect(zone.own).toMatchObject({ source: 'estimado', confidence: 'baja' })
      expect(sourceText(zone.own!)).toBe('Estimado · confianza baja')
    }
  })

  it('un bote con color propio distinto no hereda la confianza baja', () => {
    const map = mapOf([color('#A01828')])
    const item = { ...heavyFlow, approxHex: '#A01828' }
    const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [item], catalog })
    expect(zone.own?.confidence).toBeUndefined()
    expect(sourceText(zone.own!)).toBe('Estimado')
  })
})

describe('Hallazgo 7: «más cercana» con los mismos candidatos que el catálogo', () => {
  it('en un gris no cuenta Heavy Flow: no hay «Prácticamente igual» falso', () => {
    const entry: PaletteEntry = { kind: 'gris', value: 5, hex: '#777777' }
    const map = mapOf([entry])
    const [layer] = compareLayers({ rows: applicationOrder(map), map, items: [unionBlack, heavyFlow], catalog: [] })
    expect(layer.catalog.label).toMatch(/union black/i)
    expect(layer.nearest).toBeCloseTo(layer.catalog.score, 6)
  })
})
