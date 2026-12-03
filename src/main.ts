import './styles.css'
import payasaUrl from './assets/payasa_chicana.jpg?url'
import ositoUrl from './assets/osito_color.jpg?url'
import { MotifCanvas } from './canvas'
import { connectCapForm } from './cap-form'
import { CATALOG, inkFromItem } from './core/catalog'
import { calculateCap } from './core/caps'
import { mergeInventory, parseCatalogFile } from './core/import-catalog'
import type { InventoryItem } from './core/inventory'
import {
  DEFAULT_CAMERA, DEFAULT_SETTINGS, GRAY_LIMITS, getProgress, PROJECT_VERSION, replaceMap, resizeProject, setProgress,
} from './core/model'
import type { Camera, Cap, Ink, Mode, Project, Settings, Status } from './core/model'
import { detectCanvasMode, openImage, processImage, releaseCanvas } from './image'
import {
  assignmentValue, fillInkSelect, fromForm, parseAssignment, recordAssignment, renderRecommendations, renderSessionLog,
} from './ink-panel'
import { applicationOrder } from './core/order'
import { recommendOwned } from './core/recommend'
import { ProjectStore } from './persistence'
import { areaLabel, element, errorText, formats, setText } from './ui'

const store = new ProjectStore()
let extras: InventoryItem[] = []
const fieldset = element<HTMLFieldSetElement>('settings')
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
let draft = { mode: 'grises' as Mode, settings: DEFAULT_SETTINGS, widthCm: 7 }
// Automático (por defecto, como en Tinta Exacta): cada imagen nueva decide Color o Grises.
const AUTO_KEY = 'neptali-inklab:modo-automatico'
let autoMode = readAutoMode()
let detectedNote = ''

function readAutoMode() {
  try { return localStorage.getItem(AUTO_KEY) !== '0' } catch { return true }
}
function setAutoMode(value: boolean) {
  autoMode = value
  try { localStorage.setItem(AUTO_KEY, value ? '1' : '0') } catch { /* modo privado */ }
}
function detectionText(mode: Mode, share?: number, paperIgnored = false) {
  const name = mode === 'color' ? 'Color' : 'Grises'
  const detail = share === undefined ? '' : ' · ' + Math.round(share * 100) + ' % de la imagen con color'
  return 'Modo: ' + name + ' (detectado automáticamente)' + detail + (paperIgnored ? ' · fondo de papel ignorado' : '')
}
let busy = true
let saveRevision = 0
let guideStep = 1
let mapReviewed = false

const statusLabels: Record<Status, string> = {
  pendiente: 'Pendiente',
  'en curso': 'Trabajando',
  hecho: 'Terminado',
}

grayLimit.replaceChildren(...GRAY_LIMITS.map((n) => new Option(String(n), String(n))))
colorLimit.replaceChildren(...Array.from({ length: 14 }, (_, i) => new Option(String(i + 3), String(i + 3))))

const canvas = new MotifCanvas(canvasElement, selectZone, changeCamera)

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
    showError('No se pudo guardar en este dispositivo. ' + errorText(error))
  })
}

function commit(snapshot: Project) {
  project = snapshot
  trackSave(store.save(snapshot))
  render()
}

