import { rgbToLab } from './color-space'
import { borderMask, visitBorder, visitNeighbors } from './grid'
import { pixelArea } from './model'
import type { Lab, ModeDetection } from './model'
import { isPaper, VISIBLE_ALPHA, type Raster } from './quantize'

const THUMBNAIL_LIMIT = 256
const CHROMA_THRESHOLD = 18
const COLOR_SHARE_THRESHOLD = 0.04
const ACCENT_SHARE_THRESHOLD = 0.003
const MIN_ACCENT_MM2 = 1
const PAPER_EDGE_SHARE = 0.6
const MIN_PAPER_LIGHTNESS = 80
const PAPER_TOLERANCE = 12
const NEUTRAL = { l: 100, a: 0, b: 0 }

function balancedChroma(lab: Lab, paper: Lab) {
  // The cast fades with lightness. Subtracting the full paper tint would color black ink.
  const strength = Math.min(1, lab.l / paper.l)
  return { a: lab.a - paper.a * strength, b: lab.b - paper.b * strength }
}

export function detectionThumbnail(raster: Raster): Raster {
  const scale = THUMBNAIL_LIMIT / Math.max(raster.width, raster.height)
  if (scale >= 1) return raster
  const width = Math.max(1, Math.round(raster.width * scale))
  const height = Math.max(1, Math.round(raster.height * scale))
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const top = Math.ceil(y * raster.height / height)
    const bottom = Math.ceil((y + 1) * raster.height / height)
    for (let x = 0; x < width; x++) {
      const left = Math.ceil(x * raster.width / width)
      const right = Math.ceil((x + 1) * raster.width / width)
      let r = 0, g = 0, b = 0, weight = 0
      for (let row = top; row < bottom; row++) {
        for (let col = left; col < right; col++) {
          const i = (row * raster.width + col) * 4
          const alpha = raster.data[i + 3]
          if (alpha < VISIBLE_ALPHA) continue
          r += raster.data[i] * alpha
          g += raster.data[i + 1] * alpha
          b += raster.data[i + 2] * alpha
          weight += alpha
        }
      }
      if (!weight) continue
      const i = (y * width + x) * 4
      data[i] = r / weight
      data[i + 1] = g / weight
      data[i + 2] = b / weight
      data[i + 3] = weight / ((right - left) * (bottom - top))
    }
  }
  return { data, width, height }
}

function median(values: number[]): number {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2
}

function singleHue(hues: number[]): boolean {
  hues.sort((a, b) => a - b)
  let largestGap = hues[0] + 360 - hues[hues.length - 1]
  for (let i = 1; i < hues.length; i++) largestGap = Math.max(largestGap, hues[i] - hues[i - 1])
  return 360 - largestGap < 20
}

function retainAccentSpots(mask: Uint8Array, width: number, minPixels: number): boolean {
  const queue = new Uint32Array(mask.length)
  let tail = 0
  const enqueue = (i: number) => {
    if (mask[i] !== 1) return
    mask[i] = 2
    queue[tail++] = i
  }
  let recovered = false
  for (let first = 0; first < mask.length; first++) {
    if (mask[first] !== 1) continue
    tail = 0
    enqueue(first)
    for (let head = 0; head < tail; head++) visitNeighbors(queue[head], width, mask.length, enqueue)
    if (tail >= minPixels) recovered = true
    else for (let i = 0; i < tail; i++) mask[queue[i]] = 0
  }
  return recovered
}

export function detectMode({ data, width, height }: Raster, widthCm = 7, aspect = height / width) {
  const size = width * height
  const labs = Array.from({ length: size }, (_, i) => {
    const offset = i * 4
    return data[offset + 3] < VISIBLE_ALPHA ? undefined : rgbToLab(data[offset], data[offset + 1], data[offset + 2])
  })
  const edge: Lab[] = []
  let edgePixels = 0
  let neutralPaper = 0
  visitBorder(width, height, (i) => {
    edgePixels++
    const lab = labs[i]
    if (!lab) return
    if (lab.l >= MIN_PAPER_LIGHTNESS) edge.push(lab)
    if (isPaper(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])) neutralPaper++
  })
  const paper = edge.length && edge.length / edgePixels >= PAPER_EDGE_SHARE
    ? { l: median(edge.map(({ l }) => l)), a: median(edge.map(({ a }) => a)), b: median(edge.map(({ b }) => b)) }
    : undefined
  const matchesPaper = (lab: Lab) => !!paper && lab.l >= MIN_PAPER_LIGHTNESS &&
    Math.hypot(lab.l - paper.l, lab.a - paper.a, lab.b - paper.b) < PAPER_TOLERANCE
  const balanced = paper && edge.filter(matchesPaper).length / edgePixels >= PAPER_EDGE_SHARE ? paper : NEUTRAL
  const background = borderMask(width, height, (i) => !labs[i] || (balanced !== NEUTRAL && matchesPaper(labs[i]!)))
  const hues: number[] = []
  const chromatic = new Uint8Array(size)
  let counted = 0
  for (const [i, lab] of labs.entries()) {
    if (!lab || background[i]) continue
    counted++
    const { a, b } = balancedChroma(lab, balanced)
    if (Math.hypot(a, b) <= CHROMA_THRESHOLD) continue
    chromatic[i] = 1
    hues.push(Math.atan2(b, a) * 180 / Math.PI)
  }
  const colorShare = counted ? hues.length / counted : 0
  // A dominant narrow hue reads as a tint. Isolated colored marks still count as color.
  const tinted = colorShare >= 0.5 && singleHue(hues)
  const detection: ModeDetection = {
    mode: colorShare >= COLOR_SHARE_THRESHOLD && !tinted ? 'color' : 'grises',
    colorShare,
    paperBackground: edgePixels > 0 && neutralPaper / edgePixels >= PAPER_EDGE_SHARE,
  }
  const mm2 = pixelArea(widthCm, width) * aspect * width / height
  const accents = colorShare >= ACCENT_SHARE_THRESHOLD && colorShare < COLOR_SHARE_THRESHOLD &&
    retainAccentSpots(chromatic, width, MIN_ACCENT_MM2 / mm2) ? chromatic : undefined
  return { ...detection, accents, balance: balanced }
}

export function expandAccents(raster: Raster, thumbnail: Raster, accents: Uint8Array, balance: Lab) {
  const { data, width, height } = raster
  if (width === thumbnail.width && height === thumbnail.height) return accents
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y * thumbnail.height / height) * thumbnail.width
    for (let x = 0; x < width; x++) {
      if (!accents[row + Math.floor(x * thumbnail.width / width)]) continue
      const i = y * width + x
      const offset = i * 4
      if (data[offset + 3] < VISIBLE_ALPHA) continue
      const { a, b } = balancedChroma(rgbToLab(data[offset], data[offset + 1], data[offset + 2]), balance)
      if (Math.hypot(a, b) > CHROMA_THRESHOLD) mask[i] = 1
    }
  }
  return mask
}
