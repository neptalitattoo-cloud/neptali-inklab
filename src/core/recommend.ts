import { deltaE2000, hexToRgb, labToHex, rgbToLab } from './color-space'
import {
  APPROX_DISCLAIMER, OWNED_ITEMS, REFERENCE_HEX, RESERVA_ID, RESERVA_LABEL, WISHLIST, availableMixes, mixLabel, type InventoryItem,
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
  const bottles = items.filter(({ origin, role }) => origin !== 'wishlist' && (role === 'negro' || role === 'blanco'))
  const bottle = (name: RegExp) => {
    const item = bottles.find((ink) => name.test(ink.name))
    return item && grayBottle(item)
  }
  const mixes = availableMixes(items)
  const mix = (id: string): Recommendation | undefined => {
    const preset = mixes.find((item) => item.id === id)
    if (!preset) return
    return { id: preset.id, label: mixLabel(preset, items), detail: 'Lavado preparado con tus tintas', kind: 'mezcla', group: 'owned' }
  }
  const union = bottle(/union black/i)
  const eclipse = bottle(/eclipse black/i)
  const flow = bottle(/heavy flow/i)
  const mixW = bottle(/mixing white/i)
  const bitchin = bottle(/bitchin white/i)
  const claro = mix('mix-claro')
  const medio = mix('mix-medio')
  const oscuro = mix('mix-oscuro')
  const picks = value <= 2 ? [mixW, bitchin, claro]
    : value <= 5 ? [claro, medio, mixW, flow]
    : value <= 7.5 ? [medio, oscuro, flow, union]
    : [union, eclipse, flow, oscuro]
  const fallback = bottles.filter(({ role }) => role === (value <= 5 ? 'blanco' : 'negro')).map(grayBottle)
  const ranked = new Map<string, Recommendation>()
  if (value === 0) ranked.set(RESERVA_ID, { id: RESERVA_ID, label: RESERVA_LABEL, detail: 'Dejar piel sin tinta', kind: 'reserva', group: 'owned' })
  for (const pick of [...picks, ...fallback]) if (pick) ranked.set(pick.id, pick)
  return [...ranked.values()].slice(0, 4)
}

function grayBottle(item: InventoryItem): Recommendation {
  const detail = [item.size, item.sku].filter(Boolean).join(' · ')
  return { id: item.id, label: item.name, detail, kind: 'bote', group: 'owned' }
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
    // Los mismos negros y blancos de referencia que la comparación con el catálogo (no #000 ni #FFF).
    const hex = item.approxHex ?? (item.role === 'negro' ? REFERENCE_HEX.negro : item.role === 'blanco' ? REFERENCE_HEX.blanco : undefined)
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
  hex?: string
  score?: number
  detail?: string
  approximate?: true
}

const MIX_RATIOS = [[1, 1], [2, 1], [1, 2], [3, 1], [1, 3]]
const MIN_MIX_IMPROVEMENT = 3
const NEUTRAL_CHROMA = 8
const MAX_HUE_DIFFERENCE = Math.PI / 3

export function layerInkExtras(items: readonly InventoryItem[]): (LayerInk & { id: string })[] {
  return [
    { id: RESERVA_ID, label: RESERVA_LABEL, components: [] },
    ...availableMixes(items).map((mix) => ({
      id: mix.id,
      label: mixLabel(mix, items),
      components: [{ id: mix.blackId, parts: mix.blackParts }, { id: mix.solutionId, parts: mix.solutionParts }],
    })),
  ]
}

export function recommendLayerInks(entry: PaletteEntry, items: readonly InventoryItem[]): {
  matches: LayerInkMatch[]
  distant: boolean
  neutral: boolean
} {
  if (entry.kind === 'gris' || Math.hypot(entry.lab.a, entry.lab.b) < NEUTRAL_CHROMA) {
    const value = entry.kind === 'gris' ? entry.value : (100 - entry.lab.l) / 10
    const extras = layerInkExtras(items)
    const matches = recommendGray(value, items).map(({ id, label, detail, kind }) => ({
      label, detail,
      components: kind === 'bote' ? [{ id, parts: 1 }] : extras.find((option) => option.id === id)!.components,
    }))
    return { matches, distant: false, neutral: true }
  }

  const target = entry.lab
  const ranked = rankInks(target, items)
  const best = ranked[0]?.score ?? Infinity
  const bottles: LayerInkMatch[] = ranked.slice(0, 3).map(({ item, hex, score }) => ({
    label: item.name, hex, score, components: [{ id: item.id, parts: 1 }],
  }))
  let mix: LayerInkMatch | undefined
  if (ranked.length && best >= MIN_MIX_IMPROVEMENT) {
    let bestScore = best - MIN_MIX_IMPROVEMENT
    // Keep the search interactive and include the closest black and white.
    const candidates = new Set(ranked.slice(0, 24))
    for (const role of ['negro', 'blanco']) {
      const neutral = ranked.find(({ item }) => item.role === role)
      if (neutral) candidates.add(neutral)
    }
    // A clear solution has no intrinsic swatch. Use only a supplied reference.
    const diluents = items.flatMap((item) => {
      if (item.origin === 'wishlist' || item.role !== 'diluyente' || !item.approxHex) return []
      return [{ item, hex: item.approxHex, lab: rgbToLab(...hexToRgb(item.approxHex)) }]
    })
    const pairs = [...candidates, ...diluents]
    for (let i = 0; i < pairs.length; i++) {
      const first = pairs[i]
      for (let j = i + 1; j < pairs.length; j++) {
        const second = pairs[j]
        if (first.item.id === second.item.id || first.hex === second.hex) continue
        const firstColor = first.item.role === 'color', secondColor = second.item.role === 'color'
        if (!firstColor && !secondColor) continue
        if (firstColor && secondColor) {
          const difference = Math.abs(Math.atan2(first.lab.b, first.lab.a) - Math.atan2(second.lab.b, second.lab.a))
          if (Math.min(difference, 2 * Math.PI - difference) >= MAX_HUE_DIFFERENCE) continue
        }
        for (const [a, b] of MIX_RATIOS) {
          const ratio = a / (a + b)
          const lab = {
            l: first.lab.l * ratio + second.lab.l * (1 - ratio),
            a: first.lab.a * ratio + second.lab.a * (1 - ratio),
            b: first.lab.b * ratio + second.lab.b * (1 - ratio),
          }
          const score = deltaE2000(target, lab)
          if (score > bestScore || (mix && score === bestScore)) continue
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
  const distant = best > DISTANT_COLOR_LIMIT && !mix
  return { matches: mix ? [bottles[0], mix, ...bottles.slice(1)] : distant ? [] : bottles, distant, neutral: false }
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