function changeCamera(camera: Camera) {
  if (!project || busy) return
  project = { ...project, camera }
  trackSave(store.saveCamera(camera))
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

function capDescription(cap: Cap) {
  if ('inkId' in cap) {
    const ink = [...CATALOG, ...project!.customInks].find(({ id }) => id === cap.inkId)
    return 'Tinta · ' + (ink?.nombre ?? 'Referencia sin nombre') + (ink?.tipo === 'color' ? ' · ' + ink.hex : '')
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

function renderSettings() {
  const { mode, settings, widthCm } = project ?? draft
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
  element('mode-auto').setAttribute('aria-pressed', String(autoMode))
  element('mode-gray').setAttribute('aria-pressed', String(!autoMode && mode === 'grises'))
  element('mode-color').setAttribute('aria-pressed', String(!autoMode && mode === 'color'))
  setText('mode-detected', autoMode
    ? (project ? detectedNote || detectionText(mode) : 'Al subir una imagen se elige Color o Grises automáticamente.')
    : '')
  element('gray-setting').hidden = mode !== 'grises'
  element('color-setting').hidden = mode !== 'color'
  element('continue-to-motif').hidden = !project
  if (project) setText('scale', formats.scale.format((widthCm * 10) / project.map.width) + ' mm por píxel')
}

let lastPaletteMap: Project['map'] | undefined
let lastPaletteExtras: InventoryItem[] | undefined

function renderPalette(snapshot: Project) {
  // The suggested ink depends on "Mis tintas" too, so redraw when either changes.
  if (snapshot.map === lastPaletteMap && extras === lastPaletteExtras) return
  lastPaletteMap = snapshot.map
  lastPaletteExtras = extras
  const order = applicationOrder(snapshot.map)
  const gray = snapshot.mode === 'grises'
  const label = order.length === 1 ? (gray ? 'tono' : 'color') : (gray ? 'tonos' : 'colores')
  setText('palette-count', order.length + ' ' + label + ' en uso' + (gray ? '' : ' · orden de aplicación, de oscuro a claro'))
  element('palette').replaceChildren(...order.map((row, index) => {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'palette-chip'
    button.dataset.fragment = row.largestId
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    swatch.style.backgroundColor = row.entry.hex
    const name = row.entry.kind === 'gris' ? formats.value.format(row.entry.value) : row.entry.hex
    const ink = gray ? undefined : recommendOwned(row.entry, extras)[0]?.label
    button.append(swatch, (gray ? '' : (index + 1) + '. ') + name)
    if (!gray) {
      const detail = document.createElement('small')
      detail.textContent = ' · ' + formats.value.format(Math.round(row.share * 1000) / 10) + ' %' + (ink ? ' · ' + ink : '')
      button.append(detail)
    }
    button.setAttribute('aria-label', (gray ? 'Tono ' : 'Paso ' + (index + 1) + ', color ') + name +
      ', ' + formats.value.format(Math.round(row.share * 1000) / 10) + ' % del diseño' + (ink ? ', tinta sugerida ' + ink : ''))
    item.append(button)
    return item
  }))
}

element('palette').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-fragment]')
  if (button?.dataset.fragment) selectZone(button.dataset.fragment)
})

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
  setText('completion-text', 'Terminadas ' + done + ' de ' + total + (total === 1 ? ' zona' : ' zonas'))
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
  renderSessionLog(snapshot.log ?? [])
  if (!fragment) {
    renderRecommendations(undefined, extras)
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
  fillInkSelect(inkPick, extras, assignmentValue(progress.assignment))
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
  renderRecommendations(entry, extras)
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
}

function renderZoom(zoom: number) {
  setText('zoom-reset', Math.round(zoom * 100) + ' %')
  element<HTMLButtonElement>('zoom-out').disabled = busy || zoom <= 1
  element<HTMLButtonElement>('zoom-in').disabled = busy || zoom >= 8
}

function renderCanvas() {
  try {
    canvas.update(project, original, mapCanvas)
  } catch (error) {
    showError('No se pudo dibujar el motivo. ' + errorText(error))
  }
}

function render() {
  const loaded = !!project
  element('welcome').hidden = loaded
  for (const id of ['view-tools', 'motif', 'zoom-tools', 'palette-bar', 'completion', 'scale']) {
    element(id).hidden = !loaded
  }
  element('processing').hidden = !busy
  for (const id of ['import-button', 'example-button', 'example-color-button', 'new-project', 'open-cap', 'open-ink', 'import-ink', 'show-map', 'show-original', 'zoom-reset']) {
    element<HTMLButtonElement>(id).disabled = busy
  }
  renderSettings()
  if (project) {
    const { width, height } = project.map
    setText('file-detail', project.original.name + ' · ' + width + ' × ' + height + ' px')
    element('show-map').setAttribute('aria-pressed', String(project.view === 'mapa'))
    element('show-original').setAttribute('aria-pressed', String(project.view === 'original'))
    renderZoom(project.camera.zoom)
    renderPalette(project)
    renderSession(project)
  } else {
    lastPaletteMap = undefined
    setText('file-detail', '')
    element('fragment-card').hidden = true
  }
  renderGuide()
  renderCanvas()
}

