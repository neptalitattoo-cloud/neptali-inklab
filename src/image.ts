import { detectMode, type ModeDetection } from './core/detect'
import type { FragmentMap, Mode, Settings } from './core/model'
import type { MapRequest, MapResponse } from './process.worker'

export function rasterCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function releaseCanvas(canvas?: HTMLCanvasElement) {
  if (canvas) canvas.width = canvas.height = 0
}

function drawSource(source: CanvasImageSource, width: number, height: number) {
  if (width > 4096 || height > 4096 || width * height > 4_000_000) {
    throw new Error('La imagen supera 4 megapíxeles o 4096 px por lado. Reduce su tamaño y vuelve a importarla.')
  }
  const canvas = rasterCanvas(width, height)
  try {
    const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
    if (!context) throw new Error('No se pudo preparar el lienzo de la imagen.')
    context.drawImage(source, 0, 0)
    return canvas
  } catch (error) {
    releaseCanvas(canvas)
    throw error
  }
}

async function decodeImage(blob: Blob): Promise<HTMLCanvasElement> {
  // The bitmap applies EXIF orientation. The original Blob is stored unchanged.
  const bitmap = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => undefined)
    : undefined
  if (bitmap) {
    try {
      return drawSource(bitmap, bitmap.width, bitmap.height)
    } finally {
      bitmap.close()
    }
  }
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('No se pudo abrir la imagen. Elige un PNG o JPEG válido.'))
    })
    image.src = url
    await loaded
    return drawSource(image, image.naturalWidth, image.naturalHeight)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function detectCanvasMode(canvas: HTMLCanvasElement): ModeDetection {
  const { width, height } = canvas
  return detectMode(canvas.getContext('2d')!.getImageData(0, 0, width, height))
}

export async function openImage(
  blob: Blob, requested: Mode | 'auto', settings: Settings, widthCm: number, savedMap?: FragmentMap,
) {
  const original = await decodeImage(blob)
  try {
    const detection = requested === 'auto' ? detectCanvasMode(original) : undefined
    const mode: Mode = detection?.mode ?? (requested === 'auto' ? 'grises' : requested)
    // Like a photo on paper in Tinta Exacta: in Automático, a color design on white ignores the paper.
    const used = detection?.mode === 'color' && detection.paperBackground ? { ...settings, ignoreWhite: true } : settings
    const result = await processImage(original, mode, used, widthCm, savedMap)
    return { original, mode, detection, settings: used, ...result }
  } catch (error) {
    releaseCanvas(original)
    throw error
  }
}

export async function processImage(
  original: HTMLCanvasElement, mode: Mode, settings: Settings, widthCm: number, savedMap?: FragmentMap,
): Promise<{ map: FragmentMap; canvas: HTMLCanvasElement }> {
  const { width, height } = original
  if (savedMap && (width !== savedMap.width || height !== savedMap.height)) {
    throw new Error(`La imagen original mide ${width} × ${height} px y el mapa guardado mide ${savedMap.width} × ${savedMap.height} px. Las dimensiones deben coincidir.`)
  }
  const { data } = original.getContext('2d')!.getImageData(0, 0, width, height)
  const worker = new Worker(new URL('./process.worker.ts', import.meta.url), { type: 'module' })
  try {
    const request: MapRequest = { raster: { data, width, height }, mode, settings, widthCm, savedMap }
    const response = await new Promise<MapResponse>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<MapResponse>) => resolve(data)
      worker.onerror = worker.onmessageerror = () => reject(new Error('No se pudo iniciar el procesamiento local.'))
      worker.postMessage(request, [data.buffer])
    })
    if ('error' in response) throw new Error(response.error)
    const canvas = rasterCanvas(width, height)
    try {
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No se pudo preparar el lienzo del mapa.')
      context.putImageData(new ImageData(response.rgba, width, height), 0, 0)
      return { map: response.map, canvas }
    } catch (error) {
      releaseCanvas(canvas)
      throw error
    }
  } finally {
    worker.terminate()
  }
}
