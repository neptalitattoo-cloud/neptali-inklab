import type { DecodeResponse } from './decode.worker'
import { mapSize } from './image-size'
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

function drawSource(source: CanvasImageSource, sourceWidth: number, sourceHeight: number) {
  const { width, height, scaled } = mapSize(sourceWidth, sourceHeight)
  const canvas = rasterCanvas(width, height)
  try {
    const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
    if (!context) throw new Error('No se pudo preparar el lienzo de la imagen.')
    if (scaled) context.imageSmoothingQuality = 'high'
    context.drawImage(source, 0, 0, width, height)
    return canvas
  } catch (error) {
    releaseCanvas(canvas)
    throw error
  }
}

/**
 * B19: decodifica y reduce la foto en un worker para no congelar la página con fotos de 12–48 MP. Devuelve
 * undefined si el navegador no puede (se usa entonces el hilo principal).
 */
async function decodeInWorker(blob: Blob): Promise<HTMLCanvasElement | undefined> {
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return
  let worker: Worker | undefined
  try {
    worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' })
    const target = worker
    const response = await new Promise<DecodeResponse>((resolve) => {
      target.onmessage = ({ data }: MessageEvent<DecodeResponse>) => resolve(data)
      target.onerror = target.onmessageerror = () => resolve({ ok: false })
      target.postMessage(blob)
    })
    if (!response.ok) return
    const canvas = rasterCanvas(response.width, response.height)
    const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
    if (!context) {
      releaseCanvas(canvas)
      return
    }
    context.putImageData(new ImageData(response.data, response.width, response.height), 0, 0)
    return canvas
  } catch {
    return
  } finally {
    worker?.terminate()
  }
}

async function decodeImage(blob: Blob): Promise<HTMLCanvasElement> {
  const decoded = await decodeInWorker(blob)
  if (decoded) return decoded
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
      image.onerror = () => reject(new Error('No se pudo abrir la imagen. Elige un PNG, JPEG o WebP válido.'))
    })
    image.src = url
    await loaded
    return drawSource(image, image.naturalWidth, image.naturalHeight)
  } finally {
    URL.revokeObjectURL(url)
  }
}

type ProcessOptions = Omit<MapRequest, 'raster'>

export async function openImage(blob: Blob, options: ProcessOptions) {
  const original = await decodeImage(blob)
  try {
    const result = await processImage(original, options)
    return { original, ...result }
  } catch (error) {
    releaseCanvas(original)
    throw error
  }
}

export async function processImage(original: HTMLCanvasElement, options: ProcessOptions) {
  const { width, height } = original
  const { savedMap } = options
  if (savedMap && (width !== savedMap.width || height !== savedMap.height)) {
    throw new Error(`La imagen original mide ${width} × ${height} px y el mapa guardado mide ${savedMap.width} × ${savedMap.height} px. Las dimensiones deben coincidir.`)
  }
  const { data } = original.getContext('2d')!.getImageData(0, 0, width, height)
  const worker = new Worker(new URL('./process.worker.ts', import.meta.url), { type: 'module' })
  try {
    const request: MapRequest = { ...options, raster: { data, width, height } }
    const response = await new Promise<MapResponse>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<MapResponse>) => resolve(data)
      worker.onerror = worker.onmessageerror = () => reject(new Error('No se pudo iniciar el procesamiento local.'))
      worker.postMessage(request, [data.buffer])
    })
    if ('error' in response) throw new Error(response.error)
    const { rgba, ...result } = response
    const canvas = rasterCanvas(width, height)
    try {
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No se pudo preparar el lienzo del mapa.')
      context.putImageData(new ImageData(rgba, width, height), 0, 0)
      return { ...result, canvas }
    } catch (error) {
      releaseCanvas(canvas)
      throw error
    }
  } finally {
    worker.terminate()
  }
}
