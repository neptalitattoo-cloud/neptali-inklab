// Cartas por zona (capa del mapa): tinta propia más parecida, mezcla por gotas, «Por comprar», insignia y
// porcentaje de parecido, simulación «Recién hecha / Sanada», % de la zona y orden de aplicación.
// Módulo puro, sin DOM. Todos los colores son aproximados (ver README, «Cartas por zona»).
import { deltaE2000, hexToRgb, labToHex, rgbToLab } from './color-space'
import {
  catalogByKey, catalogCandidates, catalogMatch, httpUrl, ignoredChoiceText, inkKey, MIN_GAIN,
  sameNeutralExtreme, withCatalogReferences, type CatalogInk, type CatalogSet, type CatalogSource, type PigmentsStatus,
} from './compare'
import { chroma, NEUTRAL_CHROMA } from './ink-color'
import { addedFromCatalog, isHeavyFlow, KILLER_INK_SEARCH, localConfidence, OWNED_ITEMS, RESERVA_LABEL, type InventoryItem } from './inventory'
import { isPaperLayer, type FragmentMap, type Lab, type LayerInk, type PaletteEntry } from './model'
import type { PaletteRow } from './order'
import { bestDropMix, dropRatios, grayUsesWash, mixDrops, suggestionEngine, type DropInk, type DropMix } from './suggest'

const oneDecimal = new Intl.NumberFormat('es-AT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
/** ΔE con un decimal y coma decimal («2,4»). */
export const formatDelta = (value: number) => oneDecimal.format(value)

const hexLab = (hex: string) => rgbToLab(...hexToRgb(hex))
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
 * «Recién hecha» (aproximado): la tinta casi pura con un 8 % de piel, una leve rojez y calidez de la piel
 * irritada (a* + 4, b* + 1) y algo de brillo (L* + 2).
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

/** Leyenda de las muestras «Recién hecha» y «Sanada» (en pantalla y en el PNG de la carta, B14). */
export const SIMULATION_NOTE = 'Recién hecha y sanada: simulación aproximada sobre piel clara.'

export const ALLERGY_NOTE = 'Algunos pigmentos rojos causan más reacciones alérgicas; considera una prueba de parche.'
export const EU_LABEL = 'Versión UE (Killer Ink DE)'

const RESTRICTED_TEXT = 'Según la ficha de seguridad, lleva sustancias restringidas por REACH en la UE. Consulta al fabricante antes de usarla.'
const ADDED_TEXT = 'Tinta añadida por ti, no de Killer Ink: comprueba que sea una versión conforme a REACH (UE).'

/**
 * Avisos REACH (en la carta y en su PNG). 'añadida-restringida' (B21): una tinta añadida o importada por
 * ti cuyo equivalente del catálogo está restringido conserva los dos avisos.
 */
export const REACH_NOTE = {
  restringida: RESTRICTED_TEXT,
  añadida: ADDED_TEXT,
  'añadida-restringida': `${ADDED_TEXT} ${RESTRICTED_TEXT}`,
} as const

export type ReachNote = keyof typeof REACH_NOTE

// ---------------------------------------------------------------- mezcla por gotas

// La mezcla por gotas, los lavados y el orden por ΔE00 viven en el motor único (suggest.ts), que comparten
// el cuentagotas, la comparación y la guía. Se reexportan por compatibilidad.
export { bestDropMix, dropRatios, mixDrops, type DropInk, type DropMix }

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
  note?: string
  pigments: string[] | null
  pigmentsStatus: PigmentsStatus
  /** Ficha de ingredientes («Ficha ↗»), solo http(s). */
  pigmentsUrl: string | null
  /** Tinta vendida por Killer Ink DE (versión UE). */
  euVersion: boolean
  /** Aviso REACH: tinta añadida por el usuario que no viene de Killer Ink, marcada como restringida, o ambas. */
  reach?: ReachNote
  red: boolean
  shopUrl?: string
  /** Tinta elegida por Neptali para esta capa (anotada al marcarla o asignada a sus zonas). */
  assigned?: boolean
  alternative?: boolean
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
  /** Algún componente es rojo (isRedInk): la mezcla lleva la nota de alergia. */
  red?: boolean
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
    source: ink.source, sourceUrl: httpUrl(ink.sourceUrl), note: ink.note, pigments: ink.pigments, pigmentsStatus: ink.pigmentsStatus,
    pigmentsUrl: httpUrl(ink.pigmentsUrl),
    euVersion: ink.reach === 'ue-killer-ink', reach: ink.reach === 'restringida' ? 'restringida' : undefined,
    red: isRedInk(lab, ink.families), shopUrl: httpUrl(ink.productUrl) ?? httpUrl(ink.searchUrl) ?? undefined,
    catalogId: ink.id, confidence: ink.confidence, inStock: ink.inStock, ...swatches(lab),
  }
}

