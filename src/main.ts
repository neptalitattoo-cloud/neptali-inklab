import './styles.css'
import './cards.css'
import payasaUrl from './assets/payasa_chicana.jpg?url'
import ositoUrl from './assets/osito_color.jpg?url'
import { MotifCanvas } from './canvas'
import { connectCapForm } from './cap-form'
import { markSelectedZone, renderOrder, renderZoneCards, saveCard } from './cards-view'
import { catalogStatus, comparison, renderBrandFilter, renderLayerCard, renderScore, setCompareButtons, type RecolorView } from './compare-view'
import { shareText, zoneShares, type ZoneCard } from './core/cards'
import { connectInksPage } from './inks-page'
import { stencilCanvas } from './layer-masks'
import { CATALOG, inkFromItem } from './core/catalog'
import { calculateCap } from './core/caps'
import { COLOR_SHARE_THRESHOLD } from './core/detect'
import { mergeInventory, mergeInventoryIds, parseCatalogFile, remapProjectInks } from './core/import-catalog'
import { findInventoryItems, inventoryItems, RESERVA_ID, type InventoryItem } from './core/inventory'
import { decodeProjectFile, encodeProjectFile, MAX_PROJECT_FILE_BYTES, projectFilename } from './core/project-file'
import {
  DEFAULT_CAMERA, DEFAULT_SETTINGS, GRAY_LIMITS, getProgress, isPaperLayer, PROJECT_VERSION, replaceMap, resizeProject, setProgress,
} from './core/model'
import type { Camera, Cap, Ink, Mode, ModeSource, Project, Settings, Status } from './core/model'
import { openImage, processImage, releaseCanvas } from './image'
import {
  fillInkSelect, fromForm, parseAssignment, recordAssignment,
  renderInventoryList, renderRecommendations, renderSessionLog, renderWishlistCatalog, usableBottles,
} from './ink-panel'
import { applicationOrder, layerStatus } from './core/order'
import { legendInk } from './core/recommend'
import { ProjectStore, requestPersistentStorage } from './persistence'
import { saveFile } from './cards-view'
import { connectLayerScreen } from './layer-screen'
import { areaLabel, element, errorText, formats, layerName, setText } from './ui'

const store = new ProjectStore()
// Página «Mis tintas» (catálogo completo con casillas). Se conecta antes del primer render.
const inksPage = connectInksPage({
  items: () => inventory,
  blocked: () => extrasRead ? undefined : extrasReadError,
  add(items) {
    // Una tinta marcada aquí queda también disponible si antes se había desmarcado en el panel.
    let availabilityChanged = false
    for (const { id } of items) availabilityChanged = unavailable.delete(id) || availabilityChanged
    if (availabilityChanged && availabilityRead) trackSave(store.saveUnavailableInks(unavailable), 'Disponibilidad guardada en este dispositivo')
    persistExtras(mergeInventory(extras, items))
  },
  remove(ids) {
    const gone = new Set(ids)
    persistExtras(extras.filter(({ id }) => !gone.has(id)))
  },
})
let extras: InventoryItem[] = []
let inventory = inventoryItems(extras)
let unavailable = new Set<string>()
let availableInks = inventory
let extrasRead = false
let availabilityRead = false
const inventorySearch = element<HTMLInputElement>('inventory-search')
const fieldset = element<HTMLFieldSetElement>('settings')
const modeSetting = element('mode-setting')
const widthInput = element<HTMLInputElement>('width-cm')
const grayLimit = element<HTMLSelectElement>('gray-limit')
const colorLimit = element<HTMLSelectElement>('color-limit')
const smoothing = element<HTMLInputElement>('smoothing')
const ignoreWhite = element<HTMLInputElement>('ignore-white')
const minArea = element<HTMLSelectElement>('min-area')
const advanced = element<HTMLDetailsElement>('advanced')
const fragmentCap = element<HTMLSelectElement>('fragment-cap')
const statusButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-status]')]
const stepButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-step]')]
const imageInput = element<HTMLInputElement>('image-input')
const canvasElement = element<HTMLCanvasElement>('motif')
let project: Project | undefined
let original: HTMLCanvasElement | undefined
let mapCanvas: HTMLCanvasElement | undefined
const newDraft = () => ({ mode: 'grises' as Mode, modeSource: 'auto' as ModeSource, settings: DEFAULT_SETTINGS, widthCm: 7 })
let draft = newDraft()
let busy = true
let saveRevision = 0
let guideStep = 1
let mapReviewed = false
// Pestañas de la mesa «Zonas · Original · Esténcil · Con tintas». Solo en esta sesión: no cambian
// `project.view` ('mapa' | 'original', que sí se guarda) ni el formato guardado. «Con tintas» pinta con
// Mis tintas o con el catálogo (`inkView`, se recuerda al volver a la pestaña).
let surface: 'zonas' | 'estencil' | 'tintas' = 'zonas'
let inkView: RecolorView = 'mis-tintas'
let stencil: { map: Project['map']; canvas: HTMLCanvasElement } | undefined
// «Ocultar» pliega el mapa de la mesa (solo en esta sesión).
let stageFolded = false
let layerScreenOpen = false

// B18: los mismos nombres de estado para la zona (guía) y para la capa (lista y cuentagotas).
const statusLabels: Record<Status, string> = {
  pendiente: 'Pendiente',
  'en curso': 'En curso',
  hecho: 'Hecha',
}

grayLimit.replaceChildren(...GRAY_LIMITS.map((n) => new Option(String(n), String(n))))
colorLimit.replaceChildren(...Array.from({ length: 39 }, (_, i) => new Option(String(i + 2), String(i + 2))))

const modeNames: Record<Mode, string> = { grises: 'Grises', color: 'Color' }
const modeButtons = {
  auto: element<HTMLButtonElement>('mode-auto'),
  grises: element<HTMLButtonElement>('mode-gray'),
  color: element<HTMLButtonElement>('mode-color'),
}
const useDetectedMode = element<HTMLButtonElement>('use-detected-mode')

let revealAfterCanvasClick = false
const canvas = new MotifCanvas(canvasElement, (fragment) => {
  revealAfterCanvasClick = !busy && !!fragment
  selectZone(fragment?.id ?? null)
}, changeCamera)
const layerScreen = connectLayerScreen(commit, (open) => {
  layerScreenOpen = open
  canvas.setPaused(open)
  if (open) canvas.finishWheel()
  else renderCanvas()
})

function showError(message = '') {
  setText('app-error', message)
  element('app-error').hidden = !message
}

