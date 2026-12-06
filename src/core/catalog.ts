import { OWNED_BOTTLES, RESERVA_ID, RESERVA_LABEL, itemLabel, pendingLabel, type InventoryItem } from './inventory'
import type { Ink } from './model'

// Sin fechas de compra (ni por defecto): la app no depende de ellas.
export function inkFromItem(item: InventoryItem): Ink {
  const base = {
    id: item.id,
    nombre: pendingLabel(item, itemLabel(item)),
    fabricante: item.brand,
    linea: item.brand,
    referencia: item.sku || item.name,
    fuente: item.searchUrl || 'https://www.killerinktattoo.de/search?sSearch=' + encodeURIComponent(item.sku || item.name),
    evidencia: item.origin === 'owned' ? 'catálogo' as const : 'manual' as const,
  }
  if (item.role === 'negro') return { ...base, tipo: 'negro' }
  if (item.role === 'blanco') return { ...base, tipo: 'gris con blanco' }
  if (item.role === 'diluyente') return { ...base, tipo: 'greywash' }
  // Un color sin referencia (p. ej. por confirmar o importado sin hex) se queda sin hex, nunca con uno inventado.
  return item.approxHex ? { ...base, tipo: 'color', hex: item.approxHex } : { ...base, tipo: 'color' }
}

export const CATALOG: readonly Ink[] = [
  ...OWNED_BOTTLES.map(inkFromItem),
  {
    id: RESERVA_ID,
    nombre: RESERVA_LABEL,
    fabricante: 'Neptali InkLab',
    linea: 'Estudio',
    referencia: 'Reserva de piel',
    fuente: '',
    evidencia: 'catálogo',
    tipo: 'reserva',
  },
]
