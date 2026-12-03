import { rgbToLab, hexToRgb } from './color-space'
import { getProgress, isPaperLayer } from './model'
import type { FragmentMap, LayerInk, PaletteEntry, Progress, Project, Status } from './model'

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

export function layerProgress(layers: readonly PaletteRow[], progress: Project['progress'], selected?: number) {
  const active = layers.filter(({ entry }) => !isPaperLayer(entry))
  const done = new Set<number>()
  for (const layer of active) if (layerStatus(layer, progress) === 'hecho') done.add(layer.index)
  const start = active.findIndex(({ index }) => index === selected)
  const next = active.slice(start + 1).find(({ index }) => !done.has(index)) ??
    (start > 0 ? active.slice(0, start).find(({ index }) => !done.has(index)) : undefined)
  return { done, total: active.length, next }
}

export function canUndoLayer(layer: PaletteRow, progress: Project['progress']) {
  return layer.zoneIds.some((id) => progress[id]?.beforeLayerCheck !== undefined)
}

export function setLayerDone(project: Project, layer: PaletteRow, order: number, done: boolean, ink?: LayerInk, at = new Date().toISOString()): Project {
  if (done ? isPaperLayer(layer.entry) || layerStatus(layer, project.progress) === 'hecho' : !canUndoLayer(layer, project.progress)) return project
  const progress = { ...project.progress }
  for (const id of layer.zoneIds) {
    const { status, beforeLayerCheck, ...work } = getProgress(project, id)
    if (done) {
      progress[id] = status === 'hecho' ? { ...work, status } : { ...work, status: 'hecho', beforeLayerCheck: status }
    } else if (beforeLayerCheck === 'pendiente' && !work.capId && !work.reserve && !work.assignment) {
      delete progress[id]
    } else if (beforeLayerCheck !== undefined) {
      progress[id] = { ...work, status: beforeLayerCheck }
    }
  }
  return {
    ...project, progress,
    log: [...project.log, {
      action: done ? 'hecho' : 'deshecho', layer: order, hex: layer.entry.hex,
      grayValue: layer.entry.kind === 'gris' ? layer.entry.value : null, zoneIds: layer.zoneIds, ink, at,
    }],
  }
}
