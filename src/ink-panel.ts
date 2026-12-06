import { inkFromItem } from './core/catalog'
import {
  APPROX_DISCLAIMER,
  RESERVA_ID,
  RESERVA_LABEL,
  appendLog,
  applyColorCheck,
  availableMixes,
  byBrand,
  findInventoryItems,
  formatWhen,
  idFromSku,
  itemLabel,
  mixLabel,
  PENDING_COLOR_NOTE,
  pendingLabel,
  roleFromName,
  WISHLIST,
  type InventoryItem,
} from './core/inventory'
import type { InkAssignment, PaletteEntry, Project, SessionLogEntry } from './core/model'
import { ownedSuggestions, recommendWishlist, type Recommendation } from './core/recommend'
import { element, layerName, setText } from './ui'

export function usableBottles(items: readonly InventoryItem[]): InventoryItem[] {
  return items.filter((item) => item.origin !== 'wishlist' && item.role !== 'diluyente')
}

export function assignmentValue(assignment?: InkAssignment): string {
  if (!assignment) return ''
  if (assignment.kind === 'reserva') return RESERVA_ID
  if (assignment.kind === 'mezcla' && assignment.mixId) return 'mix:' + assignment.mixId
  if (assignment.itemId) return 'item:' + assignment.itemId
  return ''
}

export function parseAssignment(value: string, items: readonly InventoryItem[], at = new Date().toISOString()): InkAssignment | undefined {
  if (!value) return
  if (value === RESERVA_ID) return { kind: 'reserva', label: RESERVA_LABEL, at }
  if (value.startsWith('mix:')) {
    const mix = availableMixes(items).find((item) => item.id === value.slice(4))
    if (!mix) return
    return { kind: 'mezcla', mixId: mix.id, label: mixLabel(mix, items), origin: 'owned', at }
  }
  if (value.startsWith('item:')) {
    const item = usableBottles(items).find((ink) => ink.id === value.slice(5))
    if (!item) return
    return { kind: 'bote', itemId: item.id, label: pendingLabel(item, itemLabel(item)), origin: item.origin, at }
  }
}

function option(label: string, value: string, disabled = false) {
  const node = new Option(label, value)
  node.disabled = disabled
  return node
}

export function fillInkSelect(select: HTMLSelectElement, inventory: readonly InventoryItem[], assignment?: InkAssignment) {
  const groups: HTMLOptGroupElement[] = []
  for (const [brand, items] of byBrand(usableBottles(inventory))) {
    const group = document.createElement('optgroup')
    group.label = brand
    for (const item of items) {
      const tag = item.origin === 'imported' ? ' · importada' : item.origin === 'manual' ? ' · añadida' : ''
      group.append(option(pendingLabel(item, itemLabel(item)) + tag, 'item:' + item.id))
    }
    groups.push(group)
  }
  const mixes = document.createElement('optgroup')
  mixes.label = 'Mezclas (no son botes comprados)'
  for (const mix of availableMixes(inventory)) mixes.append(option(mixLabel(mix, inventory), 'mix:' + mix.id))
  if (mixes.childElementCount) groups.unshift(mixes)
  select.replaceChildren(option('Sin asignar', ''), option(RESERVA_LABEL, RESERVA_ID), ...groups)
  const value = assignmentValue(assignment)
  select.value = value
  if (assignment && select.value !== value) {
    select.add(option(assignment.label + ' · no disponible', value, true))
    select.value = value
  }
}

function renderInkLabel(container: HTMLElement, label: string, hex?: string) {
  if (hex) {
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    swatch.style.backgroundColor = hex
    swatch.setAttribute('aria-hidden', 'true')
    container.append(swatch)
  }
  const name = document.createElement('strong')
  name.textContent = label
  container.append(name)
}