function trackSave(write: Promise<unknown>, message = 'Guardado en este dispositivo') {
  const revision = ++saveRevision
  setText('save-state', 'Guardando…')
  element('save-state').dataset.state = 'pending'
  void write.then(() => {
    if (revision !== saveRevision) return
    setText('save-state', message)
    element('save-state').dataset.state = 'ready'
  }).catch((error: unknown) => {
    if (revision !== saveRevision) return
    setText('save-state', 'Error de guardado')
    element('save-state').dataset.state = 'error'
    const message = 'No se pudo guardar en este dispositivo. ' + errorText(error)
    showError(message)
    layerScreen.saveError(message)
  })
}

function commit(snapshot: Project) {
  project = snapshot
  trackSave(store.save(snapshot))
  render()
}

function changeCamera(camera: Camera) {
  if (!project || busy) return
  const previous = project.camera
  project = { ...project, camera: { ...camera } }
  if (camera.zoom !== previous.zoom || camera.x !== previous.x || camera.y !== previous.y) {
    trackSave(store.saveCamera(camera))
  }
  renderZoom(camera.zoom)
  renderCanvas()
}

function stepForZone(snapshot: Project) {
  if (!snapshot.selectedId) return 3
  const { capId, reserve, status, assignment } = getProgress(snapshot, snapshot.selectedId)
  return capId || reserve || assignment || status !== 'pendiente' ? 5 : 4
}

function selectZone(selectedId: string | null) {
  if (!project || busy) return
  const next = { ...project, selectedId }
  mapReviewed = true
  guideStep = stepForZone(next)
  if (selectedId === project.selectedId) render()
  else commit(next)
}

// Scrolling during pointerup can move a control under the synthesized touch click.
function revealSelectedZone() {
  if (project?.selectedId && matchMedia('(max-width: 610px), (orientation: landscape) and (max-height: 520px)').matches) {
    const card = element('fragment-card')
    const control = guideStep === 4 ? element('ink-pick') : statusButtons[0]
    if (card.getBoundingClientRect().top < 60 || control.getBoundingClientRect().bottom > innerHeight) {
      card.scrollIntoView({ block: 'start' })
    }
  }
}

canvasElement.addEventListener('pointerdown', () => { revealAfterCanvasClick = false })
canvasElement.addEventListener('click', () => {
  if (!revealAfterCanvasClick) return
  revealAfterCanvasClick = false
  revealSelectedZone()
})

function capDescription(cap: Cap) {
  if ('inkId' in cap) {
    const ink = [...CATALOG, ...extras.map(inkFromItem), ...project!.customInks].find(({ id }) => id === cap.inkId)
    return 'Tinta · ' + (ink?.nombre ?? 'Referencia sin nombre') + (ink?.tipo === 'color' && ink.hex ? ' · ' + ink.hex : '')
  }
  const components = calculateCap(cap.fillMl, cap.capacityMl, cap.formula.ingredients)
    .filter(({ ml }) => ml > 0)
    .map(({ name, ml }) => name + ' ' + formats.volume.format(ml) + ' ml')
  return 'Mezcla · ' + components.join(' / ')
}

function inkText(snapshot: Project, progress = snapshot.selectedId ? getProgress(snapshot, snapshot.selectedId) : undefined) {
  if (progress?.assignment) {
    const prefix = progress.assignment.kind === 'mezcla' ? 'Mezcla · ' : 'Tinta · '
    return prefix + progress.assignment.label
  }
  if (progress?.reserve) return 'Tinta · Reserva de piel (0 ml)'
  const cap = snapshot.caps.find(({ id }) => id === progress?.capId)
  return cap ? capDescription(cap) : 'Tinta sin asignar'
}

function suggestedMode(snapshot?: Project): Mode | undefined {
  if (!snapshot?.detection) return
  const { mode, modeSource, detection } = snapshot
  if (modeSource !== 'auto' && detection.mode !== mode) return detection.mode
  if (modeSource === 'auto' && mode === 'grises' && detection.colorShare >= COLOR_SHARE_THRESHOLD) return 'color'
}

function renderSettings() {
  const { mode, modeSource, settings, widthCm } = project ?? draft
  fieldset.disabled = busy
  widthInput.disabled = minArea.disabled = busy
  widthInput.value = String(widthCm)
  grayLimit.value = String(settings.grayLimit)
  colorLimit.value = String(settings.colorLimit)
  smoothing.checked = settings.smoothing
  ignoreWhite.checked = settings.ignoreWhite
  minArea.value = String(settings.minAreaMm2)
  smoothing.disabled = busy || mode !== 'grises'
  ignoreWhite.disabled = busy || mode !== 'color'
  const selection = modeSource === 'auto' ? 'auto' : mode
  for (const [value, button] of Object.entries(modeButtons)) {
    button.disabled = busy
    button.setAttribute('aria-pressed', String(value === selection))
  }
  const detection = project?.detection
  let note = ''
  if (!project) {
    note = selection === 'auto' ? 'La imagen se analiza al cargarla.' : 'La imagen se abrirá en ' + modeNames[mode] + '.'
  } else if (selection === 'auto' && detection) {
    note = 'Modo: ' + modeNames[mode] + ' (detectado automáticamente)'
    if (mode === 'color') {
      note += ' · ' + Math.round(detection.colorShare * 100) + ' % del dibujo con color'
      if (settings.ignoreWhite && detection.paperBackground) note += ' · fondo de papel ignorado'
    } else if (project.map.fragments.some(({ paletteIndex }) => project!.map.palette[paletteIndex].kind === 'color')) {
      note += ' · acentos de color conservados'
    }
  }
  setText('mode-detected', note)
  const suggestion = suggestedMode(project)
  element('mode-warning').hidden = !suggestion
  if (suggestion) {
    setText('mode-warning-text', suggestion === 'color' ? 'Parece a color' : 'Parece en grises')
    useDetectedMode.textContent = 'Usar ' + modeNames[suggestion]
  }
  useDetectedMode.disabled = busy
  element('gray-setting').hidden = mode !== 'grises'
  element('color-setting').hidden = mode !== 'color'
  const automaticLimit = mode === 'color' ? settings.colorLimit === DEFAULT_SETTINGS.colorLimit : settings.grayLimit === DEFAULT_SETTINGS.grayLimit
  setText('limit-help', automaticLimit
    ? 'Cantidad automática. El mapa puede usar menos capas que el máximo.'
    : 'Máximo elegido. El mapa puede usar menos capas.')
  element('reset-layer-limit').hidden = automaticLimit
  element('continue-to-motif').hidden = !project
  if (project) setText('scale', formats.scale.format((widthCm * 10) / project.map.width) + ' mm por píxel')
}

let lastPaletteMap: Project['map'] | undefined
let lastPaletteInks: readonly InventoryItem[] | undefined
let lastPaletteProgress: Project['progress'] | undefined
let layers: ReturnType<typeof applicationOrder> = []

