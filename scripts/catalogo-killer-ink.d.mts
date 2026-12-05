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
  source?: 'carta-oficial' | 'foto-oficial'
  sourceUrl?: string
  confidence?: 'alta' | 'media' | 'baja'
  line?: string
  note?: string
  pigments?: string[]
  pigmentsUrl?: string
  productUrl?: string
}
export function applyOfficial<T extends Record<string, unknown>>(inks: T[], official: { brands: Record<string, Record<string, OfficialEntry>> } | null): T[]
export function resolveSets(sets: Record<string, unknown>[], inks: Record<string, unknown>[]): { id: string; brand: string; name: string; inkIds: string[] }[]
