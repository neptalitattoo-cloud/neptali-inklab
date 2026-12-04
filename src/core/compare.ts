// Comparación «Original · Mis tintas · Catálogo Killer Ink». Módulo puro, sin DOM.
//
// - Mis tintas: cada capa toma la tinta o mezcla que Neptali registró (capa marcada como hecha con
//   «Tinta o mezcla usada» o tinta asignada a sus zonas); si no hay, la sugerencia de recommend.ts.
//   Las capas grises usan lavados, blancos, negros y reserva igual que el cuentagotas.
// - Catálogo: cada capa toma el bote más cercano por ΔE00 entre los botes propios disponibles y las
//   tintas del catálogo completo de las marcas activas (approxLab). No se consideran mezclas.
// - La capa de papel (Gris 0) queda como reserva de piel en las dos vistas.
// - Fidelidad: ΔE00 medio ponderado por píxeles de cada capa frente al color de la capa en el mapa.
import { deltaE2000, hexToRgb, labToHex, neutralHex, rgbToLab } from './color-space'
import { MIX_PRESETS, OWNED_ITEMS, RESERVA_LABEL, type InventoryItem } from './inventory'
import { isPaperLayer } from './model'
import type { FragmentMap, InkAssignment, Lab, LayerInk, PaletteEntry, Progress, SessionLogEntry } from './model'
import type { PaletteRow } from './order'
import { recommendLayerInks } from './recommend'

export type CompareView = 'mapa' | 'original' | 'mis-tintas' | 'catalogo'
export type RecolorView = Extract<CompareView, 'mis-tintas' | 'catalogo'>

export interface CatalogInk {
  id: string
  brand: string
  name: string
  family: string
  size?: string
  inStock: boolean
  searchUrl: string
  /** Aproximado por el nombre del producto, no es una muestra medida. */
  approxHex: string
  approxLab: Lab
  confidence: 'media' | 'baja'
}

export type PickSource = 'propia' | 'mezcla' | 'reserva' | 'catalogo' | 'ninguna'

export interface InkPick {
  label: string
  brand?: string
  /** Color que se pinta en el mapa. */
  hex: string
  lab: Lab
  /** ΔE00 frente al color de la capa. */
  score: number
  source: PickSource
  /** Ya está en Mis tintas (bote propio, lavado o mezcla propia, o reserva de piel). Nunca «Por comprar». */
  owned: boolean
  /** Viene de una elección de Neptali (capa hecha o tinta asignada a sus zonas). */
  assigned?: boolean
  catalog?: CatalogInk
}

export interface LayerComparison {
  index: number
  entry: PaletteEntry
  /** Píxeles de la capa en el mapa (peso de la puntuación). */
  pixels: number
  target: Lab
  mine: InkPick
  catalog: InkPick
  /** ΔE00 ganado con el catálogo (positivo: el catálogo se parece más). */
  gain: number
}

export interface Fidelity {
  /** ΔE00 medio ponderado por píxeles; null si no hay píxeles. */
  score: number | null
  pixels: number
}

export type FidelityLabel = 'muy fiel' | 'aceptable' | 'lejos'

export const FIDELITY_LIMITS = { veryClose: 3, acceptable: 8 } as const

const WHITE: Lab = { l: 100, a: 0, b: 0 }
const BLACK: Lab = { l: 0, a: 0, b: 0 }

export function entryLab(entry: PaletteEntry): Lab {
  return entry.kind === 'color' ? entry.lab : rgbToLab(...hexToRgb(entry.hex))
}

const hexLab = (hex: string) => rgbToLab(...hexToRgb(hex))

// ---------------------------------------------------------------- catálogo y marcas

