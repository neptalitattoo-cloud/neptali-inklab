import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { hexToRgb, rgbToLab } from '../src/core/color-space'
import { mergeInventory, parseCatalogCsv, parseCatalogJson } from '../src/core/import-catalog'
import {
  APPROX_DISCLAIMER,
  CATALOG_VERSION,
  OWNED_BOTTLES,
  OWNED_ITEMS,
  WISHLIST,
  appendLog,
  findInventoryItems,
  formatWhen,
  inventoryItems,
  itemLabel,
  type InventoryItem,
} from '../src/core/inventory'
import type { PaletteEntry } from '../src/core/model'
import { DISTANT_COLOR_LIMIT, ownedFits, ownedSuggestions, recommendOwned, recommendWishlist } from '../src/core/recommend'

const ownedSource = JSON.parse(readFileSync(new URL('../src/core/tintas-killer-ink.json', import.meta.url), 'utf8')) as {
  source: string
  inks: unknown[]
  solutions: unknown[]
}

function color(hex: string): PaletteEntry {
  return { kind: 'color', hex, lab: rgbToLab(...hexToRgb(hex)) }
}

describe('Inventario Killer Ink', () => {
  it('incluye solo los botes y diluyentes propios, sin precios ni números de pedido', () => {
    expect(OWNED_BOTTLES).toHaveLength(16)
    expect(OWNED_ITEMS.filter((item) => item.role === 'diluyente')).toHaveLength(3)
    expect(OWNED_ITEMS.every((item) => item.origin === 'owned')).toBe(true)
    expect(JSON.stringify(ownedSource)).not.toMatch(/€|\bEUR\b|"price"|orderNumber|Bestellnr/i)
    expect(ownedSource.inks.every((row) => !('price' in (row as object) || 'total' in (row as object) || 'order' in (row as object)))).toBe(true)
    expect(ownedSource.source).toMatch(/no se incluyen fechas de compra, números de pedido ni precios/i)
    expect(CATALOG_VERSION).toBe(1)
    expect(OWNED_BOTTLES.some((item) => /Union Black/i.test(item.name))).toBe(true)
    expect(OWNED_BOTTLES.every((item) => !/Eternal|Intenze/i.test(item.brand))).toBe(true)
    expect(WISHLIST.every((item) => item.origin === 'wishlist' && item.searchUrl?.includes('killerinktattoo.de'))).toBe(true)
  })

  it('recomienda negros, blancos y mezclas etiquetadas para los grises', () => {
    const dark = recommendOwned({ kind: 'gris', value: 10, hex: '#111111' })
    expect(dark[0]?.label).toMatch(/Union Black/i)
    expect(dark.some((item) => item.kind === 'mezcla' && /Lavado oscuro/i.test(item.label))).toBe(true)
    const light = recommendOwned({ kind: 'gris', value: 1, hex: '#E8E8E8' })
    expect(light.some((item) => /Mixing White|Bitchin White|Lavado claro/i.test(item.label))).toBe(true)
    expect(recommendWishlist({ kind: 'gris', value: 5, hex: '#777777' })).toEqual([])
  })

  it('encuentra mis tintas por SKU o nombre sin incorporar recomendaciones de compra', () => {
    const red = OWNED_BOTTLES.find(({ sku }) => sku === 'RADEVO30-BARRED')!
    const items = inventoryItems([red, ...WISHLIST])
    expect(items).toEqual(OWNED_ITEMS)
    for (const search of [' RADEVO30-barred ', 'barred', 'Barcelona red']) {
      expect(findInventoryItems(items, search)).toEqual([red])
    }
    expect(findInventoryItems(items, WISHLIST[0].name)).toEqual([])
  })

  it('limita las recomendaciones de zona a tintas disponibles y excluye la lista de compra', () => {
    const red = OWNED_BOTTLES.find(({ sku }) => sku === 'RADEVO30-BARRED')!
    const target = color('#D84C41')
    expect(recommendOwned(target, [red, ...WISHLIST]).map(({ id }) => id)).toEqual([red.id])
    expect(recommendOwned(target, WISHLIST)).toEqual([])
    const shadow: PaletteEntry = { kind: 'gris', value: 10, hex: '#111111' }
    const union = OWNED_BOTTLES.find(({ name }) => /Union Black/.test(name))!
    expect(recommendOwned(shadow, [union]).map(({ id }) => id)).toEqual([union.id])
    expect(recommendOwned(shadow, [])).toEqual([])
  })

  it('aproxima colores por el nombre y no los trata como muestras de laboratorio', () => {
    expect(APPROX_DISCLAIMER).toMatch(/no es una muestra medida/i)
    const red = recommendOwned(color('#D84C41'))
    expect(red[0]?.label).toMatch(/Barcelona Red/i)
    expect(red[0]?.detail).toMatch(/RADEVO30-BARRED/)
    expect(APPROX_DISCLAIMER).toMatch(/aproximado/i)
    expect(ownedFits(color('#D84C41'))).toBe(true)
  })

  it('separa las tintas por comprar cuando un color del osito no encaja ni con una mezcla propia', () => {
    // Motor único (A2/M3): la mezcla por gotas cuenta como ajuste propio, igual que en la carta.
    const samples: Array<[string, string, RegExp]> = [
      ['#D84C41', 'rojo del control / pata cálida', /Barcelona Red/i],
      ['#C0A716', 'oreja amarilla del osito', /Faro Yellow|Gold Member/i],
      ['#F09B0C', 'naranja amarillento de la pata del osito', /Gold Member|Faro Yellow/i],
    ]
    for (const [hex, _why, expected] of samples) {
      const entry = color(hex)
      expect(ownedFits(entry), hex).toBe(true)
      expect(recommendOwned(entry).some((item) => expected.test(item.label)), hex).toBe(true)
      expect(recommendWishlist(entry)).toEqual([])
    }
    // Naranja medio y tono piel: ningún bote solo, pero sí una mezcla por gotas (la de la carta).
    for (const hex of ['#E07A3D', '#D4A574']) {
      const { items, mix } = ownedSuggestions(color(hex))
      expect(ownedFits(color(hex)), hex).toBe(true)
      expect(items[0].score!, hex).toBeGreaterThan(DISTANT_COLOR_LIMIT / 2)
      expect(mix?.score, hex).toBeLessThan(4)
      expect(recommendWishlist(color(hex))).toEqual([])
    }
    // Sin botes verdes, el verde saturado del osito no encaja: se propone comprar, separado de los propios.
    const noGreens = OWNED_ITEMS.filter((item) => !/green/i.test(item.name))
    const green = color('#158A1F')
    expect(ownedFits(green, noGreens)).toBe(false)
    const wishes = recommendWishlist(green, noGreens)
    expect(wishes.length).toBeGreaterThan(0)
    expect(wishes.every((item) => item.group === 'wishlist' && WISHLIST.some(({ id }) => id === item.id))).toBe(true)
    expect(wishes.some((item) => /Verde saturado/i.test(item.label))).toBe(true)
    expect(wishes.every((item) => item.searchUrl?.includes('killerinktattoo.de'))).toBe(true)
    expect(recommendOwned(green, noGreens).every((item) => item.group === 'owned')).toBe(true)
  })

  it('evita sugerir compras lejanas cuando tampoco hay un bote propio cercano', () => {
    const blue = color('#033385')
    expect(recommendOwned(blue).map(({ label }) => label)).toContain('Blue Shaboo')
    expect(recommendWishlist(blue)).toEqual([])
    const onlyRed = OWNED_ITEMS.filter((item) => /Barcelona Red/.test(item.name))
    expect(ownedFits(blue, onlyRed)).toBe(false)
    expect(recommendWishlist(blue, onlyRed)).toEqual([])
  })

  it('importa JSON y CSV, marca el origen y no pisa un bote propio', () => {
    const json = parseCatalogJson(JSON.stringify({
      version: 1,
      items: [{ brand: 'Eternal', name: 'Lipstick Red', size: '30ml', sku: 'ET-LIP', role: 'color', approxHex: '#B01234' }],
    }))
    expect(json.errors).toEqual([])
    expect(json.items[0]).toMatchObject({ origin: 'imported', name: 'Lipstick Red', approxHex: '#B01234' })
    const csv = parseCatalogCsv('brand,name,size,sku,role,approxHex,notes,origin\nWorld Famous,Salem,30ml,SALEM-30,color,#4A5D3A,manual,\n')
    expect(csv.items[0].origin).toBe('imported')
    expect(csv.items[0].name).toBe('Salem')
    const owned = OWNED_BOTTLES.find((item) => /Union Black/i.test(item.name))!
    const merged = mergeInventory([owned], [{ ...owned, origin: 'imported', notes: 'actualizado' }])
    expect(merged).toHaveLength(1)
    expect(merged[0].origin).toBe('owned')
    expect(merged[0].notes).toBe('actualizado')
  })

  it('añade una entrada al registro y formatea la hora en la zona de Viena', () => {
    const at = '2026-12-02T23:15:00.000Z' // 00:15 del 3 dic en Europe/Vienna (UTC+1)
    const log = appendLog([], 'F-0001', 'Dynamic Union Black Ink · 30ml', 'bote', 'owned', at)
    expect(log).toHaveLength(1)
    expect(appendLog(log, 'F-0001', 'Dynamic Union Black Ink · 30ml', 'bote', 'owned', '2026-12-02T23:16:00.000Z')).toBe(log)
    const text = formatWhen(at)
    expect(text).toMatch(/3\/12\/26|3\/12\/2026|03\/12\/2026/)
    expect(text).toMatch(/0:15/)
  })
})
