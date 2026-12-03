import { detectMode, detectionThumbnail, expandAccents } from './core/detect'
import type { FragmentMap, Mode, ModeDetection, Settings } from './core/model'
import type { Raster } from './core/quantize'
import { buildMap, mapPixels } from './core/segment'

export interface MapRequest {
  raster: Raster
  mode: Mode | 'auto'
  settings: Settings
  widthCm: number
  savedMap?: FragmentMap
  autoPaper?: boolean
}

export type MapResponse =
  | { map: FragmentMap; rgba: Uint8ClampedArray<ArrayBuffer>; mode: Mode; settings: Settings; detection?: ModeDetection }
  | { error: string }

const worker = self as DedicatedWorkerGlobalScope
worker.onmessage = ({ data }: MessageEvent<MapRequest>) => {
  try {
    const { raster, mode: requested, widthCm, savedMap, autoPaper } = data
    let { settings } = data
    let mode: Mode = requested === 'auto' ? 'grises' : requested
    let detection: ModeDetection | undefined
    let accents: Uint8Array | undefined
    if (!savedMap) {
      const thumbnail = detectionThumbnail(raster)
      const { accents: spots, balance, ...result } = detectMode(thumbnail, widthCm, raster.height / raster.width)
      detection = { ...result, hasAccents: !!spots }
      if (requested === 'auto') {
        mode = result.mode
        if (spots) accents = expandAccents(raster, thumbnail, spots, balance)
      }
      if (mode === 'color' && autoPaper && result.paperBackground && !settings.ignoreWhite) {
        settings = { ...settings, ignoreWhite: true }
      }
    }
    const map = savedMap ?? buildMap(raster, mode, settings, widthCm, accents, detection?.paper)
    const rgba = mapPixels(map, raster.data)
    const response: MapResponse = { map, rgba, mode, settings, detection }
    worker.postMessage(response, [map.labels.buffer as ArrayBuffer, rgba.buffer])
  } catch {
    worker.postMessage({ error: 'No se pudo procesar la imagen.' } satisfies MapResponse)
  }
}
