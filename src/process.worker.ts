import type { FragmentMap, Mode, Settings } from './core/model'
import type { Raster } from './core/quantize'
import { buildMap, mapPixels } from './core/segment'

export interface MapRequest {
  raster: Raster
  mode: Mode
  settings: Settings
  widthCm: number
  savedMap?: FragmentMap
}

export type MapResponse =
  | { map: FragmentMap; rgba: Uint8ClampedArray<ArrayBuffer> }
  | { error: string }

const worker = self as DedicatedWorkerGlobalScope
worker.onmessage = ({ data }: MessageEvent<MapRequest>) => {
  try {
    const { raster, mode, settings, widthCm, savedMap } = data
    const map = savedMap ?? buildMap(raster, mode, settings, widthCm)
    const rgba = mapPixels(map, raster.data)
    const response: MapResponse = { map, rgba }
    worker.postMessage(response, [map.labels.buffer as ArrayBuffer, rgba.buffer])
  } catch {
    worker.postMessage({ error: 'No se pudo procesar la imagen.' } satisfies MapResponse)
  }
}
