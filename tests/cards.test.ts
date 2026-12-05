import { describe, expect, it } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import {
  ALLERGY_NOTE, bestDropMix, buildZoneCards, catalogCard, catalogRole, dropMixText, dropRatios, filterInkRows, freshLab, healedLab,
  inkRows, isRedInk, itemFromCatalog, LIGHT_SKIN, mixDrops, pigmentsText, shareText, similarityBadge, similarityPercent,
  SOURCE_LABEL, zoneShares, type DropInk,
} from '../src/core/cards'
import { deltaE2000, hexToRgb, labToHex, neutralHex, rgbToLab } from '../src/core/color-space'
import { parseCatalog, parseCatalogSets, type CatalogInk } from '../src/core/compare'
import { OWNED_ITEMS, type InventoryItem } from '../src/core/inventory'
import { DEFAULT_SETTINGS, type FragmentMap, type PaletteEntry } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { buildMap } from '../src/core/segment'
import { stencilMask, stencilRgba, stencilThickness } from '../src/core/stencil'

const lab = (hex: string) => rgbToLab(...hexToRgb(hex))
const catalog = parseCatalog(catalogSource)

/** Catálogo de ejemplo con los campos nuevos del contrato de datos. */
const RICH = {
  version: 2, provider: 'Killer Ink',
  inks: [
    {
      id: 'ki-a-red', brand: 'Marca A', name: 'Fire Red', line: 'Serie Pro', families: ['rot'], size: '30ml', inStock: true,
      searchUrl: 'https://www.killerinktattoo.de/search?sSearch=Fire%20Red', productUrl: 'https://www.killerinktattoo.de/marca-a/fire-red',
      approxHex: '#c41e3a', approxLab: { l: 42.5, a: 64, b: 33 }, confidence: 'alta',
      source: 'carta-oficial', sourceUrl: 'https://example.com/carta.pdf', pigments: ['CI 12477', 'CI 77891'], pigmentsStatus: 'publicados', reach: 'ue-killer-ink',
    },
    {
      id: 'ki-a-blue', brand: 'Marca A', name: 'Deep Blue', families: ['blau'], inStock: false, searchUrl: 'https://www.killerinktattoo.de/search?sSearch=Deep%20Blue',
      approxHex: '#1e3a8a', confidence: 'media', source: 'foto-oficial', productUrl: null, pigments: [], reach: 'restringida',
    },
    { id: 'ki-b-green', brand: 'Marca B', name: 'Leaf', families: ['grun'], approxHex: '#3a8a3a', confidence: 'rara', source: 'otra', pigments: null },
    { id: 'malo', brand: 'X', name: 'Sin color', approxHex: 'rojo' },
  ],
  sets: [
    { id: 'set-a', brand: 'Marca A', name: 'Set básico', inkIds: ['ki-a-red', 'ki-a-blue', 'no-existe', 'ki-a-red'] },
    { id: 'set-vacio', brand: 'Marca B', name: 'Vacío', inkIds: ['no-existe'] },
  ],
}

