import './layer-screen.css'
import { MotifCanvas } from './canvas'
import { RESERVA_LABEL, type InventoryItem } from './core/inventory'
import { DEFAULT_CAMERA, isPaperLayer } from './core/model'
import type { Camera, LayerInk, Mode, Project } from './core/model'
import { canUndoLayer, layerProgress, setLayerDone, type PaletteRow } from './core/order'
import { layerInkExtras, recommendLayerInks } from './core/recommend'
import { mapPixels } from './core/segment'
import { rasterCanvas, releaseCanvas } from './image'
import { renderSessionLog, usableBottles } from './ink-panel'
import { LayerMasks } from './layer-masks'
import { element, errorText, formats, layerName, setText } from './ui'
import { angleLabel, viewOf, type View } from './view-transform'

const ROTATE_STEP = 15
const QUARTER_TURN = 90

type SafariFullscreen = {
  webkitFullscreenElement?: Element
  webkitExitFullscreen?: () => void
}

export function connectLayerScreen(commit: (snapshot: Project) => void, onToggle: (open: boolean) => void) {
  const openButton = element<HTMLButtonElement>('open-layer-screen')
  const dialog = element<HTMLDialogElement>('layer-dialog')
  const screen = element('layer-screen') as HTMLElement & { webkitRequestFullscreen?: () => void }
  const doc = document as Document & SafariFullscreen
  const exitButton = element('close-layer-screen')
  const colorButton = element('layer-view-color')
  const grayButton = element('layer-view-gray')
  const zoomIn = element<HTMLButtonElement>('layer-zoom-in')
  const zoomOut = element<HTMLButtonElement>('layer-zoom-out')
  const rotateReset = element<HTMLButtonElement>('layer-rotate-reset')
  const holdButton = element<HTMLButtonElement>('layer-hold-original')
  const doneButton = element<HTMLButtonElement>('layer-done')
  const undoButton = element<HTMLButtonElement>('layer-undo')
  const nextButton = element<HTMLButtonElement>('layer-next-button')
  const usedInk = element<HTMLSelectElement>('layer-ink-used')
  const inkList = element('layer-ink-matches')
  const sample = element('layer-swatch').parentElement!
  const log = element('layer-session-log')
  const layerList = element('layer-list')
  let project: Project | undefined
  let raster: HTMLCanvasElement | undefined
  let original: HTMLCanvasElement | undefined
  let layers: PaletteRow[] = []
  let inks: readonly InventoryItem[] = []
  let view: Mode = 'grises'
  let camera: View = viewOf(DEFAULT_CAMERA)
  let gray: HTMLCanvasElement | undefined
  let masks: LayerMasks | undefined
  let chosen: PaletteRow | undefined
  let suggestedNext: PaletteRow | undefined
  let inkChoices: LayerInk[] = []
  let native = false
  // «Ver original» shows the uploaded image only while it is held (pointer or Space/Enter).
  let showingOriginal = false
  let holdPointer: number | undefined
  let holdKey: string | undefined

  const canvas = new MotifCanvas(element<HTMLCanvasElement>('layer-motif'), (fragment) => {
    if (fragment) choose(layers.find(({ index }) => index === fragment.paletteIndex))
  }, changeCamera, (context) => { if (!showingOriginal) masks?.draw(context) })

  function nameOf(layer: PaletteRow) {
    const { entry } = layer
    return layerName(layers.indexOf(layer) + 1, entry.hex, entry.kind === 'gris' ? entry.value : null)
  }

  function lastUsedInk(layer: PaletteRow) {
    const log = project?.log ?? []
    for (let i = log.length - 1; i >= 0; i--) {
      const entry = log[i]
      if (entry.action === 'hecho' && entry.hex === layer.entry.hex &&
          entry.zoneIds.length === layer.zoneIds.length && entry.zoneIds.every((id, i) => layer.zoneIds[i] === id)) return entry.ink
    }
  }

  function fail(error: unknown) {
    setText('layer-error', errorText(error))
    element('layer-error').hidden = false
  }

  function draw() {
    if (!project || !raster || !dialog.open) return
    try {
      if (view === 'grises' && !gray && project.map.palette.some(({ kind }) => kind === 'color')) {
        const { width, height } = project.map
        const base = raster.getContext('2d')!.getImageData(0, 0, width, height)
        const pixels = mapPixels(project.map, base.data, true)
        gray = rasterCanvas(width, height)
        gray.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0)
      }
      const shown = showingOriginal && original ? 'original' : 'mapa'
      canvas.update({ ...project, view: shown, camera }, original, (view === 'grises' && gray) || raster)
    } catch (error) {
      fail(error)
    }
  }

  function changeCamera(next: Camera, redraw = true) {
    camera = viewOf(next)
    setText('layer-zoom-reset', Math.round(camera.zoom * 100) + ' %')
    zoomOut.disabled = camera.zoom <= 1
    zoomIn.disabled = camera.zoom >= 8
    const angle = angleLabel(camera.angle)
    rotateReset.textContent = angle
    rotateReset.setAttribute('aria-label', `Restablecer giro (${angle})`)
    if (redraw) draw()
  }

  function showOriginal(on: boolean) {
    if (on && (!original || !dialog.open)) return
    if (on === showingOriginal) return
    showingOriginal = on
    holdButton.setAttribute('aria-pressed', String(on))
    element('layer-original-badge').hidden = !on
    screen.classList.toggle('showing-original', on)
    draw()
  }

  function releaseOriginal() {
    holdPointer = holdKey = undefined
    showOriginal(false)
  }

  function changeView(next: Mode) {
    view = next
    colorButton.setAttribute('aria-pressed', String(view === 'color'))
    grayButton.setAttribute('aria-pressed', String(view === 'grises'))
    draw()
  }

  function renderMatches() {
    const { matches, distant, neutral } = chosen ? recommendLayerInks(chosen.entry, inks)
      : { matches: [], distant: false, neutral: false }
    const otherChoices = [
      ...layerInkExtras(inks),
      ...usableBottles(inks).map(({ id, name }) => ({ label: name, components: [{ id, parts: 1 }] })),
    ].filter((ink) => !matches.some((match) => sameInk(ink, match)))
    inkChoices = [...matches, ...otherChoices]
    element('layer-no-inks').hidden = !!matches.length
    setText('layer-no-inks', distant ? 'Sin tinta cercana.' : 'No hay tintas neutras ni lavados disponibles en Mis tintas.')
    element('layer-ink-reference').hidden = neutral || !matches.length
    inkList.replaceChildren(...matches.map((ink, i) => {
      const item = document.createElement('li')
      if (ink.hex) {
        const swatch = document.createElement('span')
        swatch.className = 'swatch'
        swatch.setAttribute('aria-hidden', 'true')
        swatch.style.backgroundColor = ink.hex
        item.append(swatch)
      }
      const info = document.createElement('div')
      const name = document.createElement('strong')
      name.textContent = ink.label
      const detail = document.createElement('small')
      detail.className = 'helper'
      const type = ink.approximate ? 'Mezcla aproximada' : i === 0 ? 'Tinta más parecida' : 'Alternativa'
      detail.textContent = ink.score === undefined ? ink.detail ?? '' : `${type} · ΔE00 ${formats.value.format(ink.score)}`
      info.append(name, detail)
      item.append(info)
      return item
    }))
    const optionGroup = (label: string, choices: LayerInk[], offset: number) => {
      const group = document.createElement('optgroup')
      group.label = label
      group.append(...choices.map((ink, index) => new Option(ink.label, String(offset + index))))
      return group
    }
    usedInk.replaceChildren(new Option('Sin tinta registrada', ''))
    if (matches.length) usedInk.append(optionGroup('Sugerencias', matches, 0))
    if (otherChoices.length) usedInk.append(optionGroup('Otras opciones disponibles', otherChoices, matches.length))
    const previous = chosen && lastUsedInk(chosen)
    const previousIndex = previous ? inkChoices.findIndex((ink) => sameInk(ink, previous)) : -1
    usedInk.value = previousIndex < 0 ? '' : String(previousIndex)
  }

  function sameInk(a: LayerInk, b: LayerInk) {
    return a.label === b.label && a.components.length === b.components.length &&
      a.components.every(({ id, parts }, i) => id === b.components[i].id && parts === b.components[i].parts)
  }

  function usedInkLabel() {
    if (!project || !chosen) return
    const paper = isPaperLayer(chosen.entry)
    const ink = paper ? RESERVA_LABEL : doneButton.hidden ? lastUsedInk(chosen)?.label
      : usedInk.value ? inkChoices[Number(usedInk.value)]?.label : undefined
    element('layer-used-summary').hidden = false
    setText('layer-used-summary', ink ?? 'Sin tinta registrada')
  }

  function showProgress() {
    if (!project) return
    const { done, total, next } = layerProgress(layers, project.progress, chosen?.index)
    const chosenDone = !!chosen && done.has(chosen.index)
    const paper = !!chosen && isPaperLayer(chosen.entry)
    suggestedNext = next
    masks?.update(chosen?.index, done)
    setText('layer-progress', `${done.size} de ${total} ${total === 1 ? 'capa hecha' : 'capas hechas'}`)
    setText('layer-next', layers.length && done.size === total ? '¡Diseño completo!' : next ? nameOf(next) : '')
    nextButton.hidden = !next
    doneButton.hidden = !chosen || chosenDone || paper
    undoButton.hidden = !chosen || !canUndoLayer(chosen, project.progress)
    element('layer-ink-used-field').hidden = doneButton.hidden
    element('layer-sample-done').hidden = !chosenDone
    element('layer-used-summary').hidden = !chosen
    usedInkLabel()
  }

  function choose(layer: PaletteRow | undefined) {
    // The original carries no map: no selections while it is shown.
    if (layer === chosen || showingOriginal) return
    chosen = layer
    sample.hidden = element('layer-ink-options').hidden = !layer
    element('layer-prompt').hidden = !!layer
    if (layer) {
      const { entry, zones } = layer
      const value = entry.kind === 'gris' ? entry.value : (100 - entry.lab.l) / 10
      setText('layer-sample-title', nameOf(layer))
      const tone = entry.kind === 'color' ? `Gris ${formats.value.format(value)} de 10` : entry.hex
      setText('layer-sample-detail', `${tone} · ${zones} ${zones === 1 ? 'zona' : 'zonas'}`)
      element('layer-swatch').style.backgroundColor = entry.hex
    }
    for (const [i, button] of layerList.querySelectorAll('button').entries()) {
      button.setAttribute('aria-pressed', String(layers[i] === chosen))
    }
    renderMatches()
    try {
      showProgress()
      draw()
    } catch (error) {
      fail(error)
    }
  }

  function mark(done: boolean) {
    if (!project || !chosen || showingOriginal) return
    const match = usedInk.value ? inkChoices[Number(usedInk.value)] : undefined
    const ink = done && match ? { label: match.label, components: match.components } : undefined
    const next = setLayerDone(project, chosen, layers.indexOf(chosen) + 1, done, ink)
    if (next === project) return
    commit(next)
    if (!done) renderMatches()
    usedInkLabel()
    const control = done ? (nextButton.hidden ? undoButton : nextButton) : (doneButton.hidden ? exitButton : doneButton)
    control.focus({ preventScroll: true })
  }

  function fullscreenElement() {
    return doc.fullscreenElement ?? doc.webkitFullscreenElement
  }

  function leaveNativeFullscreen() {
    if (fullscreenElement() !== screen) return
    if (doc.fullscreenElement === screen) void doc.exitFullscreen().catch(() => {})
    else doc.webkitExitFullscreen?.()
  }

  function open() {
    if (!project || !raster || dialog.open) return
    element('layer-error').hidden = true
    dialog.showModal()
    onToggle(true)
    document.addEventListener('gesturestart', preventPageZoom, { passive: false })
    document.documentElement.classList.add('layer-screen-open')
    if (screen.requestFullscreen && doc.fullscreenEnabled) {
      void screen.requestFullscreen().then(() => { if (!dialog.open) leaveNativeFullscreen() }).catch(() => {})
    } else {
      try { screen.webkitRequestFullscreen?.() } catch { /* The fixed dialog is already open. */ }
    }
    try {
      masks = new LayerMasks(project.map)
      chosen = undefined
      sample.hidden = element('layer-ink-options').hidden = true
      element('layer-prompt').hidden = false
      element('layer-list-box').hidden = !layers.length
      renderSessionLog(project.log, project.map.palette, log)
      layerList.replaceChildren(...layers.map((layer) => {
        const row = document.createElement('li')
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = nameOf(layer)
        button.setAttribute('aria-pressed', 'false')
        button.addEventListener('click', () => choose(layer))
        row.append(button)
        return row
      }))
      element('layer-prompt').textContent = layers.length
        ? 'Toca una zona del mapa o elige una capa de la lista.'
        : 'No hay zonas para seleccionar. Revisa la configuración de capas.'
      showProgress()
      changeCamera(DEFAULT_CAMERA, false)
      changeView(project.mode)
    } catch (error) {
      fail(error)
    }
  }

  function close() {
    if (!dialog.open) return
    releaseOriginal()
    native = false
    leaveNativeFullscreen()
    dialog.close()
    document.removeEventListener('gesturestart', preventPageZoom)
    document.documentElement.classList.remove('layer-screen-open')
    canvas.update()
    masks?.release()
    masks = undefined
    releaseCanvas(gray)
    gray = undefined
    onToggle(false)
    openButton.focus({ preventScroll: true })
  }

  function preventPageZoom(event: Event) {
    event.preventDefault()
  }

  function fullscreenChanged() {
    if (fullscreenElement() === screen) {
      if (!dialog.open) leaveNativeFullscreen()
      else native = true
    } else if (native) close()
  }

  function typing(target: EventTarget | null) {
    return target instanceof HTMLInputElement || target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)
  }

  openButton.addEventListener('click', open)
  exitButton.addEventListener('click', close)
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close() })
  document.addEventListener('keydown', (event) => {
    if (!dialog.open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    // [ and ] rotate 15°. Alt/Ctrl are allowed because AltGr or Option type them on many layouts;
    // ⌘[ stays the browser's «Atrás».
    const turn = event.key === '[' ? -ROTATE_STEP : event.key === ']' ? ROTATE_STEP : 0
    if (!turn || event.metaKey || typing(event.target)) return
    event.preventDefault()
    canvas.rotate(turn)
  })
  document.addEventListener('fullscreenchange', fullscreenChanged)
  document.addEventListener('webkitfullscreenchange', fullscreenChanged)
  colorButton.addEventListener('click', () => changeView('color'))
  grayButton.addEventListener('click', () => changeView('grises'))
  zoomOut.addEventListener('click', () => canvas.zoom(2 / 3))
  zoomIn.addEventListener('click', () => canvas.zoom(1.5))
  element('layer-zoom-reset').addEventListener('click', () => changeCamera({ ...DEFAULT_CAMERA, angle: camera.angle }))
  element('layer-rotate-left-90').addEventListener('click', () => canvas.rotate(-QUARTER_TURN))
  element('layer-rotate-left').addEventListener('click', () => canvas.rotate(-ROTATE_STEP))
  element('layer-rotate-right').addEventListener('click', () => canvas.rotate(ROTATE_STEP))
  element('layer-rotate-right-90').addEventListener('click', () => canvas.rotate(QUARTER_TURN))
  rotateReset.addEventListener('click', () => changeCamera({ ...camera, angle: 0 }))

  // Hold to compare: pointer (mouse, pen, finger) or Space/Enter. Every way of letting go,
  // leaving the button or the page losing focus goes back to the map.
  holdButton.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.preventDefault()
    holdPointer = event.pointerId
    showOriginal(true)
  })
  for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture'] as const) {
    holdButton.addEventListener(type, (event) => { if (event.pointerId === holdPointer) releaseOriginal() })
  }
  // iOS: no magnifier, callout or text selection on a long press; Android: no context menu.
  holdButton.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false })
  holdButton.addEventListener('contextmenu', (event) => event.preventDefault())
  holdButton.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (event.repeat || holdKey) return
    holdKey = event.key
    showOriginal(true)
  })
  holdButton.addEventListener('keyup', (event) => {
    if (event.key !== holdKey) return
    event.preventDefault()
    releaseOriginal()
  })
  holdButton.addEventListener('blur', releaseOriginal)
  window.addEventListener('blur', releaseOriginal)
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseOriginal() })
  doneButton.addEventListener('click', () => mark(true))
  undoButton.addEventListener('click', () => mark(false))
  usedInk.addEventListener('change', usedInkLabel)
  nextButton.addEventListener('click', () => {
    choose(suggestedNext)
    const control = nextButton.hidden ? doneButton : nextButton
    control.focus({ preventScroll: true })
  })

  return {
    update(
      snapshot: Project | undefined, image: HTMLCanvasElement | undefined, originalImage: HTMLCanvasElement | undefined,
      rows: PaletteRow[], available: InventoryItem[], busy: boolean,
    ) {
      const previous = project
      const previousInks = inks
      if (dialog.open && (!snapshot || snapshot.map.labels !== previous?.map.labels)) close()
      project = snapshot
      raster = image
      original = originalImage
      layers = rows
      inks = available
      openButton.hidden = !project
      openButton.disabled = busy
      if (!dialog.open || !project) return
      try {
        if (previousInks !== inks) renderMatches()
        if (project.log !== previous?.log) renderSessionLog(project.log, project.map.palette, log)
        showProgress()
        draw()
      } catch (error) {
        fail(error)
      }
    },
    saveError(message: string) {
      if (dialog.open) fail(message)
    },
  }
}
