import ownedSource from './tintas-killer-ink.json'
import providerSource from './catalogo-proveedor.json'
import { hexToRgb, rgbToLab } from './color-space'
import type { InkAssignment, Project, SessionLogEntry, ZoneLogEntry } from './model'

export type InventoryOrigin = 'owned' | 'imported' | 'manual' | 'wishlist'
export type InventoryRole = 'negro' | 'blanco' | 'color' | 'diluyente'

export interface InventoryItem {
  id: string
  brand: string
  name: string
  size?: string
  sku?: string
  role: InventoryRole
  origin: InventoryOrigin
  notes?: string
  /** sRGB aproximado (carta, foto, nombre o familia). Nunca es una muestra medida en laboratorio. */
  approxHex?: string
  hexSource?: 'propia' | 'estimado' | 'catalogo'
  searchUrl?: string
  /** Identificador del producto en el catálogo, si se conoce. */
  catalogId?: string
  /** El bote se añadió desde «Mis tintas» como versión del catálogo de Killer Ink. */
  fromCatalog?: boolean
}

export interface MixPreset {
  id: string
  name: string
  blackId: string
  solutionId: string
  blackParts: number
  solutionParts: number
  /** Disponible como elección manual en cualquier capa. Se sugiere automáticamente en grises. */
  suggestOnlyInGray?: true
}

export type { InkAssignment, SessionLogEntry }

export const APPROX_DISCLAIMER = 'Tono aproximado (carta, foto, nombre o familia). No es una muestra medida en laboratorio.'

const words = (value: string) => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(Boolean)
const FILLER = new Set(['ink', 'inks', 'tattoo', 'tattoofarbe', 'farbe', 'tinta', 'ml'])

/** Clave de marca: «Quantum Gold Label» y «Quantum» coinciden. */
export const brandKey = (brand: string) => words(brand)[0] ?? ''

/** Clave del nombre sin la marca, tamaños ni palabras de relleno. */
export function nameKey(brand: string, name: string): string {
  const brandWords = new Set(words(brand))
  // «Quantum Tattoo Ink (Gold Label) - Heavy Flow 30 ml» (título del listado) = «Heavy Flow» de Quantum Gold Label.
  if (brandKey(brand) === 'quantum') brandWords.add('gold').add('label')
  return words(name.replace(/\d+\s*ml\b/gi, ' ')).filter((word) => !FILLER.has(word) && !brandWords.has(word)).join(' ')
}

/**
 * Identificador del catálogo normalizado («KI-Quantum-Heavy-Flow » → «ki-quantum-heavy-flow»), o undefined si
 * no tiene la forma de los ids del catálogo (`ki-…`): un valor así no identifica ningún producto y no debe
 * impedir el reconocimiento por SKU o por marca y nombre.
 */
export function knownCatalogId(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const id = value.trim().toLowerCase()
  return /^ki-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ? id : undefined
}

export const inkKey = (brand: string, name: string) => brandKey(brand) + '|' + nameKey(brand, name)

/**
 * Color de referencia de un negro o blanco propio sin hex. Son los mismos valores que usa
 * scripts/catalogo-killer-ink.mjs para «black» y «white» (familias schwarz y weiss): así un negro propio
 * y uno del catálogo se comparan en igualdad (cuentagotas, comparación y cartas).
 */
export const REFERENCE_HEX = { negro: '#151515', blanco: '#F6F6F2' } as const

export const KILLER_INK_SEARCH = 'https://www.killerinktattoo.de/search?sSearch='

const ROLE_BY_NAME: Array<[RegExp, InventoryRole]> = [
  [/shading solution|mixing solution|so liquid|diluy/i, 'diluyente'],
  [/union black|eclipse black/i, 'negro'],
  [/bitchin white|mixing white/i, 'blanco'],
]

export function roleFromName(name: string): InventoryRole {
  for (const [pattern, role] of ROLE_BY_NAME) {
    if (pattern.test(name)) return role
  }
  return 'color'
}

export function searchUrl(query: string): string {
  return KILLER_INK_SEARCH + encodeURIComponent(query)
}

