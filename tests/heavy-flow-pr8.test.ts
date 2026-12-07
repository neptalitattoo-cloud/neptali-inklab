// Regresiones de la auditoría del PR #8 (Quantum Heavy Flow es roja): inventarios antiguos sin SKU (1),
// fusión de ids al importar un proyecto (2), botes desmarcados hoy que no son «Por comprar» (3), alergia en
// mezclas (4), recorte solo de etiquetas históricas (5), confianza sin catálogo y en el PNG (6) y «más
// cercana» con los mismos candidatos que el catálogo (7).
import 'fake-indexeddb/auto'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import { ALLERGY_NOTE, buildZoneCards, cardNotes, inkRows, itemFromCatalog, sourceText } from '../src/core/cards'
import { hexToRgb, rgbToLab } from '../src/core/color-space'
import { catalogCandidates, compareLayers, layerAssignments, minePick, ownedCatalogMatch, parseCatalog, withCatalogReferences } from '../src/core/compare'
import { mergeInventoryIds, parseCatalogCsv, parseCatalogJson, remapProjectInks } from '../src/core/import-catalog'
import {
  HEAVY_FLOW_HEX, HEAVY_FLOW_ID, idFromSku, inventoryItems, itemLabel, OWNED_ITEMS, restoreInkLabels, restoreInventoryItem, type InventoryItem,
} from '../src/core/inventory'
import { DEFAULT_SETTINGS, PROJECT_VERSION, type FragmentMap, type PaletteEntry, type Project } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { decodeProjectFile, encodeProjectFile } from '../src/core/project-file'
import { recommendLayerInks } from '../src/core/recommend'
import { buildMap, segment } from '../src/core/segment'
import { ProjectStore } from '../src/persistence'
import eclipseBackup from './fixtures/a980a6c-eclipse-black-pedido.json'
import heavyFlowBackup from './fixtures/a980a6c-heavy-flow-pedido.json'

const catalog = parseCatalog(catalogSource)
const references = withCatalogReferences(OWNED_ITEMS, catalog)
const heavyFlow = OWNED_ITEMS.find(({ id }) => id === HEAVY_FLOW_ID)!
const unionBlack = OWNED_ITEMS.find(({ name }) => /union black/i.test(name))!
const color = (hex: string): Extract<PaletteEntry, { kind: 'color' }> => ({ kind: 'color', hex, lab: rgbToLab(...hexToRgb(hex)) })