/**
 * Available inks with the app-wide colour reference: once the catalog has arrived, ordered bottles with an
 * official chart or photo colour use it (the same list for the cards, the dropper, the comparison and the
 * suggestions). A memoised list: identity only changes with the inventory or the catalog.
 */
function colorInks() {
  return comparison.colorReferences(availableInks)
}

function renderPalette(snapshot: Project) {
  const mapChanged = snapshot.map !== lastPaletteMap
  if (mapChanged) layers = applicationOrder(snapshot.map)
  const inks = colorInks()
  const rowsChanged = mapChanged || inks !== lastPaletteInks
  lastPaletteMap = snapshot.map
  lastPaletteInks = inks
  if (rowsChanged) renderLayerRows(snapshot.mode)
  if (!rowsChanged && snapshot.progress === lastPaletteProgress) return
  lastPaletteProgress = snapshot.progress
  const statuses = element('palette').querySelectorAll<HTMLElement>('.layer-status')
  for (const [index, layer] of layers.entries()) {
    const status = layerStatus(layer, snapshot.progress)
    statuses[index].dataset.status = status
    statuses[index].textContent = isPaperLayer(layer.entry) ? 'Reserva' : statusLabels[status]
    if (isPaperLayer(layer.entry)) delete statuses[index].dataset.status
  }
}

function renderLayerRows(mode: Mode) {
  const gray = mode === 'grises'
  const accentCount = gray ? layers.filter(({ entry }) => entry.kind === 'color').length : 0
  setText('palette-count', layers.length === 1 ? 'Detectada 1 capa' : `Detectadas ${layers.length} capas`)
  element('palette-accents').hidden = accentCount === 0
  setText('palette-accents', accentCount === 1 ? '1 color recuperado' : `${accentCount} colores recuperados`)
  // «N %» = píxeles de la capa / píxeles de tinta (sin el papel), igual que «Zona» en las cartas.
  const shares = zoneShares(layers, lastPaletteMap!)
  element('palette').replaceChildren(...layers.map((row, index) => {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'palette-chip'
    button.dataset.fragment = row.largestId
    button.dataset.index = String(row.index)
    button.setAttribute('aria-pressed', 'false')
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    swatch.setAttribute('aria-hidden', 'true')
    swatch.style.backgroundColor = row.entry.hex
    const name = layerName(index + 1, row.entry.hex, row.entry.kind === 'gris' ? row.entry.value : null)
    // La recomendación del motor único (la misma que el cuentagotas y la carta): bote, lavado o mezcla.
    const ink = row.entry.kind === 'color' ? legendInk(row.entry, lastPaletteInks) : undefined
    const fit = row.entry.kind === 'color' ? (ink ?? 'sin bote cercano') : ''
    const title = document.createElement('span')
    title.className = 'layer-title'
    title.append(swatch, name)
    const detail = document.createElement('small')
    const share = isPaperLayer(row.entry) ? 'papel' : shareText(shares.get(row.index) ?? 0)
    const zones = row.zones === 1 ? '1 zona' : `${row.zones} zonas`
    const status = document.createElement('span')
    status.id = 'layer-status-' + row.index
    status.className = 'status-chip layer-status'
    detail.textContent = `${share} · ${zones}`
    button.append(title, detail)
    const shareLabel = isPaperLayer(row.entry) ? 'papel, sin tinta' : `${share} del diseño`
    button.setAttribute('aria-label', `${name}, ${shareLabel}, ${zones}` + (fit ? ', ' + fit : ''))
    button.setAttribute('aria-describedby', status.id)
    if (fit) {
      const suggestion = document.createElement('small')
      suggestion.className = 'layer-ink'
      suggestion.textContent = fit
      button.append(suggestion)
    }
    item.append(button, status)
    return item
  }))
}

element('palette').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-fragment]')
  if (button?.dataset.fragment) {
    selectZone(button.dataset.fragment)
    revealSelectedZone()
  }
})

let renderedLog: Project['log'] | undefined

function renderSession(snapshot: Project) {
  const { caps, map, selectedId } = snapshot
  let done = 0, doneArea = 0, totalArea = 0
  for (const { id, areaMm2 } of map.fragments) {
    totalArea += areaMm2
    if (getProgress(snapshot, id).status === 'hecho') {
      done++
      doneArea += areaMm2
    }
  }
  const total = map.fragments.length
  setText('completion-text', 'Hechas ' + done + ' de ' + total + (total === 1 ? ' zona' : ' zonas'))
  setText('completion-area', areaLabel(doneArea) + ' completados')
  element<HTMLProgressElement>('progress-bar').value = totalArea ? Math.min(1, doneArea / totalArea) : 0
  element<HTMLButtonElement>('next-fragment').disabled = busy || !map.fragments.some(({ id }) => getProgress(snapshot, id).status === 'pendiente')

  const fragment = selectedId && map.fragments.find(({ id }) => id === selectedId)
  element('fragment-card').hidden = !fragment
  fragmentCap.hidden = element('cap-choice-label').hidden = !fragment
  element('fragment-ink').hidden = !fragment
  const inkPick = element<HTMLSelectElement>('ink-pick')
  inkPick.hidden = element('ink-pick-label').hidden = !fragment
  setText('selection-help', map.fragments.length
    ? 'Toca una zona del dibujo para verla'
    : 'No hay zonas para tocar. Revisa el fondo en Más opciones.')
  if (renderedLog !== snapshot.log) {
    renderedLog = snapshot.log
    renderSessionLog(snapshot.log, map.palette)
    element<HTMLDetailsElement>('session-log-box').open = snapshot.log.length > 0
  }
  if (!fragment) {
    renderRecommendations(undefined, colorInks())
    return
  }
  const entry = map.palette[fragment.paletteIndex]
  const progress = getProgress(snapshot, fragment.id)
  const cap = caps.find(({ id }) => id === progress.capId)
  setText('fragment-id', fragment.id)
  const chip = element('status-chip')
  chip.textContent = statusLabels[progress.status]
  chip.dataset.status = progress.status
  setText('fragment-tone', entry.kind === 'gris' ? 'gris ' + formats.value.format(entry.value) + ' de 10' : entry.hex)
  setText('fragment-area', areaLabel(fragment.areaMm2))
  element('fragment-swatch').style.backgroundColor = entry.hex
  fillInkSelect(inkPick, availableInks, progress.assignment)
  inkPick.disabled = busy
  fragmentCap.replaceChildren(
    new Option('Sin asignar', ''),
    new Option('Reserva de piel · 0 ml', 'reserva'),
    ...caps.map(({ id, name }) => new Option(name, id)),
  )
  fragmentCap.value = progress.reserve ? 'reserva' : cap?.id ?? ''
  fragmentCap.disabled = busy
  const ink = inkText(snapshot, progress)
  setText('fragment-ink', ink === 'Tinta sin asignar' ? (cap ? capDescription(cap) : 'Tinta sin asignar') : ink)
  setText('assigned-ink', cap ? cap.name + ' · ' + ink : ink)
  renderRecommendations(entry, colorInks())
  for (const button of statusButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.status === progress.status))
    button.disabled = busy
  }
}

