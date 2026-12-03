import { deltaE2000, hexToRgb, rgbToLab } from './color-space'
import {
  APPROX_DISCLAIMER, OWNED_ITEMS, WISHLIST, availableMixes, mixLabel, type InventoryItem,
} from './inventory'
import type { PaletteEntry } from './model'

export interface Recommendation {
  id: string
  label: string
  detail: string
  kind: 'bote' | 'mezcla' | 'reserva'
  group: 'owned' | 'wishlist'
  searchUrl?: string
  approxHex?: string
}

const COLOR_FIT_LIMIT = 12
const DISTANT_COLOR_LIMIT = 20

export function ownedColors(items: readonly InventoryItem[] = OWNED_ITEMS): InventoryItem[] {
  return items.filter((item) => item.origin !== 'wishlist' && item.role === 'color' && item.approxHex)
}

export function recommendOwned(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): Recommendation[] {
  if (entry.kind === 'gris') return recommendGray(entry.value, items)
  return recommendOwnedColor(entry.hex, items)
}

export function recommendGray(value: number, items: readonly InventoryItem[] = OWNED_ITEMS): Recommendation[] {
  const bottle = (name: RegExp, detail: string): Recommendation | undefined => {
    const item = items.find((ink) => ink.origin !== 'wishlist' && ink.role !== 'diluyente' && name.test(ink.name))
    if (!item) return
    return { id: item.id, label: item.name, detail: `${item.size ?? ''} · ${item.sku ?? ''}`.trim(), kind: 'bote', group: 'owned' }
  }
  const mixes = availableMixes(items)
  const mix = (id: string): Recommendation | undefined => {
    const preset = mixes.find((item) => item.id === id)
    if (!preset) return
    return { id: preset.id, label: mixLabel(preset, items), detail: 'Lavado preparado con tus tintas', kind: 'mezcla', group: 'owned' }
  }
  const union = bottle(/union black/i, 'Negro más reciente')
  const eclipse = bottle(/eclipse black/i, 'Negro · 260 ml')
  const flow = bottle(/heavy flow/i, 'Quantum Gold Label')
  const mixW = bottle(/mixing white/i, 'Blanco para mezclar')
  const bitchin = bottle(/bitchin white/i, 'Blanco Quantum')
  const claro = mix('mix-claro')
  const medio = mix('mix-medio')
  const oscuro = mix('mix-oscuro')
  const picks: Recommendation[] = []
  if (value <= 2) picks.push(...[mixW, bitchin, claro].filter((x): x is Recommendation => !!x))
  else if (value <= 5) picks.push(...[claro, medio, mixW, flow].filter((x): x is Recommendation => !!x))
  else if (value <= 7.5) picks.push(...[medio, oscuro, flow, union].filter((x): x is Recommendation => !!x))
  else picks.push(...[union, eclipse, flow, oscuro].filter((x): x is Recommendation => !!x))
  const seen = new Set<string>()
  return picks.filter((item) => seen.has(item.id) ? false : (seen.add(item.id), true))
}

export function colorScore(targetHex: string, item: InventoryItem): number {
  if (!item.approxHex) return Infinity
  const a = rgbToLab(...hexToRgb(targetHex))
  const b = rgbToLab(...hexToRgb(item.approxHex))
  return deltaE2000(a, b)
}

export function recommendOwnedColor(targetHex: string, items: readonly InventoryItem[] = OWNED_ITEMS): Recommendation[] {
  const ranked = ownedColors(items)
    .map((item) => ({ item, score: colorScore(targetHex, item) }))
    .sort((a, b) => a.score - b.score)
  return ranked.slice(0, 3).map(({ item, score }) => ({
    id: item.id,
    label: item.name,
    detail: [item.size, item.sku, score > DISTANT_COLOR_LIMIT ? 'Color distante' : undefined]
      .filter(Boolean).join(' · ') || APPROX_DISCLAIMER,
    kind: 'bote' as const,
    group: 'owned' as const,
    approxHex: item.approxHex,
  }))
}

export function bestOwnedColorFit(targetHex: string, items: readonly InventoryItem[] = OWNED_ITEMS): number {
  const scores = ownedColors(items).map((item) => colorScore(targetHex, item))
  return scores.length ? Math.min(...scores) : Infinity
}

export function ownedFits(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): boolean {
  if (entry.kind === 'gris') return true
  return bestOwnedColorFit(entry.hex, items) <= COLOR_FIT_LIMIT
}

export function recommendWishlist(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): Recommendation[] {
  if (entry.kind === 'gris' || ownedFits(entry, items)) return []
  return WISHLIST
    .filter((item) => item.role === 'color' && item.approxHex)
    .map((item) => ({ item, score: colorScore(entry.hex, item) }))
    .filter(({ score }) => score <= DISTANT_COLOR_LIMIT)
    .sort((a, b) => a.score - b.score)
    .slice(0, 2)
    .map(({ item }) => wishRec(item, item.notes || 'No tienes un bote cercano en tu inventario.'))
}

function wishRec(item: InventoryItem, detail: string): Recommendation {
  return {
    id: item.id,
    label: item.name,
    detail,
    kind: 'bote',
    group: 'wishlist',
    searchUrl: item.searchUrl,
    approxHex: item.approxHex,
  }
}
