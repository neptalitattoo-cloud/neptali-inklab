// Sugerencias del cuentagotas, de la guía por zonas y de la leyenda de capas. Todas salen del motor único
// (suggest.ts), el mismo de las cartas y de la comparación: la misma capa recibe la misma recomendación.
import { deltaE2000, hexToRgb, rgbToLab } from './color-space'
import {
  APPROX_DISCLAIMER, availableMixes, mixLabel, OWNED_ITEMS, RESERVA_ID, RESERVA_LABEL, WISHLIST, type InventoryItem,
} from './inventory'
import { isPaperLayer, type LayerInk, type PaletteEntry } from './model'
import {
  dropMixLabel, mixComponents, suggestFor, type BottleOption, type DropMix, type Suggestions, type WashOption,
} from './suggest'

export interface Recommendation {
  id: string
  label: string
  detail: string
  kind: 'bote' | 'mezcla' | 'reserva'
  group: 'owned' | 'wishlist'
  searchUrl?: string
  approxHex?: string
  /** ΔE00 frente al color de la capa (sin valor en la reserva y en la lista de compra). */
  score?: number
}

/** Ajuste aceptable para la leyenda de capas («bote X» frente a «sin tinta cercana»). */
export const COLOR_FIT_LIMIT = 12
/** Por encima, el cuentagotas dice «Sin tinta cercana». */
export const DISTANT_COLOR_LIMIT = 20

