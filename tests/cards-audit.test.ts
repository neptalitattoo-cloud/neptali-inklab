// Pruebas de la auditoría de las cartas (audit-cartas.md): color de referencia único (hallazgo 2),
// procedencia UE / REACH (3), elecciones de mezcla y reserva (6), PNG (7) y sugerencias 1, 2 y 6.
import { describe, expect, it } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import {
  ALLERGY_NOTE, buildZoneCards, cardNotes, EU_LABEL, inkRows, itemFromCatalog, mixGainText, REACH_NOTE, setCompleteness,
  SOURCE_LABEL, zoneChoiceNote, zoneInkText, type ZoneCard,
} from '../src/core/cards'
import { shouldShare } from '../src/cards-view'
import { hexToRgb, neutralHex } from '../src/core/color-space'
import {
  catalogHexFor, compareLayers, ignoredChoiceText, parseCatalog, parseCatalogSets, withCatalogReferences, type CatalogInk,
} from '../src/core/compare'
import { MIX_PRESETS, OWNED_ITEMS, RESERVA_LABEL, type InventoryItem } from '../src/core/inventory'
import { DEFAULT_SETTINGS, type FragmentMap } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { recommendLayerInks } from '../src/core/recommend'
import { buildMap } from '../src/core/segment'

const catalog = parseCatalog(catalogSource)

/** Catálogo mínimo: una carta oficial (rojo), una estimada (verde) y una restringida (azul). */
const TEST = parseCatalog({
  provider: 'Killer Ink',
  inks: [
    {
      id: 'ki-a-red', brand: 'Marca A', name: 'Fire Red', families: ['rot'], approxHex: '#C41E3A', confidence: 'alta',
      source: 'carta-oficial', sourceUrl: 'https://example.com/carta.pdf', pigments: ['CI 12477'], pigmentsStatus: 'publicados',
      pigmentsUrl: 'https://example.com/ficha.pdf', productUrl: 'https://www.killerinktattoo.de/marca-a/fire-red',
      searchUrl: 'https://www.killerinktattoo.de/search?sSearch=Fire%20Red',
    },
    { id: 'ki-b-green', brand: 'Marca B', name: 'Leaf', families: ['grun'], approxHex: '#3A8A3A', confidence: 'baja', source: 'estimado', searchUrl: 'javascript:alert(1)' },
    { id: 'ki-a-blue', brand: 'Marca A', name: 'Deep Blue', families: ['blau'], approxHex: '#1E3A8A', confidence: 'media', source: 'foto-oficial', reach: 'restringida' },
  ],
})

function mapOf(colors: string[]): FragmentMap {
  const data = Uint8ClampedArray.from(colors.flatMap((hex) => [...hexToRgb(hex), 255, ...hexToRgb(hex), 255]))
  return buildMap({ data, width: colors.length * 2, height: 1 }, 'color', { ...DEFAULT_SETTINGS, colorLimit: 40, minAreaMm2: 0 }, 7)
}

function oneCard(hex: string, items: readonly InventoryItem[], inks: readonly CatalogInk[] = TEST, assignment?: { label: string; components: { id: string; parts: number }[] }) {
  const map = mapOf([hex])
  const rows = applicationOrder(map)
  return buildZoneCards({ rows, map, items, catalog: inks, assignments: assignment && new Map([[rows[0].index, assignment]]) })[0]
}

const grayMap = (value: number, l: number): FragmentMap => ({
  width: 2, height: 1, labels: Uint32Array.of(1, 1),
  palette: [{ kind: 'gris', value, hex: neutralHex(l) }],
  fragments: [{ id: 'F-1', paletteIndex: 0, pixelCount: 2, areaMm2: 1, bbox: { x: 0, y: 0, width: 2, height: 1 }, centroid: { x: 0, y: 0 }, label: { x: 0, y: 0 } }],
})

