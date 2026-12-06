import ownedSource from './tintas-killer-ink.json'
import providerSource from './catalogo-proveedor.json'
import type { InkAssignment, SessionLogEntry, ZoneLogEntry } from './model'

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
  /** sRGB aproximado (carta, foto o nombre). Nunca es una muestra medida en laboratorio. */
  approxHex?: string
  searchUrl?: string
  /** Tinta del catálogo completo marcada como propia en la página «Mis tintas» (opcional, compatible). */
  catalogId?: string
  /**
   * Bote propio cuyo color está por confirmar (ver COLOR_CHECKS): no se usa en ninguna recomendación ni
   * mezcla, no muestra color y lleva PENDING_COLOR_NOTE.
   */
  colorPending?: true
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

export const APPROX_DISCLAIMER = 'Tono aproximado (carta, foto o nombre del producto), no es una muestra medida en laboratorio.'

const words = (value: string) => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(Boolean)
const FILLER = new Set(['ink', 'inks', 'tattoo', 'tattoofarbe', 'farbe', 'tinta', 'ml'])

/** Clave de marca: «Quantum Gold Label» y «Quantum» coinciden. */
export const brandKey = (brand: string) => words(brand)[0] ?? ''

/** Clave del nombre sin la marca, tamaños ni palabras de relleno. */
export function nameKey(brand: string, name: string): string {
  const brandWords = new Set(words(brand))
  return words(name.replace(/\d+\s*ml\b/gi, ' ')).filter((word) => !FILLER.has(word) && !brandWords.has(word)).join(' ')
}

export const inkKey = (brand: string, name: string) => brandKey(brand) + '|' + nameKey(brand, name)

// ---------------------------------------------------------------- colores por confirmar

export type ColorCheck = 'por-confirmar' | 'negro' | 'rojo'

/**
 * Botes propios cuyo color hay que confirmar mirando el bote. ES EL ÚNICO LUGAR QUE HAY QUE CAMBIAR cuando
 * se sepa (docs/CATALOGO.md, «Quantum Heavy Flow: color por confirmar»):
 * - 'por-confirmar': fuera de todas las sugerencias (grises, negros y colores) y de las mezclas, sin color
 *   en la interfaz y con PENDING_COLOR_NOTE en su ficha, su carta y «Mis tintas».
 * - 'negro': se trata como negro (REFERENCE_HEX.negro o el negro de su equivalente del catálogo).
 * - 'rojo': se trata como color y toma el rojo de su equivalente del catálogo (estimado, confianza baja).
 */
export const COLOR_CHECKS: Readonly<Record<string, ColorCheck>> = {
  // Quantum Gold Label Heavy Flow (QUAGL30-HEAFLOV2): la tienda lo lista en rojos; el nombre no lo aclara.
  'ink-quagl30-heaflov2': 'por-confirmar',
}

export const PENDING_COLOR_NOTE = 'Color por confirmar: revisa el bote (¿negro o rojo?)'

const COLOR_CHECK_IDS: Readonly<Record<string, string>> = {
  'quantum|heavy flow': 'ink-quagl30-heaflov2',
  'ki-quantum-heavy-flow': 'ink-quagl30-heaflov2',
}

export function colorCheckFor(item: Pick<InventoryItem, 'brand' | 'name'> & { id?: string; catalogId?: string }): ColorCheck | undefined {
  const id = item.id ?? ''
  const key = COLOR_CHECK_IDS[item.catalogId ?? id] ?? COLOR_CHECK_IDS[inkKey(item.brand, item.name)]
  return COLOR_CHECKS[id] ?? COLOR_CHECKS[key]
}

/** Aplica la decisión de COLOR_CHECKS a un bote (exportada para las pruebas de los tres casos). */
export function applyColorCheck(item: InventoryItem, check: ColorCheck | undefined = colorCheckFor(item)): InventoryItem {
  if (!check) return item
  if (check === 'por-confirmar' && item.role === 'color' && item.colorPending && !item.approxHex) return item
  const { colorPending: _pending, approxHex: _hex, ...rest } = item
  if (check === 'negro') return { ...rest, role: 'negro' }
  if (check === 'rojo') return { ...rest, role: 'color' }
  return { ...rest, role: 'color', colorPending: true }
}

/** Nombre con el aviso de color por confirmar, para listas y selectores. */
export function pendingLabel(item: Pick<InventoryItem, 'colorPending'>, label: string): string {
  return item.colorPending ? `${label} · color por confirmar` : label
}

/**
 * Color de referencia de un negro o blanco propio sin hex. Son los mismos valores que usa
 * scripts/catalogo-killer-ink.mjs para «black» y «white» (familias schwarz y weiss): así un negro propio
 * y uno del catálogo se comparan en igualdad (cuentagotas, comparación y cartas).
 */
export const REFERENCE_HEX = { negro: '#151515', blanco: '#F6F6F2' } as const

export const KILLER_INK_SEARCH = 'https://www.killerinktattoo.de/search?sSearch='

const ROLE_BY_NAME: Array<[RegExp, InventoryRole]> = [
  [/shading solution|mixing solution|so liquid|diluy/i, 'diluyente'],
  // Heavy Flow no está aquí: su color se decide en COLOR_CHECKS (está por confirmar).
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
  return applyColorCheck({
    id: idFromSku(row.sku || row.name, row.name),
    brand: row.brand,
    name: cleanName(row.brand, row.name),
    size: row.size,
    sku: row.sku,
    role: roleFromName(row.name),
    origin: 'owned',
  })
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
    if (item.origin !== 'wishlist' && !items.has(item.id)) items.set(item.id, applyColorCheck(item))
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
