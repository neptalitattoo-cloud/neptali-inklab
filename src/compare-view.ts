// Estado compartido y piezas de interfaz de la comparación «Original · Mis tintas · Catálogo Killer Ink»
// para la mesa de dibujo y el cuentagotas. El cálculo está en core/compare.ts.
import { loadFullCatalog } from './core/catalog-full'
import {
  catalogBrands, compareLayers, displayHex, fidelity, fidelityLabel, layerAssignments, layerLut, recolorPixels,
  type CatalogInk, type CompareView, type Fidelity, type InkPick, type LayerComparison, type RecolorView,
} from './core/compare'
import type { InventoryItem } from './core/inventory'
import type { FragmentMap, Progress, Project, SessionLogEntry } from './core/model'
import type { PaletteRow } from './core/order'
import { rasterCanvas, releaseCanvas } from './image'
import { errorText } from './ui'

export type { CompareView, RecolorView }

export const BRANDS_KEY = 'neptali-inklab:catalogo-marcas-excluidas'
export const APPROX_NOTE = 'colores aproximados'

const oneDecimal = new Intl.NumberFormat('es-AT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const formatDelta = (value: number) => oneDecimal.format(value)

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/** Marcas desactivadas en este dispositivo. Se guardan las excluidas: una marca nueva aparece activa. */
export function readExcludedBrands(store = storage()): Set<string> {
  try {
    const value: unknown = JSON.parse(store?.getItem(BRANDS_KEY) ?? '[]')
    return new Set(Array.isArray(value) ? value.filter((brand): brand is string => typeof brand === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveExcludedBrands(excluded: ReadonlySet<string>, store = storage()) {
  try {
    if (excluded.size) store?.setItem(BRANDS_KEY, JSON.stringify([...excluded].sort()))
    else store?.removeItem(BRANDS_KEY)
  } catch {
    // Safari en privado puede rechazar el almacenamiento: el filtro sigue valiendo en esta sesión.
  }
}

export const isRecolor = (view: CompareView): view is RecolorView => view === 'mis-tintas' || view === 'catalogo'

/**
 * Compara las capas y guarda en caché los lienzos recoloreados por vista, Color/Grises, filtro de marcas
 * y tintas: se recalculan solo si cambia algún color (una LUT capa → color y un recorrido de ImageData).
 */
export class ComparisonStore {
  catalog?: CatalogInk[]
  error?: string
  excluded = readExcludedBrands()
  private loading?: Promise<void>
  private map?: FragmentMap
  private raster?: HTMLCanvasElement
  private rows: readonly PaletteRow[] = []
  private items: readonly InventoryItem[] = []
  private log: readonly SessionLogEntry[] = []
  private progress: Readonly<Record<string, Progress>> = {}
  private cached?: LayerComparison[]
  private base?: Uint32Array
  private readonly canvases = new Map<string, { signature: string; canvas: HTMLCanvasElement }>()
  private readonly listeners = new Set<() => void>()

  update(project: Project | undefined, raster: HTMLCanvasElement | undefined, rows: readonly PaletteRow[], items: readonly InventoryItem[]) {
    const map = project?.map
    if (map !== this.map || raster !== this.raster) {
      for (const { canvas } of this.canvases.values()) releaseCanvas(canvas)
      this.canvases.clear()
      this.base = undefined
    }
    const log = project?.log ?? [], progress = project?.progress ?? {}
    if (map !== this.map || rows !== this.rows || items !== this.items || log !== this.log || progress !== this.progress) this.cached = undefined
    this.map = map
    this.raster = raster
    this.rows = rows
    this.items = items
    this.log = log
    this.progress = progress
  }

  get ready() {
    return !!this.catalog
  }

  /** Descarga el catálogo completo (una vez). Avisa a los oyentes al terminar o fallar. */
  load(): Promise<void> {
    if (this.catalog) return Promise.resolve()
    this.loading ??= loadFullCatalog().then((catalog) => {
      this.catalog = catalog
      this.error = undefined
      this.cached = undefined
      this.notify()
    }, (error: unknown) => {
      this.loading = undefined
      this.error = 'No se pudo cargar el catálogo. ' + errorText(error)
      this.notify()
    })
    return this.loading
  }

  onChange(listener: () => void) {
    this.listeners.add(listener)
  }

  private notify() {
    for (const listener of this.listeners) listener()
  }

  layers(): LayerComparison[] {
    if (!this.map) return []
    this.cached ??= compareLayers({
      rows: this.rows, map: this.map, items: this.items, catalog: this.catalog ?? [], excluded: this.excluded,
      assignments: layerAssignments(this.rows, this.map, this.log, this.progress),
    })
    return this.cached
  }

  layer(index: number | undefined) {
    return index === undefined ? undefined : this.layers().find((layer) => layer.index === index)
  }

  fidelity(view: RecolorView): Fidelity {
    return fidelity(this.layers(), view)
  }

  brands() {
    return this.catalog ? catalogBrands(this.catalog) : []
  }

  setExcluded(excluded: Set<string>) {
    this.excluded = excluded
    saveExcludedBrands(excluded)
    this.cached = undefined
    this.notify()
  }

  /** Mapa recoloreado con las tintas de la vista. Sin catálogo cargado, la vista Catálogo no tiene lienzo. */
  canvas(view: RecolorView, gray: boolean): HTMLCanvasElement | undefined {
    const { map, raster } = this
    if (!map || !raster || (view === 'catalogo' && !this.catalog)) return
    const colors = new Map(this.layers().map((layer) => [layer.index, displayHex(view === 'catalogo' ? layer.catalog : layer.mine, gray)]))
    const signature = [...colors].join(';')
    const key = view + (gray ? ':grises' : ':color')
    const cached = this.canvases.get(key)
    if (cached?.signature === signature) return cached.canvas
    const { width, height, labels } = map
    this.base ??= new Uint32Array(raster.getContext('2d')!.getImageData(0, 0, width, height).data.buffer)
    const canvas = cached?.canvas ?? rasterCanvas(width, height)
    const context = canvas.getContext('2d')!
    const image = context.createImageData(width, height)
    recolorPixels(labels, this.base, layerLut(map, colors), new Uint32Array(image.data.buffer))
    context.putImageData(image, 0, 0)
    this.canvases.set(key, { signature, canvas })
    return canvas
  }
}

export const comparison = new ComparisonStore()

// ---------------------------------------------------------------- piezas de interfaz

export function setCompareButtons(group: HTMLElement, view: CompareView | undefined) {
  for (const button of group.querySelectorAll<HTMLButtonElement>('button[data-compare]')) {
    button.setAttribute('aria-pressed', String(button.dataset.compare === view))
  }
}

/** Línea de fidelidad de la vista. `data-score` lleva el ΔE00 medio sin redondear (pruebas). */
export function renderScore(element: HTMLElement, view: CompareView) {
  const parts: (string | Node)[] = []
  delete element.dataset.score
  element.dataset.view = view
  const strong = (text: string) => Object.assign(document.createElement('strong'), { textContent: text })
  const note = () => Object.assign(document.createElement('small'), { textContent: APPROX_NOTE })
  const score = (target: RecolorView) => comparison.fidelity(target).score
  if (view === 'original') {
    parts.push(strong('Imagen subida'), ' · referencia de la comparación')
  } else if (view === 'mapa') {
    const mine = score('mis-tintas')
    const catalog = comparison.ready ? score('catalogo') : null
    if (mine !== null) parts.push('Mis tintas ', strong('ΔE ' + formatDelta(mine)))
    if (catalog !== null) parts.push(' · Catálogo ', strong('ΔE ' + formatDelta(catalog)))
    if (parts.length) parts.push(' · ', note())
  } else if (view === 'catalogo' && !comparison.ready) {
    parts.push(comparison.error ?? 'Cargando catálogo…')
  } else {
    const value = score(view)
    if (value === null) parts.push('No hay capas para comparar.')
    else {
      element.dataset.score = String(value)
      parts.push(strong('Fidelidad: ΔE medio ' + formatDelta(value)), ' · ' + fidelityLabel(value) + ' · ', note())
    }
  }
  element.replaceChildren(...parts)
}

function swatch(hex: string) {
  const span = document.createElement('span')
  span.className = 'swatch'
  span.setAttribute('aria-hidden', 'true')
  span.style.backgroundColor = hex
  return span
}

function tag(text: string, kind = '') {
  const span = document.createElement('span')
  span.className = 'compare-tag' + (kind ? ' ' + kind : '')
  span.textContent = text
  return span
}

function pickRow(title: string, pick: InkPick, kind: 'mine' | 'catalog') {
  const row = document.createElement('div')
  row.className = 'compare-row'
  row.dataset.kind = kind
  row.dataset.hex = pick.hex
  row.dataset.score = String(pick.score)
  if (pick.catalog) row.dataset.id = pick.catalog.id
  if (pick.brand) row.dataset.brand = pick.brand
  const dt = document.createElement('dt')
  dt.textContent = title
  const dd = document.createElement('dd')
  const name = document.createElement('strong')
  name.textContent = pick.source === 'catalogo' && pick.brand ? `${pick.brand} ${pick.label}` : pick.label
  const detail = document.createElement('small')
  const source = pick.source === 'mezcla' ? 'mezcla aproximada' : pick.source === 'reserva' ? 'sin tinta'
    : pick.source === 'ninguna' ? 'sin tinta' : pick.source === 'propia' && kind === 'catalog' ? 'ya está en Mis tintas' : ''
  detail.textContent = ['ΔE00 ' + formatDelta(pick.score), source, pick.assigned ? 'tu elección' : ''].filter(Boolean).join(' · ')
  const info = document.createElement('div')
  info.append(name, detail)
  const tags = document.createElement('div')
  tags.className = 'compare-tags'
  if (pick.source === 'catalogo') tags.append(tag('Por comprar', 'buy'))
  if (pick.catalog?.confidence === 'baja') tags.append(tag('confianza baja'))
  if (pick.catalog && !pick.catalog.inStock) tags.append(tag('sin stock', 'out'))
  if (pick.catalog?.searchUrl) {
    const link = document.createElement('a')
    link.href = pick.catalog.searchUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.className = 'compare-link'
    link.textContent = 'Ver en la tienda ↗'
    link.setAttribute('aria-label', `Ver ${pick.brand ?? ''} ${pick.label} en la tienda Killer Ink (se abre en otra pestaña)`.replace(/\s+/g, ' '))
    tags.append(link)
  }
  if (tags.childElementCount) info.append(tags)
  dd.append(swatch(pick.hex), info)
  row.append(dt, dd)
  return row
}

/** Tarjeta de la capa seleccionada: mejor tinta propia, mejor del catálogo, mejora y enlace a la tienda. */
export function renderLayerCard(container: HTMLElement, layer: LayerComparison | undefined) {
  container.hidden = !layer
  if (!layer) {
    container.replaceChildren()
    return
  }
  const heading = document.createElement('h3')
  heading.textContent = 'Mis tintas frente al catálogo'
  const list = document.createElement('dl')
  list.className = 'compare-card'
  list.append(pickRow('Mis tintas', layer.mine, 'mine'))
  const gain = document.createElement('p')
  gain.className = 'compare-gain'
  if (comparison.ready) {
    list.append(pickRow('Catálogo Killer Ink', layer.catalog, 'catalog'))
    gain.dataset.gain = String(layer.gain)
    gain.textContent = layer.gain > 0.05 ? `Mejora con el catálogo: ${formatDelta(layer.gain)} ΔE00 menos`
      : layer.catalog.source === 'reserva' ? 'Reserva de piel en las dos vistas.'
      : 'Tus tintas ya son la opción más cercana.'
  } else {
    gain.textContent = comparison.error ?? 'Cargando catálogo…'
  }
  const note = document.createElement('p')
  note.className = 'helper'
  note.textContent = 'Colores aproximados por el nombre, no muestras medidas.'
  container.replaceChildren(heading, list, gain, note)
}

/**
 * Casillas de marcas del catálogo (plegable). Se construye una vez y después solo se sincroniza, para no
 * perder el foco del teclado al marcar.
 */
export function renderBrandFilter(box: HTMLDetailsElement) {
  const count = box.querySelector<HTMLElement>('[data-brand-count]')!
  const body = box.querySelector<HTMLElement>('[data-brand-list]')!
  const brands = comparison.brands()
  const active = brands.filter(({ brand }) => !comparison.excluded.has(brand)).length
  count.textContent = brands.length ? `${active} de ${brands.length}` : ''
  if (!brands.length) {
    body.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'helper', textContent: comparison.error ?? 'Cargando catálogo…',
    }))
    delete box.dataset.built
    return
  }
  if (box.dataset.built !== String(brands.length)) {
    box.dataset.built = String(brands.length)
    const actions = document.createElement('div')
    actions.className = 'button-row brand-actions'
    for (const [label, all] of [['Todas', true], ['Ninguna', false]] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.addEventListener('click', () => comparison.setExcluded(all ? new Set() : new Set(brands.map(({ brand }) => brand))))
      actions.append(button)
    }
    const list = document.createElement('ul')
    list.className = 'brand-list'
    list.setAttribute('aria-label', 'Marcas del catálogo')
    list.append(...brands.map(({ brand, count }) => {
      const item = document.createElement('li')
      const label = document.createElement('label')
      label.className = 'check'
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.value = brand
      input.addEventListener('change', () => {
        const excluded = new Set(comparison.excluded)
        if (input.checked) excluded.delete(brand)
        else excluded.add(brand)
        comparison.setExcluded(excluded)
      })
      const text = document.createElement('span')
      text.textContent = `${brand} `
      const small = document.createElement('small')
      small.className = 'helper'
      small.textContent = `(${count})`
      text.append(small)
      label.append(input, text)
      item.append(label)
      return item
    }))
    const empty = document.createElement('p')
    empty.className = 'helper brand-empty'
    empty.setAttribute('role', 'status')
    body.replaceChildren(actions, empty, list)
  }
  for (const input of body.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) input.checked = !comparison.excluded.has(input.value)
  const empty = body.querySelector<HTMLElement>('.brand-empty')!
  empty.textContent = active ? '' : 'Ninguna marca activa: la vista Catálogo solo usa tus botes.'
  empty.hidden = !!active
}
