import { afterEach, describe, expect, it, vi } from 'vitest'
import { MotifCanvas } from '../src/canvas'
import { DEFAULT_CAMERA, DEFAULT_SETTINGS, PROJECT_VERSION, type Fragment, type Project } from '../src/core/model'
import { panBy, toImage, toScreen, type Point, type Stage, type View } from '../src/view-transform'

class TestCanvas extends EventTarget {
  width = 300
  height = 300
  readonly clearRect = vi.fn()
  // Counted: reading the size forces a synchronous layout in a browser.
  readonly getBoundingClientRect = vi.fn(() => ({ width: 300, height: 300, top: 0, left: 0 }))
  getContext() {
    return { setTransform() {}, clearRect: this.clearRect }
  }
}

function fixture() {
  let nextFrame = 0
  const frames = new Map<number, FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame })
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame))
  vi.stubGlobal('document', { createElement: () => new TestCanvas() })
  vi.stubGlobal('window', { devicePixelRatio: 1 })
  vi.stubGlobal('ResizeObserver', class { observe() {} })
  const project: Project = {
    version: PROJECT_VERSION, mode: 'color', settings: DEFAULT_SETTINGS, widthCm: 7,
    original: { name: 'dibujo.png', blob: new Blob() }, view: 'mapa', camera: DEFAULT_CAMERA,
    map: { width: 100, height: 100, labels: new Uint32Array(10_000), palette: [], fragments: [] },
    selectedId: null, progress: {}, customInks: [], caps: [], log: [],
  }
  const element = new TestCanvas()
  const onCamera = vi.fn()
  const canvas = new MotifCanvas(element as unknown as HTMLCanvasElement, vi.fn(), onCamera)
  canvas.update(project)
  const drawFrame = () => {
    const callbacks = [...frames.values()]
    frames.clear()
    callbacks.forEach((draw) => draw(0))
  }
  return { canvas, element, onCamera, project, drawFrame }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Gestos del lienzo', () => {
  it('notifica un solo cambio de cámara tras 300 ms sin Ctrl+rueda, incluso si se vuelve a renderizar', () => {
    vi.useFakeTimers()
    const { canvas, element, onCamera, project } = fixture()
    const wheel = (ctrlKey: boolean) => Object.assign(new Event('wheel', { cancelable: true }), {
      ctrlKey, deltaY: -120, clientX: 150, clientY: 150,
    })
    expect(element.dispatchEvent(wheel(false))).toBe(true)
    for (let i = 0; i < 5; i++) {
      expect(element.dispatchEvent(wheel(true))).toBe(false)
      vi.advanceTimersByTime(40)
    }
    canvas.update({ ...project, view: 'original' })
    vi.advanceTimersByTime(259)
    expect(onCamera).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onCamera).toHaveBeenCalledTimes(1)
    expect(onCamera.mock.calls[0][0].zoom).toBeCloseTo(Math.exp(5 * 120 * 0.0015))
  })

  it('evita el zoom de página en Safari y notifica el encuadre al terminar el gesto', () => {
    const { element, onCamera, drawFrame } = fixture()
    const gesture = (type: string, scale: number) =>
      element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale }))
    expect(gesture('gesturestart', 1)).toBe(false)
    element.clearRect.mockClear()
    expect(gesture('gesturechange', 1.5)).toBe(false)
    expect(gesture('gesturechange', 2)).toBe(false)
    expect(element.clearRect).not.toHaveBeenCalled()
    drawFrame()
    expect(element.clearRect).toHaveBeenCalledTimes(1)
    expect(onCamera).not.toHaveBeenCalled()
    expect(gesture('gestureend', 2)).toBe(false)
    expect(onCamera).toHaveBeenCalledExactlyOnceWith({ zoom: 2, x: 0.5, y: 0.5 })
  })

  it('la mesa de dibujo no gira ni guarda ángulo aunque el trackpad gire', () => {
    const { element, onCamera } = fixture()
    const gesture = (type: string, scale: number, rotation: number) =>
      element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale, rotation }))
    gesture('gesturestart', 1, 0)
    gesture('gesturechange', 1.5, 40)
    gesture('gestureend', 1.5, 40)
    expect(onCamera).toHaveBeenCalledExactlyOnceWith({ zoom: 1.5, x: 0.5, y: 0.5 })
  })

  it('la mesa de dibujo ignora un ángulo guardado: dibuja, toca y guarda a 0°', () => {
    const { project } = fixture()
    // Top-left quadrant is fragment A, the rest B. At 90° the tap below would land on B.
    const fragment = (id: string): Fragment => ({
      id, paletteIndex: 0, pixelCount: 1, areaMm2: 1, bbox: { x: 0, y: 0, width: 1, height: 1 }, centroid: { x: 0, y: 0 }, label: { x: 0, y: 0 },
    })
    const labels = Uint32Array.from({ length: 10_000 }, (_, i) => i % 100 < 50 && i < 5_000 ? 1 : 2)
    const onSelect = vi.fn()
    const onCamera = vi.fn()
    const element = new TestCanvas()
    const canvas = new MotifCanvas(element as unknown as HTMLCanvasElement, onSelect, onCamera)
    canvas.update({ ...project, camera: { zoom: 1, x: 0.5, y: 0.5, angle: 90 }, map: { ...project.map, labels, fragments: [fragment('A'), fragment('B')] } })
    element.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: 100, clientY: 100 }))
    element.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0, clientX: 100, clientY: 100 }))
    expect(onSelect.mock.calls[0][0].id).toBe('A')
    canvas.zoom(1.5)
    expect(onCamera).toHaveBeenCalledExactlyOnceWith({ zoom: 1.5, x: 0.5, y: 0.5 })
  })
})