describe('Hallazgo 2 · un solo color de referencia por tinta', () => {
  it('un bote de los pedidos con otro color toma el de la carta oficial: la carta dice «Carta oficial» con ese color', () => {
    const items: InventoryItem[] = [{ id: 'mine', brand: 'Marca A', name: 'Fire Red', role: 'color', origin: 'owned', approxHex: '#F4B6C8' }]
    const { own } = oneCard('#C41E3A', items)
    expect(own).toMatchObject({ hex: '#C41E3A', source: 'carta-oficial', sourceUrl: 'https://example.com/carta.pdf', confidence: 'alta', euVersion: true, percent: 100 })
    expect(own?.reach).toBeUndefined()
  })

  it('con un equivalente solo estimado se queda con su color: «Estimado», sin enlace ni confianza del catálogo', () => {
    const items: InventoryItem[] = [{ id: 'mine', brand: 'Marca B', name: 'Leaf', role: 'color', origin: 'owned', approxHex: '#55AA55' }]
    const { own } = oneCard('#55AA55', items)
    expect(own).toMatchObject({ hex: '#55AA55', source: 'estimado', sourceUrl: null, euVersion: true })
    expect(own?.confidence).toBeUndefined()
    expect(SOURCE_LABEL[own!.source]).not.toBe('Carta oficial')
  })

  it('datos reales: Light Pink 2, Pastel Green 2 y JF Purple usan su carta oficial en cartas, comparación y cuentagotas', () => {
    const references = withCatalogReferences(OWNED_ITEMS, catalog)
    for (const [name, hex] of [['Light Pink 2', '#DC5C7F'], ['Pastel Green 2', '#009E64'], ['JF Purple', '#32164B']] as const) {
      const official = catalog.find((ink) => ink.brand === 'World Famous Limitless' && ink.name === name)!
      expect(official).toMatchObject({ source: 'carta-oficial', approxHex: hex })
      const item = references.find((entry) => entry.name === name)!
      expect(item.approxHex).toBe(hex)
      // Cartas.
      const card = oneCard(hex, OWNED_ITEMS, catalog)
      expect(card.own).toMatchObject({ name, hex, source: 'carta-oficial' })
      // Comparación (Mis tintas) y cuentagotas con los mismos ítems: el mismo color.
      const map = mapOf([hex])
      const rows = applicationOrder(map)
      const [layer] = compareLayers({ rows, map, items: OWNED_ITEMS, catalog })
      expect(layer.mine).toMatchObject({ label: name, hex })
      const { matches } = recommendLayerInks(rows[0].entry, references)
      expect(matches[0]).toMatchObject({ label: name, hex })
    }
  })

  it('catalogHexFor: diluyentes nunca; un negro solo toma un negro; las marcadas en Mis tintas siguen al catálogo', () => {
    const [red] = TEST
    expect(catalogHexFor({ id: 'd', brand: 'Marca A', name: 'Fire Red', role: 'diluyente', origin: 'owned' }, red)).toBeUndefined()
    expect(catalogHexFor({ id: 'n', brand: 'Marca A', name: 'Fire Red', role: 'negro', origin: 'owned' }, red)).toBeUndefined()
    expect(catalogHexFor({ ...itemFromCatalog(red), approxHex: '#000001' }, red)).toBe('#C41E3A')
    // Tinta añadida a mano con su propio color: lo conserva.
    expect(catalogHexFor({ id: 'h', brand: 'Marca A', name: 'Fire Red', role: 'color', origin: 'manual', approxHex: '#FF0000' }, red)).toBeUndefined()
    expect(withCatalogReferences(OWNED_ITEMS, [])).toBe(OWNED_ITEMS)
  })

  it('la página Mis tintas muestra el mismo color que las cartas', () => {
    const rows = inkRows(TEST, [
      { id: 'mine', brand: 'Marca A', name: 'Fire Red', role: 'color', origin: 'owned', approxHex: '#F4B6C8' },
      { id: 'hand', brand: 'Marca B', name: 'Leaf', role: 'color', origin: 'manual', approxHex: '#55AA55' },
    ], [])
    expect(rows.find(({ key }) => key === 'ki-a-red')).toMatchObject({ hex: '#C41E3A', source: 'carta-oficial', owned: true })
    expect(rows.find(({ key }) => key === 'ki-b-green')).toMatchObject({ hex: '#55AA55', source: 'propia', owned: true })
  })
})