function mapOf(entries: PaletteEntry[]): FragmentMap {
  const indices = Int8Array.from(entries.flatMap((_, index) => [index, index]))
  return segment({ indices, palette: entries }, indices.length, 1, 7)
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
  const png = new PNG({ width: 2, height: 2 })
  png.data.set(data)
  return {
    version: PROJECT_VERSION, mode: 'color', settings: DEFAULT_SETTINGS, widthCm: 9.5,
    original: { name: 'rojo.png', blob: new Blob([Uint8Array.from(PNG.sync.write(png))], { type: 'image/png' }) },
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

  it('reconoce Heavy Flow por catalogId aunque la ficha JSON tenga un nombre local', () => {
    const [json] = parseCatalogJson('[{"brand":"Quantum","name":"Mi bote","role":"negro","catalogId":"ki-quantum-heavy-flow"}]').items
    expect(json).toMatchObject({ catalogId: 'ki-quantum-heavy-flow', role: 'color', approxHex: HEAVY_FLOW_HEX })
  })

  it.each([
    ['ki-quantum-heavy-flow', 'negro', '#A01828'],
    ['ki-quantum-firestarter', 'color', '#A01828'],
    ['ki-quantum-heavy-flow', 'color', HEAVY_FLOW_HEX],
  ])('mantiene el color propio de %s al fusionar con una ficha de Mis tintas (%s, %s)', async (catalogId, role, hex) => {
    const [csv] = parseCatalogCsv(`Marca,Nombre,role, CatalogId , ApproxHex \nQuantum,Mi bote,${role},${catalogId},${hex.toLowerCase()}`).items
    expect(csv).toMatchObject({ catalogId, role: 'color', approxHex: hex })
    const marked = itemFromCatalog(catalog.find(({ id }) => id === catalogId)!)
    const { items } = mergeInventoryIds([marked], [csv])
    expect(items).toMatchObject([{ id: marked.id, origin: 'imported', fromCatalog: false, hexSource: 'propia' }])
    const { extras: merged } = decodeProjectFile(await encodeProjectFile(project(), items))
    expect(withCatalogReferences(merged, catalog)[0].approxHex).toBe(hex)
    const map = mapOf([color(hex)])
    for (const source of [[], catalog]) {
      const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: merged, catalog: source })
      expect(zone.own).toMatchObject({ itemId: marked.id, name: 'Mi bote', hex, source: 'propia', euVersion: false, red: true, reach: 'añadida' })
      expect(sourceText(zone.own!)).toBe('Color indicado por ti (aprox.)')
      expect(zone.buy?.catalogId).not.toBe(catalogId)
    }
  })

  it('solo reconoce el SKU completo y restaura un SKU numérico al abrir JSON o IndexedDB', async () => {
    const [other, exact] = parseCatalogCsv('brand,name,role,sku\nEstudio,Negro,negro,QUAGL30-HEAFLOV2-NEGRO\nQuantum,Bote,negro, quagl30-heaflov2 ').items
    expect(other).toMatchObject({ role: 'negro', sku: 'QUAGL30-HEAFLOV2-NEGRO' })
    expect(other.approxHex).toBeUndefined()
    expectRedNeverBlack(exact)
    const numeric = { ...other, id: 'ink-1234', sku: 1234 } as unknown as InventoryItem
    const snapshot = project()
    const decoded = decodeProjectFile(await encodeProjectFile(snapshot, [numeric, other]))
    expect(decoded.extras).toMatchObject([{ sku: '1234', role: 'negro' }, { sku: other.sku, role: 'negro' }])
    await new ProjectStore('sku-numerico').save(snapshot, [numeric, other])
    const reopened = new ProjectStore('sku-numerico')
    expect(await reopened.load()).toBeDefined()
    expect(await reopened.loadInventory()).toEqual(decoded.extras)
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

  it('reabre la Quantum roja y el negro de Estudio cuando los importadores históricos usaron el mismo id', async () => {
    const store = new ProjectStore('heavy-flow-colision')
    await store.saveInventory([legacyImported])
    // a980a6c usaba marca y nombre en el id. 20067eb usaba solo el nombre («Heavy Flow») para ambos botes.
    const [quantum] = parseCatalogCsv('brand,name,role\nQuantum Gold Label,Heavy Flow,negro').items
    const studio: InventoryItem = { id: idFromSku('Heavy Flow', ''), brand: 'Estudio', name: 'Heavy Flow', role: 'negro', origin: 'imported' }
    expect(quantum.id).toBe('ink-quantum-gold-label-heavy-flow')
    expect(studio.id).toBe(legacyImported.id)
    const source = project()
    const zoneId = source.selectedId!
    const index = source.map.fragments[0].paletteIndex
    const at = '2026-12-05T10:00:00.000Z'
    const label = 'Quantum Gold Label Heavy Flow · color por confirmar'
    source.caps = [
      { id: 'cap-1', name: 'Rojo', fillMl: 0.8, capacityMl: 1, inkId: quantum.id },
      { id: 'cap-2', name: 'Negro', fillMl: 0.8, capacityMl: 1, inkId: studio.id },
    ]
    source.progress[zoneId] = { status: 'hecho', capId: 'cap-1', assignment: { kind: 'bote', itemId: quantum.id, label, at } }
    source.log = [{ at, action: 'hecho', layer: index, hex: HEAVY_FLOW_HEX, zoneIds: [zoneId], ink: { label, components: [{ id: quantum.id, parts: 1 }] } }]

    const file = decodeProjectFile(await encodeProjectFile(source, [quantum, studio]))
    const fusion = mergeInventoryIds(await store.loadInventory(), file.extras)
    const studioId = fusion.ids.get(studio.id)
    expect(studioId).toBeDefined()
    expect(studioId).not.toBe(studio.id)
    const previousImport = mergeInventoryIds(fusion.items, file.extras)
    expect(previousImport.items).toEqual(fusion.items)
    expect(previousImport.ids).toEqual(fusion.ids)
    await store.save(remapProjectInks(file.project, fusion.ids), fusion.items)

    const reopened = new ProjectStore('heavy-flow-colision')
    const snapshot = (await reopened.load())!
    const items = inventoryItems(await reopened.loadInventory())
    const png = PNG.sync.read(Buffer.from(await snapshot.original.blob.arrayBuffer()))
    expect([...png.data.subarray(0, 4)]).toEqual([194, 31, 46, 255])
    expect(snapshot.caps).toMatchObject([{ inkId: legacyImported.id }, { inkId: studioId }])
    expect(snapshot.progress[zoneId]).toMatchObject({ capId: 'cap-1', assignment: { itemId: legacyImported.id, label: 'Quantum Gold Label Heavy Flow' } })
    expect(snapshot.log[0]).toMatchObject({ ink: { label: 'Quantum Gold Label Heavy Flow', components: [{ id: legacyImported.id, parts: 1 }] } })
    expect(items.filter(({ id }) => id === legacyImported.id || id === studioId)).toMatchObject([
      { id: legacyImported.id, brand: 'Quantum Gold Label', approxHex: HEAVY_FLOW_HEX, role: 'color' },
      { id: studioId, brand: 'Estudio', role: 'negro' },
    ])
    const rows = applicationOrder(snapshot.map)
    const assignments = layerAssignments(rows, snapshot.map, snapshot.log, snapshot.progress)
    for (const source of [[], catalog]) {
      const options = { rows, map: snapshot.map, items, catalog: source, assignments }
      const zone = buildZoneCards(options).find((card) => card.index === index)
      const layer = compareLayers(options).find((layer) => layer.index === index)
      expect(zone?.own).toMatchObject({ brand: 'Quantum Gold Label', itemId: legacyImported.id, assigned: true, hex: HEAVY_FLOW_HEX })
      expect(layer?.mine).toMatchObject({ brand: 'Quantum Gold Label', assigned: true, hex: HEAVY_FLOW_HEX })
    }
  })
})

