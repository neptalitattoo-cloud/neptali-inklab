// Esténcil: contornos de las capas del mapa (negro sobre blanco). Módulo puro, sin DOM.
import type { FragmentMap } from './model'

/** Grosor del trazo, en píxeles del mapa, a cada lado del borde (1 px hasta 750 px de lado). */
export function stencilThickness(width: number, height: number): number {
  return Math.max(1, Math.round(Math.max(width, height) / 750))
}

/**
 * Máscara de contornos: 1 donde un píxel toca (a `thickness` píxeles en horizontal o vertical) otro de
 * una capa distinta o el fondo; 0 en el resto. Separa capas, no zonas: dos zonas vecinas de la misma
 * capa no llevan línea entre ellas. Un píxel del motivo en el borde de la imagen también es contorno.
 */
export function stencilMask(map: Pick<FragmentMap, 'width' | 'height' | 'labels' | 'fragments'>, thickness = stencilThickness(map.width, map.height)): Uint8Array {
  const { width, height, labels, fragments } = map
  const layer = new Uint32Array(fragments.length + 1)
  for (const [i, { paletteIndex }] of fragments.entries()) layer[i + 1] = paletteIndex + 1
  const mask = new Uint8Array(labels.length)
  const t = Math.max(1, Math.floor(thickness))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const own = layer[labels[i]]
      if (!own) continue
      if (x < t || y < t || x >= width - t || y >= height - t) {
        // Borde de la imagen: el motivo termina aquí.
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) { mask[i] = 1; continue }
      }
      for (let d = 1; d <= t && !mask[i]; d++) {
        if ((x >= d && layer[labels[i - d]] !== own) || (x + d < width && layer[labels[i + d]] !== own) ||
            (y >= d && layer[labels[i - d * width]] !== own) || (y + d < height && layer[labels[i + d * width]] !== own)) mask[i] = 1
      }
    }
  }
  return mask
}

/** RGBA (orden de bytes de ImageData) del esténcil: negro en los contornos, blanco opaco en el resto. */
export function stencilRgba(mask: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(mask.length * 4).fill(255)
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 0
  }
  return rgba
}
