import { deltaE2000, hexToRgb, labDistanceSquared, labToHex, lightness, neutralHex, rgbToLab } from './color-space'
import { borderMask, visitNeighbors } from './grid'
import type { Lab, PaletteEntry } from './model'

export interface Raster {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface Quantized {
  // -1 denotes pixels outside the motif. All real indices fit in an Int8Array.
  indices: Int8Array
  palette: PaletteEntry[]
}

export const VISIBLE_ALPHA = 128

export function grayAnchors(limit: number): number[] {
  return Array.from({ length: limit }, (_, i) => (10 * i) / (limit - 1))
}

export function grayIndex(l: number, limit: number): number {
  const position = (1 - l / 100) * (limit - 1)
  // Exact half steps go to the lighter anchor. Tolerance covers binary rounding.
  return Math.max(0, Math.min(limit - 1, Math.ceil(position - 0.5 - 1e-10)))
}

export function quantizeGray({ data, width, height }: Raster, limit: number, smoothing: boolean): Quantized {
  const palette = grayAnchors(limit).map((value): PaletteEntry => ({
    kind: 'gris', value, hex: neutralHex(100 - value * 10),
  }))
  const size = width * height
  const indices = new Int8Array(size).fill(-1)
  if (!smoothing) {
    for (let i = 0; i < size; i++) {
      const offset = i * 4
      if (data[offset + 3] >= VISIBLE_ALPHA) indices[i] = grayIndex(lightness(data[offset], data[offset + 1], data[offset + 2]), limit)
    }
    return { indices, palette }
  }

  const levels = new Float64Array(size).fill(-1)
  for (let i = 0; i < size; i++) {
    const offset = i * 4
    if (data[offset + 3] >= VISIBLE_ALPHA) levels[i] = lightness(data[offset], data[offset + 1], data[offset + 2])
  }

  // A cross median with a 12 L* range gate preserves hard edges and the alpha boundary.
  const neighbors: number[] = []
  for (let i = 0; i < size; i++) {
    const center = levels[i]
    if (center < 0) continue
    neighbors.length = 1
    neighbors[0] = center
    visitNeighbors(i, width, size, (neighbor) => {
      const level = levels[neighbor]
      if (level >= 0 && Math.abs(center - level) <= 12) neighbors.push(level)
    })
    if (neighbors.length >= 3) neighbors.sort((a, b) => a - b)
    const smoothed = neighbors.length >= 3 ? neighbors[Math.floor((neighbors.length - 1) / 2)] : center
    indices[i] = grayIndex(smoothed, limit)
  }
  return { indices, palette }
}

// Photographed paper is rarely #FFFFFF: accept very light, almost neutral pixels (L* ≥ 88, C*ab < 6).
const PAPER_LIGHTNESS = 88
const PAPER_CHROMA = 6
export function isPaper(r: number, g: number, b: number): boolean {
  if (r === 255 && g === 255 && b === 255) return true
  const lab = rgbToLab(r, g, b)
  return lab.l >= PAPER_LIGHTNESS && Math.hypot(lab.a, lab.b) < PAPER_CHROMA
}

export const MIN_PAPER_LIGHTNESS = 80
const PAPER_DISTANCE = 7

export function matchesPaper(lab: Lab, paper: Lab): boolean {
  return lab.l >= MIN_PAPER_LIGHTNESS && deltaE2000(lab, paper) < PAPER_DISTANCE
}

export function paperMask({ data, width, height }: Raster, paper?: Lab): Uint8Array {
  const matchesByRgb = new Map<number, boolean>()
  return borderMask(width, height, (i) => {
    const j = i * 4
    if (data[j + 3] < VISIBLE_ALPHA) return true
    const r = data[j], g = data[j + 1], b = data[j + 2]
    const rgb = (r << 16) | (g << 8) | b
    const cached = matchesByRgb.get(rgb)
    if (cached !== undefined) return cached
    const matches = paper ? matchesPaper(rgbToLab(r, g, b), paper) : isPaper(r, g, b)
    if (matchesByRgb.size < 4096) matchesByRgb.set(rgb, matches)
    return matches
  })
}

const CHANNELS = ['l', 'a', 'b'] as const
type LabChannel = (typeof CHANNELS)[number]
type ColorPoint = { lab: Lab; count: number }
type Box = { points: ColorPoint[]; weight: number; channel: LabChannel; range: number }
const BUCKETS = 32 ** 3
const bucket = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)

function makeBox(points: ColorPoint[]): Box {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  let weight = 0
  for (const { lab, count } of points) {
    weight += count
    for (const [index, channel] of CHANNELS.entries()) {
      min[index] = Math.min(min[index], lab[channel])
      max[index] = Math.max(max[index], lab[channel])
    }
  }
  const ranges = max.map((value, i) => value - min[i])
  const range = Math.max(...ranges)
  return { points, weight, range, channel: CHANNELS[ranges.indexOf(range)] }
}