/** Convierte el JSON versionado (src/core/catalogo-killer-ink-completo.json) en tintas tipadas. */
export function parseCatalog(raw: { inks: readonly unknown[] }): CatalogInk[] {
  return raw.inks.flatMap((value) => {
    const ink = value as Partial<CatalogInk> & { approxLab?: Partial<Lab> }
    const lab = ink.approxLab
    if (!ink.id || !ink.brand || !ink.name || !ink.approxHex || !/^#[0-9a-f]{6}$/i.test(ink.approxHex)) return []
    const approxLab = lab && [lab.l, lab.a, lab.b].every(Number.isFinite) ? lab as Lab : hexLab(ink.approxHex)
    return [{
      id: ink.id, brand: ink.brand, name: ink.name, family: ink.family ?? '', size: ink.size,
      inStock: ink.inStock !== false, searchUrl: ink.searchUrl ?? '', approxHex: ink.approxHex.toUpperCase(), approxLab,
      confidence: ink.confidence === 'baja' ? 'baja' : 'media',
    }]
  })
}

export function catalogBrands(catalog: readonly CatalogInk[]): { brand: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const { brand } of catalog) counts.set(brand, (counts.get(brand) ?? 0) + 1)
  return [...counts].map(([brand, count]) => ({ brand, count }))
    .sort((a, b) => a.brand.localeCompare(b.brand, 'es', { sensitivity: 'base' }))
}

export function filterCatalog(catalog: readonly CatalogInk[], excluded: ReadonlySet<string>): CatalogInk[] {
  return excluded.size ? catalog.filter(({ brand }) => !excluded.has(brand)) : [...catalog]
}

const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const words = (text: string) => normalize(text).split(/[^a-z0-9]+/).filter(Boolean)
const FILLER = new Set(['ink', 'inks', 'tattoo', 'tattoofarbe', 'farbe', 'tinta', 'ml'])

/** Clave de marca (primera palabra): «Quantum Gold Label» y «Quantum», «Dynamic» y «Dynamic Color». */
export const brandKey = (brand: string) => words(brand)[0] ?? ''

/** Clave del nombre sin la marca, tamaños ni palabras de relleno: «Dynamic Union Black Ink» → «union black». */
export function nameKey(brand: string, name: string): string {
  const brandWords = new Set(words(brand))
  return words(name.replace(/\d+\s*ml\b/gi, ' ')).filter((word) => !FILLER.has(word) && !brandWords.has(word)).join(' ')
}

const inkKey = (brand: string, name: string) => brandKey(brand) + '|' + nameKey(brand, name)

/** El bote del inventario propio que corresponde a una tinta del catálogo, si lo hay. */
export function ownedCatalogMatch(ink: CatalogInk, items: readonly InventoryItem[]): InventoryItem | undefined {
  const key = inkKey(ink.brand, ink.name)
  return ownedBottles(items).find(({ item }) => inkKey(item.brand, item.name) === key)?.item
}

// ---------------------------------------------------------------- colores de tintas propias

/** Botes propios con referencia de color (como en recommend.ts: negro y blanco sin hex valen #000/#FFF). */
export function ownedBottles(items: readonly InventoryItem[]): { item: InventoryItem; hex: string; lab: Lab }[] {
  return items.flatMap((item) => {
    if (item.origin === 'wishlist' || item.role === 'diluyente') return []
    const hex = item.approxHex ?? (item.role === 'negro' ? '#000000' : item.role === 'blanco' ? '#FFFFFF' : undefined)
    return hex ? [{ item, hex, lab: hexLab(hex) }] : []
  })
}

/**
 * Color aproximado de una tinta o mezcla (componentes por partes). Los colores se mezclan en Lab, como
 * en recommend.ts. Un diluyente sin color de referencia aclara hacia la piel: con una fracción f de
 * pigmento, L = 100 − (100 − L_mezcla) · √f y a, b se escalan por √f (lavado claro 1:3 ≈ L 50,
 * medio 1:2 ≈ L 42, oscuro 3:1 ≈ L 13). Es un modelo digital, no una medida en piel.
 */