export function idFromSku(sku: string, fallback: string): string {
  return 'ink-' + (sku || fallback).toLowerCase().replace(/[^a-z0-9]+/g, '-')
}

// Sin fechas de compra: el archivo público solo lleva marca, nombre, tamaño y SKU (tests/no-dates.test.ts).
type RawRow = { brand: string; name: string; size?: string; sku?: string }

function cleanName(brand: string, name: string): string {
  let text = name.replace(/\s+\d+\s*ml$/i, '').trim()
  if (text.toLowerCase().startsWith(brand.toLowerCase())) text = text.slice(brand.length).trim()
  return text || name
}

function ownedItem(row: RawRow): InventoryItem {
  return {
    id: idFromSku(row.sku || row.name, row.name),
    brand: row.brand,
    name: cleanName(row.brand, row.name),
    size: row.size,
    sku: row.sku,
    role: roleFromName(row.name),
    origin: 'owned',
  }
}

/**
 * Campos que ya no se guardan (fechas de compra de versiones anteriores: `purchased`, `date`, `fecha`).
 * Se quitan al leer tintas guardadas o importadas para que no vuelvan a mostrarse ni a guardarse.
 */
export const DROPPED_DATE_FIELDS = ['purchased', 'date', 'fecha', 'purchaseDate', 'fechaCompra'] as const

export function withoutDates<T extends object>(value: T): T {
  if (!DROPPED_DATE_FIELDS.some((key) => key in value)) return value
  const copy = { ...value } as Record<string, unknown>
  for (const key of DROPPED_DATE_FIELDS) delete copy[key]
  return copy as T
}

// ---------------------------------------------------------------- Quantum Heavy Flow (rojo)

/** Bote de los pedidos (SKU QUAGL30-HEAFLOV2), su tinta del catálogo y su rojo estimado (familia «rot», confianza baja). */
export const HEAVY_FLOW_ID = 'ink-quagl30-heaflov2'
export const HEAVY_FLOW_CATALOG_ID = 'ki-quantum-heavy-flow'
export const HEAVY_FLOW_HEX = '#C21F2E'
const HEAVY_FLOW_KEY = 'quantum|heavy flow'
const HEAVY_FLOW_SKU = 'quagl30-heaflov2'
/** Sufijo que versiones anteriores añadían a las elecciones de Heavy Flow mientras su color estaba por confirmar. */
const LEGACY_PENDING_SUFFIX = ' · color por confirmar'

type InkIdentity = Pick<InventoryItem, 'brand' | 'name' | 'sku' | 'catalogId'>

function skuText(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() || undefined : undefined
}

export const skuKey = (value: unknown) => skuText(value)?.toLowerCase()

/** Las copias anteriores solo identificaban las altas de «Mis tintas» por su id y origen manual. */
export const addedFromCatalog = (item: InventoryItem) => item.fromCatalog ?? legacyFromCatalog(item)

/**
 * Alta antigua de «Mis tintas» (sin `fromCatalog`): id `cat-…`, origen manual y el enlace de la tienda que
 * copiaba `itemFromCatalog`. Una ficha importada o fusionada con ese id nunca traía el enlace: su procedencia
 * comercial queda desconocida (sin «Versión UE») y su color, si lo tiene, es el indicado por ti.
 */
function legacyFromCatalog(item: InventoryItem): boolean {
  return item.origin === 'manual' && !!item.catalogId && item.id === 'cat-' + item.catalogId && !!item.searchUrl
}

/**
 * ¿Es Quantum Heavy Flow? Por id del catálogo, por SKU o por marca y nombre
 * (así se reconocen también los inventarios antiguos sin SKU, p. ej. `ink-heavy-flow`).
 */
export function isHeavyFlow(item: InkIdentity): boolean {
  const catalogId = knownCatalogId(item.catalogId)
  if (catalogId) return catalogId === HEAVY_FLOW_CATALOG_ID
  if (skuKey(item.sku) === HEAVY_FLOW_SKU) return true
  return typeof item.brand === 'string' && typeof item.name === 'string' && inkKey(item.brand, item.name) === HEAVY_FLOW_KEY
}

