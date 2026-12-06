// Fechas de compra fuera del repositorio público (encargo de la auditoría 2026-12-05, cambio extra 1).
// Falla si algún JSON del repo vuelve a traer un campo de fecha de compra o si el inventario propio
// vuelve a llevar fechas. La fecha del registro de sesión (hora de uso) no es de compra y no se toca.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DROPPED_DATE_FIELDS, OWNED_ITEMS, withoutDates } from '../src/core/inventory'
import { CATALOG, inkFromItem } from '../src/core/catalog'

const root = new URL('..', import.meta.url).pathname
const SKIP = new Set(['node_modules', 'dist', 'test-results', 'playwright-report', '.git'])
const PURCHASE_KEYS = new Set<string>([...DROPPED_DATE_FIELDS, 'purchased_at', 'orderDate', 'bought'])

function jsonFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return jsonFiles(path)
    return /\.(json|webmanifest)$/.test(name) && name !== 'package-lock.json' ? [path] : []
  })
}

function dateKeys(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => dateKeys(item, `${path}[${i}]`))
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) =>
    [...PURCHASE_KEYS.has(key) ? [`${path}.${key}`] : [], ...dateKeys(child, `${path}.${key}`)])
}

describe('Sin fechas de compra', () => {
  it('ningún JSON del repositorio lleva campos de fecha de compra', () => {
    const files = jsonFiles(root)
    expect(files.length).toBeGreaterThan(3)
    const found = files.flatMap((file) => dateKeys(JSON.parse(readFileSync(file, 'utf8'))).map((key) => `${relative(root, file)} ${key}`))
    expect(found).toEqual([])
  })

  it('el inventario propio no lleva fechas (ni en el texto de la fuente) y la app no inventa ninguna', () => {
    const owned = readFileSync(join(root, 'src/core/tintas-killer-ink.json'), 'utf8')
    expect(owned).not.toMatch(/\b20\d\d-\d\d-\d\d\b/)
    expect(owned).not.toMatch(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) 20\d\d\b/i)
    for (const item of OWNED_ITEMS) expect(Object.keys(item).filter((key) => PURCHASE_KEYS.has(key))).toEqual([])
    for (const ink of [...CATALOG, ...OWNED_ITEMS.map(inkFromItem)]) expect(ink).not.toHaveProperty('fecha')
  })

  it('withoutDates quita las fechas de los guardados antiguos y deja el resto igual', () => {
    const legacy = { id: 'x', name: 'Black', purchased: '2024-01-01', date: '2024-01-01', fecha: '2024-01-01' }
    expect(withoutDates(legacy)).toEqual({ id: 'x', name: 'Black' })
    const clean = { id: 'y' }
    expect(withoutDates(clean)).toBe(clean)
  })
})