export function inkLab(components: LayerInk['components'], items: readonly InventoryItem[]): Lab | undefined {
  let pigment = 0, clear = 0
  const sum = { l: 0, a: 0, b: 0 }
  for (const { id, parts } of components) {
    if (!(parts > 0)) continue
    const item = items.find((ink) => ink.id === id) ?? OWNED_ITEMS.find((ink) => ink.id === id)
    if (!item) return
    const lab = item.approxHex ? hexLab(item.approxHex) : item.role === 'negro' ? BLACK : item.role === 'blanco' ? WHITE : undefined
    if (!lab) {
      if (item.role !== 'diluyente') return
      clear += parts
      continue
    }
    pigment += parts
    sum.l += lab.l * parts
    sum.a += lab.a * parts
    sum.b += lab.b * parts
  }
  if (!pigment) return
  const mix = { l: sum.l / pigment, a: sum.a / pigment, b: sum.b / pigment }
  if (!clear) return mix
  const strength = Math.sqrt(pigment / (pigment + clear))
  return { l: 100 - (100 - mix.l) * strength, a: mix.a * strength, b: mix.b * strength }
}

export function assignmentInk(assignment: InkAssignment): LayerInk | undefined {
  if (assignment.kind === 'reserva') return { label: RESERVA_LABEL, components: [] }
  if (assignment.kind === 'mezcla') {
    const mix = MIX_PRESETS.find(({ id }) => id === assignment.mixId)
    return mix && {
      label: assignment.label,
      components: [{ id: mix.blackId, parts: mix.blackParts }, { id: mix.solutionId, parts: mix.solutionParts }],
    }
  }
  return assignment.itemId ? { label: assignment.label, components: [{ id: assignment.itemId, parts: 1 }] } : undefined
}

/** La última tinta anotada al marcar la capa como hecha (igual que el campo «Tinta o mezcla usada»). */
export function lastLayerInk(log: readonly SessionLogEntry[], layer: Pick<PaletteRow, 'entry' | 'zoneIds'>): LayerInk | undefined {
  for (let i = log.length - 1; i >= 0; i--) {
    const entry = log[i]
    if (entry.action === 'hecho' && entry.hex === layer.entry.hex && entry.zoneIds.length === layer.zoneIds.length &&
        entry.zoneIds.every((id, j) => layer.zoneIds[j] === id)) return entry.ink
  }
}

/**
 * Elecciones de Neptali por capa: primero la tinta anotada al marcar la capa como hecha; si no, la
 * tinta asignada a sus zonas (si difieren, la que cubre más superficie).
 */
export function layerAssignments(
  rows: readonly PaletteRow[], map: Pick<FragmentMap, 'fragments'>,
  log: readonly SessionLogEntry[], progress: Readonly<Record<string, Progress>>,
): Map<number, LayerInk> {
  const pixels = new Map(map.fragments.map(({ id, pixelCount }) => [id, pixelCount]))
  const result = new Map<number, LayerInk>()
  for (const row of rows) {
    const logged = lastLayerInk(log, row)
    if (logged) {
      result.set(row.index, logged)
      continue
    }
    const votes = new Map<string, { ink: LayerInk; pixels: number }>()
    for (const id of row.zoneIds) {
      const assignment = progress[id]?.assignment
      const ink = assignment && assignmentInk(assignment)
      if (!ink) continue
      const key = JSON.stringify(ink.components)
      const vote = votes.get(key) ?? { ink, pixels: 0 }
      vote.pixels += pixels.get(id) ?? 0
      votes.set(key, vote)
    }
    const best = [...votes.values()].sort((a, b) => b.pixels - a.pixels)[0]
    if (best) result.set(row.index, best.ink)
  }
  return result
}

// ---------------------------------------------------------------- elección por capa

function reservePick(target: Lab, assigned?: boolean): InkPick {
  return { label: RESERVA_LABEL, hex: '#FFFFFF', lab: WHITE, score: deltaE2000(target, WHITE), source: 'reserva', owned: true, assigned }
}

function nonePick(target: Lab): InkPick {
  return { label: 'Sin tinta disponible', hex: '#FFFFFF', lab: WHITE, score: deltaE2000(target, WHITE), source: 'ninguna', owned: false }
}

