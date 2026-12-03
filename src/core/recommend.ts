import { deltaE2000, hexToRgb, labToHex, rgbToLab } from './color-space'
import {
  APPROX_DISCLAIMER, OWNED_ITEMS, WISHLIST, availableMixes, mixLabel, type InventoryItem,
} from './inventory'
import type { Lab, LayerInk, PaletteEntry } from './model'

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

function rankInks(target: Lab, items: readonly InventoryItem[]) {
  return items.flatMap((item) => {
    if (item.origin === 'wishlist' || item.role === 'diluyente') return []
    const hex = item.approxHex ?? (item.role === 'negro' ? '#000000' : item.role === 'blanco' ? '#FFFFFF' : undefined)
    if (!hex) return []
    const lab = rgbToLab(...hexToRgb(hex))
    return [{ item, hex, lab, score: deltaE2000(target, lab) }]
  })
    .sort((a, b) => a.score - b.score)
}

export function recommendOwnedColor(targetHex: string, items: readonly InventoryItem[] = OWNED_ITEMS): Recommendation[] {
  const ranked = rankInks(rgbToLab(...hexToRgb(targetHex)), ownedColors(items))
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

export interface LayerInkMatch extends LayerInk {
  hex: string
  score: number
  approximate?: true
}

const MIX_RATIOS = [[1, 1], [2, 1], [1, 2], [3, 1], [1, 3]]

export function recommendLayerInks(entry: PaletteEntry, items: readonly InventoryItem[]) {
  const target = entry.kind === 'color' ? entry.lab : { l: 100 - entry.value * 10, a: 0, b: 0 }
  const ranked = rankInks(target, items)
  const bottles: LayerInkMatch[] = ranked.slice(0, 3).map(({ item, hex, score }) => ({
    label: item.name, hex, score, components: [{ id: item.id, parts: 1 }],
  }))
  let mix: LayerInkMatch | undefined
  if (bottles[0] && bottles[0].score > COLOR_FIT_LIMIT) {
    let bestScore = Infinity
    // Keep an interactive search even with a large imported inventory. Include
    // the closest black and white alongside the nearest bottles, if available.
    const candidates = new Set(ranked.slice(0, 24))
    for (const role of ['negro', 'blanco']) {
      const neutral = ranked.find(({ item }) => item.role === role)
      if (neutral) candidates.add(neutral)
    }
    const pairs = [...candidates]
    for (let i = 0; i < pairs.length; i++) {
      const first = pairs[i]
      for (let j = i + 1; j < pairs.length; j++) {
        const second = pairs[j]
        if (first.item.id === second.item.id || first.hex === second.hex) continue
        for (const [a, b] of MIX_RATIOS) {
          const ratio = a / (a + b)
          const lab = {
            l: first.lab.l * ratio + second.lab.l * (1 - ratio),
            a: first.lab.a * ratio + second.lab.a * (1 - ratio),
            b: first.lab.b * ratio + second.lab.b * (1 - ratio),
          }
          const score = deltaE2000(target, lab)
          if (score >= bestScore) continue
          bestScore = score
          mix = {
            label: `${first.item.name} + ${second.item.name} (${a}:${b}, aproximado)`,
            hex: labToHex(lab), score, approximate: true,
            components: [{ id: first.item.id, parts: a }, { id: second.item.id, parts: b }],
          }
        }
      }
    }
  }
  return { bottles, mix }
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
