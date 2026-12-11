import type { Project } from './model'
import {
  addedFromCatalog, HEAVY_FLOW_CATALOG_ID, idFromSku, isHeavyFlow, knownCatalogId, OWNED_ITEMS, resolveKnownInk, roleFromName, skuKey,
  type InventoryItem, type InventoryOrigin, type InventoryRole,
} from './inventory'

const ROLES: InventoryRole[] = ['negro', 'blanco', 'color', 'diluyente']
const ORIGINS: InventoryOrigin[] = ['owned', 'imported', 'manual', 'wishlist']

export interface ImportResult {
  items: InventoryItem[]
  errors: string[]
}

function asRole(value: unknown, name: string): InventoryRole {
  if (typeof value === 'string' && (ROLES as string[]).includes(value)) return value as InventoryRole
  return roleFromName(name)
}

function asOrigin(value: unknown, fallback: InventoryOrigin): InventoryOrigin {
  if (typeof value === 'string' && (ORIGINS as string[]).includes(value)) return value as InventoryOrigin
  return fallback
}

/** Texto de un campo: solo cadenas y números (un objeto o una lista no se convierten en «[object Object]»). */
const field = (...values: unknown[]) => {
  for (const value of values) if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  return ''
}

const fieldKey = (key: string) => key.trim().toLowerCase()

/**
 * Una fila del archivo. Las filas que no son objetos (null, números, listas) dan un error legible (B1). Sin
 * SKU, el id usa el del catálogo o, si falta, marca y nombre. Las fechas de compra que
 * traiga el archivo (`date`, `fecha`…) se ignoran: la app ya no las guarda.
 */
function fromRow(value: unknown, fallbackOrigin: InventoryOrigin, line: number): InventoryItem | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return `La fila ${line} no es una tinta (se esperaba un objeto con marca y nombre).`
  const row = Object.fromEntries(Object.entries(value).map(([key, cell]) => [fieldKey(key), cell]))
  const brand = field(row.brand, row.fabricante, row.marca)
  const name = field(row.name, row.nombre)
  if (!brand || !name) return `Falta marca o nombre en la fila ${line}.`
  const sku = field(row.sku, row.referencia) || undefined
  const hex = field(row.approxhex, row.hex)
  const approxHex = /^#[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : undefined
  const catalogId = knownCatalogId(field(row.catalogid)) ?? (field(row.catalogid) || undefined)
  // Heavy Flow es roja aunque el archivo diga role=negro (importador anterior) o no traiga color.
  return resolveKnownInk({
    id: idFromSku(sku || catalogId || `${brand} ${name}`, name),
    brand,
    name,
    size: field(row.size, row.tamano, row.tamaño) || undefined,
    sku,
    catalogId,
    role: asRole(row.role ?? row.tipo, name),
    origin: asOrigin(row.origin ?? row.origen, fallbackOrigin),
    fromCatalog: false,
    notes: field(row.notes, row.notas) || undefined,
    approxHex,
    ...approxHex && { hexSource: 'propia' },
  })
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

export function parseCatalogJson(text: string): ImportResult {
  const errors: string[] = []
  let data: unknown
  try { data = JSON.parse(text) } catch { return { items: [], errors: ['El JSON no es válido.'] } }
  const rows: unknown[] = []
  if (Array.isArray(data)) rows.push(...data)
  else if (isObject(data)) {
    const root = data
    if (Array.isArray(root.items)) rows.push(...root.items)
    if (Array.isArray(root.inks)) rows.push(...root.inks)
    if (Array.isArray(root.solutions)) {
      for (const row of root.solutions) rows.push(isObject(row) ? { ...row, role: 'diluyente' } : row)
    }
    if (Array.isArray(root.wishlist)) {
      for (const row of root.wishlist) rows.push(isObject(row) ? { ...row, origin: 'wishlist' } : row)
    }
    if (!rows.length) errors.push('No se encontraron tintas en el JSON. Usa items, inks o el schema de la versión 1.')
  } else {
    errors.push('El JSON no tiene tintas: debe ser una lista o un objeto con items o inks.')
  }
  return collect(rows.map((row, i) => fromRow(row, 'imported', i + 1)), errors)
}

