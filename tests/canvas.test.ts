import { afterEach, describe, expect, it, vi } from 'vitest'
import { MotifCanvas } from '../src/canvas'
import { DEFAULT_CAMERA, DEFAULT_SETTINGS, PROJECT_VERSION, type Project } from '../src/core/model'

class TestCanvas extends EventTarget {
  width = 300
  height = 300
  getContext() {
    return { setTransform() {}, clearRect() {} }
  }
  getBoundingClientRect() {
    return { width: 300, height: 300, top: 0, left: 0 }
  }
}

function fixture() {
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
  return { canvas, element, onCamera, project }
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
    const { element, onCamera } = fixture()
    const gesture = (type: string, scale: number) =>
      element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale }))
    expect(gesture('gesturestart', 1)).toBe(false)
    expect(gesture('gesturechange', 1.5)).toBe(false)
    expect(gesture('gesturechange', 2)).toBe(false)
    expect(onCamera).not.toHaveBeenCalled()
    expect(gesture('gestureend', 2)).toBe(false)
    expect(onCamera).toHaveBeenCalledExactlyOnceWith({ zoom: 2, x: 0.5, y: 0.5 })
  })
})