const oneDecimal = new Intl.NumberFormat('es-AT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const deltaText = (score: number) => 'ΔE00 ' + oneDecimal.format(score)

export function ownedColors(items: readonly InventoryItem[] = OWNED_ITEMS): InventoryItem[] {
  return items.filter((item) => item.origin !== 'wishlist' && item.role === 'color' && item.approxHex && !item.colorPending)
}

// ---------------------------------------------------------------- opciones ordenadas

type Option =
  | { kind: 'bote'; score: number; bottle: BottleOption }
  | { kind: 'lavado'; score: number; wash: WashOption }
  | { kind: 'mezcla'; score: number; mix: DropMix }

/**
 * Opciones en el orden del motor: primero la recomendación (la mezcla si mejora la tinta sola en MIN_GAIN
 * ΔE00, si no la mejor tinta sola) y después el resto por ΔE00. En capas de color, solo se lista la mezcla
 * por gotas si es la recomendación (como en la carta).
 */
function orderedOptions(suggestion: Suggestions): Option[] {
  const bottles: Option[] = suggestion.bottles.map((bottle) => ({ kind: 'bote', score: bottle.score, bottle }))
  if (suggestion.neutral) {
    const washes: Option[] = suggestion.washes.map((wash) => ({ kind: 'lavado', score: wash.score, wash }))
    const all = [...bottles, ...washes].sort((a, b) => a.score - b.score)
    const first = suggestion.mixWins ? washes[0] : bottles.find((option) => option.kind === 'bote' && option.bottle === suggestion.bestBottle)
    return first ? [first, ...all.filter((option) => option !== first)] : all
  }
  if (suggestion.mixWins && suggestion.mix) return [{ kind: 'mezcla', score: suggestion.mix.score, mix: suggestion.mix }, ...bottles]
  return bottles
}

/** El ajuste de la recomendación de la capa (ΔE00); Infinity si no hay ninguna tinta propia. */
export function bestOwnedFit(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): number {
  return suggestFor(entry, items).bestScore
}

export function ownedFits(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): boolean {
  if (entry.kind === 'gris') return true
  return bestOwnedFit(entry, items) <= COLOR_FIT_LIMIT
}

/** Texto corto de la leyenda de capas: «bote X», «mezcla A + B» o «lavado medio»; undefined si no hay ajuste. */
export function legendInk(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): string | undefined {
  const suggestion = suggestFor(entry, items)
  if (!suggestion.bestBottle && !suggestion.mixWins) return
  const [first] = orderedOptions(suggestion)
  if (!first || first.score > COLOR_FIT_LIMIT) return
  if (first.kind === 'bote') return 'bote ' + first.bottle.item.name
  if (first.kind === 'lavado') return (first.wash.name ?? 'lavado').toLowerCase()
  return 'mezcla ' + first.mix.parts.map(({ ink }) => ink.label).join(' + ')
}

// ---------------------------------------------------------------- guía por zonas

/**
 * Sugerencias de la guía (paso 4): botes, lavados preparados y reserva de piel que se pueden asignar a una
 * zona, en el orden del motor y con su ΔE00. Una mezcla por gotas no se asigna por zona: va en `mix` para
 * mostrarla como referencia (se anota en el cuentagotas al marcar la capa).
 */
export function recommendOwned(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): Recommendation[] {
  return ownedSuggestions(entry, items).items
}

export function ownedSuggestions(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): {
  items: Recommendation[]
  mix?: { label: string; score: number }
} {
  const suggestion = suggestFor(entry, items)
  const options = orderedOptions(suggestion)
  const list: Recommendation[] = []
  if (isPaperLayer(entry)) list.push({ id: RESERVA_ID, label: RESERVA_LABEL, detail: 'Dejar piel sin tinta', kind: 'reserva', group: 'owned' })
  let mix: { label: string; score: number } | undefined
  for (const option of options) {
    if (option.kind === 'mezcla') {
      mix = { label: dropMixLabel(option.mix), score: option.score }
      continue
    }
    if (option.kind === 'lavado') {
      list.push({
        id: option.wash.preset.id, label: mixLabel(option.wash.preset, items), kind: 'mezcla', group: 'owned', score: option.score,
        detail: `Lavado preparado con tus tintas · ${deltaText(option.score)}`,
      })
      continue
    }
    const { item, score } = option.bottle
    const distant = !suggestion.neutral && score > DISTANT_COLOR_LIMIT ? 'Color distante' : undefined
    list.push({
      id: item.id, label: item.name, kind: 'bote', group: 'owned', score, approxHex: item.approxHex,
      detail: [item.brand, item.size, item.sku, deltaText(score), distant].filter(Boolean).join(' · ') || APPROX_DISCLAIMER,
    })
  }
  return { items: list.slice(0, suggestion.neutral ? 4 : 3), mix }
}

// ---------------------------------------------------------------- cuentagotas

export interface LayerInkMatch extends LayerInk {
  kind: 'bote' | 'lavado' | 'mezcla' | 'reserva'
  hex?: string
  score?: number
  brand?: string
  detail?: string
  approximate?: true
}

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

/**
 * Sugerencias del cuentagotas para una capa, todas con su ΔE00 (también en los grises):
 * - Gris 0 (papel): primero la reserva de piel.
 * - Capas neutras: botes neutros y lavados preparados; la recomendación primero y luego por ΔE00 (hasta 4).
 * - Capas de color: la recomendación (mezcla por gotas si mejora la tinta sola en MIN_GAIN, si no la mejor
 *   tinta) y las tres tintas más parecidas. Si la recomendación supera DISTANT_COLOR_LIMIT: «Sin tinta cercana».
 */
export function recommendLayerInks(entry: PaletteEntry, items: readonly InventoryItem[]): {
  matches: LayerInkMatch[]
  distant: boolean
  neutral: boolean
  hasRecommendation: boolean
} {
  const suggestion = suggestFor(entry, items)
  const options = orderedOptions(suggestion)
  const matches: LayerInkMatch[] = options.map((option): LayerInkMatch => {
    if (option.kind === 'bote') {
      const { item, hex, score } = option.bottle
      return { kind: 'bote', label: item.name, brand: item.brand, hex, score, components: [{ id: item.id, parts: 1 }] }
    }
    if (option.kind === 'lavado') {
      const { wash } = option
      return {
        kind: 'lavado', label: mixLabel(wash.preset, items), hex: wash.hex, score: wash.score, approximate: true, components: wash.components,
      }
    }
    const { mix } = option
    return {
      kind: 'mezcla', label: `Mezcla: ${dropMixLabel(mix)} (aproximado)`, hex: mix.hex, score: mix.score, approximate: true,
      components: mixComponents(mix),
    }
  })
  if (suggestion.neutral) {
    const reserve: LayerInkMatch[] = isPaperLayer(entry) ? [{ kind: 'reserva', label: RESERVA_LABEL, components: [], detail: 'Dejar piel sin tinta' }] : []
    return {
      matches: [...reserve, ...matches].slice(0, 4), distant: false, neutral: true,
      hasRecommendation: !reserve.length && (!!suggestion.bestBottle || suggestion.mixWins),
    }
  }
  const distant = suggestion.bestScore > DISTANT_COLOR_LIMIT
  return { matches: distant ? [] : matches.slice(0, suggestion.mixWins ? 4 : 3), distant, neutral: false, hasRecommendation: !distant }
}

// ---------------------------------------------------------------- lista de compra (guía)

export function colorScore(targetHex: string, item: InventoryItem): number {
  if (!item.approxHex) return Infinity
  return deltaE2000(rgbToLab(...hexToRgb(targetHex)), rgbToLab(...hexToRgb(item.approxHex)))
}

/** «Por comprar en Killer Ink» de la guía: solo si ninguna opción propia (tinta o mezcla) se acerca. */
export function recommendWishlist(entry: PaletteEntry, items: readonly InventoryItem[] = OWNED_ITEMS): Recommendation[] {
  if (entry.kind === 'gris' || ownedFits(entry, items)) return []
  return WISHLIST
    .filter((item) => item.role === 'color' && item.approxHex)
    .map((item) => ({ item, score: colorScore(entry.hex, item) }))
    .filter(({ score }) => score <= DISTANT_COLOR_LIMIT)
    .sort((a, b) => a.score - b.score)
    .slice(0, 2)
    .map(({ item }) => ({
      id: item.id, label: item.name, detail: item.notes || 'No tienes un bote cercano en tu inventario.', kind: 'bote' as const,
      group: 'wishlist' as const, searchUrl: item.searchUrl, approxHex: item.approxHex,
    }))
}
