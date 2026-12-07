import type { Project } from './model'
import { idFromSku, OWNED_ITEMS, resolveKnownInk, roleFromName, skuKey, type InventoryItem, type InventoryOrigin, type InventoryRole } from './inventory'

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
 * SKU, el id usa marca y nombre: dos «Black» de marcas distintas no se fusionan. Las fechas de compra que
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
  const catalogId = field(row.catalogid)
  // Heavy Flow es roja aunque el archivo diga role=negro (importador anterior) o no traiga color.
  return resolveKnownInk({
    id: idFromSku(sku || `${brand} ${name}`, name),
    brand,
    name,
    size: field(row.size, row.tamano, row.tamaño) || undefined,
    sku,
    ...catalogId && { catalogId },
    role: asRole(row.role ?? row.tipo, name),
    origin: asOrigin(row.origin ?? row.origen, fallbackOrigin),
    notes: field(row.notes, row.notas) || undefined,
    approxHex: /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : undefined,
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
 * Junta filas y errores. Dos filas con el mismo id (mismo SKU, o misma marca y nombre sin SKU) cuentan una
 * vez y se avisa, para que «Importadas N tintas» diga la verdad.
 */
function collect(results: (InventoryItem | string)[], errors: string[]): ImportResult {
  const byId = new Map<string, InventoryItem>()
  for (const result of results) {
    if (typeof result === 'string') {
      errors.push(result)
      continue
    }
    const item = { ...result, origin: result.origin === 'owned' ? 'imported' as const : result.origin }
    if (byId.has(item.id)) errors.push(`«${item.brand} ${item.name}» aparece dos veces: se importa una.`)
    byId.set(item.id, item)
  }
  return { items: [...byId.values()], errors }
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

function sameInk(a: InventoryItem, b: InventoryItem): boolean {
  if (a.catalogId && b.catalogId) return a.catalogId === b.catalogId
  const skuA = skuKey(a.sku), skuB = skuKey(b.sku)
  if (skuA && skuB) return skuA === skuB
  if ((skuA || skuB) && a.id !== b.id) return false
  return fieldKey(a.brand) === fieldKey(b.brand) && fieldKey(a.name) === fieldKey(b.name)
}

export function mergeInventory(base: InventoryItem[], incoming: InventoryItem[]): InventoryItem[] {
  return mergeInventoryIds(base, incoming).items
}

/**
 * Fusiona por identidad de producto y devuelve los ids que cambian. Cada entrada del mapa va del id del
 * archivo al id definitivo, incluso si ese destino también era el id de otro producto en el archivo.
 */
export function mergeInventoryIds(base: InventoryItem[], incoming: InventoryItem[]): { items: InventoryItem[]; ids: Map<string, string> } {
  const byId = new Map(base.map((item) => [item.id, item]))
  const ordered = new Map(OWNED_ITEMS.map((item) => [item.id, item]))
  const reserved = new Set([...byId.keys(), ...ordered.keys(), ...incoming.map(({ id }) => id)])
  const ids = new Map<string, string>()
  for (const raw of incoming) {
    if (raw.origin === 'wishlist') continue
    const sameId = byId.get(raw.id) ?? ordered.get(raw.id)
    const previous = sameId && sameInk(sameId, raw) ? sameId : [...byId.values()].find((item) => sameInk(item, raw))
    if (previous && !byId.has(previous.id)) continue // Un bote del pedido ya está en el inventario.
    let id = previous?.id ?? raw.id
    if (!previous && sameId) {
      let suffix = 2
      do { id = `${raw.id}-${suffix++}` } while (reserved.has(id))
      reserved.add(id)
    }
    if (id !== raw.id) ids.set(raw.id, id)
    const item = id === raw.id ? raw : { ...raw, id }
    if (previous?.origin === 'owned') {
      byId.set(item.id, { ...previous, notes: item.notes ?? previous.notes, approxHex: item.approxHex ?? previous.approxHex })
    } else {
      byId.set(item.id, item)
    }
  }
  return { items: [...byId.values()], ids }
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