/**
 * Junta filas y errores. Deduplica por SKU, identificador de catálogo o marca y nombre, en ese orden.
 * La puntuación de dos SKU distintos puede generar el mismo id, aunque sean dos presentaciones.
 */
function collect(results: (InventoryItem | string)[], errors: string[]): ImportResult {
  const byIdentity = new Map<string, InventoryItem>()
  for (const result of results) {
    if (typeof result === 'string') {
      errors.push(result)
      continue
    }
    const item = { ...result, origin: result.origin === 'owned' ? 'imported' as const : result.origin }
    const { sku, catalog, name, size } = inkIdentity(item)
    const key = sku ? 'sku:' + sku : (catalog ? 'cat:' + catalog : 'name:' + name) + (size ? '|' + size : '')
    if (byIdentity.has(key)) errors.push(`«${item.brand} ${item.name}» aparece dos veces: se importa una.`)
    byIdentity.set(key, item)
  }
  const items = [...byIdentity.values()]
  const reserved = new Set(items.map(({ id }) => id))
  const used = new Set<string>()
  const suffixes = new Map<string, number>()
  return {
    items: items.map((item) => {
      const id = used.has(item.id) ? unusedId(item.id, reserved, suffixes) : item.id
      used.add(id)
      return id === item.id ? item : { ...item, id }
    }),
    errors,
  }
}

export function parseCatalogCsv(text: string): ImportResult {
  const errors: string[] = []
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim())
  if (!lines.length) return { items: [], errors: ['El CSV está vacío.'] }
  const headers = splitCsvLine(lines[0])
  const results = lines.slice(1).map((line, i) => {
    const cells = splitCsvLine(line)
    const row: Record<string, unknown> = {}
    headers.forEach((header, j) => { row[header] = cells[j] ?? '' })
    return fromRow(row, 'imported', i + 1)
  })
  return collect(results, errors)
}

export function parseCatalogFile(name: string, text: string): ImportResult {
  if (/\.csv$/i.test(name) || text.includes(',') && /brand|nombre|marca/i.test(text.split(/\r?\n/, 1)[0] ?? '')) {
    if (name.toLowerCase().endsWith('.json')) return parseCatalogJson(text)
    return name.toLowerCase().endsWith('.csv') ? parseCatalogCsv(text) : (text.trim().startsWith('{') || text.trim().startsWith('[') ? parseCatalogJson(text) : parseCatalogCsv(text))
  }
  return parseCatalogJson(text)
}

function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let current = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { current += '"'; i++ }
      else quoted = !quoted
    } else if (ch === ',' && !quoted) { out.push(current); current = '' }
    else current += ch
  }
  out.push(current)
  return out
}

/** Tamaño normalizado («30 ml», «30ml», «30 ML» → «30ml»). */
const sizeKey = (value: unknown) => typeof value === 'string' || typeof value === 'number'
  ? String(value).toLowerCase().replace(/\s+/g, '').replace(',', '.') || undefined
  : undefined

/**
 * Identidad para fusionar: SKU, producto del catálogo y presentación. Una ficha sin `catalogId` que la app
 * reconoce (Heavy Flow por SKU o por marca y nombre) cuenta como ese producto: así una ficha de otro producto
 * con el mismo nombre local (p. ej. Lining Black llamada «Heavy Flow») no se fusiona con ella.
 */
function inkIdentity(item: InventoryItem) {
  const catalog = knownCatalogId(item.catalogId) ?? (item.catalogId || undefined) ?? (isHeavyFlow(item) ? HEAVY_FLOW_CATALOG_ID : undefined)
  return { sku: skuKey(item.sku), catalog, name: JSON.stringify([fieldKey(item.brand), fieldKey(item.name)]), size: sizeKey(item.size) }
}

type InkIdentity = ReturnType<typeof inkIdentity>