function renderGuide() {
  const selected = project?.selectedId
  const progress = project && selected ? getProgress(project, selected) : undefined
  const completed = [!!project, !!project && mapReviewed, !!selected, !!(progress?.capId || progress?.reserve || progress?.assignment), progress?.status === 'hecho']
  for (const [index, button] of stepButtons.entries()) {
    const step = index + 1
    const active = step === guideStep
    if (active) button.setAttribute('aria-current', 'step')
    else button.removeAttribute('aria-current')
    button.querySelector<HTMLElement>('.step-check')!.hidden = !completed[index]
    button.disabled = busy || (step >= 3 && !project) || (step === 5 && !selected)
    element('step-panel-' + step).hidden = !active
  }
  const modePanel = !project && guideStep === 1 ? element('step-panel-1') : fieldset
  if (modeSetting.parentElement !== modePanel) {
    if (modePanel !== fieldset) element('image-formats').after(modeSetting)
    else modePanel.prepend(modeSetting)
  }
}

function renderZoom(zoom: number) {
  setText('zoom-reset', Math.round(zoom * 100) + ' %')
  element<HTMLButtonElement>('zoom-out').disabled = busy || zoom <= 1
  element<HTMLButtonElement>('zoom-in').disabled = busy || zoom >= 8
}

function comparing(): RecolorView | undefined {
  return project?.view === 'mapa' && surface === 'tintas' ? inkView : undefined
}

function stenciled() {
  return project?.view === 'mapa' && surface === 'estencil'
}

/** Esténcil del mapa actual (se rehace si cambia el mapa; se libera al salir de la pestaña). */
function stencilFor(snapshot: Project) {
  if (stencil?.map !== snapshot.map) {
    releaseCanvas(stencil?.canvas)
    stencil = { map: snapshot.map, canvas: stencilCanvas(snapshot.map) }
  }
  return stencil.canvas
}

function releaseStencil() {
  releaseCanvas(stencil?.canvas)
  stencil = undefined
}

function renderTabs() {
  const view = project?.view
  const pressed = (id: string, on: boolean) => element(id).setAttribute('aria-pressed', String(on))
  pressed('show-map', view === 'mapa' && surface === 'zonas')
  pressed('show-original', view === 'original')
  pressed('show-stencil', view === 'mapa' && surface === 'estencil')
  pressed('show-inks', view === 'mapa' && surface === 'tintas')
  element('stage-actions').hidden = !project
  element('stage').classList.toggle('folded', !!project && stageFolded)
  element('motif').hidden = !project || stageFolded
  const fold = element<HTMLButtonElement>('toggle-stage')
  fold.textContent = project && stageFolded ? 'Mostrar' : 'Ocultar'
  fold.setAttribute('aria-expanded', String(!(project && stageFolded)))
  for (const id of ['expand-map', 'toggle-stage', 'show-stencil', 'show-inks']) element<HTMLButtonElement>(id).disabled = busy
}

// ---------------------------------------------------------------- cartas por zona

let renderedCards: { cards: ZoneCard[]; ready: boolean; error?: string } | undefined
const cardActions = { save: saveCard }

function selectedLayerIndex() {
  const id = project?.selectedId
  return id ? project?.map.fragments.find((fragment) => fragment.id === id)?.paletteIndex : undefined
}

function cardsOrigin(): (string | Node)[] {
  const catalog = comparison.catalog
  if (!catalog) return catalogStatus('Cargando el catálogo de Killer Ink…')
  const count = (source: string) => catalog.filter((ink) => ink.source === source).length
  const parts = [
    [count('carta-oficial'), 'de cartas oficiales'], [count('foto-oficial'), 'de fotos oficiales'], [count('estimado'), 'estimadas por el nombre o la familia'],
  ].filter(([n]) => n).map(([n, text]) => `${n} ${text}`)
  return [`Catálogo de Killer Ink: ${catalog.length} tintas (${parts.join(', ')}). Tus botes toman el color de su equivalente en el catálogo cuando viene de una carta o foto oficial, o cuando no tienen color propio. No son muestras medidas en piel: haz una prueba antes de tatuar.`]
}

function renderCards() {
  const panel = element('cards-panel')
  panel.hidden = !project
  if (!project) {
    renderedCards = undefined
    return
  }
  const cards = comparison.cards()
  const { ready, error } = comparison
  const list = element('cards-list')
  // The error also counts: without it a failed load would leave «Cargando catálogo…» on every card.
  if (renderedCards?.cards !== cards || renderedCards.ready !== ready || renderedCards.error !== error) {
    renderedCards = { cards, ready, error }
    renderOrder(element<HTMLDetailsElement>('cards-order'), cards)
    renderZoneCards(list, cards, cardActions, ready, error)
    element('cards-origin').replaceChildren(...cardsOrigin())
  }
  // The layer chips under the map are the zone chips: the selected layer is pressed and its card marked.
  markSelectedZone(element('palette'), list, selectedLayerIndex())
}

function renderCompare() {
  const view = comparing()
  const panel = element('compare-panel')
  panel.hidden = !view
  setCompareButtons(element('ink-tools'), view)
  if (!view || !project) return
  renderScore(element('compare-score'), view)
  const fragment = project.selectedId ? project.map.fragments.find(({ id }) => id === project!.selectedId) : undefined
  renderLayerCard(element('compare-layer'), fragment && comparison.layer(fragment.paletteIndex))
  renderBrandFilter(element<HTMLDetailsElement>('compare-brands-box'))
}

function renderCanvas() {
  // While the dropper is open the table is paused and the dropper owns the single recoloured canvas.
  if (layerScreenOpen) return
  try {
    const view = comparing()
    // Leaving the ink views frees the recoloured canvas (up to ~16 MB on a 4 MP map); the same for the stencil.
    if (!view) comparison.release()
    if (!stenciled()) releaseStencil()
    const shown = project && stenciled() ? stencilFor(project) : view && comparison.canvas(view, false)
    canvas.update(project, original, shown || mapCanvas)
  } catch (error) {
    showError('No se pudo dibujar el motivo. ' + errorText(error))
  }
}

