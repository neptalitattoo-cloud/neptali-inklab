import { rgbToLab } from './color-space'
import type { Mode } from './model'
import { isPaper } from './quantize'

export interface ModeDetection {
  mode: Mode
  /** Share of visible, non-paper pixels with clear chroma (0–1). */
  colorShare: number
  /** True when most of the outer edge is light, neutral paper (a photo or scan on white). */
  paperBackground: boolean
}

/** Chroma (C*ab) above which a pixel reads as colored rather than gray. */
export const CHROMA_THRESHOLD = 18
/** Share of colored pixels needed to call the design a color design. */
export const COLOR_SHARE_THRESHOLD = 0.04
/** Share of edge pixels that must be paper to ignore the background automatically. */
export const PAPER_EDGE_SHARE = 0.6

/**
 * Decide whether a design should open as a color map or a gray map.
 * Samples up to ~40k pixels, skips transparent pixels and near-white paper,
 * and counts how many have real chroma in CIELAB. JPEG noise and sepia scans
 * stay below the threshold; a design with colored areas exceeds it.
 */
export function detectMode(raster: { data: ArrayLike<number>; width: number; height: number }): ModeDetection {
  const { data, width, height } = raster
  const total = width * height
  const step = Math.max(1, Math.floor(Math.sqrt(total / 40_000)))
  let counted = 0
  let colored = 0
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4
      if (data[i + 3] < 128) continue
      const lab = rgbToLab(data[i], data[i + 1], data[i + 2])
      if (lab.l > 96) continue
      counted++
      if (Math.hypot(lab.a, lab.b) > CHROMA_THRESHOLD) colored++
    }
  }
  const colorShare = counted ? colored / counted : 0
  let edge = 0
  let paper = 0
  const visit = (x: number, y: number) => {
    const i = (y * width + x) * 4
    edge++
    if (data[i + 3] < 128 || isPaper(data[i], data[i + 1], data[i + 2])) paper++
  }
  for (let x = 0; x < width; x += step) { visit(x, 0); visit(x, height - 1) }
  for (let y = 0; y < height; y += step) { visit(0, y); visit(width - 1, y) }
  return {
    mode: colorShare >= COLOR_SHARE_THRESHOLD ? 'color' : 'grises',
    colorShare,
    paperBackground: edge > 0 && paper / edge >= PAPER_EDGE_SHARE,
  }
}
