// Cartas por zona en la mesa de dibujo: chips de zona, orden de aplicación y una carta por capa (tinta
// propia, mezcla por gotas, «Por comprar»). El cálculo está en core/cards.ts.
import {
  ALLERGY_NOTE, cardNotes, dropMixText, EU_LABEL, formatDelta, freshLab, healedLab, mixGainText, pigmentsText, REACH_NOTE,
  shareText, SIMULATION_NOTE, SOURCE_LABEL, sourceText, zoneChoiceNote, zoneInkText, type InkCard, type MixSuggestion, type ZoneCard,
} from './core/cards'
import { labToHex } from './core/color-space'
import { layerName } from './ui'

const SVG = 'http://www.w3.org/2000/svg'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function swatch(hex: string, className = 'swatch') {
  const span = el('span', className)
  span.setAttribute('aria-hidden', 'true')
  span.style.backgroundColor = hex
  return span
}

export function zoneTitle(card: Pick<ZoneCard, 'step' | 'entry'>) {
  return layerName(card.step, card.entry.hex, card.entry.kind === 'gris' ? card.entry.value : null)
}

/** Bote genérico dibujado en SVG (propio de InkLab) con la tinta en el cuerpo. */
function bottle(hex: string) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 40 72')
  svg.setAttribute('class', 'ink-bottle')
  svg.setAttribute('aria-hidden', 'true')
  const shape = (tag: string, attributes: Record<string, string>) => {
    const node = document.createElementNS(SVG, tag)
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
    svg.append(node)
  }
  shape('path', { d: 'M17 2h6l1 9h-8z', fill: '#2a2420' })
  shape('rect', { x: '14', y: '10', width: '12', height: '8', rx: '2', fill: '#3b332d' })
  shape('path', { d: 'M12 18h16l4 8v40a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V26z', fill: hex, stroke: '#2a2420', 'stroke-width': '1.5' })
  shape('rect', { x: '11', y: '36', width: '18', height: '20', rx: '2', fill: '#fffcf6', opacity: '.92' })
  shape('path', { d: 'M14 42h12M14 47h9M14 51h11', stroke: '#625850', 'stroke-width': '1.6', 'stroke-linecap': 'round' })
  return svg
}

function fact(label: string, value: string | Node | (string | Node)[]) {
  const row = el('div', 'ink-fact')
  const dt = el('dt', '', label)
  const dd = el('dd')
  dd.append(...(Array.isArray(value) ? value : [value]))
  row.append(dt, dd)
  return row
}

function externalLink(href: string, text: string, label: string, className = '') {
  const link = el('a', className, text)
  link.href = href
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  // WCAG 2.5.3: el nombre accesible empieza por el texto visible.
  link.setAttribute('aria-label', label)
  return link
}

function samples(design: string, fresh: string, healed: string) {
  const figure = el('figure', 'ink-samples')
  const list = el('div', 'ink-sample-row')
  for (const [label, hex] of [['Diseño', design], ['Recién hecha', fresh], ['Sanada', healed]] as const) {
    const item = el('div', 'ink-sample')
    item.dataset.sample = label
    item.dataset.hex = hex
    item.append(swatch(hex, 'ink-sample-color'), el('span', '', label))
    list.append(item)
  }
  const caption = el('figcaption', 'ink-small', SIMULATION_NOTE)
  figure.append(list, caption)
  return figure
}

function brandLine(card: Pick<InkCard, 'brand' | 'line'>) {
  return [card.brand, card.line].filter(Boolean).join(' · ')
}

function meter(percent: number) {
  const bar = el('span', 'ink-meter')
  bar.setAttribute('aria-hidden', 'true')
  const fill = el('span')
  fill.style.width = percent + '%'
  bar.append(fill)
  return bar
}

function badge(card: Pick<InkCard, 'badge'>) {
  const span = el('span', 'ink-badge', card.badge.label)
  span.dataset.badge = card.badge.id
  return span
}

export interface CardActions {
  save(zone: ZoneCard, card: InkCard): void
}

