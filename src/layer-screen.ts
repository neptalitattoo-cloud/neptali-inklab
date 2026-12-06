import './layer-screen.css'
import { MotifCanvas } from './canvas'
import {
  comparison, isRecolor, renderBrandFilter, renderLayerCard, renderScore, setCompareButtons, type CompareView,
} from './compare-view'
import { lastLayerInk } from './core/compare'
import { pendingLabel, RESERVA_LABEL, type InventoryItem } from './core/inventory'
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
/** Píxeles por pulsación de flecha con zoom (Mayús: el triple). */
const PAN_STEP = 40
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
}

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
  const zoomReset = element<HTMLButtonElement>('layer-zoom-reset')
  const rotateReset = element<HTMLButtonElement>('layer-rotate-reset')
  const rotateStatus = element('layer-rotate-status')
  const holdButton = element<HTMLButtonElement>('layer-hold-original')
  const doneButton = element<HTMLButtonElement>('layer-done')
  const undoButton = element<HTMLButtonElement>('layer-undo')
  const nextButton = element<HTMLButtonElement>('layer-next-button')
  const usedInk = element<HTMLSelectElement>('layer-ink-used')
  const inkList = element('layer-ink-matches')
  const sample = element('layer-swatch').parentElement!
  const log = element('layer-session-log')
  const layerList = element('layer-list')
  const compareTools = element('layer-compare-tools')
  const compareScore = element('layer-compare-score')
  const compareCard = element('layer-compare')
  const brandsBox = element<HTMLDetailsElement>('layer-brands-box')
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
  // The screen has been in native fullscreen during the current opening (so leaving it closes the screen).
  let native = false
  // Counts openings: a fullscreen request still pending from an earlier opening must not touch this one.
  let opening = 0
  // «Ver original» shows the uploaded image only while it is held (pointer or Space/Enter).
  let showingOriginal = false
  let holdPointer: number | undefined
  let holdKey: string | undefined
  // Assistive technology that can only «click» (Voice Control, VO+Space, NVDA browse mode)
  // turns it on until the next click, Escape or the window losing focus.
  let holdSticky = false
  // The Escape that released a sticky original must not also close the screen through `cancel`.
  let keepOpen = false
  let announcedAngle = '0°'
  // «Mapa · Original · Mis tintas · Catálogo Killer Ink». Vuelve a «Mapa» al abrir la pantalla.
  let compareView: CompareView = 'mapa'

  /** The uploaded image is on screen: held with «Ver original» or chosen in the comparison menu. */
  const originalShown = () => (showingOriginal || compareView === 'original') && !!original

  const canvas = new MotifCanvas(element<HTMLCanvasElement>('layer-motif'), (fragment) => {
    if (fragment) choose(layers.find(({ index }) => index === fragment.paletteIndex))
  }, (next) => changeCamera(next), (context) => { if (!originalShown()) masks?.draw(context) }, announceAngle)

  function nameOf(layer: PaletteRow) {
    const { entry } = layer
    return layerName(layers.indexOf(layer) + 1, entry.hex, entry.kind === 'gris' ? entry.value : null)
  }

  function lastUsedInk(layer: PaletteRow) {
    return lastLayerInk(project?.log ?? [], layer)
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
      const shown = originalShown() ? 'original' : 'mapa'
      // Mis tintas / Catálogo: the same map with each layer painted in its ink (grey of the same L* in Grises).
      const inks = shown === 'mapa' && isRecolor(compareView) ? comparison.canvas(compareView, view === 'grises') : undefined
      canvas.update({ ...project, view: shown, camera }, original, inks ?? ((view === 'grises' && gray) || raster))
    } catch (error) {
      fail(error)
    }
  }

  function changeCamera(next: Camera, redraw = true) {
    camera = viewOf(next)
    // Called on every frame of a gesture: touch the DOM only when something visible changes.
    const zoomText = Math.round(camera.zoom * 100) + ' %'
    if (zoomReset.textContent !== zoomText) zoomReset.textContent = zoomText
    if (zoomOut.disabled !== camera.zoom <= 1) zoomOut.disabled = camera.zoom <= 1
    if (zoomIn.disabled !== camera.zoom >= 8) zoomIn.disabled = camera.zoom >= 8
    const angle = angleLabel(camera.angle)
    if (rotateReset.textContent !== angle) {
      rotateReset.textContent = angle
      rotateReset.setAttribute('aria-label', `Restablecer giro (${angle})`)
    }
    if (redraw) draw()
  }

  /** Tells screen readers the new angle after a button, a key or the end of a gesture, not on every frame. */
  function announceAngle() {
    const angle = angleLabel(camera.angle)
    if (angle === announcedAngle) return
    announcedAngle = angle
    rotateStatus.textContent = `Giro del mapa: ${angle}`
  }

  function rotate(degrees: number) {
    canvas.rotate(degrees)
    announceAngle()
  }

  function showOriginal(on: boolean) {
    if (on && (!original || !dialog.open)) return
    if (on === showingOriginal) return
    showingOriginal = on
    holdButton.setAttribute('aria-pressed', String(on))
    syncOriginal()
    draw()
  }

  function syncOriginal() {
    const on = originalShown()
    element('layer-original-badge').hidden = !on
    screen.classList.toggle('showing-original', on)
  }

  function changeCompare(next: CompareView) {
    compareView = next
    setCompareButtons(compareTools, next)
    if (isRecolor(next)) void comparison.load()
    // Mapa / Original: the recoloured canvas is not needed (up to ~16 MB on a 4 MP map).
    else comparison.release()
    syncOriginal()
    syncLayerList()
    renderCompare()
    draw()
  }

  /**
   * «Original» chosen in the menu has no layers: the layer list is disabled with a visible hint instead
   * of buttons that silently do nothing. Holding «Ver original» is momentary and leaves the list alone.
   */
  function syncLayerList() {
    const off = compareView === 'original' && !!original
    for (const button of layerList.querySelectorAll('button')) button.disabled = off
    element('layer-list-hint').hidden = !off
    element('layer-prompt').textContent = !layers.length ? 'No hay zonas para seleccionar. Revisa la configuración de capas.'
      : off ? 'El original no tiene capas: vuelve a «Mapa» para elegir una.'
      : 'Toca una zona del mapa o elige una capa de la lista.'
  }

  function renderCompare() {
    if (!project) return
    renderScore(compareScore, compareView)
    renderLayerCard(compareCard, chosen && comparison.layer(chosen.index))
    renderBrandFilter(brandsBox)
  }

  function releaseOriginal() {
    holdPointer = holdKey = undefined
    holdSticky = false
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
      ...usableBottles(inks).map((item) => ({ label: pendingLabel(item, item.name), components: [{ id: item.id, parts: 1 }] })),
    ].filter((ink) => !matches.some((match) => sameInk(ink, match)))
    inkChoices = [...matches, ...otherChoices]
    element('layer-no-inks').hidden = !!matches.length
    setText('layer-no-inks', distant ? 'Sin tinta cercana.'
      : neutral ? 'No hay negros, blancos ni lavados disponibles en «Disponibles hoy».' : 'No hay tintas disponibles con color de referencia.')
    // Todas las sugerencias llevan su ΔE00 (también los grises y los lavados): la nota lo explica.
    element('layer-ink-reference').hidden = !matches.some(({ score }) => score !== undefined)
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
      const type = ink.kind === 'lavado' ? 'Lavado preparado (aproximado)' : ink.kind === 'mezcla' ? 'Mezcla por gotas (aproximada)'
        : i === 0 ? 'Tinta más parecida' : 'Alternativa'
      // La primera es la recomendación: la misma que la carta de la capa y que «Mis tintas».
      const lead = i === 0 && ink.kind !== 'reserva' ? 'Recomendada · ' : ''
      detail.textContent = ink.score === undefined ? ink.detail ?? ''
        : `${lead}${type}${ink.brand ? ' · ' + ink.brand : ''} · ΔE00 ${formats.value.format(ink.score)}`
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

  /** Misma tinta o mezcla por sus componentes (el texto puede cambiar entre versiones o con «por confirmar»). */
  function sameInk(a: LayerInk, b: LayerInk) {
    return a.components.length === b.components.length &&
      a.components.every(({ id, parts }, i) => id === b.components[i].id && parts === b.components[i].parts) &&
      (a.components.length > 0 || a.label === b.label)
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
    // The original carries no map: no selections while it is shown (held or chosen in the menu).
    if (layer === chosen || originalShown()) return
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
    renderCompare()
    try {
      showProgress()
      draw()
    } catch (error) {
      fail(error)
    }
  }

  function mark(done: boolean) {
    if (!project || !chosen || originalShown()) return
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
    native = false
    const current = ++opening
    if (screen.requestFullscreen && doc.fullscreenEnabled) {
      // WebKit may queue the entering `fullscreenchange` until after a quick Escape has already left
      // fullscreen: then both events report «not fullscreen». The resolved promise is the reliable sign.
      void screen.requestFullscreen().then(() => {
        if (!dialog.open) leaveNativeFullscreen()
        else if (current === opening && fullscreenElement() === screen) native = true
      }).catch(() => {})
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
      showProgress()
      changeCamera(DEFAULT_CAMERA, false)
      announcedAngle = angleLabel(0)
      rotateStatus.textContent = ''
      compareView = 'mapa'
      setCompareButtons(compareTools, compareView)
      syncOriginal()
      syncLayerList()
      renderCompare()
      // Prefetch the full catalog (lazy chunk) for the layer card and the Catálogo view.
      void comparison.load()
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
    // The dropper's recoloured canvas; the drawing table asks for its own again if it needs one.
    comparison.release()
    onToggle(false)
    openButton.focus({ preventScroll: true })
  }

  function preventPageZoom(event: Event) {
    event.preventDefault()
  }

  // Reads the current state, not the event's: a late exit event from the previous opening finds either
  // this opening already in fullscreen or `native` still false (reset by open()), and closes nothing.
  function fullscreenChanged() {
    if (fullscreenElement() === screen) {
      if (!dialog.open) leaveNativeFullscreen()
      else native = true
    } else if (native) {
      native = false
      // WebKit can leave native fullscreen on Escape without delivering keydown.
      if (holdSticky) releaseStickyOnly()
      else if (!keepOpen) close()
    }
  }

  function typing(target: EventTarget | null) {
    return target instanceof HTMLInputElement || target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)
  }

  /** El foco está en el inspector (listas y desplegables que se desplazan con las flechas). */
  function inScrollableList(target: EventTarget | null) {
    return target instanceof Element && !!target.closest('.layer-inspector')
  }

  function releaseStickyOnly() {
    // Escape (or Android's back) first leaves the sticky original; the next one closes the screen.
    releaseOriginal()
    keepOpen = true
    setTimeout(() => { keepOpen = false })
  }

  openButton.addEventListener('click', open)
  exitButton.addEventListener('click', close)
  dialog.addEventListener('cancel', (event) => {
    // Without recent user activation `cancel` is not cancelable and the dialog closes anyway:
    // then always run close() so the screen does not stay half open.
    if (event.cancelable && (keepOpen || holdSticky)) {
      event.preventDefault()
      if (!keepOpen) releaseStickyOnly()
      return
    }
    event.preventDefault()
    close()
  })
  document.addEventListener('keydown', (event) => {
    if (!dialog.open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (holdSticky) releaseStickyOnly()
      else close()
      return
    }
    // While «Ver original» is held with a key, its auto-repeat must not activate whatever has the
    // focus now (a mouse click on the map or another button moves it away from «Ver original»).
    if (holdKey !== undefined && event.key === holdKey) {
      event.preventDefault()
      return
    }
    // B11 (WCAG 2.1.1): con zoom > 100 %, las flechas desplazan el mapa (Mayús: pasos más largos). Solo
    // con el foco en el mapa, en la barra o en el propio diálogo, nunca en listas, campos o desplegables.
    const arrow = ARROWS[event.key]
    if (arrow && !event.metaKey && !event.ctrlKey && !event.altKey && !typing(event.target) && !inScrollableList(event.target)) {
      const step = event.shiftKey ? PAN_STEP * 3 : PAN_STEP
      if (canvas.pan(arrow[0] * step, arrow[1] * step)) event.preventDefault()
      return
    }
    // [ and ] rotate 15°. Alt/Ctrl are allowed because AltGr or Option type them on many layouts;
    // ⌘[ stays the browser's «Atrás».
    const turn = event.key === '[' ? -ROTATE_STEP : event.key === ']' ? ROTATE_STEP : 0
    if (!turn || event.metaKey || typing(event.target)) return
    event.preventDefault()
    rotate(turn)
  })
  document.addEventListener('fullscreenchange', fullscreenChanged)
  document.addEventListener('webkitfullscreenchange', fullscreenChanged)
  compareTools.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-compare]')
    if (button && dialog.open) changeCompare(button.dataset.compare as CompareView)
  })
  comparison.onChange(() => {
    if (!dialog.open || !project) return
    renderCompare()
    draw()
  })
  colorButton.addEventListener('click', () => changeView('color'))
  grayButton.addEventListener('click', () => changeView('grises'))
  zoomOut.addEventListener('click', () => canvas.zoom(2 / 3))
  zoomIn.addEventListener('click', () => canvas.zoom(1.5))
  zoomReset.addEventListener('click', () => changeCamera({ ...DEFAULT_CAMERA, angle: camera.angle }))
  element('layer-rotate-left-90').addEventListener('click', () => rotate(-QUARTER_TURN))
  element('layer-rotate-left').addEventListener('click', () => rotate(-ROTATE_STEP))
  element('layer-rotate-right').addEventListener('click', () => rotate(ROTATE_STEP))
  element('layer-rotate-right-90').addEventListener('click', () => rotate(QUARTER_TURN))
  rotateReset.addEventListener('click', () => {
    changeCamera({ ...camera, angle: 0 })
    announceAngle()
  })

  // Hold to compare: pointer (mouse, pen, finger) or Space/Enter. Every way of letting go,
  // leaving the button or the page losing focus goes back to the map. A key hold ends with that
  // key's keyup wherever the focus is: a mouse click on the map takes the focus but not the key.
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
    // Also keeps the browser from turning Space/Enter into a click.
    event.preventDefault()
    if (event.repeat || holdKey) return
    holdSticky = false
    holdKey = event.key
    showOriginal(true)
  })
  document.addEventListener('keyup', (event) => {
    if (holdKey === undefined || event.key !== holdKey) return
    event.preventDefault()
    releaseOriginal()
  })
  holdButton.addEventListener('click', (event) => {
    if (holdSticky) {
      releaseOriginal()
      return
    }
    // A pointer click has detail ≥ 1 and was already a press and release; Space/Enter never get
    // here as a click (their keydown and keyup are cancelled). What remains is a click with no
    // press in progress from assistive technology or a voice command.
    if (event.detail !== 0 || holdKey !== undefined || holdPointer !== undefined) return
    showOriginal(true)
    holdSticky = showingOriginal
  })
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
      rows: PaletteRow[], available: readonly InventoryItem[], busy: boolean,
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
        renderCompare()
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