describe('Hallazgo 3 · versión UE y aviso REACH según la procedencia del bote', () => {
  it('una tinta añadida a mano con el nombre de una del catálogo: color y pigmentos, pero sin «Versión UE» y con aviso REACH', () => {
    const items: InventoryItem[] = [{ id: 'us', brand: 'Marca A', name: 'Fire Red', role: 'color', origin: 'manual' }]
    const { own } = oneCard('#C41E3A', items)
    expect(own).toMatchObject({ hex: '#C41E3A', source: 'carta-oficial', pigments: ['CI 12477'], euVersion: false, reach: 'añadida' })
    // Con su propio color: «Color indicado por ti», sin el enlace de la carta.
    const hand = oneCard('#FF3030', [{ ...items[0], approxHex: '#FF3030' }]).own
    expect(hand).toMatchObject({ hex: '#FF3030', source: 'propia', sourceUrl: null, euVersion: false, reach: 'añadida' })
    // Importada: igual.
    expect(oneCard('#C41E3A', [{ ...items[0], origin: 'imported' }]).own).toMatchObject({ euVersion: false, reach: 'añadida' })
  })

  it('una tinta marcada en Mis tintas (catalogId) es versión UE también sin catálogo cargado (o si falló)', () => {
    const marked = itemFromCatalog(TEST[0])
    const loading = oneCard('#C41E3A', [marked], [])
    expect(loading.own).toMatchObject({ source: 'estimado', euVersion: true, sourceUrl: null })
    expect(loading.own?.reach).toBeUndefined()
    const loaded = oneCard('#C41E3A', [marked])
    expect(loaded.own).toMatchObject({ source: 'carta-oficial', euVersion: true, catalogId: 'ki-a-red', pigmentsUrl: 'https://example.com/ficha.pdf' })
  })

  it('un bote de los pedidos sin equivalente sigue siendo versión UE; uno equivalente a una restringida lleva el aviso', () => {
    expect(oneCard('#123456', [{ id: 'o', brand: 'Otra', name: 'Azul noche', role: 'color', origin: 'owned', approxHex: '#123456' }]).own)
      .toMatchObject({ source: 'estimado', euVersion: true })
    expect(oneCard('#1E3A8A', [{ id: 'o', brand: 'Marca A', name: 'Deep Blue', role: 'color', origin: 'owned' }]).own)
      .toMatchObject({ source: 'foto-oficial', euVersion: false, reach: 'restringida' })
  })
})

describe('Hallazgo 6 · las cartas respetan la mezcla o la reserva elegidas', () => {
  const gray = grayMap(7.5, 30)
  const rows = applicationOrder(gray)
  const wash = (id: string) => {
    const preset = MIX_PRESETS.find((mix) => mix.id === id)!
    return { label: preset.name, components: [{ id: preset.blackId, parts: preset.blackParts }, { id: preset.solutionId, parts: preset.solutionParts }] }
  }

  it('un lavado anotado sale como mezcla «Tu elección» aunque otro se parezca más, y manda en el orden de aplicación', () => {
    const [suggested] = buildZoneCards({ rows, map: gray, items: OWNED_ITEMS, catalog })
    expect(suggested.mix?.mix.name).toBe('Lavado oscuro')
    const [chosen] = buildZoneCards({ rows, map: gray, items: OWNED_ITEMS, catalog, assignments: new Map([[rows[0].index, wash('mix-claro')]]) })
    expect(chosen.mix).toMatchObject({ assigned: true, mix: { name: 'Lavado claro' } })
    expect(chosen.mix!.to).toBeGreaterThan(suggested.mix!.to)
    expect(chosen.choice).toEqual({ label: 'Lavado claro (mezcla)', kind: 'mezcla', ignored: false })
    expect(zoneInkText(chosen)).toBe('Lavado claro (tu elección)')
    expect(zoneInkText(suggested)).toBe('Lavado oscuro')
    expect(mixGainText(chosen.mix!)).toMatch(/^Tu mezcla: ΔE \d+,\d/)
  })

  it('una mezcla de color anotada también se muestra, con sus gotas', () => {
    const red = OWNED_ITEMS.find(({ name }) => name === 'Barcelona Red')!
    const yellow = OWNED_ITEMS.find(({ name }) => name === 'Faro Yellow')!
    const card = oneCard('#D86A40', OWNED_ITEMS, [], { label: 'Barcelona Red + Faro Yellow (1:1, aproximado)', components: [{ id: red.id, parts: 1 }, { id: yellow.id, parts: 1 }] })
    expect(card.mix).toMatchObject({ assigned: true, mix: { total: 2 } })
    expect(card.mix!.mix.parts.map(({ ink, drops }) => [ink.label, drops])).toEqual([['Barcelona Red', 1], ['Faro Yellow', 1]])
    expect(zoneInkText(card)).toBe('Mezcla Barcelona Red + Faro Yellow (tu elección)')
  })

  it('la reserva de piel elegida se indica en la carta y en el orden de aplicación', () => {
    const [card] = buildZoneCards({ rows, map: gray, items: OWNED_ITEMS, catalog, assignments: new Map([[rows[0].index, { label: RESERVA_LABEL, components: [] }]]) })
    expect(card.choice).toMatchObject({ kind: 'reserva', ignored: false })
    expect(zoneInkText(card)).toBe(RESERVA_LABEL + ' (tu elección)')
    expect(zoneChoiceNote(card)).toContain(RESERVA_LABEL)
    expect(cardNotes(card, card.own!).join(' ')).toContain(RESERVA_LABEL)
  })

  it('una elección sin color de referencia se avisa con el mismo texto que la comparación y se muestra la sugerencia', () => {
    const items: InventoryItem[] = [...OWNED_ITEMS, { id: 'sin-color', brand: 'Otra', name: 'Sin color', role: 'color', origin: 'imported' }]
    const card = oneCard('#C41E3A', items, [], { label: 'Sin color', components: [{ id: 'sin-color', parts: 1 }] })
    expect(card.choice).toEqual({ label: 'Sin color', kind: 'tinta', ignored: true })
    expect(card.own?.assigned).toBe(false)
    expect(card.own?.name).toBe('Barcelona Red')
    expect(zoneChoiceNote(card)).toBe('T' + ignoredChoiceText('Sin color').slice(1) + '.')
    expect(zoneInkText(card)).toBe('Barcelona Red')
  })
})

