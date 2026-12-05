// Comparación «Original · Mis tintas · Catálogo Killer Ink». Módulo puro, sin DOM.
//
// - Mis tintas: cada capa toma la tinta o mezcla que Neptali registró (capa marcada como hecha con
//   «Tinta o mezcla usada» o tinta asignada a sus zonas); si no hay, la sugerencia de recommend.ts.
//   Las capas grises usan lavados, blancos, negros y reserva igual que el cuentagotas.
// - Catálogo: parte de la elección de Mis tintas y la cambia solo si un bote propio o una tinta del
//   catálogo de las marcas activas (approxLab) la mejora en al menos MIN_GAIN ΔE00; una tinta por
//   comprar además tiene que ganar al mejor bote propio por ese margen. No se consideran mezclas.
// - Una sola referencia de color por tinta: un bote propio sin color (negros, blancos, importadas) toma
//   el approxHex de su equivalente en el catálogo, o la misma constante que el script del catálogo.
// - La capa de papel (Gris 0) queda como reserva de piel en las dos vistas y no cuenta en la fidelidad.
// - Fidelidad: ΔE00 medio ponderado por píxeles de cada capa frente al color de la capa en el mapa.
import { deltaE2000, hexToRgb, labToHex, neutralHex, rgbToLab } from './color-space'
import { MIX_PRESETS, OWNED_ITEMS, REFERENCE_HEX, RESERVA_LABEL, type InventoryItem } from './inventory'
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
  /** Familia de color principal de la tienda (la primera de `families`). */
  family: string
  /** Todas las familias de color en las que la tienda lista la tinta. */
  families: string[]
  size?: string
  inStock: boolean
  searchUrl: string
  /** Aproximado (carta oficial, foto oficial o nombre del producto, ver `source`), no es una muestra medida. */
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

/**
 * Ganancia mínima (ΔE00) para cambiar de tinta en la vista Catálogo y anunciar «Mejora» o «Por comprar».
 * Los colores propios (tabla a mano) y los del catálogo (palabras clave) se estiman de forma distinta:
 * diferencias menores no significan nada.
 */
export const MIN_GAIN = 2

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

export function entryLab(entry: PaletteEntry): Lab {
  return entry.kind === 'color' ? entry.lab : rgbToLab(...hexToRgb(entry.hex))
}

const hexLab = (hex: string) => rgbToLab(...hexToRgb(hex))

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

/** Clave «marca|nombre» para reconocer la misma tinta en Mis tintas y en el catálogo. */
export const inkKey = (brand: string, name: string) => brandKey(brand) + '|' + nameKey(brand, name)

/**
 * El ítem propio (no wishlist: botes con o sin color, importados, manuales y diluyentes) que corresponde
 * a una tinta del catálogo, si lo hay.
 */
export function ownedCatalogMatch(ink: CatalogInk, items: readonly InventoryItem[]): InventoryItem | undefined {
  const key = inkKey(ink.brand, ink.name)
  return items.find((item) => item.origin !== 'wishlist' && inkKey(item.brand, item.name) === key)
}

// ---------------------------------------------------------------- colores de tintas propias

const chroma = ({ a, b }: Lab) => Math.hypot(a, b)

/** Hex de referencia de un ítem propio: el suyo, o la constante de negro/blanco. */
function ownHex(item: InventoryItem): string | undefined {
  return item.approxHex ?? (item.role === 'negro' ? REFERENCE_HEX.negro : item.role === 'blanco' ? REFERENCE_HEX.blanco : undefined)
}

/** Tintas del catálogo por clave «marca|nombre» (la primera si hay varias con la misma clave). */
export function catalogByKey(catalog: readonly CatalogInk[]): Map<string, CatalogInk> {
  const byKey = new Map<string, CatalogInk>()
  for (const ink of catalog) {
    const key = inkKey(ink.brand, ink.name)
    if (!byKey.has(key)) byKey.set(key, ink)
  }
  return byKey
}

/** Tinta del catálogo de un ítem propio: por catalogId (marcada en «Mis tintas») o por marca y nombre. */
export function catalogMatch(
  item: InventoryItem, byId: ReadonlyMap<string, CatalogInk>, byKey: ReadonlyMap<string, CatalogInk>,
): CatalogInk | undefined {
  return (item.catalogId ? byId.get(item.catalogId) : undefined) ?? byKey.get(inkKey(item.brand, item.name))
}

/**
 * Color que un ítem propio toma del catálogo, o undefined si se queda con el suyo:
 * - botes de los pedidos (origin 'owned') cuyo equivalente tiene color de carta o foto oficial
 *   (source ≠ 'estimado'): el del catálogo sustituye a la tabla puesta a mano de inventory.ts;
 * - tintas marcadas en «Mis tintas» (catalogId): siempre el de su tinta del catálogo (es el que copiaron);
 * - cualquier ítem sin approxHex (negros, blancos, importadas sin hex): el de su equivalente.
 * Un negro o un blanco solo lo toma si el del catálogo es un negro o un blanco (Quantum «Heavy Flow» es
 * negro en Mis tintas y rojo en la tienda: se queda con REFERENCE_HEX.negro). Nunca para diluyentes.
 */