function render() {
  const loaded = !!project
  element('welcome').hidden = loaded
  element('replacement-mode-help').hidden = !loaded
  for (const id of ['view-tools', 'motif', 'zoom-tools', 'palette-bar', 'completion', 'scale']) {
    element(id).hidden = !loaded
  }
  element('processing').hidden = !busy
  element<HTMLFieldSetElement>('inventory-settings').disabled = busy
  for (const id of ['import-button', 'example-button', 'example-color-button', 'new-project', 'open-cap', 'open-ink', 'import-ink', 'show-map', 'show-original', 'show-mis-tintas', 'show-catalogo', 'zoom-reset', 'import-project']) {
    element<HTMLButtonElement>(id).disabled = busy
  }
  element<HTMLButtonElement>('export-project').disabled = element<HTMLButtonElement>('export-storage-note').disabled = busy || !loaded
  renderSettings()
  if (project) {
    const { width, height } = project.map
    setText('file-detail', project.original.name + ' · ' + width + ' × ' + height + ' px')
    renderZoom(project.camera.zoom)
    renderPalette(project)
    renderSession(project)
  } else {
    lastPaletteMap = undefined
    lastPaletteProgress = undefined
    layers = []
    setText('file-detail', '')
    element('fragment-card').hidden = true
  }
  comparison.update(project, mapCanvas, layers, availableInks, inventory)
  // The catalog (lazy chunk) is requested when a project is opened or created and when entering an ink
  // view, never from here: a failed load notifies the listeners, which call render() again.
  renderTabs()
  renderCompare()
  renderCards()
  inksPage.setBusy(busy)
  inksPage.refresh()
  renderGuide()
  renderCanvas()
  layerScreen.update(project, mapCanvas, original, layers, colorInks(), busy)
}

async function runProcessing(action: () => Promise<void>) {
  if (busy) return
  canvas.finishWheel()
  busy = true
  showError()
  render()
  try {
    await action()
  } catch (error) {
    showError(errorText(error))
  } finally {
    busy = false
    render()
  }
}

function confirmReplacement() {
  return !project || confirm('¿Crear un proyecto nuevo? Se eliminará el proyecto local actual.')
}

async function loadImage(name: string, getBlob: () => Promise<Blob>) {
  if (busy || !confirmReplacement()) return
  await runProcessing(async () => {
    const blob = await getBlob()
    const { modeSource, mode: chosen, widthCm, settings } = project ? newDraft() : draft
    const result = await openImage(blob, { mode: modeSource === 'auto' ? 'auto' : chosen, settings, widthCm, autoPaper: true })
    releaseCanvas(original)
    releaseCanvas(mapCanvas)
    original = result.original
    mapCanvas = result.canvas
    guideStep = 2
    mapReviewed = false
    // A new image starts on its zones, not in «Esténcil» or «Con tintas» of the previous one.
    surface = 'zonas'
    stageFolded = false
    commit({
      version: PROJECT_VERSION, mode: result.mode, modeSource, detection: result.detection, settings: result.settings, widthCm,
      original: { name, blob }, map: result.map, customInks: [], caps: [], progress: {}, log: [],
      selectedId: null, view: 'mapa', camera: DEFAULT_CAMERA,
    })
    // The cards (and «Por comprar») need the catalog: a lazy chunk, requested once per new project.
    void comparison.load()
    askPersistence()
  })
}

async function changeMap(
  mode: Mode, settings: Settings, widthCm = (project ?? draft).widthCm,
  modeSource = (project ?? draft).modeSource ?? 'manual', autoPaper = false,
) {
  if (!project || !original) {
    draft = { mode, modeSource, settings, widthCm }
    render()
    return
  }
  const raster = original
  await runProcessing(async () => {
    const snapshot = project!
    const result = await processImage(raster, { mode: modeSource === 'auto' ? 'auto' : mode, settings, widthCm, autoPaper })
    try {
      const next = {
        ...replaceMap(snapshot, result.mode, result.settings, result.map),
        modeSource, detection: result.detection, widthCm,
      }
      if (Object.keys(next.progress).length < Object.keys(snapshot.progress).length &&
          !confirm('Algunas zonas cambiarán. Se perderán sus asignaciones y estados. ¿Aplicar el cambio?')) return
      releaseCanvas(mapCanvas)
      mapCanvas = result.canvas
      if (snapshot.selectedId && !next.selectedId && guideStep >= 3) guideStep = 3
      commit(next)
    } finally {
      if (mapCanvas !== result.canvas) releaseCanvas(result.canvas)
    }
  })
}

element('new-project').addEventListener('click', () => {
  if (!confirmReplacement()) return
  releaseCanvas(original)
  releaseCanvas(mapCanvas)
  project = original = mapCanvas = undefined
  surface = 'zonas'
  stageFolded = false
  releaseStencil()
  draft = newDraft()
  guideStep = 1
  mapReviewed = advanced.open = false
  showError()
  trackSave(store.save(null), 'Guardado local')
  render()
})
element('import-button').addEventListener('click', () => imageInput.click())
function loadExample(color: boolean) {
  const name = color ? 'osito_color.jpg' : 'payasa_chicana.jpg'
  const url = color ? ositoUrl : payasaUrl
  return void loadImage(name, async () => {
    const response = await fetch(url)
    if (!response.ok) throw new Error('No se pudo cargar el ejemplo.')
    return response.blob()
  })
}
element('example-button').addEventListener('click', () => loadExample(false))
element('example-color-button').addEventListener('click', () => loadExample(true))
imageInput.addEventListener('change', () => {
  const file = imageInput.files?.[0]
  imageInput.value = ''
  if (!file) return
  if (file.type ? !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) : !/\.(png|jpe?g|webp)$/i.test(file.name)) {
    showError('Elige una imagen PNG, JPEG o WebP.')
    return
  }
  void loadImage(file.name, async () => file)
})