/** Dos filas que comparten id generado pueden tener SKU o productos distintos. */
function sameInk(a: InkIdentity, b: InkIdentity): boolean {
  if (a.sku && b.sku && a.sku !== b.sku) return false
  if (!(a.sku && b.sku) && !sameSize(a, b)) return false
  if (a.catalog && b.catalog) return a.catalog === b.catalog
  return !!(a.sku && b.sku) || a.name === b.name
}

/** Sin SKU, dos presentaciones con tamaños distintos (15 ml y 30 ml) son fichas distintas. */
const sameSize = (a: Pick<InkIdentity, 'size'>, b: Pick<InkIdentity, 'size'>) => !a.size || !b.size || a.size === b.size

/**
 * Color propio frente al que trae el archivo: un hex indicado por ti (`propia`) no se sustituye por una
 * estimación ni por el valor de reserva de la migración (Heavy Flow con `colorPending` → rojo estimado), y una
 * ficha sin color conserva el que ya tenía.
 */
function keepOwnColor<T extends InventoryItem>(previous: InventoryItem, item: T): T {
  if (!previous.approxHex) return item
  if (previous.hexSource === 'propia' && item.hexSource !== 'propia') return { ...item, approxHex: previous.approxHex, hexSource: 'propia' }
  if (!item.approxHex) return { ...item, approxHex: previous.approxHex, hexSource: previous.hexSource }
  return item
}

const skuCatalogKey = (sku: string, catalog: string) => 'pair:' + JSON.stringify([sku, catalog])

/** Claves de búsqueda con y sin los datos que pueden faltar en una ficha antigua. */
function indexKeys({ sku, catalog, name }: InkIdentity): string[] {
  if (sku && catalog) return ['sku:' + sku, 'cat:' + catalog, skuCatalogKey(sku, catalog)]
  if (sku) return ['sku:' + sku, 'sku-alone:' + sku]
  if (catalog) return ['cat:' + catalog, 'cat-alone:' + catalog, 'name:' + name]
  return ['name:' + name, 'name-alone:' + name]
}

function lookupKeys({ sku, catalog, name }: InkIdentity): string[] {
  if (sku && catalog) return [skuCatalogKey(sku, catalog), 'sku-alone:' + sku, 'cat-alone:' + catalog]
  if (sku) return ['sku:' + sku]
  if (catalog) return ['cat-alone:' + catalog, 'cat:' + catalog, 'name-alone:' + name]
  return ['name:' + name]
}

function unusedId(id: string, reserved: Set<string>, suffixes: Map<string, number>): string {
  let suffix = suffixes.get(id) ?? 2
  let next: string
  do { next = `${id}-${suffix++}` } while (reserved.has(next))
  suffixes.set(id, suffix)
  reserved.add(next)
  return next
}

export function mergeInventory(base: InventoryItem[], incoming: InventoryItem[]): InventoryItem[] {
  return mergeInventoryIds(base, incoming).items
}

/**
 * Fusiona por identidad y presentación. El mapa traduce la primera ficha visible de cada id de origen,
 * tal y como se resolvía en el proyecto exportado: primero los pedidos, luego los extras en su orden.
 */
