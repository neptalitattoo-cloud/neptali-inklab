// Motor único de sugerencias (auditoría 2026-12-05, A2 y M3). Lo usan el cuentagotas, las cartas, la
// comparación «Con tintas», la guía por zonas y la leyenda de capas: la misma capa recibe siempre la
// misma recomendación, ordenada por ΔE00 con el color de referencia de cada tinta (ink-color.ts).
//
// - Capas neutras (grises, o colores con C* < 8): botes neutros (negros, blancos, grises) y lavados
//   preparados (negro + diluyente, modelo de inkLab). Nunca un color.
// - Capas de color: todos los botes con color de referencia y la mejor mezcla por gotas (1 a 4 gotas de
//   2 o 3 tintas a menos de 90° de tono, o con negro, blanco o un diluyente con referencia).
// - Una mezcla (lavado o gotas) solo sustituye a la mejor tinta sola si la mejora en MIN_GAIN ΔE00 o más.
// Todo es aproximado: colores de carta, foto o nombre y mezclas digitales en CIELAB.
import { deltaE2000, labToHex } from './color-space'
import { chroma, hexLab, inkLab, MIN_GAIN, NEUTRAL_CHROMA, ownedBottles } from './ink-color'
import { availableMixes, MIX_PRESETS, OWNED_ITEMS, type InventoryItem, type MixPreset } from './inventory'
import { isPaperLayer, type Lab, type LayerInk, type PaletteEntry } from './model'

// ---------------------------------------------------------------- mezcla por gotas

export interface DropInk {
  id: string
  label: string
  brand?: string
  /** Sin hex: diluyente transparente (solo en los lavados). */
  hex?: string
  lab?: Lab
}

export interface DropMix {
  parts: { ink: DropInk; drops: number }[]
  total: number
  hex: string
  lab: Lab
  /** ΔE00 frente al color de la zona. */
  score: number
  /** Nombre del lavado preparado (capas grises). */
  name?: string
}

const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a

/** Proporciones enteras de 1 a `max` gotas por tinta, sin repetir (2:2 = 1:1). */
export function dropRatios(inks: number, max = 4): number[][] {
  const result: number[][] = []
  const walk = (prefix: number[]) => {
    if (prefix.length === inks) {
      if (prefix.reduce(gcd) === 1) result.push(prefix)
      return
    }
    for (let drops = 1; drops <= max; drops++) walk([...prefix, drops])
  }
  walk([])
  return result
}

/** Color de una mezcla por gotas: media en CIELAB ponderada por gotas. Aproximado. */
export function mixDrops(parts: readonly { lab: Lab; drops: number }[]): Lab {
  const total = parts.reduce((sum, { drops }) => sum + drops, 0)
  return parts.reduce((sum, { lab, drops }) => ({
    l: sum.l + lab.l * drops / total, a: sum.a + lab.a * drops / total, b: sum.b + lab.b * drops / total,
  }), { l: 0, a: 0, b: 0 })
}

const MAX_HUE_GAP = 90
const hueDegrees = ({ a, b }: Lab) => (Math.atan2(b, a) * 180 / Math.PI + 360) % 360

function hueGap(first: Lab, second: Lab) {
  const gap = Math.abs(hueDegrees(first) - hueDegrees(second)) % 360
  return Math.min(gap, 360 - gap)
}

/**
 * Mejor mezcla de 2 (y 3) tintas con 1 a 4 gotas de cada una. Los colores de una mezcla deben estar a
 * menos de 90° de tono entre sí (rojo + amarillo sí; rojo + azul o complementarios no: la media en Lab
 * daría un gris que en piel no sale); negro y blanco combinan con todo. Para que sea rápida en un iPhone se
 * prueban los 10 colores más cercanos (6 para tres tintas) más el negro y el blanco más cercanos. Una
 * mezcla de tres solo gana a la de dos si mejora 1 ΔE00 o más.
 */