widthInput.addEventListener('change', () => {
  if (!widthInput.reportValidity() || !Number.isFinite(widthInput.valueAsNumber)) {
    widthInput.value = String((project ?? draft).widthCm)
    return
  }
  const widthCm = widthInput.valueAsNumber
  const current = project ?? draft
  if (widthCm === current.widthCm) return
  const mayHaveAccents = project?.modeSource === 'auto' && project.mode === 'grises' &&
    (project.detection?.colorShare ?? 0) > 0
  if (project && !project.settings.minAreaMm2 && !mayHaveAccents) commit(resizeProject(project, widthCm))
  else void changeMap(current.mode, current.settings, widthCm)
})
function selectMode(selection: Mode | 'auto') {
  if (busy) return
  const current = project ?? draft
  const source = selection === 'auto' ? 'auto' : 'manual'
  const detection = project?.detection
  const mode = selection === 'auto' ? detection?.mode ?? current.mode : selection
  if (source === (current.modeSource ?? 'manual') && mode === current.mode) return
  const autoPaper = source === 'auto' || (selection === 'color' && current.mode !== 'color')
  if (project && detection && mode === project.mode && !detection.hasAccents &&
      (mode !== 'color' || !autoPaper || !detection.paperBackground || project.settings.ignoreWhite)) {
    commit({ ...project, modeSource: source })
    return
  }
  void changeMap(mode, current.settings, current.widthCm, source, autoPaper)
}
modeButtons.auto.addEventListener('click', () => selectMode('auto'))
modeButtons.grises.addEventListener('click', () => selectMode('grises'))
modeButtons.color.addEventListener('click', () => selectMode('color'))
useDetectedMode.addEventListener('click', () => {
  const mode = suggestedMode(project)
  if (mode) selectMode(mode)
})
grayLimit.addEventListener('change', () => {
  const limit = Number(grayLimit.value)
  const { settings } = project ?? draft
  const chosen = GRAY_LIMITS.find((value) => value === limit)
  if (chosen) void changeMap('grises', { ...settings, grayLimit: chosen })
})
colorLimit.addEventListener('change', () =>
  void changeMap('color', { ...(project ?? draft).settings, colorLimit: Number(colorLimit.value) }))
element('reset-layer-limit').addEventListener('click', () => {
  const { mode, settings } = project ?? draft
  const key = mode === 'color' ? 'colorLimit' : 'grayLimit'
  void changeMap(mode, { ...settings, [key]: DEFAULT_SETTINGS[key] })
})
smoothing.addEventListener('change', () =>
  void changeMap('grises', { ...(project ?? draft).settings, smoothing: smoothing.checked }))
ignoreWhite.addEventListener('change', () =>
  void changeMap('color', { ...(project ?? draft).settings, ignoreWhite: ignoreWhite.checked }))
minArea.addEventListener('change', () =>
  void changeMap((project ?? draft).mode, { ...(project ?? draft).settings, minAreaMm2: Number(minArea.value) }))

function showStep(step: number) {
  guideStep = step
  if (step === 3) mapReviewed = true
  renderGuide()
}

for (const button of stepButtons) {
  button.addEventListener('click', () => showStep(Number(button.dataset.step)))
}
element('continue-to-motif').addEventListener('click', () => showStep(3))

/** Zonas, Esténcil o Con tintas: el mapa (project.view 'mapa') pintado de otra forma. */
function showSurface(next: typeof surface, ink?: RecolorView) {
  if (!project || busy) return
  surface = next
  if (ink) inkView = ink
  // The ink views need the catalog: the layer card and the brand filter wait for it.
  if (next === 'tintas') void comparison.load()
  if (project.view !== 'mapa') commit({ ...project, view: 'mapa' })
  else render()
}
element('show-map').addEventListener('click', () => showSurface('zonas'))
element('show-original').addEventListener('click', () => {
  if (project && !busy) commit({ ...project, view: 'original' })
})
element('show-stencil').addEventListener('click', () => showSurface('estencil'))
element('show-inks').addEventListener('click', () => showSurface('tintas'))
for (const id of ['show-mis-tintas', 'show-catalogo']) {
  const button = element<HTMLButtonElement>(id)
  button.addEventListener('click', () => showSurface('tintas', button.dataset.compare as RecolorView))
}
element('expand-map').addEventListener('click', () => element('open-layer-screen').click())
element('toggle-stage').addEventListener('click', () => {
  if (!project) return
  stageFolded = !stageFolded
  render()
})
// The catalog arrives later (lazy chunk) and the brand filter can change: repaint what is on screen
// (the cards always need it, the ink views too).
comparison.onChange(() => {
  // The inventory swatches use the catalog colour too: repaint the list once when the catalog arrives.
  if (comparison.catalog !== inventoryCatalog) filterInventory()
  if (project) render()
})
element('zoom-out').addEventListener('click', () => canvas.zoom(2 / 3))
element('zoom-in').addEventListener('click', () => canvas.zoom(1.5))
element('zoom-reset').addEventListener('click', () => changeCamera(DEFAULT_CAMERA))

function applyAssignment(value: string) {
  if (!project?.selectedId) return
  const assignment = parseAssignment(value, availableInks)
  if (value && !assignment) return
  if (assignment || value === '') guideStep = assignment ? 5 : guideStep
  const reserve = assignment?.kind === 'reserva'
  let next = setProgress(project, project.selectedId, {
    assignment,
    reserve: reserve ? true : undefined,
    capId: reserve ? undefined : getProgress(project, project.selectedId).capId,
  })
  next = recordAssignment(next, project.selectedId, assignment)
  commit(next)
}

element('ink-pick').addEventListener('change', () => {
  applyAssignment(element<HTMLSelectElement>('ink-pick').value)
})
element('ink-suggestions').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-pick]')
  if (!button?.dataset.pick) return
  applyAssignment(button.dataset.pick)
})

fragmentCap.addEventListener('change', () => {
  if (!project?.selectedId) return
  const reserve = fragmentCap.value === 'reserva'
  if (fragmentCap.value) guideStep = 5
  const assignment = reserve ? parseAssignment('reserva', availableInks) : getProgress(project, project.selectedId).assignment
  let next = setProgress(project, project.selectedId, {
    reserve: reserve ? true : undefined,
    capId: !reserve && fragmentCap.value ? fragmentCap.value : undefined,
    assignment,
  })
  if (reserve && assignment) next = recordAssignment(next, project.selectedId, assignment)
  commit(next)
})
for (const button of statusButtons) {
  button.addEventListener('click', () => {
    if (!project?.selectedId) return
    commit(setProgress(project, project.selectedId, { status: button.dataset.status as Status }))
  })
}
element('next-fragment').addEventListener('click', () => {
  if (!project) return
  const { fragments } = project.map
  const from = fragments.findIndex(({ id }) => id === project!.selectedId)
  for (let step = 1; step <= fragments.length; step++) {
    const { id } = fragments[(from + step) % fragments.length]
    if (getProgress(project, id).status === 'pendiente') {
      selectZone(id)
      revealSelectedZone()
      break
    }
  }
})

function catalogInks(): Ink[] {
  return [...usableBottles(colorInks()).map(inkFromItem), CATALOG.find(({ id }) => id === RESERVA_ID)!, ...project?.customInks ?? []]
}

