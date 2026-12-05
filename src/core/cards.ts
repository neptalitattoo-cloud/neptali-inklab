// Cartas por zona (capa del mapa): tinta propia más parecida, mezcla por gotas, «Por comprar», insignia y
// porcentaje de parecido, simulación «Recién hecha / Sanada», % de la zona y orden de aplicación.
// Módulo puro, sin DOM. Todos los colores son aproximados (ver README, «Cartas por zona»).
import { deltaE2000, hexToRgb, labToHex, rgbToLab } from './color-space'
import {
  catalogByKey, catalogCandidates, catalogMatch, entryLab, httpUrl, ignoredChoiceText, inkKey, inkLab, MIN_GAIN, ownedBottles,
  sameNeutralExtreme, withCatalogReferences, type CatalogInk, type CatalogSet, type CatalogSource, type PigmentsStatus,
} from './compare'
import { availableMixes, KILLER_INK_SEARCH, MIX_PRESETS, OWNED_ITEMS, RESERVA_LABEL, type InventoryItem } from './inventory'
import { isPaperLayer, type FragmentMap, type Lab, type LayerInk, type PaletteEntry } from './model'
import type { PaletteRow } from './order'

const oneDecimal = new Intl.NumberFormat('es-AT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
/** ΔE con un decimal y coma decimal («2,4»). */
export const formatDelta = (value: number) => oneDecimal.format(value)

const hexLab = (hex: string) => rgbToLab(...hexToRgb(hex))
const chroma = ({ a, b }: Lab) => Math.hypot(a, b)
const hueDegrees = ({ a, b }: Lab) => (Math.atan2(b, a) * 180 / Math.PI + 360) % 360

// ---------------------------------------------------------------- parecido

export type SimilarityId = 'identica' | 'muy-parecida' | 'parecida' | 'aproximada' | 'lejana'

/**
 * Insignia de parecido por ΔE00 (límite superior incluido). ΔE00 ≤ 1 no se distingue a simple vista;
 * ≤ 3 solo se nota lado a lado; ≤ 6 se nota pero es el mismo color; ≤ 10 es un tono vecino.
 */
export const SIMILARITY: readonly { id: SimilarityId; label: string; max: number }[] = [
  { id: 'identica', label: 'IDÉNTICA', max: 1 },
  { id: 'muy-parecida', label: 'MUY PARECIDA', max: 3 },
  { id: 'parecida', label: 'PARECIDA', max: 6 },
  { id: 'aproximada', label: 'APROXIMADA', max: 10 },
  { id: 'lejana', label: 'LEJANA', max: Infinity },
]

export function similarityBadge(deltaE: number): { id: SimilarityId; label: string } {
  const { id, label } = SIMILARITY.find(({ max }) => deltaE <= max) ?? SIMILARITY[SIMILARITY.length - 1]
  return { id, label }
}

/** «Parecido NN %» = 100 − 5 · ΔE00, redondeado y recortado a 0–100 (ΔE 1 → 95 %, 3 → 85 %, 6 → 70 %, 10 → 50 %, ≥ 20 → 0 %). */
export function similarityPercent(deltaE: number): number {
  if (!Number.isFinite(deltaE)) return 0
  return Math.max(0, Math.min(100, Math.round(100 - 5 * deltaE)))
}

// ---------------------------------------------------------------- simulación en piel

/** Piel clara de referencia para las muestras «Recién hecha» y «Sanada» (≈ #E9C4A6). */
export const LIGHT_SKIN: Lab = hexLab('#E9C4A6')

const mixLab = (first: Lab, second: Lab, secondShare: number): Lab => ({
  l: first.l * (1 - secondShare) + second.l * secondShare,
  a: first.a * (1 - secondShare) + second.a * secondShare,
  b: first.b * (1 - secondShare) + second.b * secondShare,
})
const clampLab = ({ l, a, b }: Lab): Lab => ({ l: Math.max(0, Math.min(100, l)), a, b })

/**
 * «Recién hecha» (aproximado): la tinta casi pura con un 8 % de piel, una leve rojez de la piel irritada
 * (a* + 4) y algo de brillo (L* + 2).
 */
export function freshLab(ink: Lab, skin: Lab = LIGHT_SKIN): Lab {
  const mixed = mixLab(ink, skin, 0.08)
  return clampLab({ l: mixed.l + 2, a: mixed.a + 4, b: mixed.b + 1 })
}

/**
 * «Sanada» (aproximado): la tinta se asienta bajo la piel. Color: 20 % de piel y un 15 % menos de croma.
 * Negros y grises (C* < 8): lavado con 25 % de piel y un leve viraje frío (b* − 3), como un negro curado.
 */
export function healedLab(ink: Lab, skin: Lab = LIGHT_SKIN): Lab {
  if (chroma(ink) < 8) {
    const mixed = mixLab(ink, skin, 0.25)
    return clampLab({ l: mixed.l, a: mixed.a * 0.5, b: mixed.b * 0.5 - 3 })
  }
  const mixed = mixLab(ink, skin, 0.2)
  return clampLab({ l: mixed.l, a: mixed.a * 0.85, b: mixed.b * 0.85 })
}

// ---------------------------------------------------------------- zona y orden

/** Píxeles de cada capa / píxeles de tinta del diseño (sin la capa de papel, Gris 0). 0 para el papel. */
export function zoneShares(rows: readonly Pick<PaletteRow, 'index' | 'entry'>[], map: Pick<FragmentMap, 'fragments'>): Map<number, number> {
  const pixels = new Map<number, number>()
  for (const { paletteIndex, pixelCount } of map.fragments) pixels.set(paletteIndex, (pixels.get(paletteIndex) ?? 0) + pixelCount)
  let total = 0
  for (const row of rows) if (!isPaperLayer(row.entry)) total += pixels.get(row.index) ?? 0
  return new Map(rows.map((row) => [row.index, isPaperLayer(row.entry) || !total ? 0 : (pixels.get(row.index) ?? 0) / total]))
}

/** «N %» con un decimal por debajo del 10 % y «< 1 %» para zonas mínimas. */
export function shareText(share: number): string {
  const percent = share * 100
  if (percent > 0 && percent < 1) return '< 1 %'
  return new Intl.NumberFormat('es-AT', { maximumFractionDigits: percent < 10 ? 1 : 0 }).format(percent) + ' %'
}

// ---------------------------------------------------------------- avisos

/** Rojos (familia «rot» de la tienda, o tono entre 345° y 50° con croma ≥ 25): nota de alergia. */
export function isRedInk(lab: Lab, families: readonly string[] = []): boolean {
  if (families.includes('rot')) return true
  const hue = hueDegrees(lab)
  return chroma(lab) >= 25 && (hue >= 345 || hue < 50)
}

export const ALLERGY_NOTE = 'Algunos pigmentos rojos causan más reacciones alérgicas; considera una prueba de parche.'
export const EU_LABEL = 'Versión UE (Killer Ink DE)'

/** Avisos REACH (en la carta y en su PNG). */
export const REACH_NOTE = {
  restringida: 'Según la ficha de seguridad, lleva sustancias restringidas por REACH en la UE. Consulta al fabricante antes de usarla.',
  añadida: 'Tinta añadida por ti, no de Killer Ink: comprueba que sea una versión conforme a REACH (UE).',
} as const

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

/** Color de una mezcla por gotas: media en CIELAB ponderada por gotas (como recommend.ts). Aproximado. */
export function mixDrops(parts: readonly { lab: Lab; drops: number }[]): Lab {
  const total = parts.reduce((sum, { drops }) => sum + drops, 0)
  return parts.reduce((sum, { lab, drops }) => ({
    l: sum.l + lab.l * drops / total, a: sum.a + lab.a * drops / total, b: sum.b + lab.b * drops / total,
  }), { l: 0, a: 0, b: 0 })
}

const MAX_HUE_GAP = 90
const NEUTRAL = 8

function hueGap(first: Lab, second: Lab) {
  const gap = Math.abs(hueDegrees(first) - hueDegrees(second)) % 360
  return Math.min(gap, 360 - gap)
}

/**
 * Mejor mezcla de 2 (y 3) tintas propias con 1 a 4 gotas de cada una. Los colores de una mezcla deben
 * estar a menos de 90° de tono entre sí (rojo + amarillo sí; rojo + azul o complementarios no, la media
 * en Lab daría un gris que en piel no sale); negro y blanco combinan con
 * todo. Para que sea rápida en un iPhone se prueban los 10 colores más cercanos (6 para tres tintas) más
 * el negro y el blanco más cercanos. Una mezcla de tres solo gana a la de dos si mejora 1 ΔE00 o más.
 */
export function bestDropMix(target: Lab, inks: readonly DropInk[], maxDrops = 4): DropMix | undefined {
  const usable = inks.filter((ink): ink is DropInk & { hex: string; lab: Lab } => !!ink.hex && !!ink.lab)
    .map((ink) => ({ ink, score: deltaE2000(target, ink.lab), neutral: chroma(ink.lab) < NEUTRAL }))
    .sort((a, b) => a.score - b.score)
  const colors = usable.filter(({ neutral }) => !neutral)
  const neutrals = [usable.find(({ ink }) => ink.lab.l < 30 && chroma(ink.lab) < NEUTRAL), usable.find(({ ink }) => ink.lab.l > 85 && chroma(ink.lab) < NEUTRAL)]
    .filter((ink) => ink !== undefined)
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

/** «2 gotas A + 1 gota B = 3 gotas». */
export function dropMixText(mix: Pick<DropMix, 'parts' | 'total'>): string {
  const drops = (n: number) => `${n} ${n === 1 ? 'gota' : 'gotas'}`
  return mix.parts.map(({ ink, drops: n }) => `${drops(n)} ${ink.label}`).join(' + ') + ` = ${drops(mix.total)}`
}

// ---------------------------------------------------------------- cartas

export type CardSource = CatalogSource | 'propia'

export interface InkCard {
  kind: 'propia' | 'comprar'
  name: string
  brand: string
  line?: string
  hex: string
  lab: Lab
  /** ΔE00 frente al color de la zona. */
  score: number
  badge: { id: SimilarityId; label: string }
  percent: number
  /** 'propia': color indicado a mano por Neptali (tinta añadida sin equivalente en el catálogo). */
  source: CardSource
  sourceUrl: string | null
  pigments: string[] | null
  pigmentsStatus: PigmentsStatus
  /** Ficha de ingredientes («Ficha ↗»), solo http(s). */
  pigmentsUrl: string | null
  /** Tinta vendida por Killer Ink DE (versión UE). */
  euVersion: boolean
  /** Aviso REACH: tinta añadida por el usuario que no viene de Killer Ink, o marcada como restringida. */
  reach?: 'añadida' | 'restringida'
  red: boolean
  shopUrl?: string
  /** Tinta elegida por Neptali para esta capa (anotada al marcarla o asignada a sus zonas). */
  assigned?: boolean
  catalogId?: string
  itemId?: string
  confidence?: CatalogInk['confidence']
  inStock?: boolean
  fresh: string
  healed: string
}

export interface MixSuggestion {
  mix: DropMix
  /** ΔE00 de la mejor tinta sola (propia) y de la mezcla. */
  from: number
  to: number
  badge: { id: SimilarityId; label: string }
  percent: number
  /** Mezcla que Neptali anotó para la capa (p. ej. «Lavado medio»): se muestra siempre, con «Tu elección». */
  assigned?: boolean
}

/** Elección de Neptali para la capa (capa hecha con «Tinta o mezcla usada» o tinta asignada a sus zonas). */
export interface ZoneChoice {
  label: string
  kind: 'tinta' | 'mezcla' | 'reserva'
  /** Sin color de referencia (bote sin hex ni equivalente): se muestra la sugerencia y se avisa. */
  ignored: boolean
}

export interface ZoneCard {
  index: number
  /** Posición en el orden de aplicación (1 = la más oscura), igual que «Capa N». */
  step: number
  entry: PaletteEntry
  target: Lab
  share: number
  own?: InkCard
  mix?: MixSuggestion
  buy?: InkCard
  /** Neutra: grises y colores de croma < 8 (lavados en lugar de mezclas de color). */
  neutral: boolean
  choice?: ZoneChoice
}

function swatches(lab: Lab) {
  return { fresh: labToHex(freshLab(lab)), healed: labToHex(healedLab(lab)) }
}

/** Carta de una tinta del catálogo (por comprar o equivalente de un bote propio). */
export function catalogCard(ink: CatalogInk, target: Lab, kind: InkCard['kind'], lab = ink.approxLab, hex = ink.approxHex): InkCard {
  const score = deltaE2000(target, lab)
  return {
    kind, name: ink.name, brand: ink.brand, line: ink.line, hex, lab, score,
    badge: similarityBadge(score), percent: similarityPercent(score),
    source: ink.source, sourceUrl: httpUrl(ink.sourceUrl), pigments: ink.pigments, pigmentsStatus: ink.pigmentsStatus,
    pigmentsUrl: httpUrl(ink.pigmentsUrl),
    euVersion: ink.reach === 'ue-killer-ink', reach: ink.reach === 'restringida' ? 'restringida' : undefined,
    red: isRedInk(lab, ink.families), shopUrl: httpUrl(ink.productUrl) ?? httpUrl(ink.searchUrl) ?? undefined,
    catalogId: ink.id, confidence: ink.confidence, inStock: ink.inStock, ...swatches(lab),
  }
}

/**
 * Carta de un bote propio. Procedencia: los botes de los pedidos (origin 'owned') y las tintas marcadas
 * en «Mis tintas» (catalogId) vienen de Killer Ink DE (versión UE); las añadidas a mano o importadas no se
 * sabe de dónde vienen (puede ser otra versión con el mismo nombre, p. ej. la de EE. UU.): aviso REACH.
 * - Con equivalente en el catálogo: pigmentos, línea y tienda del catálogo. El dato «Carta oficial» /
 *   «Foto oficial» (y su enlace y confianza) solo si el color mostrado es el del catálogo; si no, el color
 *   es propio: «Estimado» (botes de Killer Ink) o «Color indicado por ti».
 * - Sin equivalente: «Estimado» si viene de Killer Ink (versión UE), «Color indicado por ti» si no.
 */
function ownCard(item: InventoryItem, hex: string, lab: Lab, target: Lab, match: CatalogInk | undefined, assigned?: boolean): InkCard {
  const fromKillerInk = item.origin === 'owned' || !!item.catalogId
  const color = hex.toUpperCase()
  const ownSource: CardSource = fromKillerInk ? 'estimado' : 'propia'
  if (match) {
    const card: InkCard = { ...catalogCard(match, target, 'propia', lab, color), name: item.name, brand: item.brand, itemId: item.id, assigned }
    if (color !== match.approxHex) {
      card.source = ownSource
      card.sourceUrl = null
      card.confidence = undefined
    }
    if (!fromKillerInk) {
      card.euVersion = false
      card.reach = 'añadida'
    }
    return card
  }
  const score = deltaE2000(target, lab)
  return {
    kind: 'propia', name: item.name, brand: item.brand, hex: color, lab, score,
    badge: similarityBadge(score), percent: similarityPercent(score),
    source: ownSource, sourceUrl: null, pigments: null, pigmentsStatus: 'desconocido', pigmentsUrl: null,
    euVersion: fromKillerInk, reach: fromKillerInk ? undefined : 'añadida', red: isRedInk(lab),
    shopUrl: httpUrl(item.searchUrl) ?? (fromKillerInk ? KILLER_INK_SEARCH + encodeURIComponent(`${item.brand} ${item.name}`) : undefined),
    itemId: item.id, assigned, ...swatches(lab),
  }
}

/** Nombre del lavado preparado si los componentes son los de un preset («Lavado medio»). */
function presetName(components: LayerInk['components']): string | undefined {
  const [black, solution] = components
  const preset = components.length === 2 ? MIX_PRESETS.find(({ blackId, solutionId, blackParts, solutionParts }) =>
    black.id === blackId && black.parts === blackParts && solution.id === solutionId && solution.parts === solutionParts) : undefined
  return preset?.name.replace(/\s*\(mezcla\)\s*$/i, '')
}

const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const words = (text: string) => normalize(text).split(/[^a-z0-9]+/).filter(Boolean)

export interface ZoneCardOptions {
  rows: readonly PaletteRow[]
  map: Pick<FragmentMap, 'fragments'>
  items: readonly InventoryItem[]
  catalog: readonly CatalogInk[]
  excluded?: ReadonlySet<string>
}

/**
 * Prepara lo común a todas las cartas (tintas con su color de referencia, candidatos del catálogo, % de
 * cada zona) y devuelve la función que construye la carta de una capa con la elección de Neptali. Así el
 * store puede rehacer solo las capas cuya elección cambió (ver ComparisonStore.cards).
 */
export function zoneCardBuilder(options: ZoneCardOptions): (row: PaletteRow, position: number, chosen?: LayerInk) => ZoneCard | undefined {
  const { rows, map, items, catalog, excluded } = options
  const references = withCatalogReferences(items, catalog)
  const bottles = ownedBottles(references)
  const byId = new Map(catalog.map((ink) => [ink.id, ink]))
  const byKey = catalogByKey(catalog)
  const forSale = catalogCandidates(catalog, references, excluded).filter(({ owned }) => !owned)
  const dropInks: DropInk[] = bottles.map(({ item, hex, lab }) => ({ id: item.id, label: item.name, brand: item.brand, hex, lab }))
  const mixes = availableMixes(references)
  const shares = zoneShares(rows, map)
  const dropInk = (id: string): DropInk => {
    const item = references.find((entry) => entry.id === id) ?? OWNED_ITEMS.find((entry) => entry.id === id)
    const bottle = bottles.find((entry) => entry.item.id === id)
    return { id, label: item?.name ?? id, brand: item?.brand, hex: bottle?.hex, lab: bottle?.lab }
  }
  /** Mezcla por gotas a partir de componentes por partes (lavados: modelo de diluyente de inkLab). */
  const componentsMix = (target: Lab, components: LayerInk['components']): DropMix | undefined => {
    const lab = inkLab(components, references)
    if (!lab) return
    const parts = components.filter(({ parts: n }) => n > 0).map(({ id, parts: n }) => ({ ink: dropInk(id), drops: n }))
    return {
      parts, total: parts.reduce((sum, { drops }) => sum + drops, 0), hex: labToHex(lab), lab, score: deltaE2000(target, lab),
      name: presetName(components),
    }
  }

  return (row, position, chosen) => {
    if (isPaperLayer(row.entry)) return
    const target = entryLab(row.entry)
    const neutral = row.entry.kind === 'gris' || chroma(target) < NEUTRAL
    // Elección de Neptali: un bote, una mezcla (lavado o mezcla de color) o la reserva de piel.
    const kind: ZoneChoice['kind'] | undefined = !chosen ? undefined
      : !chosen.components.length ? 'reserva' : chosen.components.length === 1 ? 'tinta' : 'mezcla'
    const chosenBottle = kind === 'tinta' ? bottles.find(({ item }) => item.id === chosen!.components[0].id) : undefined
    const chosenMix = kind === 'mezcla' ? componentsMix(target, chosen!.components) : undefined
    const choice: ZoneChoice | undefined = kind && {
      label: chosen!.label, kind, ignored: (kind === 'tinta' && !chosenBottle) || (kind === 'mezcla' && !chosenMix),
    }

    // Tinta sola: la elegida por Neptali si es un bote con color; si no, la más parecida.
    let best = chosenBottle
    let bestScore = best ? deltaE2000(target, best.lab) : Infinity
    if (!best) {
      for (const bottle of bottles) {
        const score = deltaE2000(target, bottle.lab)
        if (score < bestScore) { best = bottle; bestScore = score }
      }
    }
    const own = best && ownCard(best.item, best.hex, best.lab, target, catalogMatch(best.item, byId, byKey), !!chosenBottle)

    // Mezcla: la anotada por Neptali; si no, lavados preparados en las capas neutras y mezcla por gotas de
    // colores propios en las demás.
    let mix: DropMix | undefined = chosenMix
    if (!mix && neutral) {
      for (const preset of mixes) {
        const candidate = componentsMix(target, [{ id: preset.blackId, parts: preset.blackParts }, { id: preset.solutionId, parts: preset.solutionParts }])
        if (candidate && (!mix || candidate.score < mix.score)) mix = candidate
      }
    } else if (!mix) {
      mix = bestDropMix(target, dropInks)
    }
    // La elegida se muestra siempre; una sugerida, solo si mejora la tinta sola en MIN_GAIN.
    const showMix = !!mix && (!!chosenMix || !own || own.score - mix.score >= MIN_GAIN)
    const ownBest = Math.min(own?.score ?? Infinity, showMix && mix ? mix.score : Infinity)

    // Por comprar: la tinta del catálogo más parecida, si mejora lo propio en MIN_GAIN ΔE00.
    let buy: CatalogInk | undefined
    let buyScore = Infinity
    for (const candidate of forSale) {
      const score = deltaE2000(target, candidate.lab)
      if (score < buyScore - 1e-9 || (score <= buyScore + 1e-9 && candidate.catalog?.inStock && !buy?.inStock)) {
        buy = candidate.catalog
        buyScore = score
      }
    }
    return {
      index: row.index, step: position + 1, entry: row.entry, target, share: shares.get(row.index) ?? 0, neutral,
      own, choice,
      mix: showMix && mix ? {
        mix, from: own?.score ?? Infinity, to: mix.score, badge: similarityBadge(mix.score), percent: similarityPercent(mix.score),
        ...chosenMix && { assigned: true },
      } : undefined,
      // Otro negro u otro blanco del catálogo nunca es «Por comprar» frente al propio (ver sameNeutralExtreme).
      buy: buy && ownBest - buyScore >= MIN_GAIN && !(own && sameNeutralExtreme(own.lab, buy.approxLab))
        ? catalogCard(buy, target, 'comprar') : undefined,
    }
  }
}

/**
 * Cartas de todas las capas con tinta (el papel queda fuera), en orden de aplicación:
 * - own: el bote propio más parecido (o el que Neptali eligió para la capa: «Tu elección»).
 * - mix: la mezcla que Neptali anotó para la capa (siempre, «Tu elección»); si no, mezcla por gotas de
 *   tintas propias (lavado de negro y diluyente en las capas neutras) solo si mejora a la mejor tinta sola
 *   en MIN_GAIN (2) ΔE00 o más.
 * - buy: tinta del catálogo (marcas activas, nunca una propia) solo si mejora en MIN_GAIN ΔE00 o más a la
 *   mejor opción propia (tinta sola o mezcla).
 * - choice: la elección de Neptali (también la reserva de piel), con `ignored` si no tiene color.
 */
export function buildZoneCards(options: ZoneCardOptions & { assignments?: ReadonlyMap<number, LayerInk> }): ZoneCard[] {
  const build = zoneCardBuilder(options)
  return options.rows.flatMap((row, position) => build(row, position, options.assignments?.get(row.index)) ?? [])
}

/** Tinta o mezcla que se aplica en la capa («Orden de aplicación»): la elección de Neptali manda. */
export function zoneInkText(zone: Pick<ZoneCard, 'own' | 'mix' | 'choice'>): string {
  const mixName = (mix: DropMix) => mix.name ?? 'Mezcla ' + mix.parts.map(({ ink }) => ink.label).join(' + ')
  const mine = ' (tu elección)'
  if (zone.choice?.kind === 'reserva') return RESERVA_LABEL + mine
  if (zone.mix?.assigned) return mixName(zone.mix.mix) + mine
  if (zone.own?.assigned) return zone.own.name + mine
  // Una mezcla sugerida solo aparece si mejora a la tinta sola: entonces es la que se aplica.
  if (zone.mix) return mixName(zone.mix.mix)
  return zone.own?.name ?? 'Sin tinta propia'
}

/** Aviso de una elección sin color de referencia (el mismo texto que la tarjeta de comparación). */
export function zoneChoiceNote(zone: Pick<ZoneCard, 'choice'>): string | undefined {
  const { choice } = zone
  if (!choice) return
  if (choice.kind === 'reserva') return `Tu elección: ${RESERVA_LABEL}. Esta capa se deja sin tinta; abajo, la tinta más parecida por si cambias de idea.`
  if (choice.ignored) {
    const text = ignoredChoiceText(choice.label)
    return text[0].toUpperCase() + text.slice(1) + '.'
  }
}

/** «Mejora ΔE X → Y…», o el ΔE de la mezcla si no hay tinta sola (nunca «∞»). */
export function mixGainText(suggestion: Pick<MixSuggestion, 'from' | 'to' | 'assigned'>): string {
  const { from, to, assigned } = suggestion
  if (assigned) return `Tu mezcla: ΔE ${formatDelta(to)}` + (Number.isFinite(from) ? ` · mejor tinta sola: ΔE ${formatDelta(from)}` : '')
  return Number.isFinite(from) ? `Mejora ΔE ${formatDelta(from)} → ${formatDelta(to)} frente a la mejor tinta sola`
    : `ΔE ${formatDelta(to)}: no tienes ninguna tinta sola para esta capa`
}

/**
 * Notas al pie de la carta en su PNG («Guardar carta»), con lo mismo que la carta en pantalla: elección,
 * mezcla (solo en la carta de la tinta propia), alergia, versión UE, aviso REACH y «Por comprar».
 */
export function cardNotes(zone: Pick<ZoneCard, 'mix' | 'choice'>, card: Pick<InkCard, 'kind' | 'assigned' | 'red' | 'euVersion' | 'reach'>): string[] {
  const notes: string[] = []
  if (card.assigned) notes.push('Tu elección para esta capa')
  if (card.kind === 'propia') {
    const choice = zoneChoiceNote(zone)
    if (choice) notes.push(choice)
    if (zone.mix) notes.push(`${dropMixText(zone.mix.mix)} · ${mixGainText(zone.mix)}`)
  }
  if (card.red) notes.push(ALLERGY_NOTE)
  if (card.euVersion) notes.push(EU_LABEL)
  if (card.reach) notes.push('REACH: ' + REACH_NOTE[card.reach])
  if (card.kind === 'comprar') notes.push('Por comprar')
  return notes
}

// ---------------------------------------------------------------- Mis tintas (página)

/** Rol de una tinta del catálogo marcada como propia: negro o blanco si lo es por color, color si no. */
export function catalogRole(ink: Pick<CatalogInk, 'approxLab' | 'families'>): InventoryItem['role'] {
  const { l } = ink.approxLab, c = chroma(ink.approxLab)
  if (l < 30 && c < 15 && (ink.families.includes('schwarz') || l < 20)) return 'negro'
  if (l > 85 && c < 15 && (ink.families.includes('weiss') || l > 92)) return 'blanco'
  return 'color'
}

/** Ítem propio ('manual') para una tinta del catálogo marcada en «Mis tintas». */
export function itemFromCatalog(ink: CatalogInk): InventoryItem {
  return {
    id: 'cat-' + ink.id, brand: ink.brand, name: ink.name, size: ink.size, role: catalogRole(ink), origin: 'manual',
    approxHex: ink.approxHex, searchUrl: httpUrl(ink.productUrl) ?? httpUrl(ink.searchUrl) ?? undefined, catalogId: ink.id,
  }
}

/** ¿El set trae más botes (según su nombre, «6x») de los que se encontraron en el catálogo? */
export function setCompleteness(set: Pick<CatalogSet, 'name' | 'inkIds' | 'expectedCount'>): { missing: number; note?: string } {
  const missing = set.expectedCount ? Math.max(0, set.expectedCount - set.inkIds.length) : 0
  if (!missing) return { missing }
  return {
    missing,
    note: `«${set.name}» trae ${set.expectedCount} botes, pero en el catálogo solo se encontraron ${set.inkIds.length}: ` +
      `se añaden esas ${set.inkIds.length}; ${missing === 1 ? 'la que falta' : `las ${missing} que faltan`}, añádelas a mano si las tienes.`,
  }
}

export interface InkRow {
  key: string
  name: string
  brand: string
  line?: string
  hex?: string
  source: CardSource
  /** La tengo (ítem propio no wishlist, o tinta del catálogo marcada). */
  owned: boolean
  /** De los pedidos (OWNED_ITEMS): siempre propia, la casilla no se puede desmarcar aquí. */
  locked: boolean
  catalog?: CatalogInk
  item?: InventoryItem
}

/**
 * Lista de la página «Mis tintas»: cada tinta del catálogo una vez (marcada si ya es propia por marca y
 * nombre o por catalogId) y, además, los ítems propios sin equivalente en el catálogo.
 */
export function inkRows(catalog: readonly CatalogInk[], items: readonly InventoryItem[], ordered: readonly InventoryItem[] = OWNED_ITEMS): InkRow[] {
  const lockedIds = new Set(ordered.map(({ id }) => id))
  // Con el mismo color de referencia que el resto de la app (withCatalogReferences).
  const mine = withCatalogReferences(items, catalog).filter(({ origin }) => origin !== 'wishlist')
  const byCatalogId = new Map(mine.filter(({ catalogId }) => catalogId).map((item) => [item.catalogId!, item]))
  const byKey = new Map<string, InventoryItem>()
  for (const item of mine) if (!byKey.has(inkKey(item.brand, item.name))) byKey.set(inkKey(item.brand, item.name), item)
  const used = new Set<string>()
  const rows: InkRow[] = catalog.map((ink) => {
    const item = byCatalogId.get(ink.id) ?? byKey.get(inkKey(ink.brand, ink.name))
    if (item) used.add(item.id)
    // Un bote propio con otro color (tabla a mano, color indicado por ti) muestra el suyo, sin la fuente del catálogo.
    const own = item?.approxHex && item.approxHex.toUpperCase() !== ink.approxHex ? item.approxHex.toUpperCase() : undefined
    return {
      key: ink.id, name: ink.name, brand: ink.brand, line: ink.line, hex: own ?? ink.approxHex,
      source: own ? (item!.origin === 'owned' || item!.catalogId ? 'estimado' : 'propia') : ink.source,
      owned: !!item, locked: !!item && lockedIds.has(item.id), catalog: ink, item,
    }
  })
  for (const item of mine) {
    if (used.has(item.id)) continue
    rows.push({
      key: item.id, name: item.name, brand: item.brand, hex: item.approxHex, source: item.origin === 'owned' || item.catalogId ? 'estimado' : 'propia',
      owned: true, locked: lockedIds.has(item.id), item,
    })
  }
  return rows
}

/** Filtro de la página «Mis tintas»: texto (marca, nombre, línea), marca exacta y «solo las mías». */
export function filterInkRows(rows: readonly InkRow[], query: string, brand = '', onlyMine = false): InkRow[] {
  const terms = words(query)
  return rows.filter((row) => (!onlyMine || row.owned) && (!brand || row.brand === brand) &&
    terms.every((term) => normalize(`${row.brand} ${row.name} ${row.line ?? ''}`).includes(term)))
}

export const SOURCE_LABEL: Record<CardSource, string> = {
  'carta-oficial': 'Carta oficial',
  'foto-oficial': 'Foto oficial (aprox.)',
  estimado: 'Estimado por el nombre',
  propia: 'Color indicado por ti (aprox.)',
}

/** «CI 77891 · 12477», o por qué no hay pigmentos. */
export function pigmentsText(pigments: readonly string[] | null, status: PigmentsStatus = 'desconocido'): string {
  if (pigments?.length) {
    return pigments.map((pigment, i) => i ? pigment.replace(/^CI\s*/i, '') : pigment.replace(/^CI\s*/i, 'CI ')).join(' · ')
  }
  // Lista vacía o estado «no-publica»: la marca no los publica. null o «desconocido»: falta el dato.
  return status === 'no-publica' || (pigments && status !== 'desconocido') ? 'La marca no publica pigmentos' : 'Pigmentos no disponibles'
}
