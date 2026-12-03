import { rgbToLab, hexToRgb } from './color-space'
import type { FragmentMap, PaletteEntry, Progress, Status } from './model'

export interface PaletteRow {
  index: number
  entry: PaletteEntry
  /** Share of the motif area (0–1). */
  share: number
  zones: number
  zoneIds: string[]
  largestId: string
}

/**
 * Palette entries in use, in tattoo application order: darkest first (by CIE L*),
 * with the share of the design and the biggest zone to jump to.
 */
export function applicationOrder(map: FragmentMap): PaletteRow[] {
  const rows = new Map<number, PaletteRow & { largest: number }>()
  let total = 0
  for (const fragment of map.fragments) {
    total += fragment.pixelCount
    const row = rows.get(fragment.paletteIndex)
    if (!row) {
      rows.set(fragment.paletteIndex, {
        index: fragment.paletteIndex, entry: map.palette[fragment.paletteIndex], share: fragment.pixelCount,
        zones: 1, zoneIds: [fragment.id], largestId: fragment.id, largest: fragment.pixelCount,
      })
    } else {
      row.share += fragment.pixelCount
      row.zones++
      row.zoneIds.push(fragment.id)
      if (fragment.pixelCount > row.largest) { row.largest = fragment.pixelCount; row.largestId = fragment.id }
    }
  }
  const lightness = (entry: PaletteEntry) => entry.kind === 'color' ? entry.lab.l : rgbToLab(...hexToRgb(entry.hex)).l
  return [...rows.values()]
    .map(({ largest: _largest, ...row }) => ({ ...row, share: total ? row.share / total : 0 }))
    .sort((a, b) => lightness(a.entry) - lightness(b.entry) || a.index - b.index)
}

export function layerStatus(layer: PaletteRow, progress: Readonly<Record<string, Progress>>): Status {
  if (layer.zoneIds.every((id) => progress[id]?.status === 'hecho')) return 'hecho'
  return layer.zoneIds.some((id) => progress[id]?.status === 'hecho' || progress[id]?.status === 'en curso')
    ? 'en curso' : 'pendiente'
}