const openCap = connectCapForm((data, ink) => {
  if (!project) return
  const cap: Cap = { ...data, id: 'cap-' + (project.caps.length + 1) }
  let next = { ...project, caps: [...project.caps, cap], customInks: ink ? [...project.customInks, ink] : project.customInks }
  if (next.selectedId) {
    const selectedId = next.selectedId
    const inkId = 'inkId' in cap ? cap.inkId : undefined
    const assignment = inkId ? parseAssignment('item:' + inkId, availableInks) : undefined
    next = setProgress(next, selectedId, { capId: cap.id, reserve: undefined, assignment: assignment ?? getProgress(next, selectedId).assignment })
    if (assignment) next = recordAssignment(next, selectedId, assignment)
    guideStep = 5
  }
  commit(next)
})
element('open-cap').addEventListener('click', () => { if (project) openCap(catalogInks()) })

const extrasReadError = 'No se pudieron leer las tintas añadidas. Vuelve a cargar la página para poder guardar cambios en el catálogo.'
const availabilityReadError = 'No se pudo leer la disponibilidad. Vuelve a cargar la página para poder cambiarla.'

function inventoryFeedback(message: string) {
  setText('inventory-feedback', message)
  element('inventory-feedback').hidden = !message
}

function setInventory(items: InventoryItem[]) {
  extras = items
  inventory = inventoryItems(extras)
  refreshInventory()
  filterInventory()
}

function persistExtras(items: InventoryItem[]) {
  if (!extrasRead) throw new Error(extrasReadError)
  setInventory(items)
  trackSave(store.saveInventory(items), 'Catálogo actualizado en este dispositivo')
  render()
}

function refreshInventory() {
  availableInks = inventory.filter(({ id }) => !unavailable.has(id))
  setText('inventory-count', `${availableInks.length} disponibles de ${inventory.length}`)
}

let inventoryCatalog: unknown
function filterInventory() {
  inventoryCatalog = comparison.catalog
  renderInventoryList(comparison.colorReferences(inventory), unavailable, inventorySearch.value)
}

function setInkAvailability(id: string, available: boolean) {
  if (!availabilityRead) {
    inventoryFeedback(availabilityReadError)
    filterInventory()
    return
  }
  if (available === !unavailable.has(id)) return
  if (available) unavailable.delete(id)
  else unavailable.add(id)
  refreshInventory()
  trackSave(store.saveUnavailableInks(unavailable), 'Disponibilidad guardada en este dispositivo')
  render()
}

inventorySearch.addEventListener('input', () => {
  if (extrasRead && availabilityRead) inventoryFeedback('')
  filterInventory()
})
element('inventory-list').addEventListener('change', (event) => {
  if (event.target instanceof HTMLInputElement) setInkAvailability(event.target.value, event.target.checked)
})

const inkDialog = element<HTMLDialogElement>('ink-dialog')
function openInkForm(sku = '') {
  element<HTMLFormElement>('ink-form').reset()
  element<HTMLInputElement>('new-ink-sku').value = sku
  element('ink-form-error').hidden = true
  inkDialog.showModal()
}
element('open-ink').addEventListener('click', () => openInkForm())
element('inventory-add').addEventListener('click', () => {
  const query = inventorySearch.value.trim()
  const matches = query ? findInventoryItems(inventory, query) : []
  const match = matches.find(({ sku }) => sku?.toLowerCase() === query.toLowerCase()) ?? (matches.length === 1 ? matches[0] : undefined)
  if (match) {
    if (!availabilityRead) inventoryFeedback(availabilityReadError)
    else if (!unavailable.has(match.id)) inventoryFeedback(`${match.name} ya está disponible.`)
    else {
      setInkAvailability(match.id, true)
      filterInventory()
      inventoryFeedback(`${match.name} se marcó como disponible.`)
    }
  } else if (matches.length > 1) {
    inventoryFeedback('Hay varias coincidencias. Escribe el SKU exacto o marca la tinta en la lista.')
  } else if (!extrasRead) {
    inventoryFeedback(extrasReadError)
  } else {
    openInkForm(/^[a-z0-9][a-z0-9._/-]{0,39}$/i.test(query) ? query : '')
  }
})
element('close-ink').addEventListener('click', () => inkDialog.close())
element('cancel-ink').addEventListener('click', () => inkDialog.close())
element('ink-form').addEventListener('submit', (event) => {
  event.preventDefault()
  try {
    const item = fromForm()
    const existing = inventory.find(({ id }) => id === item.id)
    if (existing) {
      throw new Error(item.sku
        ? `El SKU ${item.sku} ya pertenece a ${existing.name}. Busca esa tinta en Mis tintas.`
        : `Ya hay una ficha para ${existing.name}. Escribe un SKU distinto para añadir otra presentación.`)
    }
    persistExtras(mergeInventory(extras, [item]))
    inventoryFeedback(`${item.name} se añadió a Mis tintas.`)
    inkDialog.close()
  } catch (error) {
    const message = element('ink-form-error')
    message.textContent = errorText(error)
    message.hidden = false
  }
})
for (const id of ['import-ink', 'inventory-import']) {
  element(id).addEventListener('click', () => element('catalog-file').click())
}
element<HTMLInputElement>('catalog-file').addEventListener('change', async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0]
  ;(event.target as HTMLInputElement).value = ''
  if (!file) return
  let message: string
  // B1: un archivo dañado o con filas raras nunca deja la interfaz sin respuesta.
  try {
    const result = parseCatalogFile(file.name, await file.text())
    const added = result.items.filter((item) => item.origin !== 'wishlist')
    if (added.length && extrasRead) persistExtras(mergeInventory(extras, added))
    const more = result.errors.length > 1 ? ` (y ${result.errors.length - 1} ${result.errors.length === 2 ? 'aviso más' : 'avisos más'})` : ''
    message = added.length && !extrasRead ? extrasReadError : added.length
      ? 'Importadas ' + added.length + (added.length === 1 ? ' tinta' : ' tintas') + (result.errors.length ? '. ' + result.errors[0] + more : '.')
      : (result.errors[0] ? result.errors[0] + more : 'No se encontraron tintas en el archivo.')
  } catch (error) {
    message = 'No se pudo leer el archivo. ' + errorText(error)
  }
  for (const id of ['import-feedback', 'inventory-feedback']) {
    const feedback = element(id)
    feedback.hidden = false
    feedback.textContent = message
  }
})

// ---------------------------------------------------------------- copia de seguridad y almacenamiento (A1)

const projectFileInput = element<HTMLInputElement>('project-file')
let persistenceAsked = false

function backupFeedback(message: string) {
  setText('backup-feedback', message)
  element('backup-feedback').hidden = !message
}

