// Pruebas de la auditoría completa del 2026-12-05: motor único de grises y mezclas (A2, M3), Heavy Flow
// por confirmar (M2), pigmentos con código no estándar (M1, B4, B5), importación inválida (B1), tinta
// añadida sin color (B2), exportar/importar proyecto (A1), rueda por líneas (B20) y avisos REACH (B21).
import { describe, expect, it, vi } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import { buildZoneCards, cardNotes, catalogCard, inkRows, itemFromCatalog, pigmentsText, REACH_NOTE, zoneInkText } from '../src/core/cards'
import { deltaE2000, hexToRgb, neutralHex, rgbToLab } from '../src/core/color-space'
import { catalogCandidates, catalogHexFor, catalogPick, minePick, parseCatalog, withCatalogReferences } from '../src/core/compare'
import { mergeInventory, parseCatalogJson } from '../src/core/import-catalog'
import { inkLab, MIN_GAIN, ownedBottles, ownHex } from '../src/core/ink-color'
import {
  applyColorCheck, COLOR_CHECKS, OWNED_ITEMS, PENDING_COLOR_NOTE, REFERENCE_HEX, type InventoryItem,
} from '../src/core/inventory'
import { DEFAULT_SETTINGS, PROJECT_VERSION, type FragmentMap, type PaletteEntry, type Project } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { decodeProjectFile, encodeProjectFile, projectFilename } from '../src/core/project-file'
import { ownedColors, recommendLayerInks, recommendOwned } from '../src/core/recommend'
import { buildMap } from '../src/core/segment'
import { manualItem } from '../src/ink-panel'
import { wheelZoomFactor } from '../src/view-transform'

const catalog = parseCatalog(catalogSource)
const references = withCatalogReferences(OWNED_ITEMS, catalog)
const heavyFlow = OWNED_ITEMS.find(({ name }) => /heavy flow/i.test(name))!
const gray = (l: number, value: number): PaletteEntry => ({ kind: 'gris', value, hex: neutralHex(l) })
const color = (hex: string): PaletteEntry => ({ kind: 'color', hex, lab: rgbToLab(...hexToRgb(hex)) })

function mapOf(entries: PaletteEntry[]): FragmentMap {
  const data = Uint8ClampedArray.from(entries.flatMap(({ hex }) => [...hexToRgb(hex), 255, ...hexToRgb(hex), 255]))
  return buildMap({ data, width: entries.length * 2, height: 1 }, 'color', { ...DEFAULT_SETTINGS, colorLimit: 40, minAreaMm2: 0 }, 7)
}

/** La recomendación de la carta: la mezcla si se muestra y gana a la tinta sola; si no, la tinta sola. */
function cardRecommendation(hex: string, items: readonly InventoryItem[]) {
  const map = mapOf([color(hex)])
  const rows = applicationOrder(map)
  const [zone] = buildZoneCards({ rows, map, items, catalog })
  const entry = rows[0].entry
  const useMix = !!zone.mix && (!zone.own || zone.own.score - zone.mix.to >= MIN_GAIN)
  return { entry, score: useMix ? zone.mix!.to : zone.own!.score, ids: useMix ? zone.mix!.mix.parts.map(({ ink }) => ink.id) : [zone.own!.itemId] }
}