async function runProcessing(action: () => Promise<void>) {
  if (busy) return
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
    const { widthCm } = project ?? draft
    const result = await openImage(blob, autoMode ? 'auto' : (project ?? draft).mode, (project ?? draft).settings, widthCm)
    const { mode, settings } = result
    detectedNote = result.detection ? detectionText(mode, result.detection.colorShare, result.settings.ignoreWhite) : ''
    draft = { ...draft, mode }
    releaseCanvas(original)
    releaseCanvas(mapCanvas)
    original = result.original
    mapCanvas = result.canvas
    guideStep = 2
    mapReviewed = false
    commit({
      version: PROJECT_VERSION, mode, settings, widthCm,
      original: { name, blob }, map: result.map, customInks: [], caps: [], progress: {}, log: [],
      selectedId: null, view: 'mapa', camera: DEFAULT_CAMERA,
    })
  })
}

async function changeMap(mode: Mode, settings: Settings, widthCm = (project ?? draft).widthCm) {
  if (!project || !original) {
    draft = { mode, settings, widthCm }
    render()
    return
  }
  const snapshot = project
  const raster = original
  await runProcessing(async () => {
    const result = await processImage(raster, mode, settings, widthCm)
    try {
      const next = { ...replaceMap(snapshot, mode, settings, result.map), widthCm }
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
  draft = { mode: 'grises', settings: DEFAULT_SETTINGS, widthCm: 7 }
  detectedNote = ''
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
element('example-button').addEventListener('click', () => loadExample(!autoMode && (project ?? draft).mode === 'color'))
element('example-color-button').addEventListener('click', () => loadExample(true))
imageInput.addEventListener('change', () => {
  const file = imageInput.files?.[0]
  imageInput.value = ''
  if (!file) return
  if (file.type ? !['image/png', 'image/jpeg'].includes(file.type) : !/\.(png|jpe?g)$/i.test(file.name)) {
    showError('Elige una imagen PNG o JPEG.')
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
  if (project && !project.settings.minAreaMm2) commit(resizeProject(project, widthCm))
  else void changeMap(current.mode, current.settings, widthCm)
})
element('mode-auto').addEventListener('click', () => {
  setAutoMode(true)
  if (!project || !original) return render()
  const detection = detectCanvasMode(original)
  const paperIgnored = detection.mode === 'color' && detection.paperBackground
  const settings = paperIgnored ? { ...project.settings, ignoreWhite: true } : project.settings
  detectedNote = detectionText(detection.mode, detection.colorShare, paperIgnored)
  if (project.mode !== detection.mode || settings !== project.settings) void changeMap(detection.mode, settings)
  else render()
})
element('mode-gray').addEventListener('click', () => {
  setAutoMode(false)
  if ((project ?? draft).mode !== 'grises') void changeMap('grises', (project ?? draft).settings)
  else render()
})
element('mode-color').addEventListener('click', () => {
  setAutoMode(false)
  if ((project ?? draft).mode !== 'color') void changeMap('color', (project ?? draft).settings)
  else render()
})
grayLimit.addEventListener('change', () => {
  const limit = Number(grayLimit.value)
  const { settings } = project ?? draft
  const chosen = GRAY_LIMITS.find((value) => value === limit)
  if (chosen) void changeMap('grises', { ...settings, grayLimit: chosen })
})
colorLimit.addEventListener('change', () =>
  void changeMap('color', { ...(project ?? draft).settings, colorLimit: Number(colorLimit.value) }))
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

element('show-map').addEventListener('click', () => { if (project) commit({ ...project, view: 'mapa' }) })
element('show-original').addEventListener('click', () => { if (project) commit({ ...project, view: 'original' }) })
element('zoom-out').addEventListener('click', () => canvas.zoom(2 / 3))
element('zoom-in').addEventListener('click', () => canvas.zoom(1.5))
element('zoom-reset').addEventListener('click', () => changeCamera(DEFAULT_CAMERA))

function applyAssignment(value: string) {
  if (!project?.selectedId) return
  const assignment = parseAssignment(value, extras)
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
  const assignment = reserve ? parseAssignment('reserva', extras) : getProgress(project, project.selectedId).assignment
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
      break
    }
  }
})

function catalogInks(): Ink[] {
  return [...project?.customInks ?? [], ...extras.map(inkFromItem)]
}

const openCap = connectCapForm((data, ink) => {
  if (!project) return
  const cap: Cap = { ...data, id: 'cap-' + (project.caps.length + 1) }
  let next = { ...project, caps: [...project.caps, cap], customInks: ink ? [...project.customInks, ink] : project.customInks }
  if (next.selectedId) {
    const selectedId = next.selectedId
    const inkId = 'inkId' in cap ? cap.inkId : undefined
    const assignment = inkId ? parseAssignment('item:' + inkId, extras) : undefined
    next = setProgress(next, selectedId, { capId: cap.id, reserve: undefined, assignment: assignment ?? getProgress(next, selectedId).assignment })
    if (assignment) next = recordAssignment(next, selectedId, assignment)
    guideStep = 5
  }
  commit(next)
})
element('open-cap').addEventListener('click', () => { if (project) openCap(catalogInks()) })

function persistExtras(items: InventoryItem[]) {
  extras = items
  trackSave(store.saveInventory(items), 'Catálogo actualizado en este dispositivo')
  render()
}

const inkDialog = element<HTMLDialogElement>('ink-dialog')
element('open-ink').addEventListener('click', () => {
  element<HTMLFormElement>('ink-form').reset()
  element('ink-form-error').hidden = true
  inkDialog.showModal()
})
element('close-ink').addEventListener('click', () => inkDialog.close())
element('cancel-ink').addEventListener('click', () => inkDialog.close())
element('ink-form').addEventListener('submit', (event) => {
  event.preventDefault()
  try {
    persistExtras(mergeInventory(extras, [fromForm()]))
    inkDialog.close()
  } catch (error) {
    const message = element('ink-form-error')
    message.textContent = errorText(error)
    message.hidden = false
  }
})
element('import-ink').addEventListener('click', () => element('catalog-file').click())
element<HTMLInputElement>('catalog-file').addEventListener('change', async (event) => {
  const file = (event.target as HTMLInputElement).files?.[0]
  ;(event.target as HTMLInputElement).value = ''
  if (!file) return
  const result = parseCatalogFile(file.name, await file.text())
  const added = result.items.filter((item) => item.origin !== 'wishlist')
  if (added.length) persistExtras(mergeInventory(extras, added))
  const feedback = element('import-feedback')
  feedback.hidden = false
  feedback.textContent = added.length
    ? 'Importadas ' + added.length + (added.length === 1 ? ' tinta' : ' tintas') + (result.errors.length ? '. ' + result.errors[0] : '.')
    : (result.errors[0] || 'No se encontraron tintas en el archivo.')
})

async function restore() {
  try {
    extras = await store.loadInventory()
    const snapshot = await store.load()
    if (snapshot) {
      const result = await openImage(snapshot.original.blob, snapshot.mode, snapshot.settings, snapshot.widthCm, snapshot.map)
      original = result.original
      mapCanvas = result.canvas
      project = { ...snapshot, map: result.map }
      mapReviewed = !!project.selectedId
      guideStep = project.selectedId ? stepForZone(project) : 2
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

render()
void restore()
