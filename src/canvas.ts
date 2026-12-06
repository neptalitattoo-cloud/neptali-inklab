import { DEFAULT_CAMERA } from './core/model'
import type { Camera, Fragment, Project } from './core/model'
import { fragmentAt } from './core/segment'
import { rasterCanvas } from './image'
import {
  gestureView, panBy, passesRotationThreshold, rotateBy, ROTATION_THRESHOLD, toImage, toScreen, twoFingerView,
  viewMatrix, viewOf, viewScale, wheelPixels, wheelRotation, wheelZoomFactor, zoomAround, clampView,
} from './view-transform'
import type { Point, Stage, TwoFingers, View } from './view-transform'

type SafariGestureEvent = Event & { scale: number; rotation?: number; clientX?: number; clientY?: number }
const WHEEL_IDLE_MS = 300

const sameView = (a: View, b: View) => a.zoom === b.zoom && a.x === b.x && a.y === b.y && a.angle === b.angle
const pixelRatio = () => Math.min(window.devicePixelRatio || 1, 2)

export class MotifCanvas {
  private readonly context: CanvasRenderingContext2D
  private readonly overlay = rasterCanvas(1, 1)
  private project?: Project
  private original?: HTMLCanvasElement
  private map?: HTMLCanvasElement
  private camera: View = viewOf(DEFAULT_CAMERA)
  private cssWidth = 0
  private cssHeight = 0
  private dpr = 1
  /** The size was read while visible and the ResizeObserver has reported nothing since. */
  private measured = false
  // (x, y) is where the pan is measured from; (lastX, lastY) the pointer's latest position.
  private drag?: { pointer: number; x: number; y: number; lastX: number; lastY: number; camera: View; moved: boolean }
  private readonly pointers = new Map<number, Point>()
  private pinch?: TwoFingers & { ids: [number, number]; rotating: boolean }
  private wheelTimer?: ReturnType<typeof setTimeout>
  private gesture?: { camera: View; mid: Point; scale: number; rotation: number; rotating: boolean }
  private frame?: number
  private paused = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onSelect: (fragment: Fragment | undefined) => void,
    private readonly onCamera: (camera: Camera) => void,
    private readonly paintLayers?: (context: CanvasRenderingContext2D) => void,
    /** A pinch, trackpad gesture or wheel turn has finished (not called on every frame). */
    private readonly onGestureEnd?: () => void,
  ) {
    this.context = canvas.getContext('2d')!
    new ResizeObserver(() => {
      this.measured = false
      this.resize()
    }).observe(canvas)
    canvas.addEventListener('pointerdown', (event) => this.start(event))
    canvas.addEventListener('pointermove', (event) => this.move(event))
    canvas.addEventListener('pointerup', (event) => this.end(event))
    canvas.addEventListener('pointercancel', (event) => this.cancel(event))
    // Capture lost without a pointerup (another window took the mouse, for example).
    canvas.addEventListener('lostpointercapture', (event) => this.dropDrag(event.pointerId))
    canvas.addEventListener('wheel', (event) => this.wheel(event), { passive: false })
    canvas.addEventListener('gesturestart', (event) => this.startGesture(event as SafariGestureEvent), { passive: false })
    canvas.addEventListener('gesturechange', (event) => this.changeGesture(event as SafariGestureEvent), { passive: false })
    canvas.addEventListener('gestureend', (event) => this.endGesture(event), { passive: false })
  }

  /** The dropper screen (with its own layer painter) can rotate; the drawing table cannot. */
  private get rotatable() {
    return !!this.paintLayers
  }

  /** The project's camera. The drawing table never turns, even if a stored camera carries an angle. */
  private savedView(): View {
    const view = viewOf(this.project?.camera ?? DEFAULT_CAMERA)
    return this.rotatable ? view : { ...view, angle: 0 }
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
      const camera = this.savedView()
      // The dropper screen echoes every camera this canvas reports. Only an outside change
      // (buttons, keys, reset, another image) cancels a wheel or Safari gesture in progress;
      // fingers or a mouse still down carry on from the new camera instead of undoing it.
      if (newImage || !sameView(camera, this.camera)) {
        clearTimeout(this.wheelTimer)
        this.wheelTimer = undefined
        this.gesture = undefined
        this.rebase(camera)
      }
      this.camera = camera
    }
    if (!this.paintLayers && (previous?.map.labels !== project?.map.labels || previous?.progress !== project?.progress ||
        previous?.selectedId !== project?.selectedId)) this.buildOverlay()
    // The ResizeObserver tracks the size: reading it again on every camera change would force a
    // synchronous layout on each frame of a gesture.
    if (this.measured && this.cssWidth && this.cssHeight && this.dpr === pixelRatio()) this.draw()
    else this.resize()
  }

  zoom(step: number) {
    this.onCamera(this.report(clampView({ ...this.camera, zoom: this.camera.zoom * step })))
  }

  /**
   * Desplaza el mapa ampliado (B11: flechas del teclado). Devuelve false si no hay zoom (nada que mover):
   * así las flechas siguen sirviendo para desplazar la página o la lista.
   */
  pan(dx: number, dy: number): boolean {
    if (!this.project || this.camera.zoom <= 1) return false
    this.onCamera(this.report(panBy(this.stage(), this.camera, dx, dy)))
    return true
  }

  /** Rotates around the centre of the canvas, keeping the zoom. Only on the dropper screen. */
  rotate(degrees: number) {
    if (this.rotatable) this.onCamera(this.report(rotateBy(this.camera, degrees)))
  }

  setPaused(paused: boolean) {
    this.paused = paused
    if (!paused) return
    this.cancelDraw()
    // The ResizeObserver is ignored while paused: measure again on the next update.
    this.measured = false
  }

  finishWheel() {
    if (this.wheelTimer === undefined) return
    clearTimeout(this.wheelTimer)
    this.wheelTimer = undefined
    this.reportCamera()
    this.onGestureEnd?.()
  }

  private resize() {
    if (this.paused) return
    const { width: cssWidth, height: cssHeight } = this.canvas.getBoundingClientRect()
    this.measured = true
    this.cssWidth = cssWidth
    this.cssHeight = cssHeight
    this.dpr = pixelRatio()
    const width = Math.round(this.cssWidth * this.dpr)
    const height = Math.round(this.cssHeight * this.dpr)
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    this.draw()
  }

  private stage(): Stage {
    return {
      width: this.cssWidth,
      height: this.cssHeight,
      padding: this.paintLayers ? 12 : this.cssWidth < 500 ? 22 : 36,
      imageWidth: this.project?.map.width ?? 1,
      imageHeight: this.project?.map.height ?? 1,
    }
  }

  /** The drawing table stores its camera without an angle. */
  private report(view: View): Camera {
    return this.rotatable ? { ...view } : { zoom: view.zoom, x: view.x, y: view.y }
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
    // A frame pending during a pinch still has to apply the fingers; any other one is replaced by this draw.
    if (!this.pinch) this.cancelDraw()
    if (this.paused) return
    const { context: ctx, dpr, project } = this
    const raster = project?.view === 'original' ? this.original : this.map
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight)
    if (!project || !raster || !this.cssWidth || !this.cssHeight) return

    // Image, highlight and red marks share one transform, so they rotate together.
    const stage = this.stage()
    const { a, b, c, d, e, f } = viewMatrix(stage, this.camera)
    const { width, height, fragments } = project.map
    ctx.save()
    ctx.transform(a, b, c, d, e, f)
    ctx.fillStyle = '#fbfaf7'
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingEnabled = viewScale(stage, this.camera) < 2
    ctx.drawImage(raster, 0, 0, width, height)
    if (this.paintLayers) this.paintLayers(ctx)
    else ctx.drawImage(this.overlay, 0, 0, width, height)
    ctx.restore()
    if (this.paintLayers) return
    const selected = project.selectedId && fragments.find((fragment) => fragment.id === project.selectedId)
    if (selected) this.drawLabel(selected, toScreen(stage, this.camera, selected.label), project.progress[selected.id]?.status === 'hecho')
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
      this.followPinch()
      // The layer screen redraws through its camera callback. The main canvas
      // commits its camera only when the gesture ends.
      if (this.paintLayers) this.reportCamera()
      else this.draw()
    })
  }

  private drawLabel(fragment: Fragment, { x: cx, y: cy }: Point, done: boolean) {
    const ctx = this.context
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

  private local(event: { clientX: number; clientY: number }) {
    const rect = this.canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  private capture(pointer: number) {
    try {
      this.canvas.setPointerCapture(pointer)
    } catch {
      // The pointer is already gone (or was never a real one); keep handling the gesture.
    }
  }

  private wheel(event: WheelEvent) {
    // Pinch on a trackpad arrives as Ctrl + wheel; a plain wheel keeps scrolling the page.
    if (!this.project) return
    const zooming = event.ctrlKey || event.metaKey
    const rotating = this.rotatable && event.shiftKey && !zooming
    if (!zooming && !rotating && (!this.paintLayers || this.camera.zoom === 1)) return
    event.preventDefault()
    if (this.gesture || this.pinch) return
    const stage = this.stage()
    if (zooming) {
      // B20: el delta se normaliza (líneas o páginas → píxeles), igual que el giro y el desplazamiento.
      this.camera = zoomAround(stage, this.camera, this.camera.zoom * wheelZoomFactor(event, this.cssHeight), this.local(event))
    } else if (rotating) {
      this.camera = rotateBy(this.camera, wheelRotation(event, this.cssHeight))
    } else {
      this.camera = panBy(stage, this.camera,
        -wheelPixels(event.deltaX, event.deltaMode, this.cssHeight), -wheelPixels(event.deltaY, event.deltaMode, this.cssHeight))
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
    this.gesture = { camera: this.camera, mid, scale: 1, rotation: 0, rotating: false }
    if (this.drag) this.drag.moved = true
  }

  private changeGesture(event: SafariGestureEvent) {
    if (!this.project) return
    event.preventDefault()
    const gesture = this.gesture
    if (!gesture || this.pointers.size || !Number.isFinite(event.scale) || event.scale <= 0) return
    // Safari reports a trackpad rotation in degrees, clockwise, since gesturestart.
    const rotation = this.rotatable && Number.isFinite(event.rotation) ? event.rotation! : 0
    const turn = rotation - gesture.rotation
    const next = gestureView(this.stage(), gesture.camera, gesture.mid, gesture.mid, event.scale / gesture.scale, gesture.rotating ? turn : 0)
    if (!gesture.rotating && Math.abs(turn) > ROTATION_THRESHOLD) {
      // From here on the image follows the fingers' rotation, starting where it is now.
      this.gesture = { ...gesture, camera: next, scale: event.scale, rotation, rotating: true }
    }
    this.camera = next
    this.scheduleCameraDraw()
  }

  private endGesture(event: Event) {
    if (!this.project) return
    event.preventDefault()
    if (!this.gesture) return
    this.gesture = undefined
    this.reportCamera()
    this.onGestureEnd?.()
  }

  private reportCamera() {
    const saved = this.project?.camera
    if (!saved) return
    const { zoom, x, y, angle } = this.camera
    const turned = this.rotatable && angle !== viewOf(saved).angle
    if (turned || zoom !== saved.zoom || x !== saved.x || y !== saved.y) this.onCamera(this.report(this.camera))
  }

  /**
   * An outside camera (a rotate button pressed with another finger, a key, the zoom buttons)
   * becomes the new starting point of the pinch or drag in progress, from where the fingers or
   * the mouse are now. Otherwise the next move would recompute from the old start and undo it.
   */
  private rebase(camera: View) {
    const { pinch, drag } = this
    if (pinch) {
      const a = this.pointers.get(pinch.ids[0]), b = this.pointers.get(pinch.ids[1])
      if (a && b) this.pinch = { ...pinch, a, b, view: camera }
    }
    // The image moved under the pointer: lifting it is no longer a tap.
    if (drag) this.drag = { ...drag, x: drag.lastX, y: drag.lastY, camera, moved: true }
  }

  private pinchActive() {
    return !!this.pinch && this.pinch.ids.every((id) => this.pointers.has(id))
  }

  /**
   * Applies the two fingers' latest positions. It runs once per frame (and before a finger
   * leaves), with both fingers up to date: judged on each pointermove, when only one finger has
   * moved yet, the segment seems to turn and a plain pinch could cross the rotation threshold.
   */
  private followPinch() {
    const pinch = this.pinch
    const a = pinch && this.pointers.get(pinch.ids[0]), b = pinch && this.pointers.get(pinch.ids[1])
    if (!pinch || !a || !b) return
    const next = twoFingerView(this.stage(), pinch, a, b, pinch.rotating)
    if (this.rotatable && !pinch.rotating && passesRotationThreshold(pinch, a, b)) {
      // A pinch becomes a rotation once the fingers turn past the threshold, without a jump.
      this.pinch = { ...pinch, a, b, view: next, rotating: true }
    }
    this.camera = next
  }

  private endPinch() {
    this.pinch = undefined
    this.drag = undefined
    this.reportCamera()
    this.onGestureEnd?.()
  }

  /** Ends a mouse or pen drag whose release never arrived, as a release without a tap. */
  private dropDrag(pointer: number) {
    const drag = this.drag
    if (!drag || drag.pointer !== pointer || this.pinch) return
    this.drag = undefined
    if (drag.moved && !this.gesture) this.reportCamera()
  }

  private start(event: PointerEvent) {
    if (!this.project) return
    this.finishWheel()
    if (event.pointerType === 'touch') {
      this.gesture = undefined
      this.pointers.set(event.pointerId, this.local(event))
    }
    if (this.pointers.size === 2 && !this.pinch) {
      const [[first, a], [second, b]] = [...this.pointers.entries()]
      this.pinch = { ids: [first, second], a, b, view: this.camera, rotating: false }
      this.capture(event.pointerId)
      if (this.drag) this.drag.moved = true
      return
    }
    if (!event.isPrimary || event.button !== 0 || this.drag) return
    this.capture(event.pointerId)
    const { clientX: x, clientY: y } = event
    this.drag = { pointer: event.pointerId, x, y, lastX: x, lastY: y, camera: this.camera, moved: false }
  }

  private move(event: PointerEvent) {
    if (this.pointers.has(event.pointerId)) this.pointers.set(event.pointerId, this.local(event))
    const pinch = this.pinch
    if (pinch) {
      // A third finger does not take part; the two fingers are applied together on the next frame.
      if (pinch.ids.includes(event.pointerId)) this.scheduleCameraDraw()
      return
    }
    const { drag, project } = this
    if (!drag || !project || drag.pointer !== event.pointerId) return
    // A mouse or pen moving with no button down was released elsewhere (⌘Tab with the button
    // held, for example): without this the map would follow the pointer when it comes back.
    if (event.pointerType !== 'touch' && event.buttons === 0) {
      this.dropDrag(event.pointerId)
      return
    }
    drag.lastX = event.clientX
    drag.lastY = event.clientY
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    if (Math.hypot(dx, dy) > 7) drag.moved = true
    if (!drag.moved || drag.camera.zoom === 1) return
    this.camera = panBy(this.stage(), drag.camera, dx, dy)
    this.scheduleCameraDraw()
  }

  private end(event: PointerEvent) {
    if (this.pinch?.ids.includes(event.pointerId)) this.followPinch()
    this.pointers.delete(event.pointerId)
    if (this.pinch) {
      if (!this.pinchActive()) this.endPinch()
      return
    }
    const { drag, project } = this
    if (!drag || !project || drag.pointer !== event.pointerId) return
    this.drag = undefined
    if (drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 7) {
      if (!this.gesture) this.reportCamera()
      return
    }
    // Inverse transform: works with any zoom, pan and rotation.
    const point = toImage(this.stage(), this.camera, this.local(event))
    this.onSelect(fragmentAt(project.map, point.x, point.y))
  }

  private cancel(event: PointerEvent) {
    // A pinch interrupted by the system keeps what the fingers had done so far.
    if (this.pinch?.ids.includes(event.pointerId)) this.followPinch()
    this.pointers.delete(event.pointerId)
    if (this.pinch && !this.pinchActive()) this.endPinch()
    if (event.pointerId !== this.drag?.pointer) return
    this.drag = undefined
    this.camera = this.savedView()
    this.draw()
  }
}
