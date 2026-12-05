import type { FragmentMap } from './core/model'
import { stencilMask, stencilRgba } from './core/stencil'
import { rasterCanvas, releaseCanvas } from './image'

/** Lienzo del esténcil (contornos de las capas en negro sobre blanco) del tamaño del mapa. */
export function stencilCanvas(map: FragmentMap): HTMLCanvasElement {
  const canvas = rasterCanvas(map.width, map.height)
  canvas.getContext('2d')!.putImageData(new ImageData(stencilRgba(stencilMask(map)), map.width, map.height), 0, 0)
  return canvas
}

const DIM = 1
const DONE = 2
const SELECTED = 4

function rgba(r: number, g: number, b: number, a: number) {
  return new Uint32Array(Uint8Array.of(r, g, b, a).buffer)[0]
}

const dim = rgba(27, 24, 21, 135)
const red = rgba(255, 80, 80, 89)
// Red at 35% over the 53% dimming layer, precomposited for the single overlay.
const dimRed = rgba(142, 52, 51, 177)
const edge = rgba(255, 135, 80, 255)
const veil = rgba(255, 245, 220, 76)

export class LayerMasks {
  private overlay?: HTMLCanvasElement
  private selected?: number
  private done = new Set<number>()

  constructor(private readonly map: FragmentMap) {}

  update(selected: number | undefined, done: Set<number>) {
    if (selected === this.selected && done.size === this.done.size && [...done].every((index) => this.done.has(index))) return
    this.selected = selected
    this.done = done
    if (selected === undefined && !done.size) return

    const { width, height, labels, fragments, palette } = this.map
    this.overlay ??= rasterCanvas(width, height)
    const context = this.overlay.getContext('2d')!
    const image = context.createImageData(width, height)
    const pixels = new Uint32Array(image.data.buffer)
    const flags = new Uint8Array(fragments.length + 1)
    if (selected !== undefined) flags[0] = DIM
    for (const [i, { paletteIndex }] of fragments.entries()) {
      if (done.has(paletteIndex)) flags[i + 1] = DONE
      if (paletteIndex === selected) flags[i + 1] |= SELECTED
      else if (selected !== undefined) flags[i + 1] |= DIM
    }
    const tone = selected === undefined ? undefined : palette[selected]
    const dark = tone && (tone.kind === 'color' ? tone.lab.l < 50 : tone.value > 5)
    const outline = Math.max(1, Math.round(Math.max(width, height) / 1000))
    for (let i = 0; i < labels.length; i++) {
      const flag = flags[labels[i]]
      if (!(flag & SELECTED)) {
        pixels[i] = flag === (DIM | DONE) ? dimRed : flag === DIM ? dim : flag === DONE ? red : 0
        continue
      }
      const x = i % width, y = Math.floor(i / width)
      const boundary = x < outline || x >= width - outline || y < outline || y >= height - outline ||
        !(flags[labels[i - outline]] & SELECTED) || !(flags[labels[i + outline]] & SELECTED) ||
        !(flags[labels[i - outline * width]] & SELECTED) || !(flags[labels[i + outline * width]] & SELECTED)
      pixels[i] = boundary ? edge : flag & DONE ? red : dark ? veil : 0
    }
    context.putImageData(image, 0, 0)
  }

  draw(ctx: CanvasRenderingContext2D) {
    if (this.overlay && (this.selected !== undefined || this.done.size)) ctx.drawImage(this.overlay, 0, 0)
  }

  release() {
    releaseCanvas(this.overlay)
  }
}