function inkCard(zone: ZoneCard, card: InkCard, actions: CardActions) {
  const article = el('article', 'ink-card')
  article.dataset.kind = card.kind
  article.dataset.hex = card.hex
  article.dataset.score = String(card.score)
  if (card.catalogId) article.dataset.id = card.catalogId
  const titleId = `card-${zone.index}-${card.kind}`
  article.setAttribute('aria-labelledby', titleId)
  const head = el('div', 'ink-card-head')
  const titles = el('div', 'ink-card-titles')
  const name = el('h4', 'ink-name', card.name)
  name.id = titleId
  titles.append(name, el('p', 'ink-brand', brandLine(card)))
  const tags = el('div', 'ink-card-tags')
  tags.append(badge(card))
  if (card.assigned) tags.append(el('span', 'ink-tag', 'Tu elección'))
  if (card.alternative) tags.append(el('span', 'ink-tag', 'Alternativa'))
  if (card.kind === 'comprar') tags.append(el('span', 'ink-tag buy', 'Por comprar'))
  if (card.inStock === false) tags.append(el('span', 'ink-tag out', 'sin stock'))
  if (card.confidence === 'baja') tags.append(el('span', 'ink-tag', 'confianza baja'))
  head.append(titles, tags)

  const body = el('div', 'ink-card-body')
  const facts = el('dl', 'ink-facts')
  const similarity = el('span', 'ink-similarity')
  similarity.append(meter(card.percent), el('strong', '', card.percent + ' %'), el('small', '', ` · ΔE00 ${formatDelta(card.score)}`))
  const source: (string | Node)[] = [SOURCE_LABEL[card.source]]
  if (card.sourceUrl) source.push(' ', externalLink(card.sourceUrl, 'Fuente ↗', `Fuente ↗: ${SOURCE_LABEL[card.source]} de ${card.name} (se abre en otra pestaña)`, 'ink-source'))
  const pigments: (string | Node)[] = [pigmentsText(card.pigments, card.pigmentsStatus)]
  if (card.pigmentsUrl) pigments.push(' ', externalLink(card.pigmentsUrl, 'Ficha ↗', `Ficha ↗: ingredientes de ${card.name} (se abre en otra pestaña)`, 'ink-source'))
  facts.append(
    fact('Parecido', similarity),
    fact('Dato', source),
    fact('Pigmentos', pigments),
    fact('Zona', `${shareText(zone.share)} del diseño`),
  )
  body.append(facts, bottle(card.hex))
  article.append(head, body, samples(zone.entry.hex, card.fresh, card.healed))

  const notes = el('div', 'ink-notes')
  if (card.note) notes.append(el('p', 'ink-note', card.note))
  if (card.red) notes.append(el('p', 'ink-note allergy', ALLERGY_NOTE))
  if (card.euVersion) notes.append(el('p', 'ink-tag eu', EU_LABEL))
  if (card.reach) notes.append(el('p', 'ink-note reach', REACH_NOTE[card.reach]))
  if (notes.childElementCount) article.append(notes)

  const buttons = el('div', 'ink-actions')
  const save = el('button', 'ink-save', 'Guardar carta')
  save.type = 'button'
  save.setAttribute('aria-label', `Guardar carta: ${card.name} (${zoneTitle(zone)})`)
  save.addEventListener('click', () => actions.save(zone, card))
  buttons.append(save)
  if (card.shopUrl) {
    buttons.append(externalLink(card.shopUrl, 'Tienda ↗', `Tienda ↗: ${card.brand} ${card.name} (Killer Ink, se abre en otra pestaña)`, 'ink-shop'))
  }
  article.append(buttons)
  return article
}