function renderWish(label: string, hex?: string, url?: string, detail?: string) {
  const item = document.createElement('li')
  item.className = 'wishlist-item'
  const title = document.createElement('span')
  title.className = 'ink-item-name'
  renderInkLabel(title, label, hex)
  item.append(title)
  if (detail) {
    const description = document.createElement('span')
    description.className = 'helper'
    description.textContent = detail
    item.append(description)
  }
  if (url) {
    const link = document.createElement('a')
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = 'Buscar en Killer Ink ↗'
    item.append(link)
  }
  return item
}

export function renderWishlistCatalog() {
  element('wishlist-catalog').replaceChildren(...WISHLIST.map((ink) => renderWish(itemLabel(ink), ink.approxHex, ink.searchUrl)))
}

export function renderInventoryList(items: readonly InventoryItem[], unavailable: ReadonlySet<string>, query: string) {
  const matches = findInventoryItems(items, query)
  element('inventory-empty').hidden = matches.length > 0
  element('inventory-list').replaceChildren(...matches.map((item) => {
    const row = document.createElement('li')
    const label = document.createElement('label')
    label.className = 'check inventory-item'
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.value = item.id
    checkbox.checked = !unavailable.has(item.id)
    const name = document.createElement('span')
    name.className = 'ink-item-name'
    renderInkLabel(name, itemLabel(item), item.colorPending ? undefined : item.approxHex)
    label.append(checkbox, name)
    row.append(label)
    if (item.colorPending) {
      const note = document.createElement('p')
      note.className = 'helper pending-note'
      note.textContent = PENDING_COLOR_NOTE
      row.append(note)
    }
    return row
  }))
}

function renderSuggestion(rec: Recommendation) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'suggestion'
  button.dataset.pick = rec.kind === 'reserva' ? RESERVA_ID : rec.kind === 'mezcla' ? 'mix:' + rec.id : 'item:' + rec.id
  renderInkLabel(button, rec.label, rec.approxHex)
  const detail = document.createElement('span')
  detail.className = 'helper'
  detail.textContent = rec.detail
  button.append(detail)
  return button
}

export function renderRecommendations(entry: PaletteEntry | undefined, inventory: readonly InventoryItem[]) {
  const list = element('ink-suggestions')
  const box = element('wishlist-box')
  if (!entry) {
    list.hidden = box.hidden = true
    list.replaceChildren()
    element('wishlist-list').replaceChildren()
    return
  }
  // Las mismas sugerencias que el cuentagotas y la carta de la capa (motor único), con su ΔE00. Una mezcla
  // por gotas no se asigna por zona: si es la recomendación, se muestra primero como referencia.
  const { items: owned, mix } = ownedSuggestions(entry, inventory)
  const hint: HTMLElement[] = []
  if (mix) {
    const note = document.createElement('p')
    note.className = 'helper suggestion-mix'
    note.textContent = `Recomendada: mezcla por gotas ${mix.label} (aproximada, ΔE00 ${mix.score.toFixed(1).replace('.', ',')}). ` +
      'Anótala en el cuentagotas al marcar la capa; aquí puedes asignar una tinta sola.'
    hint.push(note)
  }
  list.hidden = owned.length === 0 && !mix
  list.replaceChildren(...hint, ...owned.map(renderSuggestion))
  const wishes = recommendWishlist(entry, inventory)
  box.hidden = wishes.length === 0
  element('wishlist-list').replaceChildren(...wishes.map((rec) => renderWish(rec.label, rec.approxHex, rec.searchUrl, rec.detail)))
}

/** Entradas visibles del registro antes de «Ver todo el registro» (B6). */
export const LOG_PREVIEW = 12