// Same stage as the canvases above: 300 × 300 px, 12 px margin on the dropper screen, 100 × 100 map.
const stage: Stage = { width: 300, height: 300, padding: 12, imageWidth: 100, imageHeight: 100 }
const spin = (p: Point, pivot: Point, degrees: number, scale = 1): Point => {
  const r = degrees * Math.PI / 180, dx = p.x - pivot.x, dy = p.y - pivot.y
  return { x: pivot.x + scale * (dx * Math.cos(r) - dy * Math.sin(r)), y: pivot.y + scale * (dx * Math.sin(r) + dy * Math.cos(r)) }
}
const expectNear = (actual: Point, expected: Point) => {
  expect(actual.x).toBeCloseTo(expected.x, 6)
  expect(actual.y).toBeCloseTo(expected.y, 6)
}

describe('Giro en la pantalla del cuentagotas', () => {
  // The dropper screen echoes each reported camera back through update(), as layer-screen.ts does.
  function dropper() {
    const base = fixture()
    let project = base.project
    const onCamera = vi.fn((camera: Project['camera']) => {
      project = { ...project, camera }
      canvas.update(project)
    })
    const onSelect = vi.fn()
    const onGestureEnd = vi.fn()
    const element = new TestCanvas()
    const canvas = new MotifCanvas(element as unknown as HTMLCanvasElement, onSelect, onCamera, () => {}, onGestureEnd)
    canvas.update(project)
    const last = () => onCamera.mock.calls.at(-1)![0] as View
    const send = (event: Event) => element.dispatchEvent(event)
    return { ...base, table: base.element, tableCamera: base.onCamera, canvas, element, onCamera, onSelect, onGestureEnd, last, send }
  }
  const pointer = (type: string, pointerId: number, clientX: number, clientY: number) =>
    Object.assign(new Event(type, { cancelable: true }), { pointerId, pointerType: 'touch', isPrimary: pointerId === 1, button: 0, clientX, clientY })
  const mouse = (type: string, clientX: number, clientY: number, buttons = 1) =>
    Object.assign(new Event(type, { cancelable: true }), { pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX, clientY })
  const around = (degrees: number, radius = 60, mid: Point = { x: 150, y: 150 }) => {
    const r = degrees * Math.PI / 180
    return [[1, mid.x - radius * Math.cos(r), mid.y - radius * Math.sin(r)], [2, mid.x + radius * Math.cos(r), mid.y + radius * Math.sin(r)]] as const
  }
  const fingers = (send: (event: Event) => boolean, type: string, points: ReturnType<typeof around>) => {
    for (const [id, x, y] of points) send(pointer(type, id, x, y))
  }

  it('el gesto de Safari sigue aplicándose fotograma a fotograma y gira tras el umbral', () => {
    const { element, drawFrame, last } = dropper()
    const gesture = (type: string, scale: number, rotation: number) =>
      element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale, rotation }))
    gesture('gesturestart', 1, 0)
    gesture('gesturechange', 1.2, 4)
    drawFrame()
    expect(last()).toMatchObject({ zoom: 1.2, angle: 0 })
    gesture('gesturechange', 1.5, 15)
    drawFrame()
    // Past the threshold the rotation starts from where it is, without a jump.
    expect(last()).toMatchObject({ zoom: 1.5, angle: 0 })
    gesture('gesturechange', 1.5, 60)
    drawFrame()
    expect(last().angle).toBeCloseTo(45, 9)
    gesture('gestureend', 1.5, 60)
    expect(last().angle).toBeCloseTo(45, 9)
  })

  it('dos dedos giran la imagen alrededor de su punto medio y no seleccionan', () => {
    const { element, drawFrame, last, onSelect, onCamera } = dropper()
    for (const [id, x, y] of around(0)) element.dispatchEvent(pointer('pointerdown', id, x, y))
    // One finger moves first: the segment turns 7.5°, below the threshold, so nothing rotates.
    const [first, second] = around(15)
    element.dispatchEvent(pointer('pointermove', ...first))
    drawFrame()
    expect(onCamera).not.toHaveBeenCalled()
    // The second finger makes it 15°: the pinch becomes a rotation from here, without a jump.
    element.dispatchEvent(pointer('pointermove', ...second))
    drawFrame()
    expect(onCamera).not.toHaveBeenCalled()
    for (const [id, x, y] of around(52)) element.dispatchEvent(pointer('pointermove', id, x, y))
    drawFrame()
    expect(last().angle).toBeCloseTo(37, 9)
    for (const [id, x, y] of around(52)) element.dispatchEvent(pointer('pointerup', id, x, y))
    expect(onSelect).not.toHaveBeenCalled()
    expect(last().angle).toBeCloseTo(37, 9)
  })

  it('rotate() gira alrededor del centro y conserva el zoom', () => {
    const { canvas, last } = dropper()
    canvas.zoom(1.5)
    canvas.rotate(-15)
    expect(last()).toEqual({ zoom: 1.5, x: 0.5, y: 0.5, angle: 345 })
  })

  it('un pellizco con los dedos juntos y temblor solo hace zoom, fotograma a fotograma', () => {
    const { send, drawFrame, last, onGestureEnd } = dropper()
    send(pointer('pointerdown', 1, 130, 150))
    send(pointer('pointerdown', 2, 170, 150))
    // The fingers start 40 px apart and spread to 160 px, each trembling 8 px across the segment
    // in opposite directions: up to 16° from the start, but only ~11 px of arc.
    for (let i = 1; i <= 8; i++) {
      const half = 20 + i * 7.5, shake = i % 2 ? 8 : -8
      send(pointer('pointermove', 1, 150 - half, 150 + shake))
      send(pointer('pointermove', 2, 150 + half, 150 - shake))
      drawFrame()
      expect(last().angle, `fotograma ${i}`).toBe(0)
    }
    expect(onGestureEnd).not.toHaveBeenCalled()
    send(pointer('pointerup', 1, 70, 142))
    send(pointer('pointerup', 2, 230, 158))
    expect(last().angle).toBe(0)
    expect(last().zoom).toBeCloseTo(Math.hypot(160, 16) / 40, 9)
    expect(onGestureEnd).toHaveBeenCalledOnce()
  })

  it('un dedo y luego el otro en el mismo fotograma: el gesto se juzga con los dos dedos al día', () => {
    const { canvas, send, drawFrame, last } = dropper()
    canvas.zoom(2)
    send(pointer('pointerdown', 1, 70, 150))
    send(pointer('pointerdown', 2, 230, 150))
    // Alone, the first finger turns the segment 12°, past the threshold; with the second one it is a pan.
    send(pointer('pointermove', 1, 70, 185))
    send(pointer('pointermove', 2, 230, 185))
    drawFrame()
    expect(last().angle).toBe(0)
    expect(last().y).toBeLessThan(0.5)
    send(pointer('pointerup', 1, 70, 185))
    send(pointer('pointerup', 2, 230, 185))
    expect(last().angle).toBe(0)
  })

  it('un giro deliberado con los dedos juntos sí gira, sin salto al pasar el umbral', () => {
    const { send, drawFrame, last, onCamera, onGestureEnd } = dropper()
    fingers(send, 'pointerdown', around(0, 20))
    fingers(send, 'pointermove', around(20, 20)) // 20° at 40 px: 14 px of arc, still a pinch
    drawFrame()
    fingers(send, 'pointermove', around(45, 20)) // 31 px of arc: from here it rotates
    drawFrame()
    expect(onCamera).not.toHaveBeenCalled()
    fingers(send, 'pointermove', around(90, 20))
    drawFrame()
    expect(last().angle).toBeCloseTo(45, 9)
    expect(onGestureEnd).not.toHaveBeenCalled()
    fingers(send, 'pointerup', around(90, 20))
    expect(last().angle).toBeCloseTo(45, 9)
    expect(onGestureEnd).toHaveBeenCalledOnce()
  })

  it('dos dedos giran alrededor de su punto medio aunque esté lejos del centro del lienzo', () => {
    const { canvas, send, drawFrame, last, onSelect } = dropper()
    canvas.zoom(2)
    const before = last()
    const mid = { x: 200, y: 110 }
    const under = toImage(stage, before, mid)
    const other = { x: 20, y: 80 }
    const otherBefore = toScreen(stage, before, other)
    fingers(send, 'pointerdown', around(0, 60, mid))
    fingers(send, 'pointermove', around(15, 60, mid))
    drawFrame()
    fingers(send, 'pointermove', around(52, 60, mid))
    drawFrame()
    fingers(send, 'pointerup', around(52, 60, mid))
    const after = last()
    expect(after.angle).toBeCloseTo(37, 9)
    // The image point under the fingers stays there; any other point turned 37° around it.
    expectNear(toScreen(stage, after, under), mid)
    expectNear(toScreen(stage, after, other), spin(otherBefore, mid, 37))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('el gesto de Safari gira y escala alrededor de su clientX/clientY descentrado', () => {
    const { canvas, element, drawFrame, last } = dropper()
    canvas.zoom(2)
    const before = last()
    const mid = { x: 200, y: 100 }
    const under = toImage(stage, before, mid)
    const other = { x: 15, y: 85 }
    const otherBefore = toScreen(stage, before, other)
    const gesture = (type: string, scale: number, rotation: number) =>
      element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale, rotation, clientX: mid.x, clientY: mid.y }))
    gesture('gesturestart', 1, 0)
    gesture('gesturechange', 1, 15)
    drawFrame()
    gesture('gesturechange', 1.25, 45)
    drawFrame()
    gesture('gestureend', 1.25, 45)
    const after = last()
    expect(after.angle).toBeCloseTo(30, 9)
    expectNear(toScreen(stage, after, under), mid)
    expectNear(toScreen(stage, after, other), spin(otherBefore, mid, 30, 1.25))
  })

  it('pointercancel a mitad de pellizco conserva lo hecho, también lo que aún no se había dibujado', () => {
    const { send, drawFrame, last, onCamera, onSelect, onGestureEnd } = dropper()
    fingers(send, 'pointerdown', around(0, 60))
    fingers(send, 'pointermove', around(0, 90)) // no frame yet
    send(pointer('pointercancel', 2, 240, 150))
    expect(last().zoom).toBeCloseTo(1.5, 9)
    expect(onGestureEnd).toHaveBeenCalledOnce()
    // The finger left behind neither pans nor selects.
    const calls = onCamera.mock.calls.length
    send(pointer('pointermove', 1, 20, 150))
    drawFrame()
    send(pointer('pointerup', 1, 20, 150))
    expect(onCamera).toHaveBeenCalledTimes(calls)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('un tercer dedo no interviene en el pellizco de los dos primeros', () => {
    const { send, drawFrame, last, onCamera, onSelect } = dropper()
    fingers(send, 'pointerdown', around(0, 60))
    fingers(send, 'pointermove', around(0, 90))
    drawFrame()
    expect(last().zoom).toBeCloseTo(1.5, 9)
    const calls = onCamera.mock.calls.length
    send(pointer('pointerdown', 3, 20, 20))
    send(pointer('pointermove', 3, 280, 280))
    drawFrame()
    send(pointer('pointerup', 3, 280, 280))
    expect(onCamera).toHaveBeenCalledTimes(calls)
    fingers(send, 'pointermove', around(0, 120))
    drawFrame()
    fingers(send, 'pointerup', around(0, 120))
    expect(last()).toMatchObject({ zoom: 2, angle: 0 })
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('Mayús + rueda gira 15° por muesca en el cuentagotas y no hace nada en la mesa de dibujo', () => {
    vi.useFakeTimers()
    const { send, drawFrame, last, onGestureEnd, table, tableCamera } = dropper()
    const wheel = (shiftKey: boolean, ctrlKey = false) => Object.assign(new Event('wheel', { cancelable: true }), {
      shiftKey, ctrlKey, metaKey: false, deltaX: 0, deltaY: 100, deltaMode: 0, clientX: 150, clientY: 150,
    })
    expect(send(wheel(true))).toBe(false)
    drawFrame()
    expect(last().angle).toBe(15)
    expect(send(wheel(true))).toBe(false)
    drawFrame()
    expect(last().angle).toBe(30)
    expect(onGestureEnd).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(onGestureEnd).toHaveBeenCalledOnce()
    // Ctrl + Mayús + rueda es zoom, no giro.
    expect(send(wheel(true, true))).toBe(false)
    drawFrame()
    expect(last()).toMatchObject({ angle: 30 })
    expect(last().zoom).toBe(1)
    // The drawing table lets the page scroll and keeps its camera.
    expect(table.dispatchEvent(wheel(true))).toBe(true)
    expect(tableCamera).not.toHaveBeenCalled()
  })

  it('un giro externo durante un pellizco se conserva y el pellizco sigue desde ahí', () => {
    const { canvas, send, drawFrame, last } = dropper()
    fingers(send, 'pointerdown', around(0, 60))
    fingers(send, 'pointermove', around(0, 90))
    drawFrame()
    // ↷ 90 pressed with a third finger (or a key) while two fingers pinch.
    canvas.rotate(90)
    expect(last()).toMatchObject({ zoom: 1.5, angle: 90 })
    fingers(send, 'pointermove', around(0, 120))
    drawFrame()
    expect(last().angle).toBe(90)
    expect(last().zoom).toBeCloseTo(2, 9)
    fingers(send, 'pointerup', around(0, 120))
    expect(last().angle).toBe(90)
  })

  it('un giro externo durante un arrastre se conserva y ya no cuenta como toque', () => {
    const { canvas, send, drawFrame, last, onSelect } = dropper()
    canvas.zoom(2)
    send(mouse('pointerdown', 150, 150))
    send(mouse('pointermove', 180, 150))
    drawFrame()
    expect(last().x).toBeLessThan(0.5)
    canvas.rotate(90)
    const turned = last()
    expect(turned.angle).toBe(90)
    send(mouse('pointermove', 200, 150))
    drawFrame()
    expect(last()).toEqual(panBy(stage, turned, 20, 0))
    send(mouse('pointerup', 200, 150, 0))
    expect(last().angle).toBe(90)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('el arrastre con ratón se cierra si el botón ya no está pulsado o se pierde la captura', () => {
    const { canvas, send, drawFrame, last, onCamera, onSelect } = dropper()
    canvas.zoom(2)
    send(mouse('pointerdown', 150, 150))
    send(mouse('pointermove', 190, 150))
    drawFrame()
    const panned = last()
    // ⌘Tab with the button held: the pointerup went to another window.
    send(mouse('pointermove', 250, 150, 0))
    send(mouse('pointermove', 100, 120, 0))
    drawFrame()
    expect(last()).toEqual(panned)
    send(mouse('pointerup', 100, 120, 0))
    expect(onSelect).not.toHaveBeenCalled()

    send(mouse('pointerdown', 150, 150))
    send(mouse('pointermove', 120, 150))
    drawFrame()
    const calls = onCamera.mock.calls.length
    send(Object.assign(new Event('lostpointercapture'), { pointerId: 9 }))
    send(mouse('pointermove', 60, 150))
    drawFrame()
    expect(onCamera).toHaveBeenCalledTimes(calls)

    // A plain click still selects: lostpointercapture arrives after pointerup.
    send(mouse('pointerdown', 150, 150))
    send(mouse('pointerup', 150, 150, 0))
    send(Object.assign(new Event('lostpointercapture'), { pointerId: 9 }))
    expect(onSelect).toHaveBeenCalledOnce()
  })

  it('un cambio solo de cámara redibuja sin volver a medir el lienzo', () => {
    const { canvas, element, send, drawFrame, last } = dropper()
    expect(element.getBoundingClientRect).toHaveBeenCalledOnce()
    canvas.zoom(1.5)
    canvas.rotate(15)
    expect(element.getBoundingClientRect).toHaveBeenCalledOnce()
    fingers(send, 'pointerdown', around(0, 60))
    for (const radius of [70, 80, 90]) {
      fingers(send, 'pointermove', around(0, radius))
      // Each frame reports the camera, which comes back through update(). (Pointer events read
      // the canvas position themselves; only the frames are counted.)
      const measured = element.getBoundingClientRect.mock.calls.length
      drawFrame()
      expect(element.getBoundingClientRect).toHaveBeenCalledTimes(measured)
    }
    fingers(send, 'pointerup', around(0, 90))
    expect(last().zoom).toBeCloseTo(2.25, 9)
    const measured = element.getBoundingClientRect.mock.calls.length
    // While paused the ResizeObserver is ignored, so the next update measures again.
    canvas.setPaused(true)
    canvas.setPaused(false)
    canvas.rotate(15)
    expect(element.getBoundingClientRect).toHaveBeenCalledTimes(measured + 1)
  })
})