function mixCard(zone: ZoneCard, suggestion: MixSuggestion, actions: CardActions) {
  const { mix } = suggestion
  const section = el('section', 'mix-card')
  section.dataset.hex = mix.hex
  section.dataset.from = String(suggestion.from)
  section.dataset.to = String(suggestion.to)
  const titleId = `mix-${zone.index}`
  section.setAttribute('aria-labelledby', titleId)
  const head = el('div', 'ink-card-head')
  const title = el('h4', 'ink-name', mix.name ? `${mix.name} · mezcla por gotas` : 'Mezcla por gotas')
  title.id = titleId
  const tags = el('div', 'ink-card-tags')
  tags.append(badge(suggestion))
  if (suggestion.assigned) tags.append(el('span', 'ink-tag', 'Tu elección'))
  else if (zone.entry.kind === 'gris' && !zone.own?.assigned) tags.append(el('span', 'ink-tag', 'Recomendada'))
  tags.append(el('span', 'ink-tag', 'aproximado'))
  head.append(title, tags)
  if (suggestion.assigned) section.dataset.assigned = 'true'
  const drops = el('ul', 'mix-drops')
  drops.setAttribute('aria-label', 'Gotas de cada tinta')
  for (const { ink, drops: count } of mix.parts) {
    const item = el('li')
    const dots = el('span', 'mix-dots')
    dots.setAttribute('aria-hidden', 'true')
    for (let i = 0; i < count; i++) dots.append(swatch(ink.hex ?? '#ffffff', 'mix-dot' + (ink.hex ? '' : ' clear')))
    item.append(dots, el('span', '', `${count} ${count === 1 ? 'gota' : 'gotas'} · ${ink.label}`))
    drops.append(item)
  }
  const recipe = el('p', 'mix-recipe')
  recipe.append(el('strong', '', dropMixText(mix)), ' · Mezcla')
  const gain = el('p', 'mix-gain', mixGainText(suggestion))
  const similarity = el('p', 'ink-similarity')
  similarity.append(meter(suggestion.percent), el('strong', '', suggestion.percent + ' %'), el('small', '', ' de parecido'))
  section.append(head, drops, recipe, gain, similarity,
    samples(zone.entry.hex, labToHex(freshLab(mix.lab)), labToHex(healedLab(mix.lab))),
    el('p', 'ink-small', 'Mezcla en CIELAB por gotas: es una estimación digital, prueba la mezcla antes de tatuar.'))
  // Una mezcla con un componente rojo lleva el mismo aviso de alergia que la carta de una tinta roja.
  if (suggestion.red) section.append(el('p', 'ink-note allergy', ALLERGY_NOTE))
  // La receta registrada se puede guardar aunque ya no haya ningún bote disponible para esta capa.
  if (suggestion.assigned && !zone.own) {
    const name = mix.name ?? 'Mezcla por gotas'
    const save = el('button', 'ink-save', 'Guardar carta')
    save.type = 'button'
    save.setAttribute('aria-label', `Guardar carta: ${name} (${zoneTitle(zone)})`)
    save.addEventListener('click', () => actions.save(zone, {
      kind: 'propia', name, brand: '', hex: mix.hex, lab: mix.lab, score: mix.score,
      badge: suggestion.badge, percent: suggestion.percent, source: 'estimado', sourceUrl: null,
      pigments: null, pigmentsStatus: 'desconocido', pigmentsUrl: null, euVersion: false,
      fresh: labToHex(freshLab(mix.lab)), healed: labToHex(healedLab(mix.lab)), red: !!suggestion.red, assigned: true,
    }))
    const buttons = el('div', 'ink-actions')
    buttons.append(save)
    section.append(buttons)
  }
  return section
}

/** Una capa: cabecera, carta de tinta propia, mezcla por gotas y, si mejora, carta «Por comprar». */
function zoneItem(zone: ZoneCard, actions: CardActions, ready: boolean, error?: string) {
  const item = el('li', 'zone-cards')
  item.dataset.index = String(zone.index)
  item.id = `zone-card-${zone.index}`
  const head = el('div', 'zone-cards-head')
  const title = el('h3', '', `Paso ${zone.step} · ${zoneTitle(zone)}`)
  head.append(swatch(zone.entry.hex), title, el('small', 'helper', `${shareText(zone.share)} del diseño`))
  item.append(head)
  // Elección de Neptali que la carta no puede mostrar como tinta (reserva de piel, o sin color de referencia).
  const choice = zoneChoiceNote(zone)
  if (choice) {
    const note = el('p', 'ink-note choice', choice)
    note.dataset.choice = zone.choice!.ignored ? 'ignorada' : zone.choice!.kind
    item.append(note)
  }
  if (zone.own) item.append(inkCard(zone, zone.own, actions))
  else if (!zone.mix?.assigned) item.append(el('p', 'helper', 'Sin tinta propia con color de referencia para esta capa.'))
  if (zone.mix) item.append(mixCard(zone, zone.mix, actions))
  if (zone.buy) {
    const buyTitle = el('h4', 'buy-title', 'Por comprar')
    item.append(buyTitle, inkCard(zone, zone.buy, actions))
  } else {
    const note = el('p', 'helper zone-buy-note')
    note.textContent = !ready ? (error ?? 'Cargando catálogo…')
      : 'Ninguna tinta del catálogo mejora lo tuyo en 2 ΔE00 o más.'
    item.append(note)
  }
  return item
}