/**
 * Carta de un bote propio. Procedencia: los botes de los pedidos (origin 'owned') y las tintas marcadas
 * desde «Mis tintas» vienen de Killer Ink DE (versión UE); las añadidas a mano o importadas no se
 * sabe de dónde vienen (puede ser otra versión con el mismo nombre, p. ej. la de EE. UU.): aviso REACH.
 * - Con equivalente en el catálogo: pigmentos, línea y tienda del catálogo. El dato «Carta oficial» /
 *   «Foto oficial» (y su enlace y confianza) solo si el color mostrado es el del catálogo; si no, el color
 *   es propio: «Estimado» (botes de Killer Ink) o «Color indicado por ti».
 * - Sin equivalente: «Estimado» si viene de Killer Ink (versión UE), «Color indicado por ti» si no.
 * - Heavy Flow con su rojo estimado (localConfidence): «Estimado» y «confianza baja» con o sin catálogo.
 */
function ownCard(item: InventoryItem, hex: string, lab: Lab, target: Lab, match: CatalogInk | undefined, assigned?: boolean): InkCard {
  const fromKillerInk = item.origin === 'owned' || addedFromCatalog(item)
  const color = hex.toUpperCase()
  const confidence = localConfidence(item, color)
  const ownSource: CardSource = localColorSource(item, fromKillerInk, confidence)
  const red = isHeavyFlow(item) || isRedInk(lab, match?.families)
  if (match) {
    const card: InkCard = { ...catalogCard(match, target, 'propia', lab, color), name: item.name, brand: item.brand, itemId: item.id, assigned, red }
    // El hex de una tinta añadida a mano o importada lo indicaste tú aunque coincida con la carta (Azalea #E87694 de
    // una copia anterior, sin `hexSource`): solo es dato del catálogo si se tomó de él (`hexSource: 'catalogo'`).
    if (item.hexSource === 'propia' || color !== match.approxHex || (!fromKillerInk && item.hexSource !== 'catalogo')) {
      card.source = ownSource
      card.sourceUrl = null
      card.confidence = confidence
      card.note = undefined
    }
    if (!fromKillerInk) {
      card.euVersion = false
      // B21: si su equivalente del catálogo está restringido, se conservan los dos avisos.
      card.reach = card.reach === 'restringida' ? 'añadida-restringida' : 'añadida'
    }
    return card
  }
  const score = deltaE2000(target, lab)
  return {
    kind: 'propia', name: item.name, brand: item.brand, hex: color, lab, score,
    badge: similarityBadge(score), percent: similarityPercent(score),
    source: ownSource, sourceUrl: null, pigments: null, pigmentsStatus: 'desconocido', pigmentsUrl: null,
    euVersion: fromKillerInk, reach: fromKillerInk ? undefined : 'añadida', red,
    shopUrl: httpUrl(item.searchUrl) ?? (fromKillerInk ? KILLER_INK_SEARCH + encodeURIComponent(`${item.brand} ${item.name}`) : undefined),
    itemId: item.id, assigned, ...confidence && { confidence }, ...swatches(lab),
  }
}

function localColorSource(
  item: InventoryItem, fromKillerInk = item.origin === 'owned' || addedFromCatalog(item),
  confidence = item.approxHex && localConfidence(item, item.approxHex),
): CardSource {
  return item.hexSource !== 'propia' && (fromKillerInk || confidence) ? 'estimado' : 'propia'
}

const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const words = (text: string) => normalize(text).split(/[^a-z0-9]+/).filter(Boolean)

export interface ZoneCardOptions {
  rows: readonly PaletteRow[]
  map: Pick<FragmentMap, 'fragments'>
  items: readonly InventoryItem[]
  catalog: readonly CatalogInk[]
  excluded?: ReadonlySet<string>
  /** Inventario completo para recuperar elecciones registradas y excluir botes propios de las compras. */
  inventory?: readonly InventoryItem[]
}

/**
 * Prepara lo común a todas las cartas (tintas con su color de referencia, candidatos del catálogo, % de
 * cada zona) y devuelve la función que construye la carta de una capa con la elección de Neptali. Así el
 * store puede rehacer solo las capas cuya elección cambió (ver ComparisonStore.cards).
 */
