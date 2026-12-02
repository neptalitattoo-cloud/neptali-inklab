import './styles.css'
import { MotifCanvas } from './canvas'
import { connectCapForm } from './cap-form'
import { CATALOG } from './core/catalog'
import { calculateCap } from './core/caps'
import {
  DEFAULT_CAMERA, DEFAULT_SETTINGS, GRAY_LIMITS, getProgress, PROJECT_VERSION, replaceMap, resizeProject, setProgress,
} from './core/model'
import type { Cap, Mode, Project, Settings, Status } from './core/model'
import { makeExample } from './example'
import { decodeImage, processImage } from './image'
import { ProjectStore } from './persistence'
import { areaLabel, element, errorText, formats, setText } from './ui'

const store = new ProjectStore()
const fieldset = element<HTMLFieldSetElement>('settings')
const widthInput = element<HTMLInputElement>('width-cm')
const grayLimit = element<HTMLSelectElement>('gray-limit')
const colorLimit = element<HTMLSelectElement>('color-limit')
const smoothing = element<HTMLInputElement>('smoothing')
const ignoreWhite = element<HTMLInputElement>('ignore-white')
const fragmentCap = element<HTMLSelectElement>('fragment-cap')
const statusButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-status]')]
const imageInput = element<HTMLInputElement>('image-input')
const canvasElement = element<HTMLCanvasElement>('motif')
let project: Project | undefined
let original: HTMLCanvasElement | undefined
let mapCanvas: HTMLCanvasElement | undefined
let draft = { mode: 'grises' as Mode, settings: DEFAULT_SETTINGS, widthCm: 7 }
let busy = true
let saveRevision = 0

grayLimit.replaceChildren(...GRAY_LIMITS.map((n) => new Option(String(n), String(n))))
colorLimit.replaceChildren(...Array.from({ length: 14 }, (_, i) => new Option(String(i + 3), String(i + 3))))

const canvas = new MotifCanvas(canvasElement, (selectedId) => {
  if (project && !busy && selectedId !== project.selectedId) commit({ ...project, selectedId })
}, (camera) => {
  if (project && !busy) commit({ ...project, camera })
})

function showError(message = '') {
  setText('app-error', message)
  element('app-error').hidden = !message
}