describe('Contrato de datos del catálogo', () => {
  it('lee los campos opcionales nuevos (línea, URL de producto, fuente, pigmentos, REACH, confianza alta)', () => {
    const [red, blue, green] = parseCatalog(RICH)
    expect(parseCatalog(RICH)).toHaveLength(3)
    expect(red).toMatchObject({
      line: 'Serie Pro', productUrl: 'https://www.killerinktattoo.de/marca-a/fire-red', source: 'carta-oficial',
      sourceUrl: 'https://example.com/carta.pdf', pigments: ['CI 12477', 'CI 77891'], pigmentsStatus: 'publicados',
      reach: 'ue-killer-ink', confidence: 'alta', approxHex: '#C41E3A',
    })
    // Lista vacía: la marca no los publica. Falta: no hay dato.
    expect(blue).toMatchObject({ productUrl: null, source: 'foto-oficial', pigments: [], pigmentsStatus: 'no-publica', reach: 'restringida', inStock: false })
    expect(green).toMatchObject({ line: undefined, source: 'estimado', pigments: null, pigmentsStatus: 'desconocido', confidence: 'media' })
  })

  it('sin los campos nuevos usa valores por defecto (el JSON actual)', () => {
    for (const ink of catalog) {
      expect(['carta-oficial', 'foto-oficial', 'estimado']).toContain(ink.source)
      expect(['alta', 'media', 'baja']).toContain(ink.confidence)
      expect(['ue-killer-ink', 'restringida', 'desconocido']).toContain(ink.reach)
      expect(ink.productUrl === null || /^https?:\/\//.test(ink.productUrl)).toBe(true)
    }
    const old = parseCatalog({ inks: [{ id: 'a', brand: 'B', name: 'C', approxHex: '#123456', confidence: 'baja' }] })[0]
    expect(old).toMatchObject({ source: 'estimado', sourceUrl: null, productUrl: null, pigments: null, pigmentsStatus: 'desconocido', reach: 'ue-killer-ink', confidence: 'baja' })
    // Un catálogo de otro proveedor no se presenta como versión UE de Killer Ink.
    expect(parseCatalog({ provider: 'Otra tienda', inks: [{ id: 'a', brand: 'B', name: 'C', approxHex: '#123456' }] })[0].reach).toBe('desconocido')
  })

  it('lee los sets de fábrica y descarta tintas desconocidas, repetidas y sets vacíos', () => {
    expect(parseCatalogSets(RICH)).toEqual([{ id: 'set-a', brand: 'Marca A', name: 'Set básico', inkIds: ['ki-a-red', 'ki-a-blue'] }])
    expect(parseCatalogSets({ inks: RICH.inks })).toEqual([])
  })

  it('nunca acepta URL que no sean http(s)', () => {
    const [ink] = parseCatalog({ inks: [{ id: 'a', brand: 'B', name: 'C', approxHex: '#123456', productUrl: 'javascript:alert(1)', sourceUrl: 'ftp://x' }] })
    expect(ink.productUrl).toBeNull()
    expect(ink.sourceUrl).toBeNull()
  })
})

describe('Insignia y porcentaje de parecido', () => {
  it('umbrales ΔE00: ≤ 1 idéntica, ≤ 3 muy parecida, ≤ 6 parecida, ≤ 10 aproximada, > 10 lejana', () => {
    expect([0, 1, 1.01, 3, 5.9, 6, 9.99, 10, 10.01, 40].map((value) => similarityBadge(value).label)).toEqual([
      'IDÉNTICA', 'IDÉNTICA', 'MUY PARECIDA', 'MUY PARECIDA', 'PARECIDA', 'PARECIDA', 'APROXIMADA', 'APROXIMADA', 'LEJANA', 'LEJANA',
    ])
  })

  it('Parecido = 100 − 5 · ΔE00, recortado a 0–100', () => {
    expect([0, 1, 3, 6, 10, 20, 35, -1, Infinity, Number.NaN].map(similarityPercent)).toEqual([100, 95, 85, 70, 50, 0, 0, 100, 0, 0])
  })
})

describe('Muestras recién hecha y sanada (aproximadas)', () => {
  it('recién hecha: casi la tinta, algo más roja y brillante', () => {
    const ink = lab('#2E6DB5')
    const fresh = freshLab(ink)
    expect(deltaE2000(fresh, ink)).toBeLessThan(8)
    expect(fresh.a).toBeGreaterThan(ink.a)
    expect(fresh.l).toBeGreaterThan(ink.l)
  })

  it('sanada: se acerca a la piel y pierde croma; los negros se aclaran en lavado', () => {
    const ink = lab('#C41E3A')
    const healed = healedLab(ink)
    expect(Math.hypot(healed.a, healed.b)).toBeLessThan(Math.hypot(ink.a, ink.b))
    expect(deltaE2000(healed, LIGHT_SKIN)).toBeLessThan(deltaE2000(ink, LIGHT_SKIN))
    const black = lab('#151515')
    const healedBlack = healedLab(black)
    expect(healedBlack.l).toBeGreaterThan(black.l + 10)
    expect(healedBlack.b).toBeLessThan(0)
    expect(labToHex(healedBlack)).toMatch(/^#[0-9A-F]{6}$/)
  })
})

describe('Mezcla por gotas', () => {
  const inks: DropInk[] = [
    { id: 'red', label: 'Rojo', hex: '#C41E3A', lab: lab('#C41E3A') },
    { id: 'yellow', label: 'Amarillo', hex: '#E8C84A', lab: lab('#E8C84A') },
    { id: 'blue', label: 'Azul', hex: '#2E6DB5', lab: lab('#2E6DB5') },
    { id: 'black', label: 'Negro', hex: '#151515', lab: lab('#151515') },
    { id: 'white', label: 'Blanco', hex: '#F6F6F2', lab: lab('#F6F6F2') },
  ]

  it('proporciones enteras de 1 a 4 gotas sin repetir (2:2 = 1:1)', () => {
    const pairs = dropRatios(2)
    expect(pairs).toContainEqual([1, 1])
    expect(pairs).not.toContainEqual([2, 2])
    expect(pairs).toHaveLength(11)
    expect(dropRatios(3).every((ratio) => ratio.length === 3 && ratio.every((n) => n >= 1 && n <= 4))).toBe(true)
  })

  it('mezcla en Lab ponderada por gotas', () => {
    const mixed = mixDrops([{ lab: { l: 20, a: 10, b: 0 }, drops: 1 }, { lab: { l: 80, a: -10, b: 30 }, drops: 2 }])
    expect(mixed.l).toBeCloseTo(60)
    expect(mixed.a).toBeCloseTo(-10 / 3)
    expect(mixed.b).toBeCloseTo(20)
  })

  it('encuentra la proporción exacta de una mezcla controlada (2 rojo + 1 amarillo)', () => {
    const target = mixDrops([{ lab: inks[0].lab!, drops: 2 }, { lab: inks[1].lab!, drops: 1 }])
    const mix = bestDropMix(target, inks)!
    expect(mix.score).toBeLessThan(0.01)
    expect(mix.parts.map(({ ink, drops }) => [ink.id, drops])).toEqual([['red', 2], ['yellow', 1]])
    expect(dropMixText(mix)).toBe('2 gotas Rojo + 1 gota Amarillo = 3 gotas')
  })

  it('no mezcla colores opuestos (rojo y azul) y combina negro o blanco con cualquiera', () => {
    const purple = mixDrops([{ lab: inks[0].lab!, drops: 1 }, { lab: inks[2].lab!, drops: 1 }])
    const mix = bestDropMix(purple, inks)
    expect(mix?.parts.some(({ ink }) => ink.id === 'red') && mix.parts.some(({ ink }) => ink.id === 'blue')).toBeFalsy()
    const pink = mixDrops([{ lab: inks[0].lab!, drops: 1 }, { lab: inks[4].lab!, drops: 3 }])
    expect(bestDropMix(pink, inks)!.parts.map(({ ink }) => ink.id).sort()).toEqual(['red', 'white'])
  })

  it('sin tintas con color no hay mezcla', () => {
    expect(bestDropMix(lab('#808080'), [{ id: 'x', label: 'Diluyente' }])).toBeUndefined()
  })
})

describe('Zona, avisos y textos', () => {
  it('el % de la zona excluye el papel (Gris 0)', () => {
    const rows = [
      { index: 0, entry: { kind: 'gris', value: 0, hex: '#FFFFFF' } as PaletteEntry },
      { index: 1, entry: { kind: 'gris', value: 5, hex: '#777777' } as PaletteEntry },
      { index: 2, entry: { kind: 'gris', value: 10, hex: '#000000' } as PaletteEntry },
    ]
    const map = { fragments: [{ paletteIndex: 0, pixelCount: 500 }, { paletteIndex: 1, pixelCount: 300 }, { paletteIndex: 2, pixelCount: 100 }, { paletteIndex: 1, pixelCount: 100 }] } as FragmentMap
    const shares = zoneShares(rows, map)
    expect(shares.get(0)).toBe(0)
    expect(shares.get(1)).toBeCloseTo(0.8)
    expect(shares.get(2)).toBeCloseTo(0.2)
    expect([0.8, 0.052, 0.004, 0].map(shareText)).toEqual(['80 %', '5,2 %', '< 1 %', '0 %'])
  })

  it('nota de alergia en rojos: familia «rot» o tono rojo saturado, no en naranjas ni azules', () => {
    expect(isRedInk(lab('#C41E3A'))).toBe(true)
    expect(isRedInk(lab('#D9667F'))).toBe(true)
    expect(isRedInk(lab('#2E6DB5'))).toBe(false)
    expect(isRedInk(lab('#E88A3A'))).toBe(false)
    expect(isRedInk(lab('#F2D3B3'))).toBe(false)
    expect(isRedInk(lab('#2E6DB5'), ['blau', 'rot'])).toBe(true)
    expect(ALLERGY_NOTE).toMatch(/prueba de parche/)
  })

  it('pigmentos: lista, «no publica» o «no disponibles»', () => {
    expect(pigmentsText(['CI 77891', 'CI 12477'])).toBe('CI 77891 · 12477')
    expect(pigmentsText([], 'no-publica')).toBe('La marca no publica pigmentos')
    expect(pigmentsText(null, 'no-publica')).toBe('La marca no publica pigmentos')
    expect(pigmentsText(null)).toBe('Pigmentos no disponibles')
    expect(SOURCE_LABEL['carta-oficial']).toBe('Carta oficial')
    expect(SOURCE_LABEL['foto-oficial']).toBe('Foto oficial (aprox.)')
    expect(SOURCE_LABEL.estimado).toBe('Estimado por el nombre')
  })
})

/** Mapa de una fila con los colores dados, i + 1 píxeles cada uno. */
function mapOf(hexes: string[]) {
  const pixels = hexes.flatMap((hex, i) => Array.from({ length: (i + 1) * 3 }, () => [...hexToRgb(hex), 255] as const))
  const source = { data: Uint8ClampedArray.from(pixels.flat()), width: pixels.length, height: 1 }
  return buildMap(source, 'color', { ...DEFAULT_SETTINGS, colorLimit: 40, minAreaMm2: 0 }, 7)
}

describe('Cartas por zona', () => {
  const map = mapOf(['#7A4B2A', '#E88A3A', '#C8442F', '#2E6DB5', '#151515', '#F4B6C8', '#6B8E3D'])
  const rows = applicationOrder(map)
  const cards = buildZoneCards({ rows, map, items: OWNED_ITEMS, catalog })

  it('una carta por capa con tinta, en orden de aplicación (de oscuro a claro), con la tinta propia primero', () => {
    expect(cards).toHaveLength(rows.length)
    expect(cards.map(({ step }) => step)).toEqual(rows.map((_, i) => i + 1))
    for (const card of cards) {
      expect(card.own?.kind).toBe('propia')
      expect(card.own!.percent).toBe(similarityPercent(card.own!.score))
      expect(card.own!.badge).toEqual(similarityBadge(card.own!.score))
      expect(card.own!.fresh).toMatch(/^#[0-9A-F]{6}$/)
      expect(card.own!.healed).toMatch(/^#[0-9A-F]{6}$/)
    }
    expect(cards.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1)
  })

  it('«Por comprar» nunca es una tinta propia y solo aparece si mejora lo propio en 2 ΔE00 o más', () => {
    const ownedKeys = new Set(OWNED_ITEMS.map(({ brand, name }) => `${brand.split(' ')[0].toLowerCase()}|${name.toLowerCase()}`))
    for (const card of cards) {
      if (!card.buy) continue
      expect(card.buy.kind).toBe('comprar')
      expect(ownedKeys.has(`${card.buy.brand.split(' ')[0].toLowerCase()}|${card.buy.name.toLowerCase()}`)).toBe(false)
      const ownBest = Math.min(card.own!.score, card.mix?.to ?? Infinity)
      expect(ownBest - card.buy.score).toBeGreaterThanOrEqual(2)
      expect(card.buy.shopUrl).toMatch(/^https:\/\//)
      expect(card.buy.euVersion).toBe(true)
    }
  })

  it('la mezcla por gotas solo aparece si mejora la mejor tinta sola en 2 ΔE00 o más', () => {
    for (const card of cards) if (card.mix) expect(card.mix.from - card.mix.to).toBeGreaterThanOrEqual(2)
  })

  it('caso controlado: un color entre dos tintas propias da una mezcla por gotas que mejora', () => {
    const items: InventoryItem[] = [
      { id: 'r', brand: 'Propia', name: 'Rojo', role: 'color', origin: 'manual', approxHex: '#C41E3A' },
      { id: 'y', brand: 'Propia', name: 'Amarillo', role: 'color', origin: 'manual', approxHex: '#E8C84A' },
    ]
    const target = labToHex(mixDrops([{ lab: lab('#C41E3A'), drops: 1 }, { lab: lab('#E8C84A'), drops: 1 }]))
    const single = mapOf([target])
    const [card] = buildZoneCards({ rows: applicationOrder(single), map: single, items, catalog: [] })
    expect(card.mix).toBeDefined()
    expect(card.mix!.to).toBeLessThan(1)
    expect(card.mix!.from - card.mix!.to).toBeGreaterThanOrEqual(2)
    expect(dropMixText(card.mix!.mix)).toMatch(/^1 gota (Rojo|Amarillo) \+ 1 gota (Amarillo|Rojo) = 2 gotas$/)
    // Tintas añadidas a mano que no vienen de Killer Ink: aviso REACH y color indicado por el usuario.
    expect(card.own).toMatchObject({ source: 'propia', reach: 'añadida', euVersion: false })
  })

  it('capas grises: lavado de Union Black y Shading Solution como mezcla por gotas', () => {
    const gray: FragmentMap = {
      width: 4, height: 1, labels: Uint32Array.of(1, 1, 2, 2),
      palette: [{ kind: 'gris', value: 5, hex: neutralHex(50) }, { kind: 'gris', value: 0, hex: '#FFFFFF' }],
      fragments: [
        { id: 'F-1', paletteIndex: 0, pixelCount: 2, areaMm2: 1, bbox: { x: 0, y: 0, width: 2, height: 1 }, centroid: { x: 0, y: 0 }, label: { x: 0, y: 0 } },
        { id: 'F-2', paletteIndex: 1, pixelCount: 2, areaMm2: 1, bbox: { x: 2, y: 0, width: 2, height: 1 }, centroid: { x: 2, y: 0 }, label: { x: 2, y: 0 } },
      ],
    }
    const result = buildZoneCards({ rows: applicationOrder(gray), map: gray, items: OWNED_ITEMS, catalog })
    expect(result).toHaveLength(1) // el papel no lleva carta
    const [card] = result
    expect(card.neutral).toBe(true)
    expect(card.share).toBe(1)
    expect(card.mix?.mix.name).toMatch(/^Lavado (claro|medio)$/)
    expect(dropMixText(card.mix!.mix)).toMatch(/^\d gotas? Union Black( Ink)? \+ \d gotas? Shading Solution = \d gotas$/)
  })

  it('la tinta elegida por Neptali para la capa sale como tinta propia («tu elección»)', () => {
    const row = rows.find(({ entry }) => entry.hex !== '#151515')!
    const union = OWNED_ITEMS.find(({ name }) => /union black/i.test(name))!
    const chosen = buildZoneCards({ rows, map, items: OWNED_ITEMS, catalog, assignments: new Map([[row.index, { label: union.name, components: [{ id: union.id, parts: 1 }] }]]) })
    expect(chosen.find(({ index }) => index === row.index)!.own).toMatchObject({ name: union.name, assigned: true })
  })

  it('las tintas propias de Killer Ink toman fuente, pigmentos y versión UE de su equivalente en el catálogo', () => {
    const richCatalog = parseCatalog(RICH)
    const items: InventoryItem[] = [{ id: 'mine', brand: 'Marca A', name: 'Fire Red', role: 'color', origin: 'owned', approxHex: '#C41E3A' }]
    const red = mapOf(['#C41E3A'])
    const [card] = buildZoneCards({ rows: applicationOrder(red), map: red, items, catalog: richCatalog })
    expect(card.own).toMatchObject({
      name: 'Fire Red', source: 'carta-oficial', pigments: ['CI 12477', 'CI 77891'], euVersion: true, red: true, line: 'Serie Pro',
      shopUrl: 'https://www.killerinktattoo.de/marca-a/fire-red',
    })
    expect(card.own?.reach).toBeUndefined()
    // Ya es propia: no puede salir como «Por comprar».
    expect(card.buy?.catalogId).not.toBe('ki-a-red')
  })

  it('nunca propone comprar otro negro para una capa negra: los negros del catálogo salen del nombre', () => {
    const black: FragmentMap = {
      width: 2, height: 1, labels: Uint32Array.of(1, 1),
      palette: [{ kind: 'gris', value: 10, hex: '#000000' }],
      fragments: [{ id: 'F-1', paletteIndex: 0, pixelCount: 2, areaMm2: 1, bbox: { x: 0, y: 0, width: 2, height: 1 }, centroid: { x: 0, y: 0 }, label: { x: 0, y: 0 } }],
    }
    const [card] = buildZoneCards({ rows: applicationOrder(black), map: black, items: OWNED_ITEMS, catalog })
    expect(card.own?.name).toMatch(/black/i)
    expect(card.buy).toBeUndefined()
  })

  it('una tinta del catálogo restringida lleva el aviso REACH; la tienda usa searchUrl si no hay productUrl', () => {
    const blue = parseCatalog(RICH)[1]
    const card = catalogCard(blue, blue.approxLab, 'comprar')
    expect(card).toMatchObject({ reach: 'restringida', euVersion: false, shopUrl: blue.searchUrl, percent: 100, badge: { label: 'IDÉNTICA' } })
  })
})

describe('Página Mis tintas', () => {
  const rich = parseCatalog(RICH)

  it('cada tinta del catálogo una vez; las de los pedidos siempre propias; las añadidas sin catálogo también', () => {
    const items: InventoryItem[] = [
      { id: 'order', brand: 'Marca A', name: 'Fire Red', role: 'color', origin: 'owned' },
      itemFromCatalog(rich[2]),
      { id: 'hand', brand: 'Otra', name: 'Mi gris', role: 'color', origin: 'manual', approxHex: '#777777' },
      { id: 'wish', brand: 'Marca A', name: 'Deep Blue', role: 'color', origin: 'wishlist' },
    ]
    const rows = inkRows(rich, items, [items[0]])
    expect(rows.map(({ key, owned, locked }) => [key, owned, locked])).toEqual([
      ['ki-a-red', true, true], ['ki-a-blue', false, false], ['ki-b-green', true, false], ['hand', true, false],
    ])
    expect(filterInkRows(rows, 'fire').map(({ key }) => key)).toEqual(['ki-a-red'])
    expect(filterInkRows(rows, '', 'Marca A').map(({ key }) => key)).toEqual(['ki-a-red', 'ki-a-blue'])
    expect(filterInkRows(rows, '', '', true).map(({ key }) => key)).toEqual(['ki-a-red', 'ki-b-green', 'hand'])
    expect(filterInkRows(rows, 'serie pro').map(({ key }) => key)).toEqual(['ki-a-red'])
  })

  it('marcar una tinta del catálogo crea un ítem propio «manual» con su color y su rol', () => {
    expect(itemFromCatalog(rich[0])).toMatchObject({ id: 'cat-ki-a-red', origin: 'manual', role: 'color', approxHex: '#C41E3A', catalogId: 'ki-a-red' })
    const black = catalog.find((ink) => ink.families.includes('schwarz') && ink.approxLab.l < 15)!
    expect(catalogRole(black)).toBe('negro')
    const white = catalog.find((ink) => ink.families.includes('weiss') && ink.approxLab.l > 90)!
    expect(catalogRole(white)).toBe('blanco')
  })

  it('marcar una tinta del catálogo cambia la recomendación: deja de ser «Por comprar» y pasa a ser propia', () => {
    // El primer color de prueba que tus tintas no cubren y el catálogo sí.
    const hex = ['#E88A3A', '#7A4B2A', '#A86B3C', '#2BA39A', '#F2D3B3', '#5C3B6B'].find((value) => {
      const single = mapOf([value])
      return buildZoneCards({ rows: applicationOrder(single), map: single, items: OWNED_ITEMS, catalog })[0].buy
    })!
    const map = mapOf([hex])
    const rows = applicationOrder(map)
    const before = buildZoneCards({ rows, map, items: OWNED_ITEMS, catalog })[0]
    expect(before.buy).toBeDefined()
    const bought = catalog.find(({ id }) => id === before.buy!.catalogId)! as CatalogInk
    const after = buildZoneCards({ rows, map, items: [...OWNED_ITEMS, itemFromCatalog(bought)], catalog })[0]
    expect(after.own?.catalogId).toBe(bought.id)
    expect(after.buy?.catalogId).not.toBe(bought.id)
  })
})

describe('Esténcil', () => {
  it('contornos entre capas distintas y con el fondo, no entre zonas de la misma capa', () => {
    // 6 × 3: capa 0 (zonas 1 y 2) | capa 1 (zona 3); fila de abajo fuera del motivo.
    const map = {
      width: 6, height: 3,
      labels: Uint32Array.of(1, 1, 2, 2, 3, 3, 1, 1, 2, 2, 3, 3, 0, 0, 0, 0, 0, 0),
      fragments: [{ paletteIndex: 0 }, { paletteIndex: 0 }, { paletteIndex: 1 }] as FragmentMap['fragments'],
    }
    const mask = stencilMask(map, 1)
    // Entre las zonas 1 y 2 (misma capa) no hay línea; entre 2 y 3 sí; el fondo no es contorno.
    expect(mask[1]).toBe(1) // borde superior de la imagen
    expect(mask[6 + 1]).toBe(1) // toca el fondo por debajo
    expect([mask[6 + 3], mask[6 + 4]]).toEqual([1, 1])
    expect(Array.from(mask.slice(12))).toEqual([0, 0, 0, 0, 0, 0])
    const rgba = stencilRgba(mask)
    expect(Array.from(rgba.slice(0, 4))).toEqual([0, 0, 0, 255])
    expect(Array.from(rgba.slice(12 * 4, 12 * 4 + 4))).toEqual([255, 255, 255, 255])
  })

  it('separa capas en un mapa real sin pintar el interior', () => {
    const map = mapOf(['#C41E3A', '#2E6DB5'])
    const mask = stencilMask(map, 1)
    expect(mask.some(Boolean)).toBe(true)
    expect(stencilThickness(512, 512)).toBe(1)
    expect(stencilThickness(2000, 1500)).toBe(3)
  })
})
