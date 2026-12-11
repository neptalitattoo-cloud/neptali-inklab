// Comparación «Original · Mis tintas · Catálogo Killer Ink». Módulo puro, sin DOM.
//
// - Mis tintas: cada capa toma la tinta o mezcla que Neptali registró (capa marcada como hecha con
//   «Tinta o mezcla usada» o tinta asignada a sus zonas); si no hay, la recomendación del motor único
//   (suggest.ts), la misma que el cuentagotas y las cartas: tinta sola, lavado o mezcla por gotas por ΔE00.
// - Catálogo: parte de la elección de Mis tintas y la cambia solo si un bote propio o una tinta del
//   catálogo de las marcas activas (approxLab) la mejora en al menos MIN_GAIN ΔE00; una tinta por
//   comprar además tiene que ganar al mejor bote propio por ese margen. No se consideran mezclas.
// - Una sola referencia de color por tinta: un bote propio sin color (negros, blancos, importadas) toma
//   el approxHex de su equivalente en el catálogo, o la misma constante que el script del catálogo.
// - La capa de papel (Gris 0) queda como reserva de piel en las dos vistas y no cuenta en la fidelidad.
// - Fidelidad: ΔE00 medio ponderado por píxeles de cada capa frente al color de la capa en el mapa.
import { deltaE2000, hexToRgb, labToHex, neutralHex } from './color-space'
import { chroma, hexLab, inkLab, MIN_GAIN, NEUTRAL_CHROMA, ownedBottles } from './ink-color'
import { addedFromCatalog, HEAVY_FLOW_HEX, inkKey, isHeavyFlow, knownCatalogId, localConfidence, MIX_PRESETS, OWNED_ITEMS, REFERENCE_HEX, RESERVA_LABEL, type InventoryItem } from './inventory'
import { isPaperLayer } from './model'
import type { FragmentMap, InkAssignment, Lab, LayerInk, PaletteEntry, Progress, SessionLogEntry } from './model'
import type { PaletteRow } from './order'
import { entryLab, grayUsesWash, isNeutralLayer, isWhiteBottle, mixComponents, suggestFor } from './suggest'

// Piezas que viven en ink-color.ts y suggest.ts (motor único); se reexportan por compatibilidad.
export { entryLab, inkLab, MIN_GAIN, ownedBottles }
export { brandKey, inkKey, nameKey } from './inventory'

export type CompareView = 'mapa' | 'original' | 'mis-tintas' | 'catalogo'
export type RecolorView = Extract<CompareView, 'mis-tintas' | 'catalogo'>

export interface CatalogInk {
  id: string
  brand: string
  name: string
  /** Familia de color principal de la tienda (la primera de `families`). */
  family: string
  /** Todas las familias de color en las que la tienda lista la tinta. */
  families: string[]
  size?: string
  inStock: boolean
  searchUrl: string
  /** Aproximado (carta oficial, foto oficial, nombre o familia de color; ver `source`). */
  approxHex: string
  approxLab: Lab
  confidence: CatalogConfidence
  // Campos opcionales del contrato de datos (docs/CATALOGO.md). Si faltan en el JSON se rellenan aquí.
  /** Línea o serie del fabricante; undefined si el JSON no la trae. */
  line?: string
  /** Página del producto en la tienda; null si no se conoce (se usa searchUrl). */
  productUrl: string | null
  /** De dónde sale el color: 'estimado' si el JSON no lo dice. */
  source: CatalogSource
  sourceUrl: string | null
  note?: string
  /** Pigmentos publicados (p. ej. «CI 77266»); null si no hay dato. */
  pigments: string[] | null
  pigmentsStatus: PigmentsStatus
  /** Ficha de ingredientes o de seguridad de donde salen los pigmentos (http/https); null si no se conoce. */
  pigmentsUrl: string | null
  /** 'ue-killer-ink': versión UE vendida por Killer Ink DE (por defecto en el catálogo de Killer Ink). */
  reach: ReachStatus
}

