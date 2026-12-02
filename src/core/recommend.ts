import { hexToRgb, rgbToLab } from './color-space'
import {
  APPROX_DISCLAIMER, MIX_PRESETS, OWNED_BOTTLES, WISHLIST, mixLabel, type InventoryItem,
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

/** CIE76 ΔE above which an owned approximate color is not a good fit. */
export const COLOR_FIT_LIMIT = 32

export function hexHue(hex: string): number | undefined {
  const [r, g, b] = hexToRgb(hex)
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  if (max - min < 12) return undefined
  const rr = r / 255, gg = g / 255, bb = b / 255
  const d = (max - min) / 255
  let hue = 0
  if (max === r) hue = ((gg - bb) / d) % 6
  else if (max === g) hue = (bb - rr) / d + 2
  else hue = (rr - gg) / d + 4
  hue *= 60
  if (hue < 0) hue += 360
  return hue
}

export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

function chroma(hex: string): number {
  const lab = rgbToLab(...hexToRgb(hex))
  return Math.hypot(lab.a, lab.b)
}

export function ownedColors(extra: InventoryItem[] = []): InventoryItem[] {
  return [...OWNED_BOTTLES, ...extra].filter((item) => item.origin !== 'wishlist' && item.role === 'color' && item.approxHex)
}

export function recommendOwned(entry: PaletteEntry, extra: InventoryItem[] = []): Recommendation[] {
  if (entry.kind === 'gris') return recommendGray(entry.value)
  return recommendOwnedColor(entry.hex, extra)
}

export function recommendGray(value: number): Recommendation[] {
  const bottle = (name: RegExp, detail: string): Recommendation | undefined => {
    const item = OWNED_BOTTLES.find((ink) => name.test(ink.name))
    if (!item) return
    return { id: item.id, label: item.name, detail: `${item.size ?? ''} · ${item.sku ?? ''}`.trim(), kind: 'bote', group: 'owned' }
  }
  const mix = (id: string, detail: string): Recommendation => {
    const preset = MIX_PRESETS.find((item) => item.id === id)!
    return { id: preset.id, label: mixLabel(preset), detail, kind: 'mezcla', group: 'owned' }
  }
  const union = bottle(/union black/i, 'Negro más reciente')
  const eclipse = bottle(/eclipse black/i, 'Negro · 260 ml')
  const flow = bottle(/heavy flow/i, 'Quantum Gold Label')
  const mixW = bottle(/mixing white/i, 'Blanco para mezclar')
  const bitchin = bottle(/bitchin white/i, 'Blanco Quantum')
  const claro = mix('mix-claro', 'Mezcla, no es un bote comprado')
  const medio = mix('mix-medio', 'Mezcla, no es un bote comprado')
  const oscuro = mix('mix-oscuro', 'Mezcla, no es un bote comprado')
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
  const lab = Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b)
  const targetHue = hexHue(targetHex)
  const itemHue = hexHue(item.approxHex)
  if (targetHue === undefined || itemHue === undefined) return lab
  // Hue matters more than lightness for choosing a bottle of color ink.
  return lab + 0.5 * hueDistance(targetHue, itemHue)
}

export function recommendOwnedColor(targetHex: string, extra: InventoryItem[] = []): Recommendation[] {
  const ranked = ownedColors(extra)
    .map((item) => ({ item, score: colorScore(targetHex, item) }))
    .sort((a, b) => a.score - b.score)
  return ranked.slice(0, 3).map(({ item, score }) => ({
    id: item.id,
    label: item.name,
    detail: [item.size, item.sku].filter(Boolean).join(' · ') || APPROX_DISCLAIMER,
    kind: 'bote' as const,
    group: 'owned' as const,
    approxHex: item.approxHex,
    score,
  })).map(({ score: _score, ...rest }) => rest)
}

export function bestOwnedColorFit(targetHex: string, extra: InventoryItem[] = []): number {
  const scores = ownedColors(extra).map((item) => colorScore(targetHex, item))
  return scores.length ? Math.min(...scores) : Infinity
}

export function ownedFits(entry: PaletteEntry, extra: InventoryItem[] = []): boolean {
  if (entry.kind === 'gris') return true
  if (isSaturatedGreen(entry.hex) && !ownedColors(extra).some((item) => item.approxHex && isSaturatedGreen(item.approxHex))) {
    return false
  }
  return bestOwnedColorFit(entry.hex, extra) <= COLOR_FIT_LIMIT
}

export function isSaturatedGreen(hex: string): boolean {
  const hue = hexHue(hex)
  if (hue === undefined) return false
  return hueDistance(hue, 130) <= 35 && chroma(hex) >= 35 && rgbToLab(...hexToRgb(hex)).l <= 62
}

export function recommendWishlist(entry: PaletteEntry, extra: InventoryItem[] = []): Recommendation[] {
  if (ownedFits(entry, extra)) return []
  if (entry.kind === 'gris') {
    const item = WISHLIST.find((row) => row.id === 'wish-gray-wash')
    return item ? [wishRec(item, item.notes || 'Gray wash preparado, aparte de tus mezclas.')] : []
  }
  return WISHLIST
    .filter((item) => item.role === 'color' && item.approxHex)
    .map((item) => ({ item, score: colorScore(entry.hex, item) }))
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