/** ¿El hex es neutro (gris, negro o blanco)? Croma CIELAB < 8, el mismo umbral que NEUTRAL_CHROMA (ink-color.ts). */
function neutralHexColor(hex: string): boolean {
  const { a, b } = rgbToLab(...hexToRgb(hex))
  return Math.hypot(a, b) < 8
}

/**
 * Heavy Flow es roja: rol color y, si no trae un color propio no neutro, la referencia roja estimada.
 * Conserva su id (las elecciones y el registro de proyectos antiguos lo usan). Nunca queda como negro ni
 * con un hex gris que la metería en las sugerencias de grises.
 */
export function resolveKnownInk<T extends InventoryItem>(item: T): T {
  if (!isHeavyFlow(item)) return item
  const hex = item.approxHex
  const valid = typeof hex === 'string' && /^#[0-9A-F]{6}$/i.test(hex) && !neutralHexColor(hex)
  const approxHex = valid ? hex.toUpperCase() : HEAVY_FLOW_HEX
  const hexSource = valid ? item.hexSource : 'estimado'
  if (item.role === 'color' && item.approxHex === approxHex && item.hexSource === hexSource) return item
  return { ...item, role: 'color', approxHex, hexSource }
}

/** Confianza del color local de un bote sin su tinta del catálogo: Heavy Flow con su rojo estimado es «baja». */
export function localConfidence(item: InventoryItem, hex: string): 'baja' | undefined {
  return item.hexSource !== 'propia' && isHeavyFlow(item) && hex.toUpperCase() === HEAVY_FLOW_HEX ? 'baja' : undefined
}

/** Quita campos obsoletos al leer las tintas de un guardado antiguo y resuelve Heavy Flow como rojo. */
export function restoreInventoryItem(item: InventoryItem): InventoryItem {
  const { colorPending: _legacy, ...rest } = withoutDates(item) as InventoryItem & { colorPending?: true }
  if ('sku' in rest) rest.sku = skuText(rest.sku)
  const catalogId = knownCatalogId(rest.catalogId)
  if (catalogId) rest.catalogId = catalogId
  if (rest.hexSource !== 'propia' && rest.hexSource !== 'estimado' && rest.hexSource !== 'catalogo') delete rest.hexSource
  if (typeof rest.fromCatalog !== 'boolean') {
    delete rest.fromCatalog
    if (rest.catalogId && rest.id === 'cat-' + rest.catalogId) rest.fromCatalog = legacyFromCatalog(rest)
  }
  return resolveKnownInk(rest)
}

/** Nombre corto o etiqueta completa que generaban el registro y las asignaciones antiguas. */
const LEGACY_HEAVY_FLOW_LABEL = /^(?:heavy flow|quantum(?: gold label)? heavy flow)(?: \d+\s*ml)?(?: · \d+\s*ml)?(?: · quagl30-heaflov2)?$/i

/**
 * Quita del progreso y del registro el sufijo « · color por confirmar» que se añadía a las elecciones de
 * Heavy Flow. Solo en sus etiquetas: por id (asignación o componente de Heavy Flow) o, en las entradas de
 * registro sin id, si la etiqueta es la histórica de Heavy Flow. Otra tinta con ese texto en el nombre lo conserva.
 */