describe('Copias históricas con ids que colisionan con botes del pedido', () => {
  // Las dos copias fueron exportadas en a980a6c. El extra negro lo creó el importador de 20067eb.
  it.each([
    { file: heavyFlowBackup, brand: 'Quantum Gold Label', hex: HEAVY_FLOW_HEX, red: true },
    { file: eclipseBackup, brand: 'Eclipse', hex: '#151515', red: false },
  ])('mantiene la elección de $brand después de importar, guardar y reabrir', async ({ file, brand, hex, red }) => {
    const text = JSON.stringify(file)
    const { project: original, extras } = decodeProjectFile(text)
    const [extra] = extras
    const originalId = file.project.caps[0].inkId
    const zoneId = original.selectedId!
    const label = file.project.progress['F-0001'].assignment.label.replace(' · color por confirmar', '')
    expect(extra).toMatchObject({ id: originalId, brand: 'Estudio' })

    const merged = mergeInventoryIds([], extras)
    expect(merged.ids.has(originalId)).toBe(false)
    expect(merged.items).toMatchObject([{ ...extra, id: originalId + '-2' }])
    expect(mergeInventoryIds(merged.items, extras)).toEqual(merged)
    expect(mergeInventoryIds(extras, extras)).toEqual(merged)
    const storeName = 'pedido-colision-' + originalId
    await new ProjectStore(storeName).save(remapProjectInks(original, merged.ids), merged.items)

    const store = new ProjectStore(storeName)
    const back = (await store.load())!
    const items = inventoryItems(await store.loadInventory())
    expect(back.caps[0]).toMatchObject({ id: 'cap-1', inkId: originalId })
    expect(back.progress[zoneId]).toMatchObject({ capId: 'cap-1', assignment: { itemId: originalId, label, origin: 'owned' } })
    expect(back.log[0]).toMatchObject({ tinta: label, fragmentId: zoneId })
    expect(back.log[1]).toMatchObject({ ink: { label, components: [{ id: originalId, parts: 1 }] } })
    const rows = applicationOrder(back.map)
    const assignments = layerAssignments(rows, back.map, back.log, back.progress)
    for (const source of [[], catalog]) {
      const options = { rows, map: back.map, items, catalog: source, assignments }
      const [zone] = buildZoneCards(options)
      const [layer] = compareLayers(options)
      expect(zone.own).toMatchObject({ itemId: originalId, brand, hex, red, assigned: true })
      expect(layer.mine).toMatchObject({ brand, hex, assigned: true })
      expect(cardNotes(zone, zone.own!).includes(ALLERGY_NOTE)).toBe(red)
    }
  })

  it('traduce el id de un extra repetido al destino de la primera ficha visible', () => {
    const visible = { ...legacyImported, brand: 'Estudio', name: 'Negro', sku: 'NEGRO-30' }
    const hidden = { ...legacyImported, brand: 'Estudio', name: 'Blanco', sku: 'BLANCO-30', role: 'blanco' } as const
    const merged = mergeInventoryIds([legacyImported], [visible, hidden])
    expect(merged.ids.get(legacyImported.id)).toBe(legacyImported.id + '-2')
    expect(merged.items).toMatchObject([legacyImported, { ...visible, id: legacyImported.id + '-2' }, { ...hidden, id: legacyImported.id + '-3' }])
    expect(mergeInventoryIds(merged.items, [visible, hidden])).toEqual(merged)
  })
})