describe('Hallazgo 7 · notas del PNG («Guardar carta»)', () => {
  const zone = (mix?: ZoneCard['mix']): Pick<ZoneCard, 'mix' | 'choice'> => ({ mix })
  const mix: NonNullable<ZoneCard['mix']> = {
    mix: { parts: [{ ink: { id: 'a', label: 'A' }, drops: 2 }, { ink: { id: 'b', label: 'B' }, drops: 1 }], total: 3, hex: '#808080', lab: { l: 50, a: 0, b: 0 }, score: 1 },
    from: Infinity, to: 1, badge: { id: 'identica', label: 'IDÉNTICA' }, percent: 95,
  }
  const base = { assigned: false, red: false, euVersion: false } as const

  it('lleva el aviso REACH y la versión UE como la carta en pantalla', () => {
    expect(cardNotes(zone(), { ...base, kind: 'comprar', reach: 'restringida' })).toEqual(['REACH: ' + REACH_NOTE.restringida, 'Por comprar'])
    expect(cardNotes(zone(), { ...base, kind: 'propia', reach: 'añadida', red: true })).toEqual([ALLERGY_NOTE, 'REACH: ' + REACH_NOTE.añadida])
    expect(cardNotes(zone(), { ...base, kind: 'propia', euVersion: true })).toEqual([EU_LABEL])
  })

  it('la mezcla solo va en la carta de la tinta propia y nunca escribe «∞»', () => {
    const own = cardNotes(zone(mix), { ...base, kind: 'propia' })
    expect(own).toEqual(['2 gotas A + 1 gota B = 3 gotas · ΔE 1,0: no tienes ninguna tinta sola para esta capa'])
    expect(own.join(' ')).not.toContain('∞')
    expect(cardNotes(zone(mix), { ...base, kind: 'comprar' })).toEqual(['Por comprar'])
    expect(mixGainText({ from: 5, to: 2 })).toBe('Mejora ΔE 5,0 → 2,0 frente a la mejor tinta sola')
  })
})

describe('Sugerencias', () => {
  it('1 · Guardar carta comparte solo en pantallas táctiles; en escritorio descarga', () => {
    expect(shouldShare((query) => ({ matches: query === '(pointer: coarse)' }))).toBe(true)
    expect(shouldShare(() => ({ matches: false }))).toBe(false)
    expect(shouldShare(undefined)).toBe(false)
  })

  it('2 · searchUrl solo http(s), en el catálogo y en los botes importados', () => {
    expect(TEST[1].searchUrl).toBe('')
    expect(oneCard('#3A8A3A', [], TEST).buy?.shopUrl).toBeUndefined()
    const imported: InventoryItem = { id: 'i', brand: 'Otra', name: 'Rojo', role: 'color', origin: 'imported', approxHex: '#C41E3A', searchUrl: 'javascript:alert(1)' }
    expect(oneCard('#C41E3A', [imported], []).own?.shopUrl).toBeUndefined()
    expect(oneCard('#C41E3A', [{ ...imported, origin: 'owned' }], []).own?.shopUrl).toMatch(/^https:\/\/www\.killerinktattoo\.de\/search/)
  })

  it('6 · un set con menos tintas que su nombre («6x» con 5) se avisa; pigmentsUrl llega a la carta', () => {
    const sets = parseCatalogSets(catalogSource, catalog)
    const silvano = sets.find(({ name }) => /Silvano Fiato Blackwash Set/.test(name))!
    expect(silvano).toMatchObject({ expectedCount: 6 })
    const { missing, note } = setCompleteness(silvano)
    expect(missing).toBe(1)
    expect(note).toMatch(/trae 6 botes, pero en el catálogo solo se encontraron 5/)
    const victor = sets.find(({ name }) => name === 'Victor Portugal Set')!
    expect(setCompleteness(victor)).toEqual({ missing: 0 })
    const withSheet = catalog.find((ink) => ink.pigmentsUrl)!
    expect(withSheet.pigmentsUrl).toMatch(/^https:\/\//)
    expect(oneCard(withSheet.approxHex, [itemFromCatalog(withSheet)], catalog).own?.pigmentsUrl).toBe(withSheet.pigmentsUrl)
  })
})
