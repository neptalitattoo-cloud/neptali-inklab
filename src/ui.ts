export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

export const setText = (id: string, value: string) => { element(id).textContent = value }

export const formats = {
  value: new Intl.NumberFormat('es-AT', { maximumFractionDigits: 2 }),
  volume: new Intl.NumberFormat('es-AT', { minimumFractionDigits: 2, maximumFractionDigits: 4 }),
  scale: new Intl.NumberFormat('es-AT', { maximumFractionDigits: 4 }),
}

export function layerName(order: number, hex: string, grayValue?: number | null) {
  return `Capa ${order} · ${grayValue == null ? hex : `Gris ${formats.value.format(grayValue)}`}`
}

export function areaLabel(areaMm2: number) {
  return (areaMm2 > 0 && areaMm2 < 0.01 ? '< 0,01' : formats.value.format(areaMm2)) + ' mm²'
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Se produjo un error.'
}
