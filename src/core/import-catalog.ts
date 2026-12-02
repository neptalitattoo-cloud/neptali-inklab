import { idFromSku, roleFromName, type InventoryItem, type InventoryOrigin, type InventoryRole } from './inventory'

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

function fromRow(row: Record<string, unknown>, fallbackOrigin: InventoryOrigin): InventoryItem | string {
  const brand = String(row.brand ?? row.fabricante ?? '').trim()
  const name = String(row.name ?? row.nombre ?? '').trim()
  if (!brand || !name) return 'Falta marca o nombre en una fila.'
  const sku = String(row.sku ?? row.referencia ?? '').trim() || undefined
  const hex = String(row.approxHex ?? row.hex ?? '').trim()
  const item: InventoryItem = {
    id: idFromSku(sku || name, name),
    brand,
    name,
    size: String(row.size ?? row.tamano ?? row.tamaño ?? '').trim() || undefined,
    sku,
    role: asRole(row.role ?? row.tipo, name),
    origin: asOrigin(row.origin ?? row.origen, fallbackOrigin),
    notes: String(row.notes ?? row.notas ?? '').trim() || undefined,
    approxHex: /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : undefined,
  }
  return item
}

export function parseCatalogJson(text: string): ImportResult {
  const errors: string[] = []
  let data: unknown
  try { data = JSON.parse(text) } catch { return { items: [], errors: ['El JSON no es válido.'] } }
  const rows: Record<string, unknown>[] = []
  if (Array.isArray(data)) rows.push(...data)
  else if (data && typeof data === 'object') {
    const root = data as Record<string, unknown>
    if (Array.isArray(root.items)) rows.push(...root.items as Record<string, unknown>[])
    if (Array.isArray(root.inks)) rows.push(...root.inks as Record<string, unknown>[])
    if (Array.isArray(root.solutions)) {
      for (const row of root.solutions as Record<string, unknown>[]) rows.push({ ...row, role: 'diluyente' })
    }
    if (Array.isArray(root.wishlist)) {
      for (const row of root.wishlist as Record<string, unknown>[]) rows.push({ ...row, origin: 'wishlist' })
    }
    if (!rows.length) errors.push('No se encontraron tintas en el JSON. Usa items, inks o el schema de la versión 1.')
  }
  const items: InventoryItem[] = []
  for (const row of rows) {
    const result = fromRow(row, 'imported')
    if (typeof result === 'string') errors.push(result)
    else items.push({ ...result, origin: result.origin === 'owned' ? 'imported' : result.origin })
  }
  return { items, errors }
}

export function parseCatalogCsv(text: string): ImportResult {
  const errors: string[] = []
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim())
  if (!lines.length) return { items: [], errors: ['El CSV está vacío.'] }
  const headers = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase())
  const items: InventoryItem[] = []
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line)
    const row: Record<string, unknown> = {}
    headers.forEach((header, i) => { row[header] = cells[i] ?? '' })
    const result = fromRow(row, 'imported')
    if (typeof result === 'string') errors.push(result)
    else items.push({ ...result, origin: result.origin === 'owned' ? 'imported' : result.origin })
  }
  return { items, errors }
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

export function mergeInventory(base: InventoryItem[], incoming: InventoryItem[]): InventoryItem[] {
  const byId = new Map(base.map((item) => [item.id, item]))
  for (const item of incoming) {
    if (item.origin === 'wishlist') continue
    const previous = byId.get(item.id)
    if (previous?.origin === 'owned') {
      byId.set(item.id, { ...previous, notes: item.notes ?? previous.notes, approxHex: item.approxHex ?? previous.approxHex })
    } else {
      byId.set(item.id, item)
    }
  }
  return [...byId.values()]
}
