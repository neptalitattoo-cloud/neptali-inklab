import { describe, expect, it } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import { deltaE2000, hexToRgb, neutralHex, rgbToLab } from '../src/core/color-space'
import {
  bestCandidate, catalogBrands, catalogCandidates, catalogPick, compareLayers, displayHex, entryLab, fidelity,
  fidelityLabel, filterCatalog, inkLab, layerAssignments, layerLut, layerPixels, MIN_GAIN, minePick, nameKey, ownedBottles,
  ownedCatalogMatch, packRgba, parseCatalog, recolorPixels, REFERENCE_HEX, withCatalogReferences,
  type CatalogInk, type InkPick, type LayerComparison,
} from '../src/core/compare'
import { MIX_PRESETS, OWNED_ITEMS, type InventoryItem } from '../src/core/inventory'
import { DEFAULT_SETTINGS, type PaletteEntry } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { buildMap } from '../src/core/segment'
import { gainText, inkName, readExcludedBrands } from '../src/compare-view'

const catalog = parseCatalog(catalogSource)
const color = (hex: string): PaletteEntry => ({ kind: 'color', hex, lab: rgbToLab(...hexToRgb(hex)) })
const gray = (value: number): PaletteEntry => ({ kind: 'gris', value, hex: neutralHex(100 - value * 10) })

// Colores de un dibujo como el osito: marrones, naranjas, rosas, cremas, verdes, azules y negros.
const SAMPLE = [
  '#7A4B2A', '#A86B3C', '#D9A066', '#F2D3B3', '#E88A3A', '#C8442F', '#F4B6C8', '#D9667F', '#6B8E3D',
  '#2E6DB5', '#9AC5E5', '#3B2A20', '#151515', '#FAF3E6', '#B9A27E', '#7D5BA6', '#E8C84A', '#5C3B6B',
]

function sampleMap() {
  const pixels = SAMPLE.flatMap((hex, i) => Array.from({ length: i + 1 }, () => [...hexToRgb(hex), 255] as const))
  const source = { data: Uint8ClampedArray.from(pixels.flat()), width: pixels.length, height: 1 }
  return buildMap(source, 'color', { ...DEFAULT_SETTINGS, colorLimit: 40, minAreaMm2: 0 }, 7)
}

describe('Catálogo completo', () => {
  it('lee las 665 tintas con Lab finito, confianza y enlace de búsqueda', () => {
    expect(catalog).toHaveLength(665)
    for (const ink of catalog) {
      expect([ink.approxLab.l, ink.approxLab.a, ink.approxLab.b].every(Number.isFinite)).toBe(true)
      // Contrato de datos: 'alta' (carta oficial), 'media' o 'baja'.
      expect(['alta', 'media', 'baja']).toContain(ink.confidence)
      expect(ink.searchUrl).toMatch(/^https:\/\/www\.killerinktattoo\.de\/search\?sSearch=/)
    }
    const brands = catalogBrands(catalog)
    expect(brands).toHaveLength(22)
    expect(brands.reduce((sum, { count }) => sum + count, 0)).toBe(665)
  })

  it('reconoce los botes propios en el catálogo aunque cambie la forma de escribir la marca', () => {
    expect(nameKey('Dynamic', 'Union Black Ink')).toBe(nameKey('Dynamic Color', 'Dynamic Union Black'))
    expect(nameKey('Eclipse', 'Black Tattoofarbe')).toBe(nameKey('Eclipse', 'Eclipse Black'))
    const find = (brand: string, name: string) => catalog.find((ink) => ink.brand === brand && ink.name === name)!
    expect(ownedCatalogMatch(find('Radiant Evolved', 'Barcelona Red'), OWNED_ITEMS)?.sku).toBe('RADEVO30-BARRED')
    expect(ownedCatalogMatch(find('Quantum', 'Heavy Flow'), OWNED_ITEMS)?.sku).toBe('QUAGL30-HEAFLOV2')
    expect(ownedCatalogMatch(find('World Famous Limitless', 'Light Blue 2 v2'), OWNED_ITEMS)?.sku).toBe('LTLB2V21-S')
    expect(ownedCatalogMatch(find('World Famous Limitless', 'Light Purple 2 v2'), OWNED_ITEMS)).toBeUndefined()
  })
})