export function restoreInkLabels(
  progress: Project['progress'], log: Project['log'], items: readonly InventoryItem[] = [],
): Pick<Project, 'progress' | 'log'> {
  const heavyIds = new Set([HEAVY_FLOW_ID, 'cat-' + HEAVY_FLOW_CATALOG_ID])
  const labels = new Map<string, boolean>()
  for (const item of inventoryItems(items)) {
    const heavy = isHeavyFlow(item)
    if (heavy) heavyIds.add(item.id)
    else heavyIds.delete(item.id)
    const label = itemLabel(item).toLowerCase()
    labels.set(label, heavy && labels.get(label) !== false)
  }
  const clean = (label: string, heavy?: boolean) => {
    if (!label.endsWith(LEGACY_PENDING_SUFFIX)) return label
    // La etiqueta íntegra es la de otra tinta (p. ej. una manual llamada «Heavy Flow · color por confirmar»): se conserva.
    if (labels.get(label.toLowerCase()) === false) return label
    const name = label.slice(0, -LEGACY_PENDING_SUFFIX.length)
    return (heavy ?? labels.get(name.toLowerCase()) ?? LEGACY_HEAVY_FLOW_LABEL.test(name)) ? name : label
  }
  const restored = { ...progress }
  for (const [id, zone] of Object.entries(progress)) {
    const { assignment } = zone
    if (assignment?.kind !== 'bote' || typeof assignment.label !== 'string') continue
    const label = clean(assignment.label, assignment.itemId ? heavyIds.has(assignment.itemId) : undefined)
    if (label !== assignment.label) restored[id] = { ...zone, assignment: { ...assignment, label } }
  }
  return {
    progress: restored,
    log: log.map((entry) => {
      if (entry.action) {
        if (!entry.ink) return entry
        const ids = entry.ink.components.map(({ id }) => id).filter(Boolean)
        const label = clean(entry.ink.label, ids.length ? ids.some((id) => heavyIds.has(id)) : undefined)
        return label === entry.ink.label ? entry : { ...entry, ink: { ...entry.ink, label } }
      }
      if (entry.kind !== 'bote') return entry
      const tinta = clean(entry.tinta)
      return tinta === entry.tinta ? entry : { ...entry, tinta }
    }),
  }
}

/** sRGB conservador puesto a mano por el nombre (si hay carta o foto oficial, manda la del catálogo). Nunca es una muestra medida. */
export const APPROX_HEX_BY_ID: Record<string, string> = {
  'ink-radevo30-faryel': '#E8C84A',
  'ink-radevo30-barred': '#C41E3A',
  'ink-radevo30-nicblu': '#2E6DB5',
  'ink-ltlpu11-s': '#C4A0D4',
  'ink-ltjfpu1-s': '#6B3FA0',
  'ink-ltlb2v21-s': '#7EB8D9',
  'ink-ltlp21-s': '#F4B6C8',
  'ink-ltpg21-s': '#A8D5A2',
  'ink-ltlgn1v21-s': '#7CB86C',
  'ink-quagl30-blusha': '#3A6BA5',
  'ink-quagl30-golmem': '#C9A227',
  [HEAVY_FLOW_ID]: HEAVY_FLOW_HEX, // Rojo estimado de la familia rot del catálogo (confianza baja).
}

export const OWNED_ITEMS: InventoryItem[] = [
  ...ownedSource.inks.map(ownedItem),
  ...ownedSource.solutions.map((row) => ({ ...ownedItem(row), role: 'diluyente' as const })),
]

for (const item of OWNED_ITEMS) {
  if (item.role === 'color' && APPROX_HEX_BY_ID[item.id]) item.approxHex = APPROX_HEX_BY_ID[item.id]
}

export const OWNED_BOTTLES = OWNED_ITEMS.filter((item) => item.role !== 'diluyente')
export const OWNED_SOLUTIONS = OWNED_ITEMS.filter((item) => item.role === 'diluyente')

export function inventoryItems(extras: readonly InventoryItem[]): InventoryItem[] {
  const items = new Map(OWNED_ITEMS.map((item) => [item.id, item]))
  for (const item of extras) {
    if (item.origin !== 'wishlist' && !items.has(item.id)) items.set(item.id, resolveKnownInk(item))
  }
  return [...items.values()]
}

export function findInventoryItems(items: readonly InventoryItem[], query: string): InventoryItem[] {
  const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const term = normalize(query.trim())
  return items.filter(({ name, brand, sku }) => normalize(`${brand} ${name} ${sku ?? ''}`).includes(term))
}

const unionBlack = OWNED_BOTTLES.find((item) => /union black/i.test(item.name))!
const shading = OWNED_SOLUTIONS.find((item) => /shading solution/i.test(item.name))!