export function zoneCardBuilder(options: ZoneCardOptions): (row: PaletteRow, position: number, chosen?: LayerInk) => ZoneCard | undefined {
  const { rows, map, items, catalog, excluded, inventory } = options
  const references = withCatalogReferences(items, catalog)
  // El mismo motor (y la misma caché) que el cuentagotas y la comparación: misma recomendación por capa.
  const engine = suggestionEngine(references)
  const allReferences = inventory ? withCatalogReferences(inventory, catalog) : references
  const recorded = suggestionEngine(allReferences)
  const byId = new Map(catalog.map((ink) => [ink.id, ink]))
  const byKey = catalogByKey(catalog)
  const forSale = catalogCandidates(catalog, references, excluded, inventory).filter(({ owned }) => !owned)
  const shares = zoneShares(rows, map)

  return (row, position, chosen) => {
    if (isPaperLayer(row.entry)) return
    const suggestion = engine.suggest(row.entry)
    const { target, neutral } = suggestion
    const grayWash = grayUsesWash(row.entry)
    // Elección de Neptali: un bote, una mezcla (lavado o mezcla de color) o la reserva de piel.
    const kind: ZoneChoice['kind'] | undefined = !chosen ? undefined
      : !chosen.components.length ? 'reserva' : chosen.components.length === 1 ? 'tinta' : 'mezcla'
    const chosenBottle = kind === 'tinta' ? recorded.bottles.find(({ item }) => item.id === chosen!.components[0].id) : undefined
    const chosenMix = kind === 'mezcla' ? recorded.componentsMix(target, chosen!.components) : undefined
    const ignored = (kind === 'tinta' && !chosenBottle) || (kind === 'mezcla' && !chosenMix)
    const choice: ZoneChoice | undefined = kind && { label: chosen!.label, kind, ignored }

    // Si gana el lavado, el bote más parecido (incluido el blanco) se muestra como alternativa.
    const best = chosenBottle ?? (suggestion.mixWins ? suggestion.bottles[0] : suggestion.bestBottle) ?? suggestion.bottles[0]
    const own = best && {
      ...ownCard(best.item, best.hex, best.lab, target, catalogMatch(best.item, byId, byKey), !!chosenBottle),
      ...grayWash && !chosenBottle && (suggestion.mixWins || best !== suggestion.bestBottle) && { alternative: true },
    }

    // Mezcla: la anotada por Neptali; si no, la del motor (lavado preparado en las capas neutras y mezcla
    // por gotas de colores propios en las demás).
    const mix: DropMix | undefined = chosenMix ?? suggestion.mix
    // La elegida se muestra siempre; una sugerida, solo si mejora la tinta sola en MIN_GAIN.
    const single = chosenBottle ? own!.score : suggestion.bestBottle?.score ?? Infinity
    const showMix = !!mix && (!!chosenMix || (chosenBottle ? single - mix.score >= MIN_GAIN : suggestion.mixWins))
    const ownBest = Math.min(single, showMix && mix ? mix.score : Infinity)
    // Alergia: una mezcla con un componente rojo (p. ej. 2 Gold Member + 1 Heavy Flow) también lleva el aviso.
    const mixHasRed = (drops: DropMix) => drops.parts.some(({ ink }) => {
      if (!ink.lab) return false
      const item = allReferences.find(({ id }) => id === ink.id) ?? OWNED_ITEMS.find(({ id }) => id === ink.id)
      return (item && isHeavyFlow(item)) || isRedInk(ink.lab, item && catalogMatch(item, byId, byKey)?.families)
    })

    // Por comprar: la tinta del catálogo más parecida, si mejora lo propio en MIN_GAIN ΔE00.
    let buy: CatalogInk | undefined
    let buyScore = Infinity
    for (const candidate of forSale) {
      if (neutral && chroma(candidate.lab) >= NEUTRAL_CHROMA) continue
      if (grayWash && candidate.white) continue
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
        mix, from: single, to: mix.score, badge: similarityBadge(mix.score), percent: similarityPercent(mix.score),
        ...chosenMix && { assigned: true }, ...mixHasRed(mix) && { red: true },
      } : undefined,
      // Otro negro u otro blanco del catálogo nunca es «Por comprar» frente al propio (ver sameNeutralExtreme).
      buy: buy && ownBest - buyScore >= MIN_GAIN && !(own && !own.alternative && sameNeutralExtreme(own.lab, buy.approxLab))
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
  return zone.own && !zone.own.alternative ? zone.own.name : 'Sin tinta propia recomendada'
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
export function cardNotes(zone: Pick<ZoneCard, 'mix' | 'choice'>, card: Pick<InkCard, 'kind' | 'assigned' | 'alternative' | 'note' | 'red' | 'euVersion' | 'reach'>): string[] {
  const notes: string[] = []
  if (card.assigned) notes.push('Tu elección para esta capa')
  if (card.alternative) notes.push('Tinta alternativa para esta capa')
  if (card.note) notes.push(card.note)
  if (card.kind === 'propia') {
    const choice = zoneChoiceNote(zone)
    if (choice) notes.push(choice)
    if (zone.mix) notes.push(`${dropMixText(zone.mix.mix)} · ${mixGainText(zone.mix)}`)
  }
  if (card.red || (card.kind === 'propia' && zone.mix?.red)) notes.push(ALLERGY_NOTE)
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
    fromCatalog: true, hexSource: 'catalogo',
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
  /** Nota sobre la fuente del color del catálogo. */
  note?: string
  /** Nombre que le diste a tu bote, si no es el del catálogo (también se busca por él). */
  localName?: string
  /** Tamaño y SKU, cuando tienes varias presentaciones del mismo producto. */
  presentation?: string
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
  for (const item of mine) {
    if (item.catalogId) continue
    const key = inkKey(item.brand, item.name)
    if (!byKey.has(key)) byKey.set(key, item)
  }
  // Varias presentaciones del mismo producto (15 ml y 30 ml): cada fila muestra su tamaño y su SKU.
  const productKey = (item: InventoryItem) => item.catalogId ? 'cat:' + item.catalogId : 'key:' + inkKey(item.brand, item.name)
  const perProduct = new Map<string, number>()
  for (const item of mine) perProduct.set(productKey(item), (perProduct.get(productKey(item)) ?? 0) + 1)
  const presentation = (item: InventoryItem) =>
    (perProduct.get(productKey(item)) ?? 0) > 1 ? [item.size, item.sku].filter(Boolean).join(' · ') || undefined : undefined
  const used = new Set<string>()
  const rows: InkRow[] = catalog.map((ink) => {
    const item = byCatalogId.get(ink.id) ?? byKey.get(inkKey(ink.brand, ink.name))
    if (item) used.add(item.id)
    // Un bote propio con otro color (tabla a mano, color indicado por ti) muestra el suyo, sin la fuente del catálogo.
    const own = item?.approxHex && (item.hexSource === 'propia' || item.approxHex.toUpperCase() !== ink.approxHex)
      ? item.approxHex.toUpperCase() : undefined
    return {
      key: ink.id, name: ink.name, brand: ink.brand, line: ink.line, hex: own ?? ink.approxHex,
      source: own ? localColorSource(item!) : ink.source,
      owned: !!item, locked: !!item && lockedIds.has(item.id), catalog: ink, item, note: own ? undefined : ink.note,
      ...item && item.name !== ink.name && { localName: item.name },
      ...item && presentation(item) && { presentation: presentation(item) },
    }
  })
  for (const item of mine) {
    if (used.has(item.id)) continue
    rows.push({
      key: item.id, name: item.name, brand: item.brand, hex: item.approxHex,
      source: localColorSource(item),
      owned: true, locked: lockedIds.has(item.id), item,
      ...presentation(item) && { presentation: presentation(item) },
    })
  }
  return rows
}

/** Filtro de la página «Mis tintas»: texto (marca, nombre, tu nombre, línea, tamaño y SKU), marca exacta y «solo las mías». */
export function filterInkRows(rows: readonly InkRow[], query: string, brand = '', onlyMine = false): InkRow[] {
  const terms = words(query)
  return rows.filter((row) => (!onlyMine || row.owned) && (!brand || row.brand === brand) &&
    terms.every((term) => normalize(
      `${row.brand} ${row.name} ${row.localName ?? ''} ${row.line ?? ''} ${row.presentation ?? ''} ${row.item?.sku ?? ''}`,
    ).includes(term)))
}

/** «Dato» de la carta (pantalla y PNG): la fuente y, si es baja, la confianza. */
export const sourceText = (card: Pick<InkCard, 'source' | 'confidence'>) =>
  SOURCE_LABEL[card.source] + (card.confidence === 'baja' ? ' · confianza baja' : '')

export const SOURCE_LABEL: Record<CardSource, string> = {
  'carta-oficial': 'Carta oficial',
  'foto-oficial': 'Foto oficial (aprox.)',
  estimado: 'Estimado',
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
