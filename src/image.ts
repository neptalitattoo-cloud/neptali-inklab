import type { FragmentMap, Mode, Settings } from './core/model'
import type { MapRequest, MapResponse } from './process.worker'

export function rasterCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function drawSource(source: CanvasImageSource, width: number, height: number) {
  if (width > 4096 || height > 4096 || width * height > 4_000_000) {
    throw new Error('La imagen supera 4 megapíxeles o 4096 px por lado. Reduce su tamaño y vuelve a importarla.')
  }
  const canvas = rasterCanvas(width, height)
  const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!
  context.drawImage(source, 0, 0)
  return canvas
}

export async function decodeImage(blob: Blob): Promise<HTMLCanvasElement> {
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

export async function processImage(
  original: HTMLCanvasElement, mode: Mode, settings: Settings, widthCm: number, savedMap?: FragmentMap,
): Promise<{ map: FragmentMap; canvas: HTMLCanvasElement }> {
  const { width, height } = original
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
    canvas.getContext('2d')!.putImageData(new ImageData(response.rgba, width, height), 0, 0)
    return { map: response.map, canvas }
  } finally {
    worker.terminate()
  }
}