function medianCut(points: ColorPoint[], limit: number): Lab[] {
  if (!points.length) return []
  const boxes = [makeBox(points)]
  while (boxes.length < limit) {
    let candidate = -1
    let best = -1
    for (const [index, box] of boxes.entries()) {
      const score = box.range * Math.sqrt(box.weight)
      if (box.points.length > 1 && score > best) {
        best = score
        candidate = index
      }
    }
    if (candidate < 0) break
    const { points: members, channel, weight } = boxes[candidate]
    members.sort((a, b) => a.lab[channel] - b.lab[channel])
    let split = 0, running = 0
    do {
      running += members[split++].count
    } while (running < weight / 2 && split < members.length - 1)
    boxes.splice(candidate, 1, makeBox(members.slice(0, split)), makeBox(members.slice(split)))
  }
  return boxes.map(({ points: members, weight }) => {
    const sum = { l: 0, a: 0, b: 0 }
    for (const { lab, count } of members) {
      for (const channel of CHANNELS) sum[channel] += lab[channel] * count
    }
    return { l: sum.l / weight, a: sum.a / weight, b: sum.b / weight }
  })
}

const colorEntry = (hex: string): Extract<PaletteEntry, { kind: 'color' }> =>
  ({ kind: 'color', hex, lab: rgbToLab(...hexToRgb(hex)) })

function mergeColors(entries: ReturnType<typeof colorEntry>[], counts: Uint32Array) {
  const representatives: number[] = []
  const remap = entries.map(() => -1)
  // Keep the color that covered the most pixels. The original index breaks ties.
  const byWeight = entries.map((_, i) => i).filter((i) => counts[i])
    .sort((a, b) => counts[b] - counts[a] || a - b)
  for (const index of byWeight) {
    let closest = index
    let bestDistance = 3
    for (const other of representatives) {
      const distance = deltaE2000(entries[index].lab, entries[other].lab)
      if (distance < bestDistance) {
        closest = other
        bestDistance = distance
      }
    }
    if (closest === index) representatives.push(index)
    remap[index] = closest
  }
  representatives.sort((a, b) => a - b)
  const ranks = new Map(representatives.map((index, rank) => [index, rank]))
  return { palette: representatives.map((index) => entries[index]), remap: remap.map((index) => ranks.get(index) ?? -1) }
}

export function quantizeColor(raster: Raster, limit: number, ignoreWhite: boolean, include?: Uint8Array, estimatedPaper?: Lab): Quantized {
  const { data, width, height } = raster
  const size = width * height
  const paper = ignoreWhite ? paperMask(raster, estimatedPaper) : undefined
  const indices = new Int8Array(size).fill(-1)
  const exact = new Map<number, number>()
  const bins = new Uint32Array(BUCKETS * 4)
  for (let i = 0; i < size; i++) {
    const offset = i * 4
    if (data[offset + 3] < VISIBLE_ALPHA || paper?.[i] || (include && !include[i])) continue
    const r = data[offset], g = data[offset + 1], b = data[offset + 2]
    if (exact.size <= limit) {
      const rgb = (r << 16) | (g << 8) | b
      exact.set(rgb, (exact.get(rgb) ?? 0) + 1)
    }
    const j = bucket(r, g, b) * 4
    bins[j]++
    bins[j + 1] += r
    bins[j + 2] += g
    bins[j + 3] += b
  }

  // A drawing already within the cap starts with exact colors.
  if (exact.size <= limit) {
    const colors = [...exact.keys()].sort((a, b) => a - b)
    const entries = colors.map((rgb) => colorEntry('#' + rgb.toString(16).padStart(6, '0').toUpperCase()))
    const { palette, remap } = mergeColors(entries, Uint32Array.from(colors, (rgb) => exact.get(rgb)!))
    const indexByRgb = new Map(colors.map((rgb, i) => [rgb, remap[i]]))
    for (let i = 0; i < size; i++) {
      const j = i * 4
      if (data[j + 3] >= VISIBLE_ALPHA && !paper?.[i] && (!include || include[i])) {
        indices[i] = indexByRgb.get((data[j] << 16) | (data[j + 1] << 8) | data[j + 2])!
      }
    }
    return { indices, palette }
  }

  // Bounded histogram memory for photos. Median cut and nearest-center assignment use Lab (D65).
  const points: ColorPoint[] = []
  const occupied: number[] = []
  for (let i = 0; i < BUCKETS; i++) {
    const j = i * 4
    const count = bins[j]
    if (!count) continue
    const lab = rgbToLab(Math.round(bins[j + 1] / count), Math.round(bins[j + 2] / count), Math.round(bins[j + 3] / count))
    points.push({ lab, count })
    occupied.push(i)
  }
  // medianCut sorts its boxes in place; give it a copy so points[i] still matches occupied[i].
  const entries = [...new Set(medianCut(points.slice(), limit).map(labToHex))].sort().map(colorEntry)
  const byBucket = new Int8Array(BUCKETS)
  const counts = new Uint32Array(entries.length)
  for (const [i, { lab, count }] of points.entries()) {
    let nearest = 0, bestDistance = Infinity
    for (const [index, entry] of entries.entries()) {
      const distance = labDistanceSquared(lab, entry.lab)
      if (distance < bestDistance) {
        bestDistance = distance
        nearest = index
      }
    }
    byBucket[occupied[i]] = nearest
    counts[nearest] += count
  }
  const { palette, remap } = mergeColors(entries, counts)
  for (let i = 0; i < size; i++) {
    const j = i * 4
    if (data[j + 3] >= VISIBLE_ALPHA && !paper?.[i] && (!include || include[i])) {
      indices[i] = remap[byBucket[bucket(data[j], data[j + 1], data[j + 2])]]
    }
  }
  return { indices, palette }
}