function inkPick(ink: LayerInk, target: Lab, items: readonly InventoryItem[], assigned?: boolean): InkPick | undefined {
  if (!ink.components.length) return reservePick(target, assigned)
  const lab = inkLab(ink.components, items)
  if (!lab) return
  const single = ink.components.length === 1
  const item = single ? items.find(({ id }) => id === ink.components[0].id) ?? OWNED_ITEMS.find(({ id }) => id === ink.components[0].id) : undefined
  return {
    label: ink.label, brand: item?.brand, hex: labToHex(lab), lab, score: deltaE2000(target, lab),
    source: single ? 'propia' : 'mezcla', owned: true, assigned,
  }
}

function nearestOwned(target: Lab, items: readonly InventoryItem[]): InkPick | undefined {
  let best: InkPick | undefined
  for (const { item, hex, lab } of ownedBottles(items)) {
    const score = deltaE2000(target, lab)
    if (!best || score < best.score) best = { label: item.name, brand: item.brand, hex: hex.toUpperCase(), lab, score, source: 'propia', owned: true }
  }
  return best
}

/** Lo que pintaría Neptali con Mis tintas: su elección, o la sugerencia actual del cuentagotas. */
export function minePick(entry: PaletteEntry, items: readonly InventoryItem[], assigned?: LayerInk): InkPick {
  const target = entryLab(entry)
  if (isPaperLayer(entry)) return reservePick(target)
  const chosen = assigned && inkPick(assigned, target, items, true)
  if (chosen) return chosen
  const { matches, neutral } = recommendLayerInks(entry, items)
  let best: InkPick | undefined
  // Grises: el orden de recommendGray (lavados, blancos, negros). Color: el bote o la mezcla con menor ΔE00.
  for (const match of neutral ? matches.slice(0, 1) : matches) {
    const pick = inkPick(match, target, items)
    if (pick && (!best || pick.score < best.score)) best = pick
  }
  return best ?? nearestOwned(target, items) ?? nonePick(target)
}

export interface CatalogCandidate {
  label: string
  brand: string
  hex: string
  lab: Lab
  owned: boolean
  catalog?: CatalogInk
}

/**
 * Botes propios disponibles + tintas del catálogo de las marcas activas. Una tinta del catálogo que
 * ya está en Mis tintas se representa con su bote propio (nunca aparece como «Por comprar»).
 */
export function catalogCandidates(
  catalog: readonly CatalogInk[], items: readonly InventoryItem[], excluded: ReadonlySet<string> = new Set(),
): CatalogCandidate[] {
  const owned = ownedBottles(items)
  const keys = new Set(owned.map(({ item }) => inkKey(item.brand, item.name)))
  return [
    ...owned.map(({ item, hex, lab }) => ({ label: item.name, brand: item.brand, hex: hex.toUpperCase(), lab, owned: true })),
    ...filterCatalog(catalog, excluded)
      .filter((ink) => !keys.has(inkKey(ink.brand, ink.name)))
      .map((ink) => ({ label: ink.name, brand: ink.brand, hex: ink.approxHex, lab: ink.approxLab, owned: false, catalog: ink })),
  ]
}

export function bestCandidate(target: Lab, candidates: readonly CatalogCandidate[]): (CatalogCandidate & { score: number }) | undefined {
  // Empate: primero lo propio, luego lo que está en stock.
  const rank = (candidate: CatalogCandidate) => (candidate.owned ? 2 : 0) + (candidate.catalog?.inStock ? 1 : 0)
  let best: (CatalogCandidate & { score: number }) | undefined
  for (const candidate of candidates) {
    const score = deltaE2000(target, candidate.lab)
    if (!best || score < best.score - 1e-9 || (score <= best.score + 1e-9 && rank(candidate) > rank(best))) {
      best = { ...candidate, score }
    }
  }
  return best
}

