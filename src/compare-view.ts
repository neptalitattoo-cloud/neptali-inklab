// Estado compartido y piezas de interfaz de la comparación «Original · Mis tintas · Catálogo Killer Ink»
// para la mesa de dibujo y el cuentagotas. El cálculo está en core/compare.ts.
import { formatDelta, zoneCardBuilder, type ZoneCard } from './core/cards'
import { loadCatalogSets, loadFullCatalog } from './core/catalog-full'
import {
  catalogBrands, compareLayers, displayHex, fidelity, fidelityLabel, ignoredChoiceText, layerAssignments, layerLut, MIN_GAIN,
  recolorPixels, withCatalogReferences,
  type CatalogInk, type CatalogSet, type CompareView, type Fidelity, type InkPick, type LayerComparison, type RecolorView,
} from './core/compare'
import type { InventoryItem } from './core/inventory'
import type { FragmentMap, LayerInk, Progress, Project, SessionLogEntry } from './core/model'
import type { PaletteRow } from './core/order'
import { rasterCanvas, releaseCanvas } from './image'
import { errorText } from './ui'

export type { CompareView, RecolorView }
export { formatDelta }

export const BRANDS_KEY = 'neptali-inklab:catalogo-marcas-excluidas'
export const APPROX_NOTE = 'colores aproximados'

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
 * Compara las capas y guarda en caché el lienzo recoloreado de la vista activa (uno solo: en iPhone cada
 * lienzo de 4 MP son ~16 MB). Se recalcula solo si cambia la vista, Color/Grises o algún color (una LUT
 * capa → color y un recorrido sobre un único ImageData reutilizado). release() lo libera todo.
 *
 * Carga del catálogo: load() lo pide una vez; si falla, guarda `error` y no vuelve a intentarlo solo (un
 * oyente que llamara a load() al recibir el aviso entraría en un bucle de importaciones fallidas). Solo
 * retry(), desde el botón «Reintentar», lo vuelve a pedir.
 */
export class ComparisonStore {
  catalog?: CatalogInk[]
  error?: string
  excluded = readExcludedBrands()
  private loading?: Promise<void>
  private failures = 0
  /** Ítems con el color del catálogo (withCatalogReferences), por lista de entrada. Se vacía al llegar el catálogo. */
  private references = new WeakMap<readonly InventoryItem[], readonly InventoryItem[]>()
  /** Cartas por capa con la elección con la que se hicieron: un cambio de progreso o registro solo rehace las capas cuya elección cambió. */
  private cardCache?: { build: ReturnType<typeof zoneCardBuilder>; byLayer: Map<number, { key: string; card: ZoneCard | undefined }> }
  private map?: FragmentMap
  private raster?: HTMLCanvasElement
  private rows: readonly PaletteRow[] = []
  private items: readonly InventoryItem[] = []
  /** Inventario completo para recuperar elecciones y excluir botes propios de las compras. */
  private inventory?: readonly InventoryItem[]
  private log: readonly SessionLogEntry[] = []
  private progress: Readonly<Record<string, Progress>> = {}
  private cached?: LayerComparison[]
  private cachedCards?: ZoneCard[]
  /** Sets de fábrica del catálogo (vacío si el JSON no trae `sets`). */
  sets: CatalogSet[] = []
  private base?: Uint32Array
  private image?: ImageData
  private slot?: { signature: string; canvas: HTMLCanvasElement }
  private readonly listeners = new Set<() => void>()

  update(
    project: Project | undefined, raster: HTMLCanvasElement | undefined, rows: readonly PaletteRow[], items: readonly InventoryItem[],
    inventory: readonly InventoryItem[] = items,
  ) {
    const map = project?.map
    if (map !== this.map || raster !== this.raster) this.release()
    const log = project?.log ?? [], progress = project?.progress ?? {}
    if (map !== this.map || rows !== this.rows || items !== this.items || inventory !== this.inventory) this.invalidate()
    else if (log !== this.log || progress !== this.progress) this.invalidateChoices()
    this.map = map
    this.raster = raster
    this.rows = rows
    this.items = items
    this.inventory = inventory
    this.log = log
    this.progress = progress
  }