export function mergeInventoryIds(base: InventoryItem[], incoming: InventoryItem[]): { items: InventoryItem[]; ids: Map<string, string> } {
  const byId = new Map<string, { item: InventoryItem; identity: InkIdentity; keys: string[] }>()
  const index = new Map<string, Set<string>>()
  function set(item: InventoryItem, identity: InkIdentity) {
    const keys = indexKeys(identity)
    const oldKeys = byId.get(item.id)?.keys ?? []
    for (const key of oldKeys) {
      if (keys.includes(key)) continue
      const candidates = index.get(key)!
      candidates.delete(item.id)
      if (!candidates.size) index.delete(key)
    }
    for (const key of keys) {
      let candidates = index.get(key)
      if (!candidates) index.set(key, candidates = new Set())
      candidates.add(item.id)
    }
    byId.set(item.id, { item, identity, keys })
  }
  const ordered = new Map(OWNED_ITEMS.map((item) => [item.id, inkIdentity(item)]))
  const reserved = new Set([...ordered.keys(), ...base.map(({ id }) => id), ...incoming.map(({ id }) => id)])
  const suffixes = new Map<string, number>()
  for (const item of base) {
    const identity = inkIdentity(item)
    const orderItem = ordered.get(item.id)
    const id = orderItem && !sameInk(orderItem, identity) ? unusedId(item.id, reserved, suffixes) : item.id
    set(id === item.id ? item : { ...item, id, fromCatalog: addedFromCatalog(item) }, identity)
  }

  const ids = new Map<string, string>()
  const destinations = new Map<string, string>()
  for (const raw of incoming) {
    if (raw.origin === 'wishlist') continue
    const visible = !ordered.has(raw.id) && !destinations.has(raw.id)
    const identity = inkIdentity(raw)
    const local = byId.get(raw.id)
    const orderItem = ordered.get(raw.id)
    let previous = local && sameInk(local.identity, identity) ? local.item : undefined
    if (!previous && orderItem && sameInk(orderItem, identity)) continue
    if (!previous) {
      for (const key of lookupKeys(identity)) {
        const candidates = [...index.get(key) ?? []].filter((id) => identity.sku || sameSize(byId.get(id)!.identity, identity))
        if (!candidates.length) continue
        // Sin SKU y con varias presentaciones compatibles no se adivina: la ficha queda independiente.
        if (identity.sku || candidates.length === 1) previous = byId.get(candidates[0])!.item
        break
      }
    }
    const id = previous?.id ?? (local || orderItem ? unusedId(raw.id, reserved, suffixes) : raw.id)
    if (visible) {
      destinations.set(raw.id, id)
      if (id !== raw.id) ids.set(raw.id, id)
    } else if (destinations.get(raw.id) === id) {
      continue // Una segunda ficha oculta del mismo bote no pisa la que se veía en la copia.
    }
    if (previous?.origin === 'owned') {
      set(keepOwnColor(previous, {
        ...previous, notes: raw.notes ?? previous.notes, approxHex: raw.approxHex ?? previous.approxHex,
        hexSource: raw.approxHex ? raw.hexSource : previous.hexSource,
      }), byId.get(id)!.identity)
    } else if (previous && ((!raw.sku && previous.sku) || (!raw.catalogId && previous.catalogId))) {
      const item = { ...raw, id, sku: raw.sku || previous.sku, catalogId: raw.catalogId || previous.catalogId, fromCatalog: addedFromCatalog(raw) }
      set(keepOwnColor(previous, item), {
        ...identity, sku: identity.sku ?? skuKey(previous.sku), catalog: identity.catalog ?? previous.catalogId, size: identity.size ?? sizeKey(previous.size),
      })
    } else {
      const item = id === raw.id ? raw : { ...raw, id, fromCatalog: addedFromCatalog(raw) }
      set(previous ? keepOwnColor(previous, item) : item, identity)
    }
  }
  return { items: Array.from(byId.values(), ({ item }) => item), ids }
}

/**
 * Traduce los ids de tinta de un proyecto importado (caps, asignaciones de zona y registro de capas) a los
 * ids locales con los que se fusionaron sus tintas: así la elección se conserva tras guardar.
 */
export function remapProjectInks<T extends Pick<Project, 'caps' | 'progress' | 'log'>>(project: T, ids: ReadonlyMap<string, string>): T {
  if (!ids.size) return project
  const to = (id: string) => ids.get(id) ?? id
  const caps = project.caps.map((cap) => 'inkId' in cap && ids.has(cap.inkId) ? { ...cap, inkId: to(cap.inkId) } : cap)
  const progress = Object.fromEntries(Object.entries(project.progress).map(([id, zone]) => {
    const itemId = zone.assignment?.itemId
    return [id, itemId && ids.has(itemId) ? { ...zone, assignment: { ...zone.assignment!, itemId: to(itemId) } } : zone]
  }))
  const log = project.log.map((entry) => entry.action && entry.ink?.components.some(({ id }) => ids.has(id))
    ? { ...entry, ink: { ...entry.ink, components: entry.ink.components.map((part) => ({ ...part, id: to(part.id) })) } }
    : entry)
  return { ...project, caps, progress, log }
}