describe('Mejor tinta por capa', () => {
  const map = sampleMap()
  const rows = applicationOrder(map)
  const layers = compareLayers({ rows, map, items: OWNED_ITEMS, catalog })

  it('el catálogo nunca queda peor que Mis tintas salvo cuando Mis tintas usa una mezcla o un lavado', () => {
    expect(layers.length).toBeGreaterThan(10)
    let better = 0
    for (const layer of layers) {
      if (layer.mine.source === 'propia') expect(layer.catalog.score).toBeLessThanOrEqual(layer.mine.score + 1e-9)
      if (layer.gain > 0.05) better++
    }
    expect(better).toBeGreaterThan(0)
    expect(fidelity(layers, 'catalogo').score!).toBeLessThan(fidelity(layers, 'mis-tintas').score!)
  })

  it('el ΔE00 de cada elección es la distancia real entre la capa y el color pintado', () => {
    for (const { target, mine, catalog: pick } of layers) {
      expect(mine.score).toBeCloseTo(deltaE2000(target, mine.lab), 9)
      expect(pick.score).toBeCloseTo(deltaE2000(target, pick.lab), 9)
      expect(pick.hex).toMatch(/^#[0-9A-F]{6}$/)
    }
  })

  it('nunca devuelve una tinta propia como «Por comprar»', () => {
    for (const ink of catalog) {
      const pick = catalogPick(color(ink.approxHex), catalogCandidates(catalog, OWNED_ITEMS))
      if (pick.source === 'catalogo') expect(ownedCatalogMatch(pick.catalog!, OWNED_ITEMS)).toBeUndefined()
      else expect(pick.owned).toBe(true)
    }
    // El bote propio se representa con su propio color de referencia (#C41E3A), no con el del catálogo.
    const pick = catalogPick(color('#C41E3A'), catalogCandidates(catalog, OWNED_ITEMS))
    expect(pick).toMatchObject({ source: 'propia', owned: true, label: 'Barcelona Red', score: 0 })
    expect(pick.catalog).toBeUndefined()
    const isRed = (candidate: { brand: string; label: string }) => candidate.brand === 'Radiant Evolved' && candidate.label === 'Barcelona Red'
    expect(catalogCandidates(catalog, OWNED_ITEMS).filter(isRed).map(({ owned }) => owned)).toEqual([true])
    // Sin el bote en Mis tintas (desmarcado), la tinta del catálogo sí es «Por comprar».
    const withoutRed = OWNED_ITEMS.filter(({ sku }) => sku !== 'RADEVO30-BARRED')
    expect(catalogCandidates(catalog, withoutRed).filter(isRed).map(({ owned, catalog }) => [owned, !!catalog])).toEqual([[false, true]])
  })

  it('una sola referencia de color por tinta: los negros y blancos propios valen lo mismo que en el catálogo', () => {
    const find = (brand: string, name: string) => catalog.find((ink) => ink.brand === brand && ink.name === name)!
    const references = withCatalogReferences(OWNED_ITEMS, catalog)
    const ref = (pattern: RegExp) => references.find(({ brand, name }) => pattern.test(`${brand} ${name}`))!
    expect(ref(/union black/i).approxHex).toBe(find('Dynamic Color', 'Dynamic Union Black').approxHex)
    expect(ref(/^eclipse black/i).approxHex).toBe(find('Eclipse', 'Eclipse Black').approxHex)
    expect(ref(/bitchin white/i).approxHex).toBe(find('Quantum', 'Bitchin White').approxHex)
    expect(ref(/^world famous limitless mixing white/i).approxHex).toBe(find('World Famous Limitless', 'Mixing White').approxHex)
    // Sin catálogo (aún no cargado) se usa la misma constante que el script para «black».
    expect(REFERENCE_HEX.negro).toBe(find('Dynamic Color', 'Dynamic Union Black').approxHex)
    expect(ownedBottles(OWNED_ITEMS).find(({ item }) => /union black/i.test(item.name))!.hex).toBe(REFERENCE_HEX.negro)
    expect(withCatalogReferences(OWNED_ITEMS, [])).toBe(OWNED_ITEMS)
  })

  it('compara Heavy Flow como rojo propio y lo excluye de capas neutras, incluso si es el único bote', () => {
    const id = 'ki-quantum-heavy-flow'
    const match = catalog.find((ink) => ink.id === id)!
    const owned = ownedCatalogMatch(match, OWNED_ITEMS)!
    const candidates = catalogCandidates([match], [owned])
    const expected = { label: 'Heavy Flow', source: 'propia', owned: true, hex: '#C21F2E' }
    const red = color('#C42030')
    expect(minePick(red, OWNED_ITEMS)).toMatchObject(expected)
    expect(catalogPick(red, candidates)).toMatchObject(expected)
    expect(candidates).toHaveLength(1)
    for (const entry of [gray(2.5), gray(5), gray(10), color('#151515')]) {
      expect(minePick(entry, [owned]).source).toBe('ninguna')
      expect(catalogPick(entry, candidates).source).toBe('ninguna')
      expect(catalogPick(entry, catalogCandidates([match], [])).source).toBe('ninguna')
    }
  })

  it('en capas negras (L* 5–8) no inventa mejoras ni «Por comprar» frente a los negros propios', () => {
    const candidates = catalogCandidates(catalog, OWNED_ITEMS)
    const references = withCatalogReferences(OWNED_ITEMS, catalog)
    for (const hex of ['#121212', '#151515', '#181818']) {
      const mine = minePick(color(hex), references)
      const pick = catalogPick(color(hex), candidates, mine)
      expect(pick.owned, hex).toBe(true)
      expect(pick.source, hex).not.toBe('catalogo')
      expect(mine.score - pick.score, hex).toBe(0)
    }
    const dark = layers.find(({ entry }) => entry.hex.toUpperCase() === '#151515' || entryLab(entry).l < 8)!
    expect(dark.catalog.source).not.toBe('catalogo')
    expect(dark.gain).toBe(0)
  })

  it('solo cambia de tinta o marca «Por comprar» con una ganancia de al menos MIN_GAIN ΔE00', () => {
    expect(MIN_GAIN).toBeGreaterThanOrEqual(2)
    for (const layer of layers) {
      if (layer.catalog === layer.mine) expect(layer.gain).toBe(0)
      else expect(layer.gain).toBeGreaterThanOrEqual(MIN_GAIN)
    }
    // Candidatos sintéticos alrededor de un rojo: el del catálogo gana 1,5 → se queda el propio; gana 3 → «Por comprar».
    const target = color('#C8442F')
    const lab = (hex: string) => rgbToLab(...hexToRgb(hex))
    const near = (score: number) => {
      // Busca un rojo a ~score ΔE00 del objetivo aclarándolo poco a poco.
      for (let t = 0; t < 1; t += 0.001) {
        const [r, g, b] = hexToRgb('#C8442F').map((v) => Math.round(v + (255 - v) * t))
        if (deltaE2000(entryLab(target), rgbToLab(r, g, b)) >= score) return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
      }
      throw new Error('sin color')
    }
    const owned = { label: 'Propio', brand: 'X', hex: near(5), lab: lab(near(5)), owned: true }
    const small = { label: 'Casi igual', brand: 'Y', hex: near(3.5), lab: lab(near(3.5)), owned: false }
    const big = { label: 'Mejor', brand: 'Z', hex: near(2), lab: lab(near(2)), owned: false }
    expect(catalogPick(target, [owned, small])).toMatchObject({ label: 'Propio', source: 'propia' })
    expect(catalogPick(target, [owned, small, big])).toMatchObject({ label: 'Mejor', source: 'catalogo', owned: false })
    // Partiendo de la elección de Mis tintas: otro bote propio solo la sustituye si mejora MIN_GAIN.
    const mine = minePick(target, [])
    expect(catalogPick(target, [owned], { ...mine, owned: true, source: 'propia', score: 6 })).toMatchObject({ score: 6 })
    expect(catalogPick(target, [owned], { ...mine, owned: true, source: 'propia', score: 7.5 })).toMatchObject({ label: 'Propio' })
  })

  it('un bote propio sin color (importado o manual) nunca sale «Por comprar»: usa el color del catálogo', () => {
    const blueSky = catalog.find((ink) => ink.brand === 'Intenze' && ink.name === 'Gen-Z Blue Sky')!
    const imported: InventoryItem = { id: 'imp-blue-sky', brand: 'Intenze', name: 'Gen-Z Blue Sky', role: 'color', origin: 'imported' }
    const items = [...OWNED_ITEMS, imported]
    expect(ownedCatalogMatch(blueSky, items)).toBe(imported)
    const candidates = catalogCandidates(catalog, items)
    const matches = candidates.filter(({ label }) => label === 'Gen-Z Blue Sky')
    expect(matches).toEqual([expect.objectContaining({ owned: true, hex: blueSky.approxHex })])
    expect(matches[0].catalog).toBeUndefined()
    const pick = catalogPick(color(blueSky.approxHex), candidates)
    expect(pick).toMatchObject({ source: 'propia', owned: true, label: 'Gen-Z Blue Sky', score: 0 })
    // También en compareLayers (Mis tintas lo usa con el color del catálogo).
    expect(minePick(color(blueSky.approxHex), withCatalogReferences(items, catalog))).toMatchObject({ owned: true, score: 0 })
    // Un diluyente o un ítem manual sin color que coincide con una tinta del catálogo tampoco es «Por comprar».
    const manual: InventoryItem = { id: 'man-1', brand: 'Intenze', name: 'Gen-Z Blue Sky', role: 'diluyente', origin: 'manual' }
    const fromManual = catalogCandidates(catalog, [...OWNED_ITEMS, manual]).filter(({ label }) => label === 'Gen-Z Blue Sky')
    expect(fromManual).toEqual([])
    expect(ownedCatalogMatch(blueSky, [...OWNED_ITEMS, manual])).toBe(manual)
    // En la lista de deseos no cuenta como tuyo.
    const wished: InventoryItem = { ...imported, origin: 'wishlist' }
    expect(catalogCandidates(catalog, [...OWNED_ITEMS, wished]).filter(({ label }) => label === 'Gen-Z Blue Sky'))
      .toEqual([expect.objectContaining({ owned: false })])
  })

  it('avisa cuando la tinta elegida no tiene color de referencia', () => {
    const imported: InventoryItem = { id: 'imp-x', brand: 'Marca rara', name: 'Sin hex', role: 'color', origin: 'imported' }
    const pick = minePick(color('#C41E3A'), [...OWNED_ITEMS, imported], { label: 'Sin hex', components: [{ id: imported.id, parts: 1 }] })
    expect(pick).toMatchObject({ label: 'Barcelona Red', ignoredChoice: 'Sin hex' })
    expect(pick.assigned).toBeFalsy()
  })

  it('respeta el filtro de marcas y cambia la tinta sugerida', () => {
    const target = color('#E88A3A')
    const all = catalogPick(target, catalogCandidates(catalog, OWNED_ITEMS))
    expect(all.source).toBe('catalogo')
    const excluded = new Set([all.brand!])
    const filtered = catalogPick(target, catalogCandidates(catalog, OWNED_ITEMS, excluded))
    expect(filtered.brand).not.toBe(all.brand)
    expect(filtered.score).toBeGreaterThanOrEqual(all.score)
    for (const candidate of catalogCandidates(catalog, OWNED_ITEMS, excluded)) {
      if (candidate.catalog) expect(excluded.has(candidate.brand)).toBe(false)
    }
    expect(filterCatalog(catalog, excluded).every(({ brand }) => !excluded.has(brand))).toBe(true)
    expect(filterCatalog(catalog, new Set())).toHaveLength(665)
  })

  it('con el catálogo vacío tras filtrar solo quedan los botes propios, y sin botes no hay tinta', () => {
    const everything = new Set(catalogBrands(catalog).map(({ brand }) => brand))
    expect(filterCatalog(catalog, everything)).toHaveLength(0)
    const onlyMine = compareLayers({ rows, map, items: OWNED_ITEMS, catalog, excluded: everything })
    for (const layer of onlyMine) {
      // Un bote propio, o la mezcla/lavado de Mis tintas si ningún bote la mejora en MIN_GAIN.
      expect(['propia', 'mezcla', 'reserva']).toContain(layer.catalog.source)
      expect(layer.catalog.owned).toBe(true)
      expect(layer.catalog.catalog).toBeUndefined()
    }
    const none = compareLayers({ rows, map, items: [], catalog: [] })
    for (const layer of none) {
      expect(layer.catalog).toMatchObject({ source: 'ninguna', owned: false, hex: '#FFFFFF' })
      expect(layer.mine.source).toBe('ninguna')
    }
    expect(bestCandidate(entryLab(color('#C8442F')), [])).toBeUndefined()
  })
})

describe('Mis tintas', () => {
  it('usa la reserva para el papel y los lavados para los grises, como el cuentagotas', () => {
    expect(minePick(gray(0), OWNED_ITEMS)).toMatchObject({ source: 'reserva', score: expect.closeTo(0, 3) })
    expect(catalogPick(gray(0), catalogCandidates(catalog, OWNED_ITEMS))).toMatchObject({ source: 'reserva', score: expect.closeTo(0, 3) })
    expect(minePick(gray(6), OWNED_ITEMS)).toMatchObject({ source: 'mezcla', label: expect.stringMatching(/^Lavado medio/) })
    expect(minePick(gray(4), OWNED_ITEMS).label).toMatch(/^Lavado claro/)
    expect(minePick(gray(10), OWNED_ITEMS)).toMatchObject({ source: 'propia', label: expect.stringMatching(/Union Black/) })
    const wash = (id: string) => {
      const mix = MIX_PRESETS.find((preset) => preset.id === id)!
      return inkLab([{ id: mix.blackId, parts: mix.blackParts }, { id: mix.solutionId, parts: mix.solutionParts }], OWNED_ITEMS)!.l
    }
    expect(wash('mix-claro')).toBeGreaterThan(wash('mix-medio'))
    expect(wash('mix-medio')).toBeGreaterThan(wash('mix-oscuro'))
    expect(wash('mix-oscuro')).toBeGreaterThan(0)
  })

  it('elige el bote o la mezcla con menor ΔE00 entre las sugerencias', () => {
    const pick = minePick(color('#C41E3A'), OWNED_ITEMS)
    expect(pick).toMatchObject({ source: 'propia', label: 'Barcelona Red', owned: true })
    expect(pick.score).toBeLessThan(1)
  })

  it('respeta la tinta anotada al marcar la capa y, si no hay, la tinta asignada a sus zonas', () => {
    const source = { data: Uint8ClampedArray.from([200, 30, 50, 255, 200, 30, 50, 255, 0, 0, 0, 255]), width: 3, height: 1 }
    const map = buildMap(source, 'color', { ...DEFAULT_SETTINGS, minAreaMm2: 0 }, 7)
    const rows = applicationOrder(map)
    const red = rows.find(({ entry }) => entry.kind === 'color' && entry.lab.a > 30)!
    const blue = OWNED_ITEMS.find(({ sku }) => sku === 'RADEVO30-NICBLU')!
    const at = '2026-12-04T10:00:00.000Z'
    const zone = { status: 'pendiente' as const, assignment: { kind: 'bote' as const, itemId: blue.id, label: 'Nice Blue', at } }
    const byZone = layerAssignments(rows, map, [], Object.fromEntries(red.zoneIds.map((id) => [id, zone])))
    expect(minePick(red.entry, OWNED_ITEMS, byZone.get(red.index))).toMatchObject({ label: 'Nice Blue', assigned: true })
    const log = [{
      action: 'hecho' as const, layer: 2, hex: red.entry.hex, grayValue: null, zoneIds: red.zoneIds, at,
      ink: { label: 'Lavado medio (mezcla)', components: [{ id: MIX_PRESETS[1].blackId, parts: 1 }, { id: MIX_PRESETS[1].solutionId, parts: 2 }] },
    }]
    const byLog = layerAssignments(rows, map, log, Object.fromEntries(red.zoneIds.map((id) => [id, zone])))
    expect(minePick(red.entry, OWNED_ITEMS, byLog.get(red.index))).toMatchObject({ source: 'mezcla', assigned: true })
    // Las tintas de Mis tintas desmarcadas siguen sirviendo para pintar lo que ya se anotó.
    const items: InventoryItem[] = OWNED_ITEMS.filter(({ id }) => id !== blue.id)
    expect(minePick(red.entry, items, byZone.get(red.index)).hex).toBe(blue.approxHex)
  })
})

describe('Texto de la mejora en la tarjeta', () => {
  const pick = (score: number, source: InkPick['source'], extra: Partial<InkPick> = {}): InkPick => ({
    label: 'Tinta', hex: '#123456', lab: { l: 20, a: 0, b: -20 }, score, source,
    owned: source !== 'catalogo' && source !== 'ninguna', ...extra,
  })
  const layer = (mine: InkPick, catalog: InkPick, nearest?: number) =>
    ({ mine, catalog, gain: mine.score - catalog.score, nearest }) as unknown as LayerComparison

  it('distingue mejora del catálogo, otro bote propio, diferencia mínima, reserva y sin tinta', () => {
    const mine = pick(9, 'mezcla')
    expect(gainText(layer(mine, pick(5.5, 'catalogo')), true)).toBe('Mejora con el catálogo: 3,5 ΔE00 menos.')
    expect(gainText(layer(mine, pick(6, 'propia', { label: 'Nice Blue', brand: 'Radiant Evolved' })), true))
      .toBe('Otro bote tuyo se acerca más: Radiant Evolved Nice Blue (3,0 ΔE00 menos).')
    expect(gainText(layer(mine, mine, 8.94), true)).toMatch(/^Prácticamente igual: nada mejora tu tinta en 2,0 ΔE00/)
    expect(gainText(layer(mine, mine, 9), true)).toBe('Tus tintas ya son la opción más cercana.')
    expect(gainText(layer(pick(0.1, 'reserva'), pick(0.1, 'reserva')), true)).toBe('Reserva de piel en las dos vistas.')
    expect(gainText(layer(pick(30, 'ninguna'), pick(30, 'ninguna')), true)).toMatch(/^Sin tinta disponible/)
    expect(gainText(layer(pick(30, 'ninguna'), pick(3, 'catalogo', { brand: 'Quantum', label: 'Gold Member' })), true))
      .toBe('Sin tinta propia disponible: el catálogo propone Quantum Gold Member.')
    expect(gainText(layer(mine, mine), false)).toBe('Cargando catálogo…')
    expect(gainText(layer(mine, mine), false, 'No se pudo cargar el catálogo. Sin red')).toBe('No se pudo cargar el catálogo. Sin red')
  })

  it('no repite la marca si el nombre ya la lleva', () => {
    expect(inkName({ brand: 'Eclipse', label: 'Eclipse Black' })).toBe('Eclipse Black')
    expect(inkName({ brand: 'Dynamic Color', label: 'Dynamic Union Black' })).toBe('Dynamic Union Black')
    expect(inkName({ brand: 'Kokkai Sumi', label: 'Jade' })).toBe('Kokkai Sumi Jade')
    expect(inkName({ label: 'Lavado medio' })).toBe('Lavado medio')
  })
})

describe('Puntuación de fidelidad', () => {
  const layer = (index: number, pixels: number, mine: number, catalog: number, entry: PaletteEntry = color('#C8442F')) => ({
    index, pixels, entry, mine: { score: mine }, catalog: { score: catalog },
  }) as unknown as LayerComparison

  it('no cuenta la capa de papel (Gris 0): valdría ~0 en las dos vistas', () => {
    const layers = [layer(0, 900, 0, 0, gray(0)), layer(1, 100, 6, 4)]
    expect(fidelity(layers, 'mis-tintas')).toEqual({ score: 6, pixels: 100 })
    expect(fidelity(layers, 'catalogo')).toEqual({ score: 4, pixels: 100 })
    expect(fidelity([layer(0, 900, 0, 0, gray(0))], 'catalogo').score).toBeNull()
  })

  it('pondera el ΔE00 por los píxeles de cada capa', () => {
    const layers = [layer(0, 300, 2, 1), layer(1, 100, 6, 5)]
    expect(fidelity(layers, 'mis-tintas')).toEqual({ score: 3, pixels: 400 })
    expect(fidelity(layers, 'catalogo')).toEqual({ score: 2, pixels: 400 })
  })

  it('ignora las capas sin píxeles y no puntúa si no queda ninguna', () => {
    expect(fidelity([layer(0, 0, 50, 50), layer(1, 10, 4, 2)], 'mis-tintas').score).toBe(4)
    expect(fidelity([layer(0, 0, 50, 50)], 'catalogo')).toEqual({ score: null, pixels: 0 })
    expect(fidelity([], 'catalogo').score).toBeNull()
    expect(layerPixels({ fragments: [] }).size).toBe(0)
  })

  it('etiqueta la puntuación', () => {
    expect(fidelityLabel(2.9)).toBe('muy fiel')
    expect(fidelityLabel(3)).toBe('muy fiel')
    expect(fidelityLabel(7.5)).toBe('aceptable')
    expect(fidelityLabel(12)).toBe('lejos')
  })
})

describe('Recoloreado por LUT', () => {
  it('pinta cada etiqueta con el color de su capa, conserva el alfa y los píxeles sin etiqueta', () => {
    const fragments = [{ paletteIndex: 0 }, { paletteIndex: 1 }, { paletteIndex: 0 }] as never
    const lut = layerLut({ fragments }, new Map([[0, '#000000'], [1, '#FF8000']]))
    expect(lut).toHaveLength(4)
    expect(lut[0]).toBe(0)
    const labels = Uint32Array.of(0, 1, 2, 3, 1)
    const base = Uint32Array.of(packRgba(9, 9, 9, 0), packRgba(1, 2, 3, 255), packRgba(1, 2, 3, 200), packRgba(1, 2, 3, 255), packRgba(1, 2, 3, 128))
    const out = new Uint8Array(recolorPixels(labels, base, lut).buffer)
    expect([...out]).toEqual([
      9, 9, 9, 0,
      0, 0, 0, 255,
      255, 128, 0, 200,
      0, 0, 0, 255,
      0, 0, 0, 128,
    ])
  })

  it('en Grises usa el gris con la misma L* que la tinta', () => {
    const pick = { hex: '#C41E3A', lab: rgbToLab(...hexToRgb('#C41E3A')) }
    const [r, g, b] = hexToRgb(displayHex(pick, true))
    expect(r).toBe(g)
    expect(g).toBe(b)
    expect(rgbToLab(r, g, b).l).toBeCloseTo(pick.lab.l, 0)
    expect(displayHex(pick)).toBe('#C41E3A')
  })

  // Mide Node, no un iPhone: el límite solo detecta un recorrido desastroso (p. ej. cuadrático) sin ser
  // intermitente en CI. Lo habitual son unas decenas de milisegundos.
  it('recolorea un mapa de 4 MP sin bloquear', () => {
    const size = 2000 * 2000
    const labels = new Uint32Array(size).map((_, i) => (i % 40) + 1)
    const fragments = Array.from({ length: 40 }, (_, i) => ({ paletteIndex: i % 10 })) as never
    const lut = layerLut({ fragments }, new Map(Array.from({ length: 10 }, (_, i) => [i, '#336699'])))
    const base = new Uint32Array(size).fill(packRgba(0, 0, 0, 255))
    const out = new Uint32Array(size)
    const start = performance.now()
    recolorPixels(labels, base, lut, out)
    expect(performance.now() - start).toBeLessThan(5000)
    expect(out[123]).toBe(packRgba(0x33, 0x66, 0x99, 255))
  })
})

describe('Filtro de marcas guardado en el dispositivo', () => {
  const storage = (value: string | null) => ({ getItem: () => value }) as unknown as Storage

  it('lee las marcas excluidas y tolera datos dañados', () => {
    expect([...readExcludedBrands(storage('["Intenze","VOID"]'))]).toEqual(['Intenze', 'VOID'])
    expect(readExcludedBrands(storage(null)).size).toBe(0)
    expect(readExcludedBrands(storage('{roto')).size).toBe(0)
    expect(readExcludedBrands(storage('[1,"Quantum"]'))).toEqual(new Set(['Quantum']))
    expect(readExcludedBrands(undefined).size).toBe(0)
  })
})

// Tipo usado solo para comprobar que el JSON versionado encaja en CatalogInk.
const _typed: CatalogInk[] = catalog
void _typed
