// Página «Mis tintas»: buscar en todo el catálogo, filtrar por marca, ver solo las propias, marcar las que
// tienes y añadir sets de fábrica. Las tintas marcadas se guardan como ítems propios 'manual' en IndexedDB
// (el mismo almacén de tintas añadidas que ya existía). El cálculo de la lista está en core/cards.ts.
import { catalogStatus, comparison } from './compare-view'
import { filterInkRows, inkRows, itemFromCatalog, setCompleteness, SOURCE_LABEL, type InkRow } from './core/cards'
import { addedFromCatalog, type InventoryItem } from './core/inventory'
import { element } from './ui'

const PAGE = 100

export interface InksPageOptions {
  /** Todo el inventario (pedidos + añadidas), sin filtrar por disponibilidad. */
  items(): readonly InventoryItem[]
  /** Mensaje si no se pueden guardar cambios (no se leyó el almacén de tintas añadidas). */
  blocked(): string | undefined
  add(items: InventoryItem[]): void
  remove(ids: string[]): void
}

export function connectInksPage(options: InksPageOptions) {
  const dialog = element<HTMLDialogElement>('inks-dialog')
  const openButton = element<HTMLButtonElement>('open-inks-page')
  const search = element<HTMLInputElement>('inks-search')
  const brand = element<HTMLSelectElement>('inks-brand')
  const onlyMine = element<HTMLInputElement>('inks-only-mine')
  const list = element('inks-list')
  const more = element<HTMLButtonElement>('inks-more')
  const status = element('inks-status')
  const retry = element('inks-retry')
  const feedback = element('inks-feedback')
  const setButton = element<HTMLButtonElement>('inks-add-set')
  const setBox = element('inks-set-box')
  const setSelect = element<HTMLSelectElement>('inks-set')
  const setNote = element('inks-set-note')
  let shown = PAGE
  let rows: InkRow[] = []
  let brandsKey = ''

  function say(message: string) {
    feedback.textContent = message
    feedback.hidden = !message
  }

  function syncBrands() {
    const brands = [...new Set(rows.map((row) => row.brand))].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
    const key = brands.join('|')
    if (key === brandsKey) return
    brandsKey = key
    const value = brand.value
    brand.replaceChildren(new Option('Todas las marcas', ''), ...brands.map((name) => new Option(name, name)))
    brand.value = brands.includes(value) ? value : ''
  }

  function syncSets() {
    const sets = comparison.sets
    setButton.hidden = !sets.length
    setButton.textContent = `Agregar un set de fábrica (${sets.length} ${sets.length === 1 ? 'set' : 'sets'})`
    if (!sets.length) setBox.hidden = true
    if (setSelect.options.length !== sets.length) {
      setSelect.replaceChildren(...sets.map((set) => {
        const { missing } = setCompleteness(set)
        // «Silvano Fiato Blackwash Set - 6x» solo tiene 5 tintas en el catálogo: se avisa en la opción.
        const count = missing ? `${set.inkIds.length} de ${set.expectedCount}, falta${missing === 1 ? '' : 'n'} ${missing} en el catálogo` : String(set.inkIds.length)
        return new Option(`${set.brand} · ${set.name} (${count})`, set.id)
      }))
    }
    syncSetNote()
  }

  /** Aviso bajo el selector si el set elegido trae más botes de los que hay en el catálogo. */
  function syncSetNote() {
    const set = comparison.sets.find(({ id }) => id === setSelect.value)
    const note = set && setCompleteness(set).note
    setNote.textContent = note ?? ''
    setNote.hidden = !note
  }

  function rowItem(row: InkRow) {
    const item = document.createElement('li')
    const label = document.createElement('label')
    label.className = 'check ink-row'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.value = row.key
    input.checked = row.owned
    input.disabled = row.locked
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    swatch.setAttribute('aria-hidden', 'true')
    if (row.hex) swatch.style.backgroundColor = row.hex
    else swatch.classList.add('empty')
    const text = document.createElement('span')
    text.className = 'ink-row-text'
    const name = document.createElement('strong')
    name.textContent = row.name
    const detail = document.createElement('small')
    // Tu nombre del bote y, con varias presentaciones del mismo producto, su tamaño y SKU.
    detail.textContent = [row.brand, row.line, row.localName && `Tu bote: ${row.localName}`, row.presentation].filter(Boolean).join(' · ')
    text.append(name, detail)
    const tags = document.createElement('span')
    tags.className = 'ink-row-tags'
    const tag = (value: string, kind = '') => {
      const span = document.createElement('span')
      span.className = 'ink-tag' + (kind ? ' ' + kind : '')
      span.textContent = value
      tags.append(span)
    }
    if (row.hex) tag(SOURCE_LABEL[row.source])
    if (row.locked) tag('De tus pedidos', 'mine')
    else if (row.owned) tag('La tengo', 'mine')
    label.append(input, swatch, text, tags)
    item.append(label)
    if (row.note) {
      const note = document.createElement('p')
      note.className = 'ink-row-note'
      note.textContent = row.note
      item.append(note)
      input.setAttribute('aria-describedby', (note.id = 'ink-note-' + row.key.replace(/[^a-z0-9-]/gi, '-')))
    }
    return item
  }

  function render() {
    if (!dialog.open) return
    const ready = comparison.ready
    rows = inkRows(comparison.catalog ?? [], options.items())
    syncBrands()
    syncSets()
    const matches = filterInkRows(rows, search.value, brand.value, onlyMine.checked)
    const focused = document.activeElement instanceof HTMLInputElement && list.contains(document.activeElement) ? document.activeElement.value : undefined
    list.replaceChildren(...matches.slice(0, shown).map(rowItem))
    if (focused) list.querySelector<HTMLInputElement>(`input[value="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
    more.hidden = matches.length <= shown
    more.textContent = `Mostrar ${Math.min(PAGE, matches.length - shown)} más`
    const mine = rows.filter(({ owned }) => owned).length
    const counts = `${matches.length} ${matches.length === 1 ? 'tinta' : 'tintas'} · ${mine} tuyas`
    // Con error, «Reintentar» va en un párrafo aparte (la línea de recuento es una región de estado).
    status.textContent = (ready || comparison.error ? '' : 'Cargando catálogo… ') + counts
    retry.hidden = !comparison.error
    const nodes = comparison.error ? catalogStatus() : []
    if (retry.textContent !== nodes.map((node) => typeof node === 'string' ? node : node.textContent).join('')) retry.replaceChildren(...nodes)
  }

  function filtersChanged() {
    shown = PAGE
    render()
  }

  function open() {
    say(options.blocked() ?? '')
    shown = PAGE
    dialog.showModal()
    void comparison.load()
    render()
    // En táctil (iPhone, iPad) el teclado taparía la lista: el buscador solo se enfoca con ratón o teclado
    // (showModal ya deja el foco en «Cerrar», el primer control del diálogo).
    if (!globalThis.matchMedia?.('(pointer: coarse)').matches) search.focus({ preventScroll: true })
  }

  openButton.addEventListener('click', open)
  element('close-inks').addEventListener('click', () => dialog.close())
  search.addEventListener('input', filtersChanged)
  brand.addEventListener('change', filtersChanged)
  onlyMine.addEventListener('change', filtersChanged)
  more.addEventListener('click', () => {
    shown += PAGE
    render()
  })
  list.addEventListener('change', (event) => {
    const input = event.target
    if (!(input instanceof HTMLInputElement)) return
    const row = rows.find(({ key }) => key === input.value)
    const blocked = options.blocked()
    if (!row || row.locked || blocked) {
      if (blocked) say(blocked)
      input.checked = !!row?.owned
      return
    }
    if (input.checked && !row.owned && row.catalog) {
      options.add([itemFromCatalog(row.catalog)])
      say(`${row.name} se añadió a Mis tintas.`)
    } else if (!input.checked && row.item) {
      // Una tinta añadida a mano o importada (sin venir de esta lista) se pierde al quitarla: se confirma.
      if (!addedFromCatalog(row.item) && !confirm(`¿Quitar «${row.item.name}» de Mis tintas? Es una tinta añadida a mano o importada.`)) {
        input.checked = true
        return
      }
      options.remove([row.item.id])
      say(`${row.name} ya no está en Mis tintas.`)
    }
  })
  setSelect.addEventListener('change', syncSetNote)
  setButton.addEventListener('click', () => {
    setBox.hidden = !setBox.hidden
    setButton.setAttribute('aria-expanded', String(!setBox.hidden))
  })
  element('inks-set-add').addEventListener('click', () => {
    const set = comparison.sets.find(({ id }) => id === setSelect.value)
    const blocked = options.blocked()
    if (!set) return
    if (blocked) {
      say(blocked)
      return
    }
    const owned = new Set(rows.filter(({ owned }) => owned).map(({ key }) => key))
    const missing = set.inkIds.filter((id) => !owned.has(id))
    const inks = missing.flatMap((id) => comparison.catalog?.find((ink) => ink.id === id) ?? [])
    if (!inks.length) {
      say(`Ya tienes todas las tintas de ${set.name}.`)
      return
    }
    const { note } = setCompleteness(set)
    if (!confirm(`¿Añadir ${inks.length} ${inks.length === 1 ? 'tinta' : 'tintas'} de «${set.brand} · ${set.name}» a Mis tintas?${note ? '\n\n' + note : ''}`)) return
    options.add(inks.map(itemFromCatalog))
    say(`Se añadieron ${inks.length} ${inks.length === 1 ? 'tinta' : 'tintas'} de ${set.name}.`)
  })
  comparison.onChange(render)

  return {
    /** Vuelve a pintar la lista si la página está abierta (p. ej. tras guardar Mis tintas). */
    refresh: render,
    setBusy(busy: boolean) {
      openButton.disabled = busy
    },
  }
}