export function renderSessionLog(log: SessionLogEntry[], palette: readonly PaletteEntry[], target = element('session-log')) {
  const items = log.slice().reverse().map((entry, index) => {
    const item = document.createElement('li')
    item.className = 'log-item'
    if (entry.action) {
      const { layer, hex, zoneIds, ink, action } = entry
      const previousGray = entry.grayValue === undefined
        ? palette.find((tone) => tone.kind === 'gris' && tone.hex === hex)
        : undefined
      const grayValue = previousGray?.kind === 'gris' ? previousGray.value : entry.grayValue
      item.textContent = `${layerName(layer, hex, grayValue)} · ${action === 'hecho' ? 'Hecha' : 'Marca deshecha'} · `
      if (action === 'hecho') item.append(`${ink?.label ?? 'Sin tinta registrada'} · `)
    } else {
      item.textContent = `${entry.zona} · ${entry.tinta} · `
    }
    const time = document.createElement('time')
    time.dateTime = entry.at
    time.textContent = formatWhen(entry.at)
    item.append(time)
    if (entry.action) {
      const zones = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = entry.zoneIds.length === 1 ? '1 zona' : `${entry.zoneIds.length} zonas`
      const ids = document.createElement('p')
      ids.textContent = entry.zoneIds.join(', ')
      zones.append(summary, ids)
      item.append(zones)
    }
    // B6: se ven las 12 últimas; el resto, tras «Ver todo el registro» (antes se perdían sin aviso).
    if (index >= LOG_PREVIEW) item.hidden = true
    return item
  })
  target.replaceChildren(...items)
  const hidden = Math.max(0, log.length - LOG_PREVIEW)
  let more = target.nextElementSibling instanceof HTMLButtonElement && target.nextElementSibling.classList.contains('log-more')
    ? target.nextElementSibling : undefined
  if (!hidden) {
    more?.remove()
    return
  }
  if (!more) {
    more = document.createElement('button')
    more.type = 'button'
    more.className = 'log-more'
    target.after(more)
    const button = more
    button.addEventListener('click', () => {
      for (const item of target.querySelectorAll<HTMLElement>('li[hidden]')) item.hidden = false
      button.remove()
    })
  }
  more.textContent = `Ver todo el registro (${hidden} ${hidden === 1 ? 'entrada más' : 'entradas más'})`
}

export function recordAssignment(project: Project, fragmentId: string, assignment: InkAssignment | undefined): Project {
  const at = assignment?.at ?? new Date().toISOString()
  let log = project.log ?? []
  if (assignment) log = appendLog(log, fragmentId, assignment.label, assignment.kind, assignment.origin, at)
  return { ...project, log }
}

export function fromForm(): InventoryItem {
  const brand = element<HTMLInputElement>('new-ink-brand').value.trim()
  const name = element<HTMLInputElement>('new-ink-name').value.trim()
  const size = element<HTMLInputElement>('new-ink-size').value.trim() || undefined
  const sku = element<HTMLInputElement>('new-ink-sku').value.trim() || undefined
  const notes = element<HTMLInputElement>('new-ink-notes').value.trim() || undefined
  // B2: el color solo cuenta si se marcó «Indicar color»; si no, la tinta queda sin color (negros y blancos
  // usan su color de referencia, y una tinta del catálogo con el mismo nombre toma el suyo).
  const withColor = element<HTMLInputElement>('new-ink-has-hex').checked
  const approxHex = withColor ? element<HTMLInputElement>('new-ink-hex').value.toUpperCase() : ''
  if (!brand || !name) throw new Error('Escribe la marca y el nombre.')
  return manualItem({ brand, name, size, sku, notes, approxHex })
}

/** Tinta añadida a mano. Sin SKU, el id usa marca y nombre (B1): dos «Black» de marcas distintas no se pisan. */
export function manualItem(fields: { brand: string; name: string; size?: string; sku?: string; notes?: string; approxHex?: string }): InventoryItem {
  const { brand, name, size, sku, notes } = fields
  const hex = fields.approxHex?.toUpperCase() ?? ''
  const role = roleFromName(name)
  return applyColorCheck({
    id: idFromSku(sku || `${brand} ${name}`, name),
    brand,
    name,
    size,
    sku,
    role,
    origin: 'manual',
    notes,
    // Sin color indicado no se inventa ninguno: un negro o un blanco usa REFERENCE_HEX (ink-color.ts).
    approxHex: /^#[0-9A-F]{6}$/.test(hex) ? hex : undefined,
  })
}

export { inkFromItem, APPROX_DISCLAIMER, setText }