export function bestDropMix(target: Lab, inks: readonly DropInk[], maxDrops = 4): DropMix | undefined {
  const usable = inks.filter((ink): ink is DropInk & { hex: string; lab: Lab } => !!ink.hex && !!ink.lab)
    .map((ink) => ({ ink, score: deltaE2000(target, ink.lab), neutral: chroma(ink.lab) < NEUTRAL_CHROMA }))
    .sort((a, b) => a.score - b.score)
  const colors = usable.filter(({ neutral }) => !neutral)
  const neutrals = [
    usable.find(({ ink }) => ink.lab.l < 30 && chroma(ink.lab) < NEUTRAL_CHROMA),
    usable.find(({ ink }) => ink.lab.l > 85 && chroma(ink.lab) < NEUTRAL_CHROMA),
  ].filter((ink) => ink !== undefined)
  const evaluate = (pool: typeof usable, size: number) => {
    let best: DropMix | undefined
    const ratios = dropRatios(size, maxDrops)
    const combine = (start: number, chosen: typeof usable) => {
      if (chosen.length === size) {
        const tinted = chosen.filter(({ neutral }) => !neutral)
        if (!tinted.length) return
        for (let i = 0; i < tinted.length; i++) {
          for (let j = i + 1; j < tinted.length; j++) if (hueGap(tinted[i].ink.lab, tinted[j].ink.lab) >= MAX_HUE_GAP) return
        }
        for (const ratio of ratios) {
          const lab = mixDrops(chosen.map(({ ink }, k) => ({ lab: ink.lab, drops: ratio[k] })))
          const score = deltaE2000(target, lab)
          if (!best || score < best.score - 1e-9) {
            best = {
              parts: chosen.map(({ ink }, k) => ({ ink, drops: ratio[k] })), total: ratio.reduce((a, b) => a + b, 0),
              hex: labToHex(lab), lab, score,
            }
          }
        }
        return
      }
      for (let i = start; i < pool.length; i++) combine(i + 1, [...chosen, pool[i]])
    }
    combine(0, [])
    return best
  }
  const unique = (list: typeof usable) => [...new Map(list.map((entry) => [entry.ink.id, entry])).values()]
  const pair = evaluate(unique([...colors.slice(0, 10), ...neutrals]), 2)
  const triple = evaluate(unique([...colors.slice(0, 6), ...neutrals]), 3)
  if (triple && (!pair || pair.score - triple.score >= 1)) return triple
  return pair
}

/** Nombre corto del lavado preparado («Lavado medio») si los componentes son los de un preset. */
export function presetName(components: LayerInk['components']): string | undefined {
  return presetOf(components)?.name.replace(/\s*\(mezcla\)\s*$/i, '')
}

export function presetOf(components: LayerInk['components']): MixPreset | undefined {
  const [black, solution] = components
  if (components.length !== 2) return
  return MIX_PRESETS.find(({ blackId, solutionId, blackParts, solutionParts }) =>
    black.id === blackId && black.parts === blackParts && solution.id === solutionId && solution.parts === solutionParts)
}

// ---------------------------------------------------------------- motor

export interface BottleOption {
  item: InventoryItem
  hex: string
  lab: Lab
  /** ΔE00 frente al color de la capa. */
  score: number
}

/** En grises con tinta, los blancos se pueden elegir como alternativa al lavado. */
export function grayUsesWash(entry: PaletteEntry): boolean {
  return entry.kind === 'gris' && !isPaperLayer(entry)
}

export function isWhiteBottle(role: InventoryItem['role'] | undefined, lab: Lab, name: string): boolean {
  const namedWhite = /\b(?:white|blanco|weiss)\b|\bweiß(?!\p{L})/iu.test(name)
  return role === 'blanco' || (lab.l > 85 && chroma(lab) < 15 && namedWhite) ||
    (lab.l > 92 && chroma(lab) < NEUTRAL_CHROMA)
}

export interface WashOption extends DropMix {
  preset: MixPreset
  components: LayerInk['components']
}

export interface Suggestions {
  target: Lab
  /** Capa neutra: grises y colores de croma < 8 (botes neutros y lavados). */
  neutral: boolean
  /** Botes propios por ΔE00 (en las capas neutras, solo los neutros). */
  bottles: BottleOption[]
  /** Mejor bote que puede recomendarse. Los blancos siguen disponibles como alternativas en grises. */
  bestBottle?: BottleOption
  /** Lavados preparados por ΔE00 (solo capas neutras). */
  washes: WashOption[]
  /** Mejor mezcla: el lavado más parecido (neutras) o la mezcla por gotas (color). */
  mix?: DropMix
  /** La mezcla es la recomendación: mejora la mejor tinta sola en MIN_GAIN ΔE00 o más, o no hay tinta sola. */
  mixWins: boolean
  /** ΔE00 de la recomendación (la mezcla si gana; si no, la mejor tinta sola); Infinity sin opciones. */
  bestScore: number
}

export interface SuggestionEngine {
  readonly items: readonly InventoryItem[]
  readonly bottles: readonly Omit<BottleOption, 'score'>[]
  suggest(entry: PaletteEntry): Suggestions
  /** Mezcla por gotas a partir de componentes por partes (lavados: modelo de diluyente de inkLab). */
  componentsMix(target: Lab, components: LayerInk['components']): DropMix | undefined
  dropInk(id: string): DropInk
}

const engines = new WeakMap<readonly InventoryItem[], SuggestionEngine>()

/**
 * Motor para una lista de tintas disponibles (ya con withCatalogReferences si el catálogo está cargado).
 * Se memoriza por identidad de la lista y, dentro, por color de capa: las cartas, la comparación y el
 * cuentagotas comparten los cálculos.
 */