export type CatalogConfidence = 'alta' | 'media' | 'baja'
export type CatalogSource = 'carta-oficial' | 'foto-oficial' | 'estimado'
export type PigmentsStatus = 'publicados' | 'no-publica' | 'desconocido'
export type ReachStatus = 'ue-killer-ink' | 'restringida' | 'desconocido'

/** Set de fábrica (opcional en el JSON): todas sus tintas se pueden añadir de una vez a Mis tintas. */
export interface CatalogSet {
  id: string
  brand: string
  name: string
  inkIds: string[]
  /** Botes que trae el set según su nombre («6x»); undefined si no lo dice. Mayor que inkIds.length: faltan tintas. */
  expectedCount?: number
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
  /** Neptali eligió una tinta sin color de referencia: se muestra la sugerencia en su lugar. */
  ignoredChoice?: string
  confidence?: CatalogConfidence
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
  /** ΔE00 ganado con el catálogo (positivo: el catálogo se parece más). 0 o ≥ MIN_GAIN si Mis tintas tiene tinta. */
  gain: number
  /** ΔE00 del candidato más cercano sin margen (bote propio o del catálogo); undefined sin candidatos. */
  nearest?: number
}

export interface Fidelity {
  /** ΔE00 medio ponderado por píxeles; null si no hay píxeles. */
  score: number | null
  pixels: number
}

export type FidelityLabel = 'muy fiel' | 'aceptable' | 'lejos'

export const FIDELITY_LIMITS = { veryClose: 3, acceptable: 8 } as const

/** Color de referencia de un negro o blanco propio sin hex ni equivalente en el catálogo (inventory.ts). */
export { REFERENCE_HEX }

/**
 * Dos negros (L* < 25) o dos blancos (L* > 85) casi neutros (C* < 8). Sus colores salen del nombre
 * («black», «white» y variantes #0A0A0A–#151515): cambiar uno por otro no es una mejora real, así que nunca
 * se propone comprar otro negro o blanco en lugar del propio.
 */
export function sameNeutralExtreme(first: Lab, second: Lab): boolean {
  const neutral = (lab: Lab) => Math.hypot(lab.a, lab.b) < 8
  if (!neutral(first) || !neutral(second)) return false
  return (first.l < 25 && second.l < 25) || (first.l > 85 && second.l > 85)
}

const WHITE: Lab = { l: 100, a: 0, b: 0 }

// ---------------------------------------------------------------- catálogo y marcas

type RawCatalog = { inks: readonly unknown[]; sets?: readonly unknown[]; provider?: unknown }

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? value as T : fallback
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
/** La URL si es http(s); null si falta o es de otro esquema (javascript:, data:…). */
export const httpUrl = (value: unknown): string | null => {
  const url = text(value)
  return url && /^https?:\/\//i.test(url) ? url : null
}

/**
 * Convierte el JSON versionado (src/core/catalogo-killer-ink-completo.json) en tintas tipadas. Los campos
 * opcionales del contrato (line, productUrl, source, sourceUrl, pigments, pigmentsStatus, pigmentsUrl, reach) toman
 * valores por defecto si faltan: source 'estimado'; pigments null (sin dato) o [] (la marca no los
 * publica); pigmentsStatus 'publicados' si hay pigmentos, 'no-publica' con la lista vacía y 'desconocido'
 * si falta; reach 'ue-killer-ink' si el catálogo es de Killer Ink (lo vende Killer Ink DE, versión UE) y
 * 'desconocido' si no.
 */
