import { afterEach, describe, expect, it, vi } from 'vitest'
import { MotifCanvas } from '../src/canvas'
import { DEFAULT_CAMERA, DEFAULT_SETTINGS, PROJECT_VERSION, type Project } from '../src/core/model'

class TestCanvas extends EventTarget {
  width = 300
  height = 300
  readonly clearRect = vi.fn()
  getContext() {
    return { setTransform() {}, clearRect: this.clearRect }
  }
  getBoundingClientRect() {
    return { width: 300, height: 300, top: 0, left: 0 }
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
})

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
    const element = new TestCanvas()
    const canvas = new MotifCanvas(element as unknown as HTMLCanvasElement, onSelect, onCamera, () => {})
    canvas.update(project)
    return { ...base, canvas, element, onCamera, onSelect, last: () => onCamera.mock.calls.at(-1)![0] }
  }
  const pointer = (type: string, pointerId: number, clientX: number, clientY: number) =>
    Object.assign(new Event(type, { cancelable: true }), { pointerId, pointerType: 'touch', isPrimary: pointerId === 1, button: 0, clientX, clientY })
  const around = (degrees: number, radius = 60) => {
    const r = degrees * Math.PI / 180
    return [[1, 150 - radius * Math.cos(r), 150 - radius * Math.sin(r)], [2, 150 + radius * Math.cos(r), 150 + radius * Math.sin(r)]] as const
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
})