describe('A2 / M3: un solo motor para el cuentagotas, las cartas y la comparación', () => {
  it('ordena los grises por ΔE00: el primero es el más parecido (salvo que un bote quede a menos de MIN_GAIN)', () => {
    for (const [l, value] of [[24.9, 7.5], [40, 6], [55, 4], [75, 2.5], [10, 9]] as const) {
      const { matches, neutral } = recommendLayerInks(gray(l, value), references)
      expect(neutral).toBe(true)
      const scores = matches.map(({ score }) => score!)
      expect(scores.every((score) => Number.isFinite(score)), `L* ${l}`).toBe(true)
      expect(scores[0], `L* ${l}`).toBeLessThanOrEqual(Math.min(...scores) + MIN_GAIN)
    }
    // Caso de la auditoría: Gris 7,5 (L* 24,9). Antes, «Lavado medio» con ΔE 17,6; el oscuro está a ≈ 4.
    const [first] = recommendLayerInks(gray(24.9, 7.5), references).matches
    expect(first.label).toMatch(/Lavado oscuro/)
    expect(first.score!).toBeLessThan(6)
  })

  it('la misma capa recibe la misma recomendación y el mismo ΔE00 en el cuentagotas, la carta y «Con mis tintas»', () => {
    for (const hex of ['#E0702F', '#8A5A2B', '#D84C41', '#3A6BA5', '#C0A716', '#7CB86C']) {
      const card = cardRecommendation(hex, references)
      const [dropper] = recommendLayerInks(card.entry, references).matches
      const mine = minePick(card.entry, references)
      expect(dropper.score, hex).toBeCloseTo(card.score, 6)
      expect(mine.score, hex).toBeCloseTo(card.score, 6)
      expect(dropper.components.map(({ id }) => id), hex).toEqual(card.ids)
    }
    // Naranja #E0702F: antes 25,2 en el cuentagotas frente a 3,2 en la carta. Ahora la mezcla en todas partes.
    const orange = cardRecommendation('#E0702F', references)
    expect(orange.score).toBeLessThan(4)
    expect(recommendLayerInks(orange.entry, references).matches[0].kind).toBe('mezcla')
  })

  it('las sugerencias de la guía por zonas llevan el mismo ΔE00 y el mismo orden que el cuentagotas', () => {
    const entry = gray(24.9, 7.5)
    const guide = recommendOwned(entry, references)
    const dropper = recommendLayerInks(entry, references).matches
    expect(guide.map(({ score }) => score)).toEqual(dropper.map(({ score }) => score))
    expect(guide.every(({ detail }) => /ΔE00 \d/.test(detail))).toBe(true)
  })

  it.each([[5, 2.5], [11, 1], [11, 2]] as const)('con %i tonos, Gris %s recomienda un lavado claro en las tres vistas', (grayLimit, value) => {
    const data = Uint8ClampedArray.of(...hexToRgb(neutralHex(100 - value * 10)), 255)
    const settings = { ...DEFAULT_SETTINGS, grayLimit, minAreaMm2: 0 }
    const map = buildMap({ data, width: 1, height: 1 }, 'grises', settings, 7)
    const rows = applicationOrder(map)
    const entry = rows[0].entry
    expect(entry).toMatchObject({ kind: 'gris', value })
    const { matches, hasRecommendation } = recommendLayerInks(entry, references)
    expect(hasRecommendation).toBe(true)
    expect(matches[0].kind).toBe('lavado')
    expect(matches[0].score).toBeLessThan(6)
    expect(matches.slice(1).some(({ label }) => /white/i.test(label))).toBe(true)
    const [zone] = buildZoneCards({ rows, map, items: references, catalog })
    expect(zone.own).toMatchObject({ alternative: true, name: expect.stringMatching(/white/i) })
    expect(zone.mix?.to).toBe(matches[0].score)
    expect(zoneInkText(zone)).toBe(zone.mix?.mix.name)
    const mine = minePick(entry, references)
    expect(mine).toMatchObject({ source: 'mezcla', score: matches[0].score })
    expect(catalogPick(entry, catalogCandidates(catalog, references), mine).label).not.toMatch(/white/i)
  })

  it('con solo blancos disponibles, ofrece una alternativa sin recomendarla', () => {
    const whites = references.filter(({ role }) => role === 'blanco')
    const entry = gray(90, 1)
    const result = recommendLayerInks(entry, whites)
    expect(result.hasRecommendation).toBe(false)
    expect(result.matches[0]?.label).toMatch(/white/i)
    expect(minePick(entry, whites).source).toBe('ninguna')
  })
})