/** «Orden de aplicación: N pasos, de oscuro a claro» como lista numerada compacta. */
export function renderOrder(box: HTMLDetailsElement, cards: readonly ZoneCard[]) {
  const summary = box.querySelector('summary')!
  summary.textContent = `Orden de aplicación: ${cards.length} ${cards.length === 1 ? 'paso' : 'pasos'}, de oscuro a claro`
  const list = box.querySelector('ol')!
  list.replaceChildren(...cards.map((zone) => {
    const item = el('li')
    item.append(swatch(zone.entry.hex), el('span', '', zoneTitle(zone)), el('small', 'helper', ` · ${zoneInkText(zone)}`))
    return item
  }))
}

/** Lista de cartas. Se reconstruye solo cuando cambian las cartas (el store devuelve el mismo array si no). */
export function renderZoneCards(list: HTMLElement, cards: readonly ZoneCard[], actions: CardActions, ready: boolean, error?: string) {
  list.replaceChildren(...cards.map((zone) => zoneItem(zone, actions, ready, error)))
}

/** Marca el chip de capa (fila «Capas del mapa») y la carta de la capa elegida, sin reconstruir nada. */
export function markSelectedZone(chips: HTMLElement, list: HTMLElement, index: number | undefined) {
  for (const button of chips.querySelectorAll<HTMLButtonElement>('button[data-index]')) {
    button.setAttribute('aria-pressed', String(button.dataset.index === String(index)))
  }
  for (const item of list.querySelectorAll<HTMLElement>('li.zone-cards')) {
    const selected = item.dataset.index === String(index)
    item.classList.toggle('is-selected', selected)
    if (selected) item.setAttribute('aria-current', 'true')
    else item.removeAttribute('aria-current')
  }
}

// ---------------------------------------------------------------- Guardar carta (PNG)