describe('Identidad del producto y presentación', () => {
  it('conserva los SKU Q30 y Q15 y los dos caps al reabrir la fusión', async () => {
    const { items, errors } = parseCatalogCsv('marca,nombre,catalogId,sku,size,hex\nQuantum,Mi 30 ml,ki-quantum-heavy-flow,Q30,30ml,#A01828\nQuantum,Mi 15 ml,ki-quantum-heavy-flow,Q15,15ml,#431A20')
    expect(errors).toEqual([])
    expect(items).toHaveLength(2)
    const original = project()
    original.caps = items.map(({ id, sku }, index) => ({ id: 'cap-' + (index + 1), name: sku!, fillMl: 0.8, capacityMl: 1, inkId: id }))
    const file = decodeProjectFile(await encodeProjectFile(original, [items[1]]))
    const merged = mergeInventoryIds([items[0]], file.extras)
    await new ProjectStore('presentaciones-heavy-flow').save(remapProjectInks(file.project, merged.ids), merged.items)
    const store = new ProjectStore('presentaciones-heavy-flow')
    const back = (await store.load())!
    const bottles = await store.loadInventory()
    expect(bottles).toEqual(items)
    expect(back.caps.map((cap) => 'inkId' in cap && bottles.find(({ id }) => id === cap.inkId))).toMatchObject([
      { id: 'ink-q30', sku: 'Q30', size: '30ml', approxHex: '#A01828' },
      { id: 'ink-q15', sku: 'Q15', size: '15ml', approxHex: '#431A20' },
    ])
    expect(mergeInventoryIds(bottles, items).items).toEqual(bottles)
  })

  it('distingue dos productos sin SKU con el mismo nombre local', () => {
    const { items, errors } = parseCatalogCsv('marca,nombre,catalogId,hex\nQuantum,Mi bote,ki-quantum-heavy-flow,#A01828\nQuantum,Mi bote,ki-quantum-cherry-pie,#431A20')
    expect(errors).toEqual([])
    expect(items).toMatchObject([{ catalogId: 'ki-quantum-heavy-flow' }, { catalogId: 'ki-quantum-cherry-pie' }])
    expect(new Set(items.map(({ id }) => id)).size).toBe(2)
    expect(mergeInventoryIds([], items).items).toEqual(items)
  })

  it('la ficha Lining Black conserva su color y su carta cuando se llama Heavy Flow', () => {
    const [item] = parseCatalogCsv('brand,name,catalogId,sku,role,hex\nQuantum,Heavy Flow,ki-quantum-lining-black,QUAGL-LININGBLACK,negro,#141414').items
    expect(item).toMatchObject({ role: 'negro', approxHex: '#141414' })
    for (const source of [[], catalog]) {
      const items = withCatalogReferences([item], source)
      const black = color('#141414')
      expect(recommendLayerInks(black, items).matches[0]?.components).toMatchObject([{ id: item.id }])
      expect(recommendLayerInks(color('#C21F2E'), items).matches).toHaveLength(0)
      const map = mapOf([black])
      const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items, catalog: source })
      expect(zone.own).toMatchObject({ name: 'Heavy Flow', hex: '#141414', red: false })
      expect(cardNotes(zone, zone.own!)).not.toContain(ALLERGY_NOTE)
      if (source.length) expect(zone.own?.catalogId).toBe('ki-quantum-lining-black')
    }
  })

  it('tener Cherry Pie con el nombre local Firestarter solo marca Cherry Pie como propia', () => {
    const cherry = itemFromCatalog(catalog.find(({ id }) => id === 'ki-quantum-cherry-pie')!)
    const firestarter = catalog.find(({ id }) => id === 'ki-quantum-firestarter')!
    const items = [{ ...cherry, name: 'Firestarter' }]
    const rows = inkRows([firestarter, ...catalog.filter(({ id }) => id === cherry.catalogId)], items, [])
    expect(rows).toMatchObject([{ key: firestarter.id, owned: false }, { key: cherry.catalogId, owned: true }])
    expect(ownedCatalogMatch(firestarter, items)).toBeUndefined()
    expect(catalogCandidates([firestarter], items).find(({ catalog }) => catalog?.id === firestarter.id)).toMatchObject({ owned: false })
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

  it('mantiene la receta del osito y el aviso del PNG al desmarcar Heavy Flow, incluso antes de cargar el catálogo', () => {
    const map = mapOf([color('#C47617')])
    const rows = applicationOrder(map)
    const gold = OWNED_ITEMS.find(({ name }) => name === 'Gold Member')!
    const items = [gold]
    const inventory = [...items, heavyFlow]
    const label = '2 Gold Member + 1 Heavy Flow'
    const mix = { label, components: [{ id: gold.id, parts: 2 }, { id: heavyFlow.id, parts: 1 }] }
    for (const source of [[], catalog]) {
      const options = { rows, map, items, inventory, catalog: source }
      const assignments = new Map([[rows[0].index, mix]])
      const [zone] = buildZoneCards({ ...options, assignments })
      expect(zone.choice).toMatchObject({ kind: 'mezcla', ignored: false })
      expect(zone.mix).toMatchObject({ assigned: true, red: true, mix: { parts: [
        { ink: { id: gold.id }, drops: 2 }, { ink: { id: heavyFlow.id, hex: HEAVY_FLOW_HEX }, drops: 1 },
      ] } })
      expect(cardNotes(zone, zone.own!)).toContain(ALLERGY_NOTE)
      const [layer] = compareLayers({ ...options, assignments })
      expect(layer.mine).toMatchObject({ assigned: true, label, hex: zone.mix!.mix.hex })
      expect(buildZoneCards(options)[0].mix).toBeUndefined()
    }
  })

  it('usa la elección guardada de un bote desmarcado y mantiene la alergia con un rojo oscuro propio', () => {
    const manual = { ...restoreInventoryItem(legacyImported), approxHex: '#431A20' }
    const map = mapOf([color(manual.approxHex)])
    const rows = applicationOrder(map)
    const items = OWNED_ITEMS.filter(({ id }) => id !== HEAVY_FLOW_ID)
    for (const item of [heavyFlow, manual]) {
      const label = item.name
      const inventory = [...items, item]
      const assignments = new Map([[rows[0].index, { label, components: [{ id: item.id, parts: 1 }] }]])
      for (const source of [[], catalog]) {
        const options = { rows, map, items, inventory, catalog: source }
        const [zone] = buildZoneCards({ ...options, assignments })
        expect(zone.choice).toMatchObject({ kind: 'tinta', ignored: false })
        expect(zone.own).toMatchObject({ assigned: true, itemId: item.id, hex: item.approxHex, red: true })
        expect(cardNotes(zone, zone.own!)).toContain(ALLERGY_NOTE)
        const [layer] = compareLayers({ ...options, assignments })
        expect(layer.mine).toMatchObject({ assigned: true, hex: item.approxHex, confidence: item === heavyFlow ? 'baja' : undefined })
        expect(buildZoneCards(options)[0].own?.itemId).not.toBe(item.id)
      }
    }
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

  it('migra las mismas etiquetas al abrir IndexedDB y JSON, con prioridad para el id y sin recortar otros nombres', async () => {
    const snapshot = project()
    const id = snapshot.selectedId!
    const at = '2026-12-05T10:00:00.000Z'
    const legacy = 'Quantum Gold Label Heavy Flow · color por confirmar'
    const otherLabel = 'Quantum Heavy Flow Azul · color por confirmar'
    const other = { ...legacyImported, id: 'ink-heavy-flow-azul', name: 'Heavy Flow Azul', role: 'color' } as const
    const sized = { ...legacyImported, id: 'ink-heavy-flow-30-ml', name: 'Heavy Flow 30 ml', size: '30ml' }
    const localSku = { ...legacyImported, id: 'ink-local-30', sku: 'LOCAL-30', size: '30ml' }
    const fullLabels = [itemLabel(sized), itemLabel(localSku)]
    snapshot.progress[id] = { status: 'hecho', assignment: { kind: 'bote', itemId: legacyImported.id, label: legacy, at } }
    snapshot.log = [
      { at, action: 'hecho', layer: 1, hex: HEAVY_FLOW_HEX, zoneIds: [id], ink: { label: 'Mi bote · color por confirmar', components: [{ id: legacyImported.id, parts: 1 }] } },
      { at, action: 'hecho', layer: 2, hex: '#143266', zoneIds: [], ink: { label: legacy, components: [{ id: other.id, parts: 1 }] } },
      { at, fragmentId: id, zona: 'Zona 1', tinta: otherLabel, kind: 'bote' },
      { at, fragmentId: id, zona: 'Zona 1', tinta: 'Heavy Flow · color por confirmar', kind: 'bote' },
      ...fullLabels.map((label) => ({ at, fragmentId: id, zona: 'Zona 1', tinta: label + ' · color por confirmar', kind: 'bote' as const })),
    ]
    const extras = [legacyImported, other, sized, localSku]
    await new ProjectStore('heavy-flow-etiquetas').save(snapshot, extras)
    const reopened = (await new ProjectStore('heavy-flow-etiquetas').load())!
    const { project: decoded } = decodeProjectFile(await encodeProjectFile(snapshot, extras))
    expect(reopened.log).toEqual(decoded.log)
    expect(reopened.progress).toEqual(decoded.progress)
    expect(reopened.progress[id].assignment?.label).toBe('Quantum Gold Label Heavy Flow')
    expect(reopened.log.map((entry) => entry.action ? entry.ink?.label : entry.tinta)).toEqual([
      'Mi bote', legacy, otherLabel, 'Heavy Flow', ...fullLabels,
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
    expect(layer.entry.kind).toBe('gris')
    expect(layer.entry.hex).toBe('#777777')
    expect(layer.catalog.label).toMatch(/union black/i)
    expect(layer.nearest).toBeCloseTo(layer.catalog.score, 6)
  })
})
