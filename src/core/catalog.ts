import { OWNED_BOTTLES, RESERVA_ID, RESERVA_LABEL, itemLabel, type InventoryItem } from './inventory'
import type { Ink, InkType } from './model'

function tipo(item: InventoryItem): Exclude<InkType, 'reserva' | 'color'> | 'color' {
  if (item.role === 'negro') return 'negro'
  if (item.role === 'blanco') return 'gris con blanco'
  if (item.role === 'diluyente') return 'greywash'
  return 'color'
}

export function inkFromItem(item: InventoryItem): Ink {
  const base = {
    id: item.id,
    nombre: itemLabel(item),
    fabricante: item.brand,
    linea: item.brand,
    referencia: item.sku || item.name,
    fuente: item.searchUrl || 'https://www.killerinktattoo.de/search?sSearch=' + encodeURIComponent(item.sku || item.name),
    fecha: item.purchased || '2026-12-02',
    evidencia: item.origin === 'owned' ? 'catálogo' as const : 'manual' as const,
  }
  if (item.role === 'color' && item.approxHex) return { ...base, tipo: 'color' as const, hex: item.approxHex }
  return { ...base, tipo: tipo(item) as Exclude<InkType, 'color'> }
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
    fecha: '2026-12-02',
    evidencia: 'catálogo',
    tipo: 'reserva',
  },
]