describe('M2: Quantum Heavy Flow, color por confirmar', () => {
  it('se configura en un único lugar y queda fuera de grises, negros, colores y mezclas', () => {
    expect(COLOR_CHECKS[heavyFlow.id]).toBe('por-confirmar')
    expect(heavyFlow).toMatchObject({ role: 'color', colorPending: true })
    expect(heavyFlow.approxHex).toBeUndefined()
    expect(ownHex(heavyFlow)).toBeUndefined()
    expect(ownedBottles(references).some(({ item }) => item.id === heavyFlow.id)).toBe(false)
    expect(ownedColors(references).some(({ id }) => id === heavyFlow.id)).toBe(false)
    expect(inkLab([{ id: heavyFlow.id, parts: 1 }], references)).toBeUndefined()
    const uses = (entry: PaletteEntry) => recommendLayerInks(entry, references).matches
      .some(({ components }) => components.some(({ id }) => id === heavyFlow.id))
    for (const value of [2.5, 5, 7.5, 10]) expect(uses(gray(100 - value * 9.5, value))).toBe(false)
    for (const hex of ['#7A0A12', '#C41E3A', '#151515', '#E0702F']) expect(uses(color(hex))).toBe(false)
  })

  it('muestra la nota en «Mis tintas» sin muestra de color, y la carta no mezcla negro con aviso de rojos', () => {
    const row = inkRows(catalog, references).find(({ item }) => item?.id === heavyFlow.id)!
    expect(row.note).toBe(PENDING_COLOR_NOTE)
    expect(PENDING_COLOR_NOTE).toBe('Color por confirmar: revisa el bote (¿negro o rojo?)')
    expect(row.hex).toBeUndefined()
    const map = mapOf([color('#151515'), color('#7A0A12')])
    const cards = buildZoneCards({ rows: applicationOrder(map), map, items: references, catalog })
    expect(cards.some(({ own }) => own?.itemId === heavyFlow.id)).toBe(false)
  })

  it('cambiarlo cuando se sepa es trivial: negro o rojo en COLOR_CHECKS', () => {
    const raw = { ...heavyFlow, colorPending: undefined }
    expect(applyColorCheck(raw, 'negro')).toMatchObject({ role: 'negro' })
    expect(ownHex(applyColorCheck(raw, 'negro'))).toBe(REFERENCE_HEX.negro)
    const red = applyColorCheck(raw, 'rojo')
    expect(red).toMatchObject({ role: 'color' })
    expect(red.colorPending).toBeUndefined()
  })

  it('reconoce Heavy Flow por marca y nombre o por id de catálogo, incluso sin SKU', () => {
    const match = catalog.find(({ id }) => id === 'ki-quantum-heavy-flow')!
    const manual = manualItem({ brand: 'Quantum', name: 'Heavy Flow', approxHex: '#C21F2E' })
    const [imported] = parseCatalogJson('[{"brand":"Quantum Gold Label","name":"Heavy Flow"}]').items
    const old = { ...manual, name: 'Heavy', catalogId: match.id, colorPending: undefined, approxHex: '#C21F2E' } as const
    expect(catalogHexFor(old, match)).toBeUndefined()
    for (const item of [manual, imported, itemFromCatalog(match), withCatalogReferences([old], catalog)[0]]) {
      expect(item.colorPending).toBe(true)
      expect(item.approxHex).toBeUndefined()
      expect(ownedBottles([item])).toEqual([])
      expect(inkRows(catalog, [item]).find(({ key }) => key === match.id)?.note).toBe(PENDING_COLOR_NOTE)
    }
    expect(catalogCandidates(catalog, []).some(({ catalog }) => catalog?.id === match.id)).toBe(false)
  })
})