export function suggestionEngine(items: readonly InventoryItem[]): SuggestionEngine {
  let engine = engines.get(items)
  if (engine) return engine
  const bottles = ownedBottles(items)
  const neutralBottles = bottles.filter(({ lab }) => chroma(lab) < NEUTRAL_CHROMA)
  // Un diluyente con color de referencia también puede ajustar una mezcla de color (como el blanco).
  const diluents = items.flatMap((item) => item.origin === 'wishlist' || item.role !== 'diluyente' || !item.approxHex ? []
    : [{ id: item.id, label: item.name, brand: item.brand, hex: item.approxHex, lab: hexLab(item.approxHex) }])
  const dropInks: DropInk[] = [...bottles.map(({ item, hex, lab }) => ({ id: item.id, label: item.name, brand: item.brand, hex, lab })), ...diluents]
  const presets = availableMixes(items)
  const cache = new Map<string, Suggestions>()

  const dropInk = (id: string): DropInk => {
    const item = items.find((entry) => entry.id === id) ?? OWNED_ITEMS.find((entry) => entry.id === id)
    const bottle = bottles.find((entry) => entry.item.id === id)
    const hex = bottle?.hex ?? (item?.role === 'diluyente' ? item.approxHex : undefined)
    return { id, label: item?.name ?? id, brand: item?.brand, hex, lab: hex ? hexLab(hex) : undefined }
  }

  const componentsMix = (target: Lab, components: LayerInk['components']): DropMix | undefined => {
    const lab = inkLab(components, items)
    if (!lab) return
    const parts = components.filter(({ parts: n }) => n > 0).map(({ id, parts: n }) => ({ ink: dropInk(id), drops: n }))
    return {
      parts, total: parts.reduce((sum, { drops }) => sum + drops, 0), hex: labToHex(lab), lab, score: deltaE2000(target, lab),
      name: presetName(components),
    }
  }

  const suggest = (entry: PaletteEntry): Suggestions => {
    const target = entryLab(entry)
    const neutral = isNeutralLayer(entry, target)
    const grayWash = grayUsesWash(entry)
    const key = `${target.l},${target.a},${target.b},${neutral},${grayWash}`
    const cached = cache.get(key)
    if (cached) return cached
    const ranked = (neutral ? neutralBottles : bottles)
      .map((bottle) => ({ ...bottle, score: deltaE2000(target, bottle.lab) }))
      .sort((a, b) => a.score - b.score)
    const washes: WashOption[] = []
    let mix: DropMix | undefined
    if (neutral) {
      for (const preset of presets) {
        if (preset.suggestOnlyInGray && !grayWash) continue
        const components = [{ id: preset.blackId, parts: preset.blackParts }, { id: preset.solutionId, parts: preset.solutionParts }]
        const wash = componentsMix(target, components)
        if (wash) washes.push({ ...wash, preset, components })
      }
      washes.sort((a, b) => a.score - b.score)
      mix = washes[0]
    } else {
      mix = bestDropMix(target, dropInks)
    }
    const bestBottle = grayWash ? ranked.find(({ item, lab }) => !isWhiteBottle(item.role, lab, item.name)) : ranked[0]
    const single = bestBottle?.score ?? Infinity
    const mixWins = !!mix && single - mix.score >= MIN_GAIN
    const result: Suggestions = {
      target, neutral, bottles: ranked, bestBottle, washes, mix, mixWins, bestScore: mixWins && mix ? mix.score : single,
    }
    cache.set(key, result)
    return result
  }

  engine = { items, bottles, suggest, componentsMix, dropInk }
  engines.set(items, engine)
  return engine
}

/** Color de la capa en CIELAB (los grises, desde su hex neutro). */
export function entryLab(entry: PaletteEntry): Lab {
  return entry.kind === 'color' ? entry.lab : hexLab(entry.hex)
}

export function isNeutralLayer(entry: PaletteEntry, target = entryLab(entry)): boolean {
  return entry.kind === 'gris' || chroma(target) < NEUTRAL_CHROMA
}

/** Sugerencias de una capa del mapa con las tintas dadas. */
export function suggestFor(entry: PaletteEntry, items: readonly InventoryItem[]): Suggestions {
  return suggestionEngine(items).suggest(entry)
}

/** Componentes de la recomendación (para pintar «Mis tintas» o registrar la capa). */
export function mixComponents(mix: DropMix): LayerInk['components'] {
  return mix.parts.map(({ ink, drops }) => ({ id: ink.id, parts: drops }))
}

/** «4 gotas Barcelona Red + 3 gotas Faro Yellow» (sin el total). */
export function dropMixLabel(mix: Pick<DropMix, 'parts'>): string {
  const drops = (n: number) => `${n} ${n === 1 ? 'gota' : 'gotas'}`
  return mix.parts.map(({ ink, drops: n }) => `${drops(n)} ${ink.label}`).join(' + ')
}