export const MIX_PRESETS: MixPreset[] = [
  { id: 'mix-oscuro', name: 'Lavado oscuro (mezcla)', blackId: unionBlack.id, solutionId: shading.id, blackParts: 3, solutionParts: 1 },
  { id: 'mix-medio', name: 'Lavado medio (mezcla)', blackId: unionBlack.id, solutionId: shading.id, blackParts: 1, solutionParts: 2 },
  { id: 'mix-claro', name: 'Lavado claro (mezcla)', blackId: unionBlack.id, solutionId: shading.id, blackParts: 1, solutionParts: 3 },
  { id: 'mix-muy-claro', name: 'Lavado muy claro (mezcla)', blackId: unionBlack.id, solutionId: shading.id, blackParts: 1, solutionParts: 15, suggestOnlyInGray: true },
  { id: 'mix-extraclaro', name: 'Lavado extraclaro (mezcla)', blackId: unionBlack.id, solutionId: shading.id, blackParts: 1, solutionParts: 31, suggestOnlyInGray: true },
]

export function availableMixes(items: readonly InventoryItem[]): MixPreset[] {
  const ids = new Set(items.filter(({ origin }) => origin !== 'wishlist').map(({ id }) => id))
  return MIX_PRESETS.filter(({ blackId, solutionId }) => ids.has(blackId) && ids.has(solutionId))
}

export function mixLabel(mix: MixPreset, items: readonly InventoryItem[] = OWNED_ITEMS): string {
  const black = items.find((item) => item.id === mix.blackId)
  const solution = items.find((item) => item.id === mix.solutionId)
  return `${mix.name} · ${black?.name ?? 'negro'} ${mix.blackParts} : ${solution?.name ?? 'diluyente'} ${mix.solutionParts}`
}

type WishlistRow = {
  id: string
  brand: string
  name: string
  role: string
  approxHex?: string
  notes?: string
  search: string
  searchUrl?: string
  size?: string
  sku?: string
}

export const WISHLIST: InventoryItem[] = (providerSource.wishlist as WishlistRow[]).map((row) => ({
  id: row.id,
  brand: row.brand,
  name: row.name,
  size: row.size,
  sku: row.sku,
  role: row.role as InventoryRole,
  origin: 'wishlist' as const,
  notes: row.notes,
  approxHex: row.approxHex,
  searchUrl: row.searchUrl || searchUrl(row.search),
}))

export const RESERVA_ID = 'reserva'
export const RESERVA_LABEL = 'Reserva de piel (0 ml)'

export const CATALOG_VERSION = providerSource.version as number
export const CATALOG_UPDATED = providerSource.updated as string

export function itemLabel(item: InventoryItem): string {
  const size = item.size ? ` · ${item.size}` : ''
  const sku = item.sku ? ` · ${item.sku}` : ''
  return `${item.brand} ${item.name}${size}${sku}`.replace(/\s+/g, ' ').trim()
}

export function describeAssignment(assignment: InkAssignment): string {
  if (assignment.kind === 'reserva') return RESERVA_LABEL
  if (assignment.kind === 'mezcla') return 'Mezcla · ' + assignment.label
  return 'Tinta · ' + assignment.label
}

export function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Vienna',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso))
}

export function appendLog(
  log: SessionLogEntry[],
  fragmentId: string,
  tinta: string,
  kind: ZoneLogEntry['kind'],
  origin: InventoryOrigin | undefined,
  at = new Date().toISOString(),
): SessionLogEntry[] {
  const previous = log.at(-1)
  if (previous && !previous.action && previous.fragmentId === fragmentId && previous.tinta === tinta) return log
  return [...log, { fragmentId, zona: fragmentId, tinta, kind, origin, at }]
}

export function byBrand(items: InventoryItem[]): Map<string, InventoryItem[]> {
  const groups = new Map<string, InventoryItem[]>()
  for (const item of items) {
    const list = groups.get(item.brand) ?? []
    list.push(item)
    groups.set(item.brand, list)
  }
  return groups
}
