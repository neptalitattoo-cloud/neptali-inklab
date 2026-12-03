import { cleanSpecks } from './cleanup'
import { hexToRgb, neutralHex } from './color-space'
import { visitNeighbors } from './grid'
import { pixelArea } from './model'
import type { Fragment, FragmentMap, Lab, Mode, Settings } from './model'
import { quantizeColor, quantizeGray } from './quantize'
import type { Quantized, Raster } from './quantize'

export function segment({ indices, palette }: Quantized, width: number, height: number, widthCm: number): FragmentMap {
  const size = width * height
  const labels = new Uint32Array(size)
  const queue = new Uint32Array(size)
  const fragments: Fragment[] = []
  const mm2 = pixelArea(widthCm, width)

  for (let first = 0; first < size; first++) {
    const paletteIndex = indices[first]
    if (paletteIndex < 0 || labels[first]) continue
    const labelIndex = fragments.length + 1
    let tail = 0
    const enqueue = (i: number) => {
      if (labels[i] || indices[i] !== paletteIndex) return
      labels[i] = labelIndex
      queue[tail++] = i
    }
    enqueue(first)
    let sumX = 0, sumY = 0
    let minX = width, minY = height, maxX = 0, maxY = 0
    for (let head = 0; head < tail; head++) {
      const current = queue[head]
      const x = current % width, y = Math.floor(current / width)
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
      sumX += x + 0.5
      sumY += y + 0.5
      visitNeighbors(current, width, size, enqueue)
    }

    const centroid = { x: sumX / tail, y: sumY / tail }
    const centerIndex = Math.floor(centroid.y) * width + Math.floor(centroid.x)
    let label = centroid
    if (labels[centerIndex] !== labelIndex) {
      let nearest = Infinity
      for (let i = 0; i < tail; i++) {
        const x = queue[i] % width + 0.5, y = Math.floor(queue[i] / width) + 0.5
        const squared = (x - centroid.x) ** 2 + (y - centroid.y) ** 2
        if (squared < nearest) {
          nearest = squared
          label = { x, y }
        }
      }
    }

    fragments.push({
      id: 'F-' + String(labelIndex).padStart(4, '0'),
      paletteIndex,
      pixelCount: tail,
      areaMm2: tail * mm2,
      bbox: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
      centroid,
      label,
    })
  }
  return { width, height, labels, fragments, palette }
}

export function buildMap(raster: Raster, mode: Mode, settings: Settings, widthCm: number, accents?: Uint8Array, paper?: Lab): FragmentMap {
  const { width, height } = raster
  const { indices, palette } = mode === 'grises'
    ? quantizeGray(raster, settings.grayLimit, settings.smoothing)
    : quantizeColor(raster, settings.colorLimit, settings.ignoreWhite, undefined, paper)
  if (mode === 'grises' && accents) {
    const color = quantizeColor(raster, settings.colorLimit, false, accents)
    for (let i = 0; i < indices.length; i++) {
      if (color.indices[i] >= 0) indices[i] = color.indices[i] + palette.length
    }
    palette.push(...color.palette)
  }
  const protectedIndex = palette.findIndex((entry) => entry.kind === 'gris' && entry.value === 0)
  const cleaned = cleanSpecks(indices, width, pixelArea(widthCm, width), settings.minAreaMm2, protectedIndex)
  return segment({ indices: cleaned, palette }, width, height, widthCm)
}

export function fragmentAt(map: FragmentMap, x: number, y: number) {
  if (x >= 0 && x < map.width && y >= 0 && y < map.height) {
    return map.fragments[map.labels[Math.floor(y) * map.width + Math.floor(x)] - 1]
  }
}

export function mapPixels(map: FragmentMap, original: Uint8ClampedArray, grayscale = false): Uint8ClampedArray<ArrayBuffer> {
  const { labels, palette, fragments } = map
  const rgba = new Uint8ClampedArray(labels.length * 4)
  const rgb = palette.map((entry) => hexToRgb(grayscale && entry.kind === 'color' ? neutralHex(entry.lab.l) : entry.hex))
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue
    const color = rgb[fragments[labels[i] - 1].paletteIndex]
    rgba[i * 4] = color[0]
    rgba[i * 4 + 1] = color[1]
    rgba[i * 4 + 2] = color[2]
    rgba[i * 4 + 3] = original[i * 4 + 3]
  }
  return rgba
}
