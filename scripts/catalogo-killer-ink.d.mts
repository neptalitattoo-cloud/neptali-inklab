// Tipos de lo que exporta catalogo-killer-ink.mjs (para las pruebas).
export interface EstimatedColor {
  hex: string
  keyword: string | null
  confidence: 'media' | 'baja'
  /** Familia principal: la primera de la tienda en la que cabe el color. */
  family: string
  /** La palabra clave no cabe en ninguna familia de la tienda: se mezcló hacia la familia. */
  contradicts: boolean
}

export function estimateColor(cleanName: string, families: readonly string[]): EstimatedColor
export function fitsFamily(hex: string, family: string): boolean
export function build(rawDir: string): { inks: Record<string, unknown>[]; sets: Record<string, unknown>[] }
export interface OfficialEntry {
  hex?: string
  /** Solo 'carta-oficial' o 'foto-oficial'; otro valor se avisa y el color queda estimado. */
  source?: string
  sourceUrl?: string
  confidence?: string
  line?: string
  note?: string
  pigments?: unknown
  pigmentsStatus?: string
  pigmentsUrl?: string
  productUrl?: string
  /** 'restringida' si la ficha de la versión de Killer Ink lo dice; por defecto 'ue-killer-ink'. */
  reach?: string
}
export type Official = { brands: Record<string, Record<string, OfficialEntry>> } | null
export function applyOfficial<T extends Record<string, unknown>>(inks: T[], official: Official, warn?: (message: string) => void): T[]
export function unmatchedOfficial(inks: { brand: string; name: string }[], official: Official): string[]
export function resolveSets(sets: Record<string, unknown>[], inks: Record<string, unknown>[]): { id: string; brand: string; name: string; inkIds: string[]; expectedCount: number | null }[]
