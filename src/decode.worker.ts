// B19: decodifica y reduce la foto fuera del hilo principal (OffscreenCanvas). Si el navegador no puede
// (Safari anterior al 16.4, sin OffscreenCanvas 2D) o la imagen falla, responde { ok: false } y image.ts
// usa el camino de siempre en el hilo principal, que da el mensaje de error adecuado.
import { mapSize } from './image-size'

export type DecodeResponse =
  | { ok: true; width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }
  | { ok: false }

const worker = self as DedicatedWorkerGlobalScope
worker.onmessage = async ({ data: blob }: MessageEvent<Blob>) => {
  try {
    if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function') throw new Error('sin OffscreenCanvas')
    // La orientación EXIF se aplica igual que en el hilo principal.
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
    try {
      const { width, height, scaled } = mapSize(bitmap.width, bitmap.height)
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null
      if (!context) throw new Error('sin contexto 2D')
      if (scaled) context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, width, height)
      const image = context.getImageData(0, 0, width, height)
      worker.postMessage({ ok: true, width, height, data: image.data } satisfies DecodeResponse, [image.data.buffer])
    } finally {
      bitmap.close()
    }
  } catch {
    worker.postMessage({ ok: false } satisfies DecodeResponse)
  }
}