export function catalogPick(entry: PaletteEntry, candidates: readonly CatalogCandidate[]): InkPick {
  const target = entryLab(entry)
  if (isPaperLayer(entry)) return reservePick(target)
  const best = bestCandidate(target, candidates)
  if (!best) return nonePick(target)
  return {
    label: best.label, brand: best.brand, hex: best.hex, lab: best.lab, score: best.score,
    source: best.owned ? 'propia' : 'catalogo', owned: best.owned, catalog: best.catalog,
  }
}

export function layerPixels(map: Pick<FragmentMap, 'fragments'>): Map<number, number> {
  const pixels = new Map<number, number>()
  for (const { paletteIndex, pixelCount } of map.fragments) pixels.set(paletteIndex, (pixels.get(paletteIndex) ?? 0) + pixelCount)
  return pixels
}

export function compareLayers(options: {
  rows: readonly PaletteRow[]
  map: Pick<FragmentMap, 'fragments'>
  items: readonly InventoryItem[]
  catalog: readonly CatalogInk[]
  excluded?: ReadonlySet<string>
  assignments?: ReadonlyMap<number, LayerInk>
}): LayerComparison[] {
  const { rows, map, items, catalog, excluded, assignments } = options
  const pixels = layerPixels(map)
  const candidates = catalogCandidates(catalog, items, excluded)
  return rows.map(({ index, entry }) => {
    const mine = minePick(entry, items, assignments?.get(index))
    const fromCatalog = catalogPick(entry, candidates)
    return { index, entry, pixels: pixels.get(index) ?? 0, target: entryLab(entry), mine, catalog: fromCatalog, gain: mine.score - fromCatalog.score }
  })
}

export function fidelity(layers: readonly LayerComparison[], view: RecolorView): Fidelity {
  let total = 0, weighted = 0
  for (const layer of layers) {
    if (!(layer.pixels > 0)) continue
    total += layer.pixels
    weighted += layer.pixels * (view === 'catalogo' ? layer.catalog : layer.mine).score
  }
  return { score: total ? weighted / total : null, pixels: total }
}

export function fidelityLabel(score: number): FidelityLabel {
  return score <= FIDELITY_LIMITS.veryClose ? 'muy fiel' : score <= FIDELITY_LIMITS.acceptable ? 'aceptable' : 'lejos'
}

// ---------------------------------------------------------------- recoloreado por LUT

/** Empaqueta RGBA en el orden de bytes de la plataforma (como ImageData visto como Uint32Array). */
export function packRgba(r: number, g: number, b: number, a: number): number {
  return new Uint32Array(Uint8Array.of(r, g, b, a).buffer)[0]
}

const ALPHA = packRgba(0, 0, 0, 255)
const RGB = packRgba(255, 255, 255, 0)

/** Color mostrado: en Grises, el gris neutro con la misma L* que la tinta. */
export function displayHex(pick: Pick<InkPick, 'hex' | 'lab'>, gray = false): string {
  return gray ? neutralHex(pick.lab.l) : pick.hex
}

/** LUT etiqueta → color (índice 0 = fuera del motivo). 0 en la LUT significa «dejar el píxel base». */
export function layerLut(map: Pick<FragmentMap, 'fragments'>, colors: ReadonlyMap<number, string>): Uint32Array {
  const packed = new Map([...colors].map(([index, hex]) => [index, packRgba(...hexToRgb(hex), 255)]))
  const lut = new Uint32Array(map.fragments.length + 1)
  for (const [i, { paletteIndex }] of map.fragments.entries()) lut[i + 1] = packed.get(paletteIndex) ?? 0
  return lut
}

/** Pinta cada píxel con el color de su capa y conserva el alfa (y los píxeles sin etiqueta) de la base. */
export function recolorPixels(
  labels: Uint32Array, base: Uint32Array, lut: Uint32Array, out = new Uint32Array(labels.length),
): Uint32Array {
  for (let i = 0; i < labels.length; i++) {
    const color = lut[labels[i]]
    out[i] = color ? (color & RGB) | (base[i] & ALPHA) : base[i]
  }
  return out
}
