import { rgbToLab } from './color-space'
import { borderMask, visitBorder, visitNeighbors } from './grid'
import { pixelArea } from './model'
import type { Lab, ModeDetection } from './model'
import { matchesPaper, MIN_PAPER_LIGHTNESS, VISIBLE_ALPHA, type Raster } from './quantize'

const THUMBNAIL_LIMIT = 256
const CHROMA_THRESHOLD = 18
export const COLOR_SHARE_THRESHOLD = 0.04
const ACCENT_SHARE_THRESHOLD = 0.003
const MIN_ACCENT_MM2 = 1
const PAPER_EDGE_SHARE = 0.6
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

function isTinted(hues: number[], chromas: number[]): boolean {
  if (!hues.length) return false
  chromas.sort((a, b) => a - b)
  if (chromas[Math.ceil(chromas.length * 0.9) - 1] >= 33) return false
  hues.sort((a, b) => a - b)
  const span = Math.ceil(hues.length * 0.95) - 1
  return hues.some((start, i) => {
    const end = i + span
    const hue = end < hues.length ? hues[end] : hues[end - hues.length] + 360
    return hue - start <= 25
  })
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
  visitBorder(width, height, (i) => {
    edgePixels++
    const lab = labs[i]
    if (!lab) return
    if (lab.l >= MIN_PAPER_LIGHTNESS) edge.push(lab)
  })
  let paper: Lab | undefined
  if (edgePixels && edge.length / edgePixels >= PAPER_EDGE_SHARE) {
    const estimate = { l: median(edge.map(({ l }) => l)), a: median(edge.map(({ a }) => a)), b: median(edge.map(({ b }) => b)) }
    if (edge.filter((lab) => matchesPaper(lab, estimate)).length / edgePixels >= PAPER_EDGE_SHARE) paper = estimate
  }
  const balance = paper ?? NEUTRAL
  const background = borderMask(width, height, (i) => {
    const lab = labs[i]
    return !lab || (!!paper && matchesPaper(lab, paper))
  })
  const hues: number[] = []
  const chromas: number[] = []
  const chromatic = new Uint8Array(size)
  let counted = 0
  for (const [i, lab] of labs.entries()) {
    if (!lab || background[i]) continue
    counted++
    const { a, b } = balancedChroma(lab, balance)
    const chroma = Math.hypot(a, b)
    if (chroma <= CHROMA_THRESHOLD) continue
    chromatic[i] = 1
    hues.push(Math.atan2(b, a) * 180 / Math.PI)
    chromas.push(chroma)
  }
  const colorShare = counted ? hues.length / counted : 0
  const tinted = colorShare >= COLOR_SHARE_THRESHOLD && isTinted(hues, chromas)
  const detection: ModeDetection = {
    mode: colorShare >= COLOR_SHARE_THRESHOLD && !tinted ? 'color' : 'grises',
    colorShare,
    paperBackground: !!paper,
    paper,
  }
  const mm2 = pixelArea(widthCm, width) * aspect * width / height
  const accents = colorShare >= ACCENT_SHARE_THRESHOLD && colorShare < COLOR_SHARE_THRESHOLD &&
    retainAccentSpots(chromatic, width, MIN_ACCENT_MM2 / mm2) ? chromatic : undefined
  return { ...detection, accents, balance }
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