  get ready() {
    return !!this.catalog
  }

  /**
   * Descarga el catálogo completo (una vez). Avisa a los oyentes al terminar o fallar. Tras un fallo no
   * hace nada hasta retry().
   */
  load(): Promise<void> {
    if (this.catalog || this.error) return this.loading ?? Promise.resolve()
    this.loading ??= loadFullCatalog().then(async (catalog) => {
      this.sets = await loadCatalogSets().catch(() => [])
      this.catalog = catalog
      this.error = undefined
      this.references = new WeakMap()
      this.invalidate()
      this.notify()
    }, (error: unknown) => {
      this.loading = undefined
      this.failures++
      // Algunos navegadores recuerdan el fallo de un módulo: si «Reintentar» tampoco basta, hay que recargar.
      this.error = 'No se pudo cargar el catálogo. ' + errorText(error) + (this.failures > 1 ? ' Si sigue fallando, recarga la página.' : '')
      this.notify()
    })
    return this.loading
  }

  /** «Reintentar»: vuelve a pedir el catálogo tras un fallo. */
  retry(): Promise<void> {
    if (this.catalog) return Promise.resolve()
    if (this.error) {
      this.error = undefined
      this.notify()
    }
    return this.load()
  }

  /**
   * Los ítems con el color de referencia de toda la app: los botes de los pedidos con carta o foto oficial
   * en el catálogo toman ese color (core/compare.ts, catalogHexFor). La misma lista hasta que llegue el
   * catálogo; después, una lista memorizada por cada lista de entrada (las vistas comparan por identidad).
   */
  colorReferences(items: readonly InventoryItem[]): readonly InventoryItem[] {
    if (!this.catalog) return items
    let result = this.references.get(items)
    if (!result) {
      result = withCatalogReferences(items, this.catalog)
      this.references.set(items, result)
    }
    return result
  }

  onChange(listener: () => void) {
    this.listeners.add(listener)
  }

  private notify() {
    for (const listener of this.listeners) listener()
  }

  private invalidate() {
    this.cardCache = undefined
    this.invalidateChoices()
  }

  /** Cambió el progreso o el registro: las elecciones por capa pueden ser otras (las cartas por capa se conservan). */
  private invalidateChoices() {
    this.cached = undefined
    this.cachedCards = undefined
  }

  /**
   * Cartas por zona (core/cards.ts) con las tintas disponibles, el catálogo (si ya llegó) y el filtro de
   * marcas. Un array nuevo solo si cambia alguna carta: marcar zonas o anotar algo sin cambiar la elección
   * de ninguna capa devuelve el mismo array (y la vista no reconstruye el DOM ni recalcula las mezclas).
   */
  cards(): ZoneCard[] {
    const map = this.map
    if (!map) return []
    if (this.cachedCards) return this.cachedCards
    this.cardCache ??= {
      build: zoneCardBuilder({ rows: this.rows, map, items: this.items, catalog: this.catalog ?? [], excluded: this.excluded, inventory: this.inventory }),
      byLayer: new Map(),
    }
    const { build, byLayer } = this.cardCache
    const assignments = layerAssignments(this.rows, map, this.log, this.progress)
    const previous = this.lastCards
    let changed = false
    const cards = this.rows.flatMap((row, position) => {
      const chosen: LayerInk | undefined = assignments.get(row.index)
      const key = chosen ? JSON.stringify(chosen) : ''
      let entry = byLayer.get(row.index)
      if (entry?.key !== key) {
        entry = { key, card: build(row, position, chosen) }
        byLayer.set(row.index, entry)
      }
      return entry.card ?? []
    })
    if (!previous || previous.length !== cards.length || cards.some((card, i) => card !== previous[i])) changed = true
    this.cachedCards = changed ? cards : previous!
    this.lastCards = this.cachedCards
    return this.cachedCards
  }

  private lastCards?: ZoneCard[]