function wrap(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? line + ' ' + word : word
    if (context.measureText(next).width > width && line) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

/** Dibuja la carta en un lienzo (2×) con los mismos datos que la carta en pantalla. */
export function drawCard(zone: ZoneCard, card: InkCard): HTMLCanvasElement {
  const scale = 2, width = 360, pad = 20
  const canvas = document.createElement('canvas')
  const lines: { text: string; font: string; color: string; gap: number }[] = []
  const add = (text: string, font: string, color = '#241e19', gap = 6) => lines.push({ text, font, color, gap })
  const measure = canvas.getContext('2d')!
  const pushWrapped = (text: string, font: string, color?: string, gap?: number) => {
    measure.font = font
    for (const [i, part] of wrap(measure, text, width - 2 * pad).entries()) add(part, font, color, i ? 2 : gap)
  }
  pushWrapped(card.name, '600 22px Georgia, serif', '#241e19', 0)
  pushWrapped(brandLine(card) || ' ', '500 13px system-ui, sans-serif', '#625850', 4)
  pushWrapped(`${card.badge.label} · Parecido ${card.percent} % · ΔE00 ${formatDelta(card.score)}`, '700 14px system-ui, sans-serif', '#963b28', 12)
  pushWrapped(`Dato: ${sourceText(card)}`, '500 14px system-ui, sans-serif', '#241e19', 10)
  pushWrapped(`Pigmentos: ${pigmentsText(card.pigments, card.pigmentsStatus)}`, '500 14px system-ui, sans-serif')
  pushWrapped(`Zona: ${shareText(zone.share)} del diseño · ${zoneTitle(zone)}`, '500 14px system-ui, sans-serif')
  // Las mismas notas que la carta en pantalla (REACH incluido); la mezcla solo en la carta de la tinta propia.
  // B14: la leyenda de la simulación también va en el PNG (en pantalla está bajo las muestras).
  const notes = [SIMULATION_NOTE, ...cardNotes(zone, card)]
  let textHeight = 0
  for (const line of lines) textHeight += line.gap + parseInt(line.font.match(/(\d+)px/)![1], 10) * 1.3
  measure.font = '500 13px system-ui, sans-serif'
  const noteLines = notes.flatMap((note) => wrap(measure, note, width - 2 * pad))
  const swatchTop = pad + textHeight + 18
  const height = Math.ceil(swatchTop + 92 + noteLines.length * 18 + 44)
  canvas.width = width * scale
  canvas.height = height * scale
  const context = canvas.getContext('2d')!
  context.scale(scale, scale)
  context.fillStyle = '#fffcf6'
  context.fillRect(0, 0, width, height)
  context.strokeStyle = '#d7cfc2'
  context.lineWidth = 2
  context.strokeRect(1, 1, width - 2, height - 2)
  context.fillStyle = card.hex
  context.fillRect(width - pad - 26, pad, 26, 44)
  let y = pad
  context.textBaseline = 'top'
  for (const line of lines) {
    y += line.gap
    context.font = line.font
    context.fillStyle = line.color
    context.fillText(line.text, pad, y, width - 2 * pad - (y < pad + 50 ? 34 : 0))
    y += parseInt(line.font.match(/(\d+)px/)![1], 10) * 1.3
  }
  const third = (width - 2 * pad - 16) / 3
  for (const [i, [label, hex]] of [['Diseño', zone.entry.hex], ['Recién hecha', card.fresh], ['Sanada', card.healed]].entries()) {
    const x = pad + i * (third + 8)
    context.fillStyle = hex
    context.fillRect(x, swatchTop, third, 56)
    context.strokeStyle = '#0003'
    context.lineWidth = 1
    context.strokeRect(x + .5, swatchTop + .5, third - 1, 55)
    context.fillStyle = '#625850'
    context.font = '600 12px system-ui, sans-serif'
    context.fillText(label, x, swatchTop + 62)
  }
  y = swatchTop + 92
  context.font = '500 13px system-ui, sans-serif'
  context.fillStyle = '#241e19'
  for (const line of noteLines) {
    context.fillText(line, pad, y)
    y += 18
  }
  context.font = 'italic 500 11px system-ui, sans-serif'
  context.fillStyle = '#625850'
  context.fillText('Neptali InkLab · colores aproximados, no muestras medidas', pad, height - pad - 6)
  return canvas
}

/** Nombre de archivo seguro: «carta-capa-3-barcelona-red.png». */
export function cardFilename(zone: Pick<ZoneCard, 'step'>, card: Pick<InkCard, 'name'>) {
  const slug = card.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `carta-capa-${zone.step}-${slug || 'tinta'}.png`
}

function dataUrlBlob(url: string): Blob {
  const [head, data] = url.split(',')
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  return new Blob([bytes], { type: head.slice(5).split(';')[0] })
}

/**
 * ¿Abrir la hoja de compartir en lugar de descargar? Solo en pantallas táctiles (puntero principal
 * «coarse»: iPhone, iPad, Android). En escritorio Safari de macOS y Chrome de Windows también tienen Web
 * Share con archivos, pero ahí lo esperado es descargar el PNG.
 */
export function shouldShare(media: ((query: string) => { matches: boolean }) | undefined = globalThis.matchMedia?.bind(globalThis)): boolean {
  return !!media?.('(pointer: coarse)').matches
}

/**
 * Guarda un archivo (PNG de la carta, .json del proyecto). En táctil, con Web Share y archivos (Safari en
 * iOS, Android), abre la hoja de compartir (desde ahí, «Guardar en Archivos» o «Guardar imagen»); si no,
 * descarga el archivo. Todo es síncrono hasta share(): Safari exige que se llame dentro del mismo toque.
 */
export function saveFile(blob: Blob, filename: string, title: string): void {
  const download = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = filename
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
  }
  const file = shouldShare() && typeof File === 'function' ? new File([blob], filename, { type: blob.type }) : undefined
  const data = file && { files: [file], title }
  if (data && typeof navigator.share === 'function' && navigator.canShare?.(data)) {
    navigator.share(data).catch((error: unknown) => {
      // Cancelar la hoja de compartir no es un error; cualquier otro fallo descarga el archivo.
      if (!(error instanceof DOMException && error.name === 'AbortError')) download()
    })
    return
  }
  download()
}

/** Guarda la carta como PNG (ver saveFile). */
export function saveCard(zone: ZoneCard, card: InkCard): void {
  const canvas = drawCard(zone, card)
  const url = canvas.toDataURL('image/png')
  canvas.width = canvas.height = 0
  saveFile(dataUrlBlob(url), cardFilename(zone, card), `${card.name} · ${zoneTitle(zone)}`)
}
