import { inkFromItem } from './core/catalog'
import {
  APPROX_DISCLAIMER,
  MIX_PRESETS,
  OWNED_BOTTLES,
  RESERVA_ID,
  RESERVA_LABEL,
  appendLog,
  byBrand,
  formatWhen,
  idFromSku,
  itemLabel,
  mixLabel,
  roleFromName,
  type InventoryItem,
} from './core/inventory'
import type { InkAssignment, PaletteEntry, Project, SessionLogEntry } from './core/model'
import { recommendOwned, recommendWishlist, type Recommendation } from './core/recommend'
import { element, setText } from './ui'

export function usableBottles(extras: InventoryItem[]): InventoryItem[] {
  return [...OWNED_BOTTLES, ...extras.filter((item) => item.origin !== 'wishlist' && item.role !== 'diluyente')]
}

export function assignmentValue(assignment?: InkAssignment): string {
  if (!assignment) return ''
  if (assignment.kind === 'reserva') return RESERVA_ID
  if (assignment.kind === 'mezcla' && assignment.mixId) return 'mix:' + assignment.mixId
  if (assignment.itemId) return 'item:' + assignment.itemId
  return ''
}

export function parseAssignment(value: string, extras: InventoryItem[], at = new Date().toISOString()): InkAssignment | undefined {
  if (!value) return
  if (value === RESERVA_ID) return { kind: 'reserva', label: RESERVA_LABEL, at }
  if (value.startsWith('mix:')) {
    const mix = MIX_PRESETS.find((item) => item.id === value.slice(4))
    if (!mix) return
    return { kind: 'mezcla', mixId: mix.id, label: mixLabel(mix), origin: 'owned', at }
  }
  if (value.startsWith('item:')) {
    const item = usableBottles(extras).find((ink) => ink.id === value.slice(5))
    if (!item) return
    return { kind: 'bote', itemId: item.id, label: itemLabel(item), origin: item.origin, at }
  }
}

function option(label: string, value: string, disabled = false) {
  const node = new Option(label, value)
  node.disabled = disabled
  return node
}

export function fillInkSelect(select: HTMLSelectElement, extras: InventoryItem[], value: string) {
  const groups: HTMLOptGroupElement[] = []
  for (const [brand, items] of byBrand(usableBottles(extras))) {
    const group = document.createElement('optgroup')
    group.label = brand
    for (const item of items) {
      const tag = item.origin === 'imported' ? ' · importada' : item.origin === 'manual' ? ' · añadida' : ''
      group.append(option(itemLabel(item) + tag, 'item:' + item.id))
    }
    groups.push(group)
  }
  const mixes = document.createElement('optgroup')
  mixes.label = 'Mezclas (no son botes comprados)'
  for (const mix of MIX_PRESETS) mixes.append(option(mixLabel(mix), 'mix:' + mix.id))
  select.replaceChildren(option('Sin asignar', ''), option(RESERVA_LABEL, RESERVA_ID), mixes, ...groups)
  select.value = value
  if (select.value !== value) select.value = ''
}

function recButton(rec: Recommendation, owned: boolean) {
  const button = document.createElement(owned ? 'button' : 'div')
  if (owned) {
    button.setAttribute('type', 'button')
    button.dataset.pick = rec.kind === 'mezcla' ? 'mix:' + rec.id : 'item:' + rec.id
  }
  button.className = owned ? 'suggestion' : 'wishlist-item'
  if (rec.approxHex) {
    const swatch = document.createElement('span')
    swatch.className = 'suggestion-swatch'
    swatch.style.backgroundColor = rec.approxHex
    button.append(swatch)
  }
  const label = document.createElement('strong')
  label.textContent = rec.label
  const detail = document.createElement('span')
  detail.className = 'helper'
  detail.textContent = rec.detail
  button.append(label, detail)
  if (!owned) {
    const origin = document.createElement('span')
    origin.className = 'origin-tag'
    origin.textContent = 'Tinta nueva recomendada'
    button.append(origin)
  }
  if (rec.searchUrl) {
    const link = document.createElement('a')
    link.href = rec.searchUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.textContent = 'Buscar en Killer Ink ↗'
    button.append(link)
  }
  return button
}

export function renderRecommendations(entry: PaletteEntry | undefined, extras: InventoryItem[]) {
  const list = element('ink-suggestions')
  const box = element('wishlist-box')
  if (!entry) {
    list.hidden = box.hidden = true
    list.replaceChildren()
    element('wishlist-list').replaceChildren()
    return
  }
  const owned = recommendOwned(entry, extras)
  list.hidden = owned.length === 0
  list.replaceChildren(...owned.map((rec) => recButton(rec, true)))
  const wishes = recommendWishlist(entry, extras)
  box.hidden = wishes.length === 0
  element('wishlist-list').replaceChildren(...wishes.map((rec) => recButton(rec, false)))
}

export function renderSessionLog(log: SessionLogEntry[]) {
  element<HTMLDetailsElement>('session-log-box').open = log.length > 0
  const items = log.slice(-12).reverse().map((entry) => {
    const item = document.createElement('li')
    item.className = 'log-item'
    item.textContent = `${entry.zona} · ${entry.tinta} · ${formatWhen(entry.at)}`
    return item
  })
  element('session-log').replaceChildren(...items)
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
  const approxHex = element<HTMLInputElement>('new-ink-hex').value.toUpperCase()
  if (!brand || !name) throw new Error('Escribe la marca y el nombre.')
  return {
    id: idFromSku(sku || name, name),
    brand,
    name,
    size,
    sku,
    role: roleFromName(name),
    origin: 'manual',
    notes,
    approxHex: /^#[0-9A-F]{6}$/.test(approxHex) ? approxHex : undefined,
  }
}

export { inkFromItem, APPROX_DISCLAIMER, setText }