function save(snapshot: Project | null) {
  const revision = ++saveRevision
  setText('save-state', 'Guardando…')
  element('save-state').dataset.state = 'pending'
  void store.save(snapshot).then(() => {
    if (revision !== saveRevision) return
    setText('save-state', snapshot ? 'Guardado en este dispositivo' : 'Guardado local')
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
  render()
  save(snapshot)
}

function capDescription(cap: Cap) {
  if ('inkId' in cap) {
    const ink = [...CATALOG, ...project!.customInks].find(({ id }) => id === cap.inkId)
    return 'Tinta · ' + (ink?.nombre ?? 'Referencia sin nombre') + (ink?.tipo === 'color' ? ' · ' + ink.hex : '')
  }
  const components = calculateCap(cap.fillMl, cap.capacityMl, cap.formula.ingredients)
    .filter(({ ml }) => ml > 0)
    .map(({ name, ml }) => name + ' ' + formats.volume.format(ml) + ' ml')
  return 'Fórmula · ' + components.join(' / ')
}

function renderSettings() {
  const { mode, settings, widthCm } = project ?? draft
  fieldset.disabled = busy
  widthInput.value = String(widthCm)
  grayLimit.value = String(settings.grayLimit)
  colorLimit.value = String(settings.colorLimit)
  smoothing.checked = settings.smoothing
  ignoreWhite.checked = settings.ignoreWhite
  element('mode-gray').setAttribute('aria-pressed', String(mode === 'grises'))
  element('mode-color').setAttribute('aria-pressed', String(mode === 'color'))
  for (const id of ['gray-setting', 'smooth-setting']) element(id).hidden = mode !== 'grises'
  for (const id of ['color-setting', 'paper-setting']) element(id).hidden = mode !== 'color'
  if (project) setText('scale', formats.scale.format((widthCm * 10) / project.map.width) + ' mm por píxel')
}

let lastPaletteMap: Project['map'] | undefined

function renderPalette(snapshot: Project) {
  if (snapshot.map === lastPaletteMap) return
  lastPaletteMap = snapshot.map
  const { palette, fragments } = snapshot.map
  const occupied = new Set(fragments.map(({ paletteIndex }) => paletteIndex))
  const options = palette.filter((_, index) => occupied.has(index))
  const singular = snapshot.mode === 'grises' ? 'valor' : 'color'
  setText('palette-count', options.length + ' ' + (options.length === 1 ? singular : singular + 'es') + ' en uso')
  element('palette').replaceChildren(...options.map((entry) => {
    const item = document.createElement('li')
    const swatch = document.createElement('span')
    swatch.className = 'swatch'
    swatch.style.backgroundColor = entry.hex
    item.append(swatch, entry.kind === 'gris' ? formats.value.format(entry.value) : entry.hex)
    return item
  }))
}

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
  setText('completion-text', 'Hechos ' + done + ' de ' + map.fragments.length + ' · ' + areaLabel(doneArea) + ' completados')
  element<HTMLProgressElement>('progress-bar').value = totalArea ? Math.min(1, doneArea / totalArea) : 0
  setText('cap-count', caps.length + (caps.length === 1 ? ' cap en la sesión' : ' caps en la sesión'))
  element<HTMLButtonElement>('next-fragment').disabled = busy || !map.fragments.some(({ id }) => getProgress(snapshot, id).status === 'pendiente')

  const fragment = selectedId && map.fragments.find(({ id }) => id === selectedId)
  element('fragment-card').hidden = !fragment
  element('no-selection').hidden = !!fragment
  if (!fragment) {
    const instruction = map.fragments.length
      ? 'Toca un fragmento del mapa para ver su superficie, asignar un cap y registrar su estado.'
      : 'La imagen no tiene fragmentos con estos ajustes. Revisa la transparencia o el fondo del papel.'
    element('no-selection').querySelector('p')!.textContent = instruction
    return
  }
  const entry = map.palette[fragment.paletteIndex]
  const progress = getProgress(snapshot, fragment.id)
  const cap = caps.find(({ id }) => id === progress.capId)
  setText('fragment-id', fragment.id)
  const chip = element('status-chip')
  chip.textContent = progress.status
  chip.dataset.status = progress.status
  setText('tone-label', entry.kind === 'gris' ? 'Valor tonal' : 'Color del mapa')
  setText('fragment-tone', entry.kind === 'gris' ? formats.value.format(entry.value) + ' / 10' : entry.hex)
  setText('fragment-area', areaLabel(fragment.areaMm2))
  element('fragment-swatch').style.backgroundColor = entry.hex
  fragmentCap.replaceChildren(
    new Option('Sin asignar', ''),
    new Option('Reserva de piel · 0 ml', 'reserva'),
    ...caps.map(({ id, name }) => new Option(name, id)),
  )
  fragmentCap.value = progress.reserve ? 'reserva' : cap?.id ?? ''
  fragmentCap.disabled = busy
  setText('fragment-ink', progress.reserve ? 'Tinta · Reserva de piel (0 ml)' : cap ? capDescription(cap) : 'Tinta o fórmula pendiente de asignar')
  for (const button of statusButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.status === progress.status))
    button.disabled = busy
  }
}

