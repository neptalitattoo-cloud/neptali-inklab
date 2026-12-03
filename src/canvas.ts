import { DEFAULT_CAMERA } from './core/model'
import type { Camera, Fragment, Project } from './core/model'
import { fragmentAt } from './core/segment'
import { rasterCanvas } from './image'

type Point = { x: number; y: number }
type SafariGestureEvent = Event & { scale: number; clientX?: number; clientY?: number }
const WHEEL_IDLE_MS = 300

export class MotifCanvas {
  private readonly context: CanvasRenderingContext2D
  private readonly overlay = rasterCanvas(1, 1)
  private project?: Project
  private original?: HTMLCanvasElement
  private map?: HTMLCanvasElement
  private camera: Camera = DEFAULT_CAMERA
  private cssWidth = 0
  private cssHeight = 0
  private dpr = 1
  private drag?: { pointer: number; x: number; y: number; camera: Camera; moved: boolean }
  private readonly pointers = new Map<number, Point>()
  private pinch?: { distance: number; camera: Camera; mid: Point }
  private wheelTimer?: ReturnType<typeof setTimeout>
  private gesture?: { camera: Camera; mid: Point }
  private frame?: number
  private paused = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onSelect: (fragment: Fragment | undefined) => void,
    private readonly onCamera: (camera: Camera) => void,
    private readonly paintLayers?: (context: CanvasRenderingContext2D) => void,
  ) {
    this.context = canvas.getContext('2d')!
    new ResizeObserver(() => this.resize()).observe(canvas)
    canvas.addEventListener('pointerdown', (event) => this.start(event))
    canvas.addEventListener('pointermove', (event) => this.move(event))
    canvas.addEventListener('pointerup', (event) => this.end(event))
    canvas.addEventListener('wheel', (event) => this.wheel(event), { passive: false })
    canvas.addEventListener('gesturestart', (event) => this.startGesture(event as SafariGestureEvent), { passive: false })
    canvas.addEventListener('gesturechange', (event) => this.changeGesture(event as SafariGestureEvent), { passive: false })
    canvas.addEventListener('gestureend', (event) => this.endGesture(event), { passive: false })
    canvas.addEventListener('pointercancel', (event) => {
      this.pointers.delete(event.pointerId)
      if (this.pinch && this.pointers.size < 2) this.endPinch()
      if (event.pointerId !== this.drag?.pointer) return
      this.drag = undefined
      this.camera = this.project?.camera ?? DEFAULT_CAMERA
      this.draw()
    })
  }

  update(project?: Project, original?: HTMLCanvasElement, map?: HTMLCanvasElement) {
    if (this.paused) return
    const previous = this.project
    this.project = project
    this.original = original
    this.map = map
    const newImage = previous?.original !== project?.original
    if (newImage) {
      this.drag = this.pinch = undefined
      this.pointers.clear()
    }
    if (newImage || previous?.camera !== project?.camera) {
      clearTimeout(this.wheelTimer)
      this.wheelTimer = undefined
      this.gesture = undefined
      this.camera = project?.camera ?? DEFAULT_CAMERA
    }
    if (!this.paintLayers && (previous?.map.labels !== project?.map.labels || previous?.progress !== project?.progress ||
        previous?.selectedId !== project?.selectedId)) this.buildOverlay()
    this.resize()
  }

  zoom(step: number) {
    const zoom = Math.max(1, Math.min(8, this.camera.zoom * step))
    this.onCamera(zoom === 1 ? DEFAULT_CAMERA : { ...this.camera, zoom })
  }

  setPaused(paused: boolean) {
    this.paused = paused
    if (paused) this.cancelDraw()
  }

  finishWheel() {
    if (this.wheelTimer === undefined) return
    clearTimeout(this.wheelTimer)
    this.wheelTimer = undefined
    this.reportCamera()
  }

  private resize() {
    if (this.paused) return
    const { width: cssWidth, height: cssHeight } = this.canvas.getBoundingClientRect()
    this.cssWidth = cssWidth
    this.cssHeight = cssHeight
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.round(this.cssWidth * this.dpr)
    const height = Math.round(this.cssHeight * this.dpr)
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    this.draw()
  }

  private transform() {
    const width = this.project?.map.width ?? 1
    const height = this.project?.map.height ?? 1
    const padding = this.paintLayers ? 12 : this.cssWidth < 500 ? 22 : 36
    const fit = Math.max(0.01, Math.min((this.cssWidth - padding * 2) / width, (this.cssHeight - padding * 2) / height))
    const scale = fit * this.camera.zoom
    return {
      scale,
      x: this.cssWidth / 2 - this.camera.x * width * scale,
      y: this.cssHeight / 2 - this.camera.y * height * scale,
    }
  }

  private buildOverlay() {
    const project = this.project
    if (!project) {
      this.overlay.width = this.overlay.height = 1
      return
    }
    const { labels, width, height, fragments } = project.map
    this.overlay.width = width
    this.overlay.height = height
    const flags = new Uint8Array(fragments.length + 1)
    for (const [i, fragment] of fragments.entries()) {
      const status = project.progress[fragment.id]?.status
      flags[i + 1] = status === 'hecho' ? 1 : status === 'en curso' ? 2 : 0
      if (fragment.id === project.selectedId) flags[i + 1] |= 4
    }
    if (!flags.some(Boolean)) return
    const context = this.overlay.getContext('2d')!
    const pixels = context.createImageData(width, height)
    const rgba = new Uint32Array(pixels.data.buffer)
    // Uint8ClampedArray is RGBA. Pack a pixel using the platform's byte order.
    const color = (r: number, g: number, b: number, a: number) =>
      new Uint32Array(Uint8Array.of(r, g, b, a).buffer)[0]
    const selectedEdge = color(255, 104, 51, 255)
    const selectedFill = color(255, 118, 63, 55)
    const doneStripe = color(38, 156, 126, 160)
    const doneFill = color(48, 158, 124, 67)
    const inProgressEdge = color(227, 155, 37, 220)
    const doneEdge = color(36, 155, 114, 235)
    for (let i = 0; i < labels.length; i++) {
      const flag = flags[labels[i]]
      if (!flag) continue
      const x = i % width, y = Math.floor(i / width)
      const label = labels[i]
      const edge = x === 0 || x === width - 1 || y === 0 || y === height - 1 ||
        labels[i - 1] !== label || labels[i + 1] !== label ||
        labels[i - width] !== label || labels[i + width] !== label
      if ((flag & 4) && edge) rgba[i] = selectedEdge
      else if (flag & 1) rgba[i] = edge ? doneEdge : (x + y) % 12 < 3 ? doneStripe : doneFill
      else if ((flag & 2) && edge) rgba[i] = inProgressEdge
      else if (flag & 4) rgba[i] = selectedFill
    }
    context.putImageData(pixels, 0, 0)
  }

  private draw() {
    this.cancelDraw()
    if (this.paused) return
    const { context: ctx, dpr, project } = this
    const raster = project?.view === 'original' ? this.original : this.map
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight)
    if (!project || !raster || !this.cssWidth || !this.cssHeight) return

    const { x, y, scale } = this.transform()
    const { width, height, fragments } = project.map
    ctx.fillStyle = '#fbfaf7'
    ctx.fillRect(x, y, width * scale, height * scale)
    ctx.imageSmoothingEnabled = scale < 2
    ctx.drawImage(raster, x, y, width * scale, height * scale)
    if (this.paintLayers) {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(scale, scale)
      this.paintLayers(ctx)
      ctx.restore()
      return
    }
    ctx.drawImage(this.overlay, x, y, width * scale, height * scale)
    const selected = project.selectedId && fragments.find((fragment) => fragment.id === project.selectedId)
    if (selected) this.drawLabel(selected, x, y, scale, project.progress[selected.id]?.status === 'hecho')
  }

  private cancelDraw() {
    if (this.frame === undefined) return
    cancelAnimationFrame(this.frame)
    this.frame = undefined
  }

  private scheduleCameraDraw() {
    if (this.paused || this.frame !== undefined) return
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined
      // The layer screen redraws through its camera callback. The main canvas
      // commits its camera only when the gesture ends.
      if (this.paintLayers) this.reportCamera()
      else this.draw()
    })
  }

  private drawLabel(fragment: Fragment, x: number, y: number, scale: number, done: boolean) {
    const ctx = this.context
    const cx = x + fragment.label.x * scale
    const cy = y + fragment.label.y * scale
    const label = (done ? '✓  ' : '') + fragment.id
    ctx.font = '600 12px ui-monospace, monospace'
    const width = ctx.measureText(label).width + 20
    const left = Math.max(3, Math.min(this.cssWidth - width - 3, cx - width / 2))
    const top = Math.max(3, Math.min(this.cssHeight - 28, cy - 35))
    if (cx < 0 || cx > this.cssWidth || cy < 0 || cy > this.cssHeight) return
    ctx.strokeStyle = done ? '#127652' : '#f86839'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(left + width / 2, top + 23)
    ctx.lineTo(cx, cy)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx, cy, 3.5, 0, 2 * Math.PI)
    ctx.fillStyle = '#fff'
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = done ? '#17634b' : '#282322'
    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') ctx.roundRect(left, top, width, 24, 5)
    else ctx.rect(left, top, width, 24)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, left + 10, top + 12)
  }

  private clampCamera(camera: Camera): Camera {
    const zoom = Math.max(1, Math.min(8, camera.zoom))
    if (zoom === 1) return DEFAULT_CAMERA
    const clamp = (value: number) => Math.min(1, Math.max(0, value))
    return { zoom, x: clamp(camera.x), y: clamp(camera.y) }
  }

  /** Zoom keeping the image point under (cx, cy) in CSS pixels fixed on screen. */
  private zoomAround(base: Camera, zoom: number, cx: number, cy: number): Camera {
    const project = this.project!
    const before = this.transformFor(base)
    const imageX = (cx - before.x) / (project.map.width * before.scale)
    const imageY = (cy - before.y) / (project.map.height * before.scale)
    const next = { ...base, zoom: Math.max(1, Math.min(8, zoom)) }
    const after = this.transformFor(next)
    const shiftX = cx - (after.x + imageX * project.map.width * after.scale)
    const shiftY = cy - (after.y + imageY * project.map.height * after.scale)
    next.x -= shiftX / (project.map.width * after.scale)
    next.y -= shiftY / (project.map.height * after.scale)
    return this.clampCamera(next)
  }

  private transformFor(camera: Camera) {
    const saved = this.camera
    this.camera = camera
    try { return this.transform() } finally { this.camera = saved }
  }

  private local(event: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  private wheel(event: WheelEvent) {
    // Pinch on a trackpad arrives as Ctrl + wheel; a plain wheel keeps scrolling the page.
    if (!this.project) return
    const zooming = event.ctrlKey || event.metaKey
    if (!zooming && (!this.paintLayers || this.camera.zoom === 1)) return
    event.preventDefault()
    if (this.gesture || this.pinch) return
    if (zooming) {
      const { x, y } = this.local(event)
      this.camera = this.zoomAround(this.camera, this.camera.zoom * Math.exp(-event.deltaY * 0.0015), x, y)
    } else {
      const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.cssHeight : 1
      this.camera = this.pan(this.camera, -event.deltaX * step, -event.deltaY * step)
    }
    this.scheduleCameraDraw()
    clearTimeout(this.wheelTimer)
    this.wheelTimer = setTimeout(() => this.finishWheel(), WHEEL_IDLE_MS)
  }

  private startGesture(event: SafariGestureEvent) {
    if (!this.project) return
    event.preventDefault()
    if (this.pointers.size) return // Touch pinches are handled by pointer events.
    this.finishWheel()
    const mid = typeof event.clientX === 'number' && typeof event.clientY === 'number'
      ? this.local({ clientX: event.clientX, clientY: event.clientY })
      : { x: this.cssWidth / 2, y: this.cssHeight / 2 }
    this.gesture = { camera: this.camera, mid }
    if (this.drag) this.drag.moved = true
  }

  private changeGesture(event: SafariGestureEvent) {
    if (!this.project) return
    event.preventDefault()
    if (!this.gesture || this.pointers.size || !Number.isFinite(event.scale) || event.scale <= 0) return
    const { camera, mid } = this.gesture
    this.camera = this.zoomAround(camera, camera.zoom * event.scale, mid.x, mid.y)
    this.scheduleCameraDraw()
  }

  private endGesture(event: Event) {
    if (!this.project) return
    event.preventDefault()
    if (!this.gesture) return
    this.gesture = undefined
    this.reportCamera()
  }

  private reportCamera() {
    const saved = this.project?.camera
    const { zoom, x, y } = this.camera
    if (saved && (zoom !== saved.zoom || x !== saved.x || y !== saved.y)) this.onCamera(this.camera)
  }

  private pan(camera: Camera, dx: number, dy: number) {
    const { width, height } = this.project!.map
    const { scale } = this.transformFor(camera)
    return this.clampCamera({ ...camera, x: camera.x - dx / (width * scale), y: camera.y - dy / (height * scale) })
  }

  private endPinch() {
    this.pinch = undefined
    this.drag = undefined
    this.reportCamera()
  }

  private start(event: PointerEvent) {
    if (!this.project) return
    this.finishWheel()
    if (event.pointerType === 'touch') {
      this.gesture = undefined
      this.pointers.set(event.pointerId, this.local(event))
    }
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.pinch = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), camera: this.camera, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
      this.canvas.setPointerCapture(event.pointerId)
      if (this.drag) this.drag.moved = true
      return
    }
    if (!event.isPrimary || event.button !== 0 || this.drag) return
    this.canvas.setPointerCapture(event.pointerId)
    this.drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, camera: this.camera, moved: false }
  }

  private move(event: PointerEvent) {
    if (this.pointers.has(event.pointerId)) this.pointers.set(event.pointerId, this.local(event))
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()]
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
      const { camera, mid } = this.pinch
      const zoomed = this.zoomAround(camera, camera.zoom * distance / this.pinch.distance, mid.x, mid.y)
      this.camera = this.pan(zoomed, (a.x + b.x) / 2 - mid.x, (a.y + b.y) / 2 - mid.y)
      this.scheduleCameraDraw()
      return
    }
    const { drag, project } = this
    if (!drag || !project || drag.pointer !== event.pointerId) return
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    if (Math.hypot(dx, dy) > 7) drag.moved = true
    if (!drag.moved || drag.camera.zoom === 1) return
    this.camera = this.pan(drag.camera, dx, dy)
    this.scheduleCameraDraw()
  }

  private end(event: PointerEvent) {
    this.pointers.delete(event.pointerId)
    if (this.pinch) {
      if (this.pointers.size < 2) this.endPinch()
      return
    }
    const { drag, project } = this
    if (!drag || !project || drag.pointer !== event.pointerId) return
    this.drag = undefined
    if (drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 7) {
      if (!this.gesture) this.reportCamera()
      return
    }
    const point = this.local(event)
    const { x, y, scale } = this.transform()
    this.onSelect(fragmentAt(project.map, (point.x - x) / scale, (point.y - y) / scale))
  }
}
