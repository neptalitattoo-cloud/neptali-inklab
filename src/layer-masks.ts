import type { FragmentMap } from './core/model'
import { rasterCanvas, releaseCanvas } from './image'

interface PixelGroup {
  x: number
  y: number
  right: number
  bottom: number
  count: number
  offset: number
  pixels: Uint32Array
}

// Keep exact masks, with an upper bound on the backing stores retained on iOS.
const MASK_CACHE_PIXELS = 5_000_000

export class LayerMasks {
  private readonly groups = new Map<number, PixelGroup>()
  private readonly masks = new Map<number, HTMLCanvasElement>()
  private cachedPixels = 0
  private dim?: HTMLCanvasElement
  private red?: HTMLCanvasElement
  private selected?: number
  private done = new Set<number>()

  constructor(private readonly map: FragmentMap) {
    for (const { paletteIndex, bbox, pixelCount } of map.fragments) {
      let group = this.groups.get(paletteIndex)
      if (!group) {
        group = { x: Infinity, y: Infinity, right: 0, bottom: 0, count: 0, offset: 0, pixels: new Uint32Array(0) }
        this.groups.set(paletteIndex, group)
      }
      group.x = Math.min(group.x, bbox.x)
      group.y = Math.min(group.y, bbox.y)
      group.right = Math.max(group.right, bbox.x + bbox.width)
      group.bottom = Math.max(group.bottom, bbox.y + bbox.height)
      group.count += pixelCount
    }
    for (const group of this.groups.values()) group.pixels = new Uint32Array(group.count)
    const byLabel = map.fragments.map(({ paletteIndex }) => this.groups.get(paletteIndex)!)
    for (let i = 0; i < map.labels.length; i++) {
      const group = byLabel[map.labels[i] - 1]
      if (group) group.pixels[group.offset++] = i
    }
  }

  private mask(index: number) {
    const { x, y, right, bottom, pixels } = this.groups.get(index)!
    let canvas = this.masks.get(index)
    this.masks.delete(index)
    if (!canvas) {
      const width = right - x, height = bottom - y
      while (this.cachedPixels + width * height > MASK_CACHE_PIXELS && this.masks.size) {
        const [oldIndex, old] = this.masks.entries().next().value!
        this.cachedPixels -= old.width * old.height
        releaseCanvas(old)
        this.masks.delete(oldIndex)
      }
      canvas = rasterCanvas(width, height)
      const context = canvas.getContext('2d')!
      const image = context.createImageData(width, height)
      const rgba = new Uint32Array(image.data.buffer)
      const red = new Uint32Array(Uint8Array.of(255, 80, 80, 255).buffer)[0]
      for (const pixel of pixels) {
        const col = pixel % this.map.width
        const row = Math.floor(pixel / this.map.width)
        rgba[(row - y) * width + col - x] = red
      }
      context.putImageData(image, 0, 0)
      this.cachedPixels += width * height
    }
    this.masks.set(index, canvas)
    return { canvas, x, y }
  }

  select(index: number | undefined) {
    if (this.selected === index) return
    this.selected = index
    if (index === undefined) return
    const { width, height } = this.map
    this.dim ??= rasterCanvas(width, height)
    const ctx = this.dim.getContext('2d')!
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = 'rgba(27, 24, 21, .53)'
    ctx.fillRect(0, 0, width, height)
    const { canvas, x, y } = this.mask(index)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.drawImage(canvas, x, y)
    ctx.globalCompositeOperation = 'source-over'
  }

  mark(done: Set<number>) {
    if (!this.done.size && !done.size) return
    this.red ??= rasterCanvas(this.map.width, this.map.height)
    const ctx = this.red.getContext('2d')!
    for (const index of this.done) {
      if (done.has(index)) continue
      const { canvas, x, y } = this.mask(index)
      ctx.globalCompositeOperation = 'destination-out'
      ctx.drawImage(canvas, x, y)
    }
    ctx.globalCompositeOperation = 'source-over'
    for (const index of done) {
      if (this.done.has(index)) continue
      const { canvas, x, y } = this.mask(index)
      ctx.drawImage(canvas, x, y)
    }
    this.done = done
  }

  draw(ctx: CanvasRenderingContext2D) {
    if (this.selected !== undefined && this.dim) ctx.drawImage(this.dim, 0, 0)
    if (this.done.size && this.red) {
      ctx.globalAlpha = .35
      ctx.drawImage(this.red, 0, 0)
    }
  }

  release() {
    for (const mask of this.masks.values()) releaseCanvas(mask)
    releaseCanvas(this.dim)
    releaseCanvas(this.red)
  }
}
