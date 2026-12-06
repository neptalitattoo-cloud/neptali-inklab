/**
 * Tamaño del lienzo del mapa: como mucho 4096 px por lado y 4 megapíxeles (límite de lienzo de iOS y
 * memoria de un iPhone). Lo comparten la decodificación en el worker y la del hilo principal.
 */
export function mapSize(width: number, height: number): { width: number; height: number; scaled: boolean } {
  const scale = Math.min(1, 4096 / width, 4096 / height, Math.sqrt(4_000_000 / (width * height)))
  if (scale >= 1) return { width, height, scaled: false }
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)), scaled: true }
}