/** Pide almacenamiento persistente una vez por sesión; si el navegador lo niega, un aviso suave. */
function askPersistence() {
  if (persistenceAsked) return
  persistenceAsked = true
  void requestPersistentStorage().then((granted) => {
    if (granted === false && !storageNoteDismissed()) element('storage-note').hidden = false
  })
}
const STORAGE_NOTE_KEY = 'neptali-inklab:aviso-almacenamiento-cerrado'
function storageNoteDismissed() {
  try { return globalThis.localStorage?.getItem(STORAGE_NOTE_KEY) === '1' } catch { return false }
}
element('close-storage-note').addEventListener('click', () => {
  element('storage-note').hidden = true
  try { globalThis.localStorage?.setItem(STORAGE_NOTE_KEY, '1') } catch { /* Safari en privado: solo esta sesión. */ }
})

async function exportProject() {
  if (!project || busy) return
  const snapshot = project
  try {
    const text = await encodeProjectFile(snapshot, extras)
    saveFile(new Blob([text], { type: 'application/json' }), projectFilename(snapshot), 'Proyecto de InkLab · ' + snapshot.original.name)
    backupFeedback('Proyecto exportado. Guarda el archivo en un lugar seguro (Archivos, iCloud, el ordenador…).')
  } catch (error) {
    backupFeedback('No se pudo exportar el proyecto. ' + errorText(error))
  }
}
element('export-project').addEventListener('click', exportProject)
element('export-storage-note').addEventListener('click', exportProject)
element('import-project').addEventListener('click', () => projectFileInput.click())
projectFileInput.addEventListener('change', async () => {
  const file = projectFileInput.files?.[0]
  projectFileInput.value = ''
  if (!file || busy) return
  backupFeedback('')
  let decoded: ReturnType<typeof decodeProjectFile>
  try {
    if (file.size > MAX_PROJECT_FILE_BYTES) throw new Error('El archivo supera el límite de importación de 120 MB.')
    decoded = decodeProjectFile(await file.text())
    if (decoded.extras.length && !extrasRead) throw new Error(extrasReadError)
  } catch (error) {
    backupFeedback('No se pudo importar el proyecto. ' + errorText(error))
    return
  }
  if (!confirmReplacement()) return
  await runProcessing(async () => {
    const { extras: importedExtras } = decoded
    const previous = { project, original, mapCanvas, surface, stageFolded, mapReviewed, guideStep, extras }
    const fusion = importedExtras.length ? mergeInventoryIds(extras, importedExtras) : undefined
    const merged = fusion?.items
    // Tintas fusionadas con otra local de otro id: caps, zonas y registro pasan a usar el id local.
    const imported = fusion ? remapProjectInks(decoded.project, fusion.ids) : decoded.project
    const { mode, settings, widthCm, map } = imported
    try {
      const result = await openImage(imported.original.blob, { mode, settings, widthCm, savedMap: map })
      project = imported
      original = result.original
      mapCanvas = result.canvas
      surface = 'zonas'
      stageFolded = false
      mapReviewed = !!imported.selectedId
      guideStep = imported.selectedId ? stepForZone(imported) : 2
      if (merged) setInventory(merged)
      // Comprueba que se puede mostrar antes de guardar el proyecto y sus tintas juntos.
      render()
      await store.save(imported, merged)
    } catch (error) {
      if (original !== previous.original) releaseCanvas(original)
      if (mapCanvas !== previous.mapCanvas) releaseCanvas(mapCanvas)
      ;({ project, original, mapCanvas, surface, stageFolded, mapReviewed, guideStep } = previous)
      if (extras !== previous.extras) setInventory(previous.extras)
      backupFeedback('No se pudo importar el proyecto. ' + errorText(error))
      return
    }
    releaseCanvas(previous.original)
    releaseCanvas(previous.mapCanvas)
    releaseStencil()
    trackSave(Promise.resolve())
    void comparison.load()
    askPersistence()
    backupFeedback(`Proyecto importado: ${imported.original.name}.`)
  })
})

// B17: otra pestaña guardó cambios (gana la última que escribe) o abrió una versión nueva de la base.
store.onExternalChange((change) => {
  setText('tab-note-text', change === 'version'
    ? 'Se abrió una versión nueva de InkLab en otra pestaña. Recarga esta para seguir guardando.'
    : change === 'tintas'
      ? 'Cambiaste tus tintas en otra pestaña. Recarga para verlas aquí; si sigues aquí, lo último que guardes es lo que queda.'
      : 'Este proyecto se guardó en otra pestaña. Recarga para ver esos cambios; si sigues aquí, lo último que guardes es lo que queda.')
  element('tab-note').hidden = false
})
element('tab-note-reload').addEventListener('click', () => location.reload())
element('tab-note-close').addEventListener('click', () => { element('tab-note').hidden = true })

// B2: el color de una tinta añadida solo cuenta si se marca «Indicar color aproximado».
const newInkHasHex = element<HTMLInputElement>('new-ink-has-hex')
const newInkHex = element<HTMLInputElement>('new-ink-hex')
newInkHex.addEventListener('input', () => { newInkHasHex.checked = true })

async function restore() {
  const [storedInks, storedAvailability, savedProject] = await Promise.allSettled([
    store.loadInventory(), store.loadUnavailableInks(), store.load(),
  ])
  if (storedInks.status === 'fulfilled') {
    extrasRead = true
    extras = storedInks.value
  }
  if (storedAvailability.status === 'fulfilled') {
    availabilityRead = true
    unavailable = storedAvailability.value
  }
  inventory = inventoryItems(extras)
  refreshInventory()
  filterInventory()
  const inventoryErrors = [extrasRead ? '' : extrasReadError, availabilityRead ? '' : availabilityReadError].filter(Boolean).join(' ')
  if (inventoryErrors) inventoryFeedback(inventoryErrors)
  try {
    if (savedProject.status === 'rejected') throw savedProject.reason
    const snapshot = savedProject.value
    if (snapshot) {
      const { mode, settings, widthCm, map } = snapshot
      const result = await openImage(snapshot.original.blob, { mode, settings, widthCm, savedMap: map })
      original = result.original
      mapCanvas = result.canvas
      project = snapshot
      mapReviewed = !!project.selectedId
      guideStep = project.selectedId ? stepForZone(project) : 2
      void comparison.load()
      askPersistence()
    }
    setText('save-state', snapshot ? 'Guardado en este dispositivo' : 'Guardado local')
    element('save-state').dataset.state = 'ready'
  } catch (error) {
    setText('save-state', 'Error al abrir')
    element('save-state').dataset.state = 'error'
    showError('No se pudo restaurar el proyecto local. ' + errorText(error))
  } finally {
    busy = false
    render()
  }
}

renderWishlistCatalog()
refreshInventory()
filterInventory()
render()
void restore()