describe('M1 / B4 / B5: pigmentos y confianza del catálogo', () => {
  const ink = (brand: string, name: string) => catalog.find((entry) => entry.brand === brand && entry.name === name)!

  it('conserva el código no estándar «CI 228-6782» tal como se publica', () => {
    const wfl = ['Dark Purple 2', 'Nikolay Dzhangirov Deepest Blue', 'Nikolay Dzhangirov Deepest Purple', 'Nikolay Dzhangirov Deepest Red',
      "Elena's Purple", 'JF Magenta', 'JF Purple', 'Light Purple 1', 'Light Purple 3', 'Medium Purple 2', 'Orchid', "Sasha O'Kharin - R-4"]
    const ks = ['Dai Lan', 'Lavender Secret', 'Lilac Purple', 'Tyrian Purple']
    for (const name of wfl) expect(ink('World Famous Limitless', name)?.pigments, name).toContain('CI 228-6782')
    for (const name of ks) expect(ink('Kuro Sumi Imperial', name)?.pigments, name).toContain('CI 228-6782')
    expect(ink('World Famous Limitless', 'Light Purple 1').pigments).toEqual(expect.arrayContaining(['CI 77891', 'CI 228-6782']))
    expect(ink('World Famous Limitless', 'Dark Purple 2').pigmentsStatus).toBe('publicados')
    expect(pigmentsText(['CI 77891', 'CI 228-6782'], 'publicados')).toBe('CI 77891 · 228-6782')
    expect(catalog.flatMap(({ pigments }) => pigments ?? []).every((code) => /^CI \d+(-\d+)*$/.test(code))).toBe(true)
  })

  it('baja a «media» Light Flesh 1 v2 y los hex repetidos por Unistar', () => {
    expect(ink('World Famous Limitless', 'Light Flesh 1 v2')?.confidence).toBe('media')
    for (const name of ['Pink', 'Neon Pink', 'Blending White', 'Heavy White', 'Top Basic White']) {
      expect(ink('Unistar Colours', name)?.confidence, name).toBe('media')
    }
  })

  it('publica las notas de las fuentes en las cartas y en «Mis tintas»', () => {
    const flesh = ink('World Famous Limitless', 'Light Flesh 1 v2')
    const white = ink('Unistar Colours', 'Blending White')
    const rows = inkRows([flesh, white], [itemFromCatalog(flesh)])
    for (const [source, snippet] of [[flesh, /muestra de la versión anterior/], [white, /repite #FFFFFF/]] as const) {
      const card = catalogCard(source, source.approxLab, 'comprar')
      expect(card.note).toMatch(snippet)
      expect(rows.find(({ key }) => key === source.id)?.note).toBe(card.note)
      expect(cardNotes({}, card)).toContain(card.note)
    }
  })
})

describe('B1 / B2: importar y añadir tintas', () => {
  it('no se cae con filas nulas o raras y lo avisa', () => {
    for (const text of ['[null]', '[1, "x", []]', '{"items": [null, {"brand": "A"}]}', '{"items": 5}', 'null']) {
      const result = parseCatalogJson(text)
      expect(result.items, text).toEqual([])
      expect(result.errors.length, text).toBeGreaterThan(0)
    }
    const mixed = parseCatalogJson('[null, {"brand": "Eternal", "name": "Lipstick Red"}]')
    expect(mixed.items).toHaveLength(1)
    expect(mixed.errors.length).toBeGreaterThan(0)
  })

  it('dos tintas homónimas sin SKU de marcas distintas no se fusionan', () => {
    const { items } = parseCatalogJson('[{"brand": "Eternal", "name": "Black"}, {"brand": "Intenze", "name": "Black"}]')
    expect(new Set(items.map(({ id }) => id)).size).toBe(2)
    expect(mergeInventory([], items)).toHaveLength(2)
    expect(manualItem({ brand: 'Eternal', name: 'Black' }).id).not.toBe(manualItem({ brand: 'Intenze', name: 'Black' }).id)
  })

  it('una tinta añadida sin color no guarda #888888: un negro usa el negro de referencia', () => {
    const black = manualItem({ brand: 'Dynamic', name: 'Union Black' })
    expect(black.approxHex).toBeUndefined()
    expect(black.role).toBe('negro')
    expect(ownHex(black)).toBe(REFERENCE_HEX.negro)
    expect(manualItem({ brand: 'X', name: 'Salem', approxHex: '#4a5d3a' }).approxHex).toBe('#4A5D3A')
  })
})

describe('B21: avisos REACH', () => {
  it('una tinta añadida equivalente a una restringida conserva los dos avisos', () => {
    const item = manualItem({ brand: 'Marca A', name: 'Rojo de prueba', approxHex: '#D84C41' })
    const catalog = parseCatalog({ inks: [{ ...item, id: 'rojo-restringido', reach: 'restringida' }] })
    const map = mapOf([color('#D84C41')])
    const [zone] = buildZoneCards({ rows: applicationOrder(map), map, items: [item], catalog })
    expect(zone.own).toMatchObject({ itemId: item.id, reach: 'añadida-restringida', euVersion: false })
    const notes = cardNotes(zone, zone.own!).join(' ')
    expect(notes).toContain(REACH_NOTE.añadida)
    expect(notes).toContain(REACH_NOTE.restringida)
  })
})

describe('B20: zoom con la rueda', () => {
  it('normaliza líneas y páginas y limita cada paso a ×2', () => {
    expect(wheelZoomFactor({ deltaY: -3, deltaMode: 1 }, 800)).toBeCloseTo(wheelZoomFactor({ deltaY: -48, deltaMode: 0 }, 800), 10)
    expect(wheelZoomFactor({ deltaY: -1, deltaMode: 2 }, 800)).toBe(2)
    expect(wheelZoomFactor({ deltaY: 1, deltaMode: 2 }, 800)).toBe(0.5)
  })
})

describe('A1: exportar e importar el proyecto', () => {
  function project(): Project {
    const data = Uint8ClampedArray.of(216, 76, 65, 255, 0, 0, 0, 255, 216, 76, 65, 255, 240, 240, 240, 255)
    const map = buildMap({ data, width: 2, height: 2 }, 'color', DEFAULT_SETTINGS, 9.5)
    return {
      version: PROJECT_VERSION, mode: 'color', settings: DEFAULT_SETTINGS, widthCm: 9.5,
      original: { name: 'Payasa chicana.png', blob: new Blob([Uint8Array.of(137, 80, 78, 71, 1, 2, 3)], { type: 'image/png' }) },
      map, view: 'mapa', camera: { zoom: 2, x: 0.4, y: 0.6 }, // el giro (angle) no se guarda: model.ts
      customInks: [{ id: 'rojo', nombre: 'Rojo', fabricante: '', linea: '', referencia: 'Rojo', fuente: '', tipo: 'color', evidencia: 'manual', hex: '#D84C41' }],
      caps: [
        { id: 'cap-1', name: 'Rojo', fillMl: 0.8, capacityMl: 1, inkId: 'rojo' },
        { id: 'cap-2', name: 'Lavado', fillMl: 0.8, capacityMl: 1, formula: {
          name: 'Lavado de prueba', origin: 'manual', ingredients: [{ name: 'Negro', parts: 1 }, { name: 'Diluyente', parts: 3, mlPerDrop: 0.02 }],
        } },
      ],
      progress: { [map.fragments[0].id]: { status: 'hecho', capId: 'cap-1' } },
      log: [
        { at: '2026-12-05T10:00:00.000Z', fragmentId: map.fragments[0].id, zona: 'Zona 1', tinta: 'Rojo', kind: 'bote', origin: 'owned' },
        { at: '2026-12-05T10:05:00.000Z', action: 'hecho', layer: 1, hex: '#D84C41', zoneIds: [map.fragments[0].id], ink: { label: 'Rojo', components: [{ id: 'rojo', parts: 1 }] } },
      ],
      selectedId: map.fragments[0].id,
    }
  }

  it('ida y vuelta: estado, mapa, imagen y tintas añadidas (sin fechas)', async () => {
    const original = project()
    const extra: InventoryItem = { id: 'ink-salem', brand: 'WF', name: 'Salem', role: 'color', origin: 'manual', approxHex: '#4A5D3A' }
    const text = await encodeProjectFile(original, [{ ...extra, purchased: '2024-01-01' } as InventoryItem])
    expect(text).not.toMatch(/purchased|"fecha"/)
    const { project: back, extras } = decodeProjectFile(text)
    const { original: image, map, ...state } = back
    const { original: image0, map: map0, ...state0 } = original
    expect(state).toEqual(state0)
    expect(map.labels).toEqual(map0.labels)
    expect(map.fragments).toEqual(map0.fragments)
    expect(map.palette).toEqual(map0.palette)
    expect(image.name).toBe(image0.name)
    expect(new Uint8Array(await image.blob.arrayBuffer())).toEqual(new Uint8Array(await image0.blob.arrayBuffer()))
    expect(extras).toEqual([extra])
    expect(projectFilename(original)).toBe('inklab-proyecto-payasa-chicana.json')
  })

  it('rechaza caps mal formados y componentes inválidos del registro', async () => {
    const good = JSON.parse(await encodeProjectFile(project()))
    const { inkId, ...cap } = good.project.caps[0]
    const { formula } = good.project.caps[1]
    for (const invalid of [cap, { ...cap, inkId: ' ' }, { ...cap, formula: {} }, { ...cap, formula: { ...formula, ingredients: [null] } },
      { ...cap, formula: { ...formula, ingredients: [{ name: 'Negro', parts: -1 }] } }, { ...cap, inkId, fillMl: 2 }]) {
      expect(() => decodeProjectFile(JSON.stringify({ ...good, project: { ...good.project, caps: [invalid] } }))).toThrow(/cap 1/)
    }
    const [zone, layer] = good.project.log
    for (const ink of [{ label: 'Sin componentes' }, { ...layer.ink, components: [{}] }, { ...layer.ink, components: [{ id: inkId, parts: '1' }] }]) {
      const log = [zone, { ...layer, ink }]
      expect(() => decodeProjectFile(JSON.stringify({ ...good, project: { ...good.project, log } }))).toThrow(/entrada 2 del registro/)
    }
    good.project.log[1].ink = { label: 'Reserva', components: [] }
    expect(decodeProjectFile(JSON.stringify(good)).project.log[1]).toMatchObject({ ink: { components: [] } })
    delete good.project.log[1].ink
    expect(decodeProjectFile(JSON.stringify(good)).project.log[1]).not.toHaveProperty('ink')
  })

  it('avisa de ambos límites antes de leer la imagen', async () => {
    const snapshot = project()
    const { blob } = snapshot.original
    const read = vi.spyOn(blob, 'arrayBuffer')
    const limit = 80 * 1024 * 1024
    Object.defineProperty(blob, 'size', { value: limit + 1, configurable: true })
    await expect(encodeProjectFile(snapshot)).rejects.toThrow(/imagen original.*80 MB/)
    Object.defineProperty(blob, 'size', { value: limit })
    snapshot.original.name = 'ñ'.repeat(7 * 1024 * 1024)
    await expect(encodeProjectFile(snapshot)).rejects.toThrow(/archivo.*120 MB/)
    expect(read).not.toHaveBeenCalled()
  })

  it('rechaza archivos que no son proyectos, versiones más nuevas y datos dañados, con un motivo claro', async () => {
    const good = JSON.parse(await encodeProjectFile(project()))
    const bad = [
      'no es json',
      JSON.stringify({ app: 'otra', kind: 'proyecto', schema: 1 }),
      JSON.stringify({ ...good, schema: 99 }),
      JSON.stringify({ ...good, image: { ...good.image, type: 'text/html' } }),
      JSON.stringify({ ...good, map: { ...good.map, width: -1 } }),
      JSON.stringify({ ...good, project: { ...good.project, mode: 'otro' } }),
    ]
    for (const text of bad) expect(() => decodeProjectFile(text), text.slice(0, 40)).toThrow(/\S/)
    expect(() => decodeProjectFile(JSON.stringify({ ...good, schema: 99 }))).toThrow(/versión más nueva/)
  })

  it('migra tintas antiguas con fecha de compra al importar', async () => {
    const good = JSON.parse(await encodeProjectFile(project()))
    good.project.customInks[0].fecha = '2026-12-02'
    expect(decodeProjectFile(JSON.stringify(good)).project.customInks[0]).not.toHaveProperty('fecha')
  })
})

it('referencia: el ΔE00 de las sugerencias de gris es el de inkLab', () => {
  const entry = gray(24.9, 7.5)
  for (const match of recommendLayerInks(entry, references).matches) {
    const lab = inkLab(match.components, references)!
    expect(match.score).toBeCloseTo(deltaE2000(rgbToLab(...hexToRgb(entry.hex)), lab), 6)
  }
})