  layers(): LayerComparison[] {
    if (!this.map) return []
    this.cached ??= compareLayers({
      rows: this.rows, map: this.map, items: this.items, catalog: this.catalog ?? [], excluded: this.excluded, inventory: this.inventory,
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
    this.invalidate()
    this.notify()
  }

  /**
   * Mapa recoloreado con las tintas de la vista. Sin catálogo cargado, la vista Catálogo no tiene lienzo.
   * Hay un solo lienzo: pedir otra vista (o Grises) lo repinta, así que solo debe pedirlo quien está en
   * pantalla (la mesa no lo pide mientras el cuentagotas está abierto).
   */
  canvas(view: RecolorView, gray: boolean): HTMLCanvasElement | undefined {
    const { map, raster } = this
    if (!map || !raster || (view === 'catalogo' && !this.catalog)) return
    const colors = new Map(this.layers().map((layer) => [layer.index, displayHex(view === 'catalogo' ? layer.catalog : layer.mine, gray)]))
    const signature = `${view}:${gray ? 'grises' : 'color'}|${[...colors].join(';')}`
    if (this.slot?.signature === signature) return this.slot.canvas
    const { width, height, labels } = map
    this.base ??= new Uint32Array(raster.getContext('2d')!.getImageData(0, 0, width, height).data.buffer)
    const canvas = this.slot?.canvas ?? rasterCanvas(width, height)
    const context = canvas.getContext('2d')!
    if (this.image?.width !== width || this.image.height !== height) this.image = context.createImageData(width, height)
    recolorPixels(labels, this.base, layerLut(map, colors), new Uint32Array(this.image.data.buffer))
    context.putImageData(this.image, 0, 0)
    this.slot = { signature, canvas }
    return canvas
  }

  /** Libera el lienzo recoloreado, el ImageData y la copia de píxeles del mapa (se rehacen al pedirlos). */
  release() {
    releaseCanvas(this.slot?.canvas)
    this.slot = undefined
    this.image = undefined
    this.base = undefined
  }
}

export const comparison = new ComparisonStore()

// ---------------------------------------------------------------- piezas de interfaz

/**
 * Mensaje de carga del catálogo: «Cargando catálogo…» o el error con un botón «Reintentar». Devuelve
 * nodos para poner dentro de un párrafo o una región de estado.
 */
export function catalogStatus(loading = 'Cargando catálogo…'): (string | Node)[] {
  if (!comparison.error) return [loading]
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'catalog-retry'
  button.textContent = 'Reintentar'
  button.setAttribute('aria-label', 'Reintentar: volver a cargar el catálogo de Killer Ink')
  button.addEventListener('click', () => void comparison.retry())
  return [comparison.error + ' ', button]
}

export function setCompareButtons(group: HTMLElement, view: CompareView | undefined) {
  for (const button of group.querySelectorAll<HTMLButtonElement>('button[data-compare]')) {
    button.setAttribute('aria-pressed', String(button.dataset.compare === view))
  }
}

/**
 * Línea de fidelidad de la vista. `data-score` lleva el ΔE00 medio sin redondear (pruebas). Es una región
 * `role="status"`: solo se reescribe si cambia el texto, para que el lector de pantalla no la repita
 * cada vez que se elige una capa.
 */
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
    if (mine !== null) parts.push('Con mis tintas ', strong('ΔE ' + formatDelta(mine)))
    if (catalog !== null) parts.push(' · Catálogo ', strong('ΔE ' + formatDelta(catalog)))
    if (parts.length) parts.push(' · ', note())
  } else if (view === 'catalogo' && !comparison.ready) {
    parts.push(...catalogStatus())
  } else {
    const value = score(view)
    if (value === null) parts.push('No hay capas para comparar.')
    else {
      element.dataset.score = String(value)
      parts.push(strong('Fidelidad: ΔE medio ' + formatDelta(value)), ' · ' + fidelityLabel(value) + ' · ', note())
    }
  }
  const text = parts.map((part) => typeof part === 'string' ? part : part.textContent).join('')
  if (element.textContent !== text || element.childNodes.length !== parts.length) element.replaceChildren(...parts)
}