function render() {
  const loaded = !!project
  element('welcome').hidden = loaded
  for (const id of ['view-tools', 'motif', 'zoom-tools', 'palette-bar', 'completion', 'cap-actions', 'scale', 'next-fragment']) {
    element(id).hidden = !loaded
  }
  element('processing').hidden = !busy
  for (const id of ['import-button', 'example-button', 'new-project', 'open-cap', 'show-map', 'show-original', 'zoom-reset']) {
    element<HTMLButtonElement>(id).disabled = busy
  }
  renderSettings()
  if (project) {
    const { width, height } = project.map
    setText('file-detail', project.original.name + ' · ' + width + ' × ' + height + ' px')
    element('show-map').setAttribute('aria-pressed', String(project.view === 'mapa'))
    element('show-original').setAttribute('aria-pressed', String(project.view === 'original'))
    setText('zoom-reset', Math.round(project.camera.zoom * 100) + ' %')
    element<HTMLButtonElement>('zoom-out').disabled = busy || project.camera.zoom <= 1
    element<HTMLButtonElement>('zoom-in').disabled = busy || project.camera.zoom >= 8
    renderPalette(project)
    renderSession(project)
  } else {
    lastPaletteMap = undefined
    setText('file-detail', 'Importa un diseño para empezar')
    element('fragment-card').hidden = true
    element('no-selection').hidden = false
    element('no-selection').querySelector('p')!.textContent = 'Toca un fragmento del mapa para ver su superficie, asignar un cap y registrar su estado.'
  }
  canvas.update(project, original, mapCanvas)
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

async function loadImage(name: string, getBlob: () => Promise<Blob>) {
  await runProcessing(async () => {
    const blob = await getBlob()
    const decoded = await decodeImage(blob)
    const { mode, settings, widthCm } = project ?? draft
    const result = await processImage(decoded, mode, settings, widthCm)
    original = decoded
    mapCanvas = result.canvas
    commit({
      version: PROJECT_VERSION, mode, settings, widthCm,
      original: { name, blob }, map: result.map, customInks: [], caps: [], progress: {},
      selectedId: null, view: 'mapa', camera: DEFAULT_CAMERA,
    })
  })
}

async function changeMap(mode: Mode, settings: Settings) {
  if (!project || !original) {
    draft = { ...draft, mode, settings }
    render()
    return
  }
  const snapshot = project
  const raster = original
  await runProcessing(async () => {
    const result = await processImage(raster, mode, settings, snapshot.widthCm)
    const next = replaceMap(snapshot, mode, settings, result.map)
    if (Object.keys(next.progress).length < Object.keys(snapshot.progress).length &&
        !confirm('Algunos fragmentos cambiarán. Se perderán sus asignaciones y estados. ¿Aplicar el cambio?')) return
    mapCanvas = result.canvas
    commit(next)
  })
}

element('new-project').addEventListener('click', () => {
  if (project && !confirm('¿Crear un proyecto nuevo? Se eliminará el proyecto local actual.')) return
  project = original = mapCanvas = undefined
  draft = { mode: 'grises', settings: DEFAULT_SETTINGS, widthCm: 7 }
  showError()
  render()
  save(null)
})
element('import-button').addEventListener('click', () => imageInput.click())
element('example-button').addEventListener('click', () => void loadImage('Polilla de ejemplo.png', makeExample))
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
  if (project) commit(resizeProject(project, widthCm))
  else draft = { ...draft, widthCm }
})
element('mode-gray').addEventListener('click', () => {
  if ((project ?? draft).mode !== 'grises') void changeMap('grises', (project ?? draft).settings)
})
element('mode-color').addEventListener('click', () => {
  if ((project ?? draft).mode !== 'color') void changeMap('color', (project ?? draft).settings)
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

element('show-map').addEventListener('click', () => { if (project) commit({ ...project, view: 'mapa' }) })
element('show-original').addEventListener('click', () => { if (project) commit({ ...project, view: 'original' }) })
element('zoom-out').addEventListener('click', () => canvas.zoom(2 / 3))
element('zoom-in').addEventListener('click', () => canvas.zoom(1.5))
element('zoom-reset').addEventListener('click', () => { if (project) commit({ ...project, camera: DEFAULT_CAMERA }) })

fragmentCap.addEventListener('change', () => {
  if (!project?.selectedId) return
  const reserve = fragmentCap.value === 'reserva'
  commit(setProgress(project, project.selectedId, {
    reserve: reserve ? true : undefined,
    capId: !reserve && fragmentCap.value ? fragmentCap.value : undefined,
  }))
})
for (const button of statusButtons) {
  button.addEventListener('click', () => {
    if (project?.selectedId) commit(setProgress(project, project.selectedId, { status: button.dataset.status as Status }))
  })
}
element('next-fragment').addEventListener('click', () => {
  if (!project) return
  const { fragments } = project.map
  const from = fragments.findIndex(({ id }) => id === project!.selectedId)
  for (let step = 1; step <= fragments.length; step++) {
    const { id } = fragments[(from + step) % fragments.length]
    if (getProgress(project, id).status === 'pendiente') {
      commit({ ...project, selectedId: id })
      break
    }
  }
})

const openCap = connectCapForm((data, ink) => {
  if (!project) return
  const cap: Cap = { ...data, id: 'cap-' + (project.caps.length + 1) }
  let next = { ...project, caps: [...project.caps, cap], customInks: ink ? [...project.customInks, ink] : project.customInks }
  if (next.selectedId) next = setProgress(next, next.selectedId, { capId: cap.id, reserve: undefined })
  commit(next)
})
element('open-cap').addEventListener('click', () => { if (project) openCap(project.customInks) })

async function restore() {
  try {
    const snapshot = await store.load()
    if (snapshot) {
      const decoded = await decodeImage(snapshot.original.blob)
      const result = await processImage(decoded, snapshot.mode, snapshot.settings, snapshot.widthCm, snapshot.map)
      original = decoded
      mapCanvas = result.canvas
      project = { ...snapshot, map: result.map }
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