export function catalogHexFor(item: InventoryItem, match: CatalogInk | undefined): string | undefined {
  if (!match || item.origin === 'wishlist' || item.role === 'diluyente') return
  const takes = !item.approxHex || (item.catalogId !== undefined && item.catalogId === match.id) ||
    (item.origin === 'owned' && match.source !== 'estimado')
  if (!takes) return
  const { l } = match.approxLab, c = chroma(match.approxLab)
  const fits = item.role === 'negro' ? l < 30 && c < 15 : item.role === 'blanco' ? l > 85 && c < 15 : true
  return fits ? match.approxHex : undefined
}

/**
 * Una sola referencia de color por tinta en toda la app (cartas, cuentagotas, comparación, Mis tintas):
 * los ítems propios toman el color del catálogo según catalogHexFor. Devuelve la misma lista si no
 * cambia nada (las vistas comparan por identidad).
 */
export function withCatalogReferences(items: readonly InventoryItem[], catalog: readonly CatalogInk[]): readonly InventoryItem[] {
  if (!catalog.length) return items
  const byKey = catalogByKey(catalog)
  const byId = new Map(catalog.map((ink) => [ink.id, ink]))
  let changed = false
  const result = items.map((item) => {
    const hex = catalogHexFor(item, catalogMatch(item, byId, byKey))
    if (!hex || hex === item.approxHex) return item
    changed = true
    return { ...item, approxHex: hex }
  })
  return changed ? result : items
}

/** Botes propios con referencia de color (negro y blanco sin hex: REFERENCE_HEX). */
export function ownedBottles(items: readonly InventoryItem[]): { item: InventoryItem; hex: string; lab: Lab }[] {
  return items.flatMap((item) => {
    if (item.origin === 'wishlist' || item.role === 'diluyente') return []
    const hex = ownHex(item)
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
    const hex = item.role === 'diluyente' ? item.approxHex : ownHex(item)
    const lab = hex ? hexLab(hex) : undefined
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

/** Aviso de una elección de Neptali sin color de referencia (tarjeta de comparación y cartas). */
export const ignoredChoiceText = (label: string) => `tu elección (${label}) no tiene color de referencia: se muestra la sugerencia`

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

/**
 * Lo que pintaría Neptali con Mis tintas: su elección, o la sugerencia actual del cuentagotas. Pasa los
 * ítems ya completados con withCatalogReferences si el catálogo está cargado.
 */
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
  const pick = best ?? nearestOwned(target, items) ?? nonePick(target)
  // La elección de Neptali no tiene color de referencia (p. ej. una tinta importada sin hex): se avisa.
  return assigned ? { ...pick, ignoredChoice: assigned.label } : pick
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
 * ya está en Mis tintas (cualquier ítem no wishlist, tenga color o no, también diluyentes) se representa
 * con su bote propio, con el color aproximado del catálogo si no tenía, y nunca aparece como «Por comprar».
 */
export function catalogCandidates(
  catalog: readonly CatalogInk[], items: readonly InventoryItem[], excluded: ReadonlySet<string> = new Set(),
): CatalogCandidate[] {
  const owned = ownedBottles(withCatalogReferences(items, catalog))
  const keys = new Set(items.filter(({ origin }) => origin !== 'wishlist').map((item) => inkKey(item.brand, item.name)))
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

const candidatePick = (best: CatalogCandidate & { score: number }): InkPick => ({
  label: best.label, brand: best.brand, hex: best.hex, lab: best.lab, score: best.score,
  source: best.owned ? 'propia' : 'catalogo', owned: best.owned, catalog: best.catalog,
})

/**
 * Tinta de la vista Catálogo. Parte de `mine` (la elección de Mis tintas, si tiene tinta propia) y solo
 * la cambia por otro bote propio que la mejore en MIN_GAIN ΔE00 o más; una tinta por comprar tiene que
 * mejorar en MIN_GAIN ΔE00 a lo que quede. Sin `mine`, el mejor bote propio es el punto de partida.
 */
export function catalogPick(entry: PaletteEntry, candidates: readonly CatalogCandidate[], mine?: InkPick): InkPick {
  const target = entryLab(entry)
  if (isPaperLayer(entry)) return reservePick(target)
  const bestOwned = bestCandidate(target, candidates.filter(({ owned }) => owned))
  const bestBuy = bestCandidate(target, candidates.filter(({ owned }) => !owned))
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
}): LayerComparison[] {
  const { rows, map, items, catalog, excluded, assignments } = options
  const pixels = layerPixels(map)
  const references = withCatalogReferences(items, catalog)
  const candidates = catalogCandidates(catalog, references, excluded)
  return rows.map(({ index, entry }) => {
    const target = entryLab(entry)
    const mine = minePick(entry, references, assignments?.get(index))
    const fromCatalog = catalogPick(entry, candidates, mine)
    const nearest = isPaperLayer(entry) ? undefined : bestCandidate(target, candidates)?.score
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