/** Texto bajo la tarjeta de la capa: mejora real, otro bote propio, diferencia mínima o sin tinta. */
export function gainText(layer: LayerComparison, ready: boolean, error?: string): string {
  if (!ready) return error ?? 'Cargando catálogo…'
  const { mine, catalog, gain, nearest } = layer
  if (mine.source === 'reserva' && catalog.source === 'reserva') return 'Reserva de piel en las dos vistas.'
  if (catalog.source === 'ninguna') return 'Sin tinta disponible: ni entre tus tintas disponibles hoy ni en las marcas activas del catálogo.'
  if (mine.source === 'ninguna') return `Sin tinta propia disponible: el catálogo propone ${inkName(catalog)}.`
  if (gain >= MIN_GAIN) {
    return catalog.owned ? `Otro bote tuyo se acerca más: ${inkName(catalog)} (${formatDelta(gain)} ΔE00 menos).`
      : `Mejora con el catálogo: ${formatDelta(gain)} ΔE00 menos.`
  }
  if (nearest !== undefined && mine.score - nearest > 0.05) {
    return `Prácticamente igual: nada mejora tu tinta en ${formatDelta(MIN_GAIN)} ΔE00 o más.`
  }
  return 'Tus tintas ya son la opción más cercana.'
}

/** «Marca nombre», sin repetir la marca si el nombre ya empieza por ella («Eclipse Black», no «Eclipse Eclipse Black»). */
export function inkName(pick: Pick<InkPick, 'brand' | 'label'>): string {
  const brand = pick.brand?.trim()
  if (!brand) return pick.label
  const first = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).find(Boolean)
  return first(pick.label) === first(brand) ? pick.label : `${brand} ${pick.label}`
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
  name.textContent = pick.source === 'catalogo' ? inkName(pick) : pick.label
  const detail = document.createElement('small')
  const source = pick.source === 'mezcla' ? 'mezcla aproximada' : pick.source === 'reserva' ? 'sin tinta'
    : pick.source === 'ninguna' ? 'sin tinta' : pick.source === 'propia' && kind === 'catalog' ? 'ya la tienes' : ''
  const ignored = pick.ignoredChoice ? ignoredChoiceText(pick.ignoredChoice) : ''
  detail.textContent = ['ΔE00 ' + formatDelta(pick.score), source, pick.assigned ? 'tu elección' : '', ignored].filter(Boolean).join(' · ')
  const info = document.createElement('div')
  info.append(name, detail)
  const tags = document.createElement('div')
  tags.className = 'compare-tags'
  if (pick.source === 'catalogo') tags.append(tag('Por comprar', 'buy'))
  if ((pick.confidence ?? pick.catalog?.confidence) === 'baja') tags.append(tag('confianza baja'))
  if (pick.catalog && !pick.catalog.inStock) tags.append(tag('sin stock', 'out'))
  if (pick.catalog?.searchUrl) {
    const link = document.createElement('a')
    link.href = pick.catalog.searchUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.className = 'compare-link'
    link.textContent = 'Ver en la tienda ↗'
    // WCAG 2.5.3: el nombre accesible empieza por el texto visible («Ver en la tienda»).
    link.setAttribute('aria-label', `Ver en la tienda: ${inkName(pick)} (Killer Ink, se abre en otra pestaña)`.replace(/\s+/g, ' '))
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
  heading.textContent = 'Tus tintas frente al catálogo'
  const list = document.createElement('dl')
  list.className = 'compare-card'
  list.append(pickRow('Con mis tintas', layer.mine, 'mine'))
  const gain = document.createElement('p')
  gain.className = 'compare-gain'
  if (comparison.ready) {
    list.append(pickRow('Catálogo Killer Ink', layer.catalog, 'catalog'))
    gain.dataset.gain = String(layer.gain)
  }
  gain.textContent = gainText(layer, comparison.ready, comparison.error)
  if (!comparison.ready && comparison.error) gain.append(' ', ...catalogStatus().slice(1))
  const note = document.createElement('p')
  note.className = 'helper'
  note.textContent = 'Colores aproximados (carta, foto, nombre o familia). No son muestras medidas.'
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
    const status = document.createElement('p')
    status.className = 'helper catalog-status'
    status.append(...catalogStatus())
    // No se rehace en cada render (perdería el foco de «Reintentar»): solo si cambia el texto.
    if (body.textContent !== status.textContent) body.replaceChildren(status)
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
