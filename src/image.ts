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
  const scale = Math.min(1, 4096 / width, 4096 / height, Math.sqrt(4_000_000 / (width * height)))
  if (scale < 1) {
    width = Math.max(1, Math.floor(width * scale))
    height = Math.max(1, Math.floor(height * scale))
  }
  const canvas = rasterCanvas(width, height)
  try {
    const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
    if (!context) throw new Error('No se pudo preparar el lienzo de la imagen.')
    if (scale < 1) context.imageSmoothingQuality = 'high'
    context.drawImage(source, 0, 0, width, height)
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
