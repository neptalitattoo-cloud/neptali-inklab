// Color de referencia de los botes propios y modelo de lavado. Módulo puro y de bajo nivel (sin DOM y sin
// depender de compare.ts ni de cards.ts) para que el motor único de sugerencias (suggest.ts), las cartas y la
// comparación usen exactamente los mismos colores.
import { hexToRgb, rgbToLab } from './color-space'
import { OWNED_ITEMS, REFERENCE_HEX, type InventoryItem } from './inventory'
import type { Lab, LayerInk } from './model'

/**
 * Ganancia mínima (ΔE00) para que una mezcla sustituya a la tinta sola, para cambiar de tinta en la vista
 * Catálogo y para anunciar «Mejora» o «Por comprar». Los colores propios y los del catálogo se estiman de
 * forma distinta: diferencias menores no significan nada.
 */
export const MIN_GAIN = 2

/** Croma (C*) por debajo del cual un color se trata como neutro: grises, negros, blancos y lavados. */
export const NEUTRAL_CHROMA = 8

export const hexLab = (hex: string): Lab => rgbToLab(...hexToRgb(hex))
export const chroma = ({ a, b }: Lab) => Math.hypot(a, b)

/**
 * Hex de referencia de un ítem propio: el suyo, o la constante de negro/blanco. Ninguno si su color está
 * por confirmar (Heavy Flow, ver COLOR_CHECKS en inventory.ts).
 */
export function ownHex(item: InventoryItem): string | undefined {
  if (item.colorPending) return
  return item.approxHex ?? (item.role === 'negro' ? REFERENCE_HEX.negro : item.role === 'blanco' ? REFERENCE_HEX.blanco : undefined)
}

/** Botes propios con referencia de color (negro y blanco sin hex: REFERENCE_HEX). Sin diluyentes ni colores por confirmar. */
export function ownedBottles(items: readonly InventoryItem[]): { item: InventoryItem; hex: string; lab: Lab }[] {
  return items.flatMap((item) => {
    if (item.origin === 'wishlist' || item.role === 'diluyente') return []
    const hex = ownHex(item)
    return hex ? [{ item, hex, lab: hexLab(hex) }] : []
  })
}

/**
 * Color aproximado de una tinta o mezcla (componentes por partes). Los colores se mezclan en Lab
 * (media ponderada). Un diluyente sin color de referencia aclara hacia la piel: con una fracción f de
 * pigmento, L = 100 − (100 − L_mezcla) · √f y a, b se escalan por √f. Con Union Black (#151515, L* 6,8):
 * lavado claro 1:3 ≈ L* 53,4, muy claro 1:15 ≈ L* 76,7 y extraclaro 1:31 ≈ L* 83,5.
 * Es un modelo digital sin calibrar con muestras en piel. Devuelve undefined si algún componente no
 * tiene color (p. ej. por confirmar).
 */
export function inkLab(components: LayerInk['components'], items: readonly InventoryItem[]): Lab | undefined {
  let pigment = 0, clear = 0
  const sum = { l: 0, a: 0, b: 0 }
  for (const { id, parts } of components) {
    if (!(parts > 0)) continue
    const item = items.find((ink) => ink.id === id) ?? OWNED_ITEMS.find((ink) => ink.id === id)
    if (!item || item.colorPending) return
    const hex = item.role === 'diluyente' ? item.approxHex : ownHex(item)
    const lab = hex ? hexLab(hex) : undefined
    if (!lab) {
      if (item.role !== 'diluyente') return
      clear += parts
      continue
    }
    pigment += parts
    sum.l += lab.l * parts
    sum.a += lab.a * parts
    sum.b += lab.b * parts
  }
  if (!pigment) return
  const mix = { l: sum.l / pigment, a: sum.a / pigment, b: sum.b / pigment }
  if (!clear) return mix
  const strength = Math.sqrt(pigment / (pigment + clear))
  return { l: 100 - (100 - mix.l) * strength, a: mix.a * strength, b: mix.b * strength }
}