export function parseCatalog(raw: RawCatalog): CatalogInk[] {
  const killerInk = raw.provider === undefined || /killer ink/i.test(String(raw.provider))
  return raw.inks.flatMap((value) => {
    const ink = value as Partial<Record<keyof CatalogInk, unknown>> & { approxLab?: Partial<Lab> }
    const lab = ink.approxLab
    const approxHex = text(ink.approxHex)
    const id = text(ink.id), brand = text(ink.brand), name = text(ink.name)
    if (!id || !brand || !name || !approxHex || !/^#[0-9a-f]{6}$/i.test(approxHex)) return []
    const approxLab = lab && [lab.l, lab.a, lab.b].every(Number.isFinite) ? lab as Lab : hexLab(approxHex)
    // `families` (todas las de la tienda, la principal primero); los JSON antiguos solo traen `family`.
    const families = Array.isArray(ink.families) ? ink.families.filter((family): family is string => typeof family === 'string')
      : typeof ink.family === 'string' ? [ink.family] : []
    const pigments = Array.isArray(ink.pigments)
      ? ink.pigments.filter((pigment): pigment is string => typeof pigment === 'string' && !!pigment.trim()).map((pigment) => pigment.trim())
      : null
    const pigmentsStatus = oneOf(ink.pigmentsStatus, ['publicados', 'no-publica', 'desconocido'] as const,
      pigments?.length ? 'publicados' : pigments ? 'no-publica' : 'desconocido')
    return [{
      id, brand, name, family: families[0] ?? '', families, size: text(ink.size),
      inStock: ink.inStock !== false, searchUrl: httpUrl(ink.searchUrl) ?? '', approxHex: approxHex.toUpperCase(), approxLab,
      confidence: oneOf(ink.confidence, ['alta', 'media', 'baja'] as const, 'media'),
      line: text(ink.line),
      productUrl: httpUrl(ink.productUrl),
      source: oneOf(ink.source, ['carta-oficial', 'foto-oficial', 'estimado'] as const, 'estimado'),
      sourceUrl: httpUrl(ink.sourceUrl),
      note: text(ink.note),
      pigments,
      pigmentsStatus,
      pigmentsUrl: httpUrl(ink.pigmentsUrl),
      reach: oneOf(ink.reach, ['ue-killer-ink', 'restringida', 'desconocido'] as const, killerInk ? 'ue-killer-ink' : 'desconocido'),
    }]
  })
}

/** Sets de fábrica del JSON (opcional). Solo conserva las tintas que existen en el catálogo. */
export function parseCatalogSets(raw: RawCatalog, inks: readonly CatalogInk[] = parseCatalog(raw)): CatalogSet[] {
  if (!Array.isArray(raw.sets)) return []
  const known = new Set(inks.map(({ id }) => id))
  return raw.sets.flatMap((value) => {
    const set = value as Partial<Record<keyof CatalogSet, unknown>>
    const id = text(set.id), brand = text(set.brand), name = text(set.name)
    const inkIds = Array.isArray(set.inkIds) ? set.inkIds.filter((ink): ink is string => typeof ink === 'string' && known.has(ink)) : []
    const expected = typeof set.expectedCount === 'number' && Number.isInteger(set.expectedCount) && set.expectedCount > 0 ? set.expectedCount : undefined
    return id && brand && name && inkIds.length ? [{ id, brand, name, inkIds: [...new Set(inkIds)], ...expected && { expectedCount: expected } }] : []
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

/**
 * El ítem propio (no wishlist: botes con o sin color, importados, manuales y diluyentes) que corresponde
 * a una tinta del catálogo, si lo hay.
 */
export function ownedCatalogMatch(ink: CatalogInk, items: readonly InventoryItem[]): InventoryItem | undefined {
  const key = inkKey(ink.brand, ink.name)
  return items.find((item) => item.origin !== 'wishlist' && item.catalogId === ink.id)
    ?? items.find((item) => item.origin !== 'wishlist' && !item.catalogId && inkKey(item.brand, item.name) === key)
}

// ---------------------------------------------------------------- colores de tintas propias

/** Tintas del catálogo por clave «marca|nombre» (la primera si hay varias con la misma clave). */
export function catalogByKey(catalog: readonly CatalogInk[]): Map<string, CatalogInk> {
  const byKey = new Map<string, CatalogInk>()
  for (const ink of catalog) {
    const key = inkKey(ink.brand, ink.name)
    if (!byKey.has(key)) byKey.set(key, ink)
  }
  return byKey
}

/** Tinta del catálogo de un ítem propio: por catalogId o por marca y nombre. */
export function catalogMatch(
  item: InventoryItem, byId: ReadonlyMap<string, CatalogInk>, byKey: ReadonlyMap<string, CatalogInk>,
): CatalogInk | undefined {
  const catalogId = knownCatalogId(item.catalogId)
  return catalogId ? byId.get(catalogId) : byKey.get(inkKey(item.brand, item.name))
}

/**
 * Color que un ítem propio toma del catálogo, o undefined si se queda con el suyo:
 * - botes de los pedidos (origin 'owned') cuyo equivalente tiene color de carta o foto oficial
 *   (source ≠ 'estimado'): el del catálogo sustituye a la tabla puesta a mano de inventory.ts;
 * - tintas añadidas desde «Mis tintas»: el de su tinta del catálogo (es el que copiaron);
 * - cualquier ítem sin approxHex (negros, blancos, importadas sin hex): el de su equivalente.
 * Un negro o un blanco solo lo toma si el del catálogo es un negro o un blanco. Excluye los diluyentes.
 */
export function catalogHexFor(item: InventoryItem, match: CatalogInk | undefined): string | undefined {
  if (!match || item.origin === 'wishlist' || item.role === 'diluyente') return
  if (item.approxHex && item.hexSource === 'propia') return
  if (item.approxHex && item.approxHex !== HEAVY_FLOW_HEX && isHeavyFlow(item)) return
  const takes = !item.approxHex || (addedFromCatalog(item) && item.catalogId === match.id) ||
    (item.origin === 'owned' && match.source !== 'estimado')
  if (!takes) return
  const { l } = match.approxLab, c = chroma(match.approxLab)
  const fits = item.role === 'negro' ? l < 30 && c < 15 : item.role === 'blanco' ? l > 85 && c < 15 : true
  return fits ? match.approxHex : undefined
}

/**
 * Una sola referencia de color por tinta en toda la app (cartas, cuentagotas, comparación, Mis tintas):
 * los ítems propios toman el color del catálogo según catalogHexFor. Devuelve la misma lista si no
 * cambia nada (las vistas comparan por identidad) y la memoriza por (lista, catálogo): así las cartas, la
 * comparación y el cuentagotas comparten la misma lista y los cálculos del motor de sugerencias.
 */
const referenceCache = new WeakMap<readonly InventoryItem[], WeakMap<readonly CatalogInk[], readonly InventoryItem[]>>()

export function withCatalogReferences(items: readonly InventoryItem[], catalog: readonly CatalogInk[]): readonly InventoryItem[] {
  if (!catalog.length) return items
  let byCatalog = referenceCache.get(items)
  const cached = byCatalog?.get(catalog)
  if (cached) return cached
  const result = computeReferences(items, catalog)
  if (!byCatalog) referenceCache.set(items, byCatalog = new WeakMap())
  byCatalog.set(catalog, result)
  // La lista resultante ya está completa: volver a pasarla devuelve la misma.
  if (result !== items) referenceCache.set(result, new WeakMap([[catalog, result]]))
  return result
}

function computeReferences(items: readonly InventoryItem[], catalog: readonly CatalogInk[]): readonly InventoryItem[] {
  const byKey = catalogByKey(catalog)
  const byId = new Map(catalog.map((ink) => [ink.id, ink]))
  let changed = false
  const result = items.map((item) => {
    const match = catalogMatch(item, byId, byKey)
    const hex = catalogHexFor(item, match)
    const reference = hex && hex !== item.approxHex ? { ...item, approxHex: hex, hexSource: 'catalogo' as const } : item
    changed ||= reference !== item
    return reference
  })
  return changed ? result : items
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

/** Aviso de una elección de Neptali sin color de referencia (tarjeta de comparación y cartas). */
export const ignoredChoiceText = (label: string) =>
  `tu elección (${label}) no tiene color de referencia: se muestra la sugerencia`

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
  const hex = labToHex(lab)
  return {
    label: ink.label, brand: item?.brand, hex, lab, score: deltaE2000(target, lab),
    confidence: item && localConfidence(item, hex),
    source: single ? 'propia' : 'mezcla', owned: true, assigned,
  }
}

/**
 * Lo que pintaría Neptali con Mis tintas: su elección o, si no hay, la recomendación del motor único
 * (suggest.ts): la misma tinta sola, lavado o mezcla por gotas que el cuentagotas y la carta de la capa.
 * Pasa los ítems ya completados con withCatalogReferences si el catálogo está cargado.
 */
export function minePick(entry: PaletteEntry, items: readonly InventoryItem[], assigned?: LayerInk, inventory = items): InkPick {
  const target = entryLab(entry)
  if (isPaperLayer(entry)) return reservePick(target)
  const chosen = assigned && inkPick(assigned, target, inventory, true)
  if (chosen) return chosen
  const suggestion = suggestFor(entry, items)
  let pick: InkPick | undefined
  if (suggestion.mixWins && suggestion.mix) {
    const { mix } = suggestion
    pick = inkPick({ label: mix.name ? mix.name : 'Mezcla ' + mix.parts.map(({ ink }) => ink.label).join(' + '), components: mixComponents(mix) }, target, items)
  } else if (suggestion.bestBottle) {
    const { item, hex, lab, score } = suggestion.bestBottle
    pick = { label: item.name, brand: item.brand, hex: hex.toUpperCase(), lab, score, source: 'propia', owned: true, confidence: localConfidence(item, hex) }
  }
  pick ??= nonePick(target)
  // La elección de Neptali no tiene color de referencia (p. ej. una tinta importada sin hex): se avisa.
  return assigned ? { ...pick, ignoredChoice: assigned.label } : pick
}

export interface CatalogCandidate {
  label: string
  brand: string
  hex: string
  lab: Lab
  owned: boolean
  white?: boolean
  confidence?: CatalogConfidence
  catalog?: CatalogInk
}

/**
 * Botes propios disponibles + tintas del catálogo de las marcas activas. Una tinta del catálogo que
 * ya está en Mis tintas (cualquier ítem no wishlist, tenga color o no, también diluyentes) se representa
 * con su bote propio, con el color aproximado del catálogo si no tenía, y nunca aparece como «Por comprar».
 * `inventory` es el inventario completo (Mis tintas): un bote propio desmarcado en «Disponibles hoy» no se
 * aplica (no está en `items`) pero tampoco se propone comprar.
 */
export function catalogCandidates(
  catalog: readonly CatalogInk[], items: readonly InventoryItem[], excluded: ReadonlySet<string> = new Set(),
  inventory: readonly InventoryItem[] = items,
): CatalogCandidate[] {
  const owned = ownedBottles(withCatalogReferences(items, catalog))
  const mine = [...items, ...inventory].filter(({ origin }) => origin !== 'wishlist')
  const keys = new Set(mine.filter(({ catalogId }) => !catalogId).map((item) => inkKey(item.brand, item.name)))
  const ids = new Set(mine.map(({ catalogId }) => catalogId))
  return [
    ...owned.map(({ item, hex, lab }) => ({
      label: item.name, brand: item.brand, hex: hex.toUpperCase(), lab, owned: true, white: isWhiteBottle(item.role, lab, item.name),
      confidence: localConfidence(item, hex),
    })),
    ...filterCatalog(catalog, excluded)
      .filter((ink) => !ids.has(ink.id) && !keys.has(inkKey(ink.brand, ink.name)))
      .map((ink) => ({
        label: ink.name, brand: ink.brand, hex: ink.approxHex, lab: ink.approxLab, owned: false, catalog: ink,
        white: isWhiteBottle(undefined, ink.approxLab, ink.name) ||
          (ink.families.includes('weiss') && ink.approxLab.l > 85 && chroma(ink.approxLab) < 15),
      })),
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

const candidatePick = (best: CatalogCandidate & { score: number }): InkPick => ({
  label: best.label, brand: best.brand, hex: best.hex, lab: best.lab, score: best.score,
  source: best.owned ? 'propia' : 'catalogo', owned: best.owned, confidence: best.confidence, catalog: best.catalog,
})

/**
 * Tinta de la vista Catálogo. Parte de `mine` (la elección de Mis tintas, si tiene tinta propia) y solo
 * la cambia por otro bote propio que la mejore en MIN_GAIN ΔE00 o más; una tinta por comprar tiene que
 * mejorar en MIN_GAIN ΔE00 a lo que quede. Sin `mine`, el mejor bote propio es el punto de partida.
 */
/** Candidatos admisibles para la capa: en las neutras, solo neutros (y sin blancos si la capa usa lavado). */
export function eligibleCandidates(entry: PaletteEntry, candidates: readonly CatalogCandidate[], target = entryLab(entry)): readonly CatalogCandidate[] {
  if (!isNeutralLayer(entry, target)) return candidates
  const grayWash = grayUsesWash(entry)
  return candidates.filter(({ white, lab, label }) =>
    chroma(lab) < NEUTRAL_CHROMA && (!grayWash || !(white ?? isWhiteBottle(undefined, lab, label))))
}

export function catalogPick(entry: PaletteEntry, candidates: readonly CatalogCandidate[], mine?: InkPick): InkPick {
  const target = entryLab(entry)
  if (isPaperLayer(entry)) return reservePick(target)
  const eligible = eligibleCandidates(entry, candidates, target)
  const bestOwned = bestCandidate(target, eligible.filter(({ owned }) => owned))
  const bestBuy = bestCandidate(target, eligible.filter(({ owned }) => !owned))
  let current: InkPick | undefined = mine?.owned ? mine : undefined
  if (bestOwned && (!current || current.score - bestOwned.score >= MIN_GAIN)) current = candidatePick(bestOwned)
  if (bestBuy && (!current || (current.score - bestBuy.score >= MIN_GAIN && !sameNeutralExtreme(current.lab, bestBuy.lab)))) {
    current = candidatePick(bestBuy)
  }
  return current ?? nonePick(target)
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
  /** Inventario completo para recuperar elecciones registradas y excluir botes propios de las compras. */
  inventory?: readonly InventoryItem[]
}): LayerComparison[] {
  const { rows, map, items, catalog, excluded, assignments, inventory } = options
  const pixels = layerPixels(map)
  const references = withCatalogReferences(items, catalog)
  const allReferences = inventory ? withCatalogReferences(inventory, catalog) : references
  const candidates = catalogCandidates(catalog, references, excluded, inventory)
  return rows.map(({ index, entry }) => {
    const target = entryLab(entry)
    const mine = minePick(entry, references, assignments?.get(index), allReferences)
    const fromCatalog = catalogPick(entry, candidates, mine)
    // «Más cercana» con los mismos candidatos admisibles que catalogPick (sin rojos en una capa gris).
    const nearest = isPaperLayer(entry) ? undefined : bestCandidate(target, eligibleCandidates(entry, candidates, target))?.score
    return { index, entry, pixels: pixels.get(index) ?? 0, target, mine, catalog: fromCatalog, gain: mine.score - fromCatalog.score, nearest }
  })
}

/**
 * ΔE00 medio ponderado por píxeles. La capa de papel (Gris 0, reserva de piel en las dos vistas) no
 * cuenta: valdría ~0 en las dos y acercaría la cifra a «muy fiel» sin informar de nada.
 */
export function fidelity(layers: readonly LayerComparison[], view: RecolorView): Fidelity {
  let total = 0, weighted = 0
  for (const layer of layers) {
    if (!(layer.pixels > 0) || isPaperLayer(layer.entry)) continue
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
