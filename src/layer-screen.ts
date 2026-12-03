import './layer-screen.css'
import { MotifCanvas } from './canvas'
import type { InventoryItem } from './core/inventory'
import { DEFAULT_CAMERA } from './core/model'
import type { Camera, LayerInk, Mode, Project } from './core/model'
import { canUndoLayer, layerProgress, setLayerDone, type PaletteRow } from './core/order'
import { recommendLayerInks } from './core/recommend'
import { mapPixels } from './core/segment'
import { rasterCanvas, releaseCanvas } from './image'
import { renderSessionLog, usableBottles } from './ink-panel'
import { LayerMasks } from './layer-masks'
import { element, errorText, formats, setText } from './ui'

type SafariFullscreen = {
  webkitFullscreenElement?: Element
  webkitExitFullscreen?: () => void
}

export function connectLayerScreen(commit: (snapshot: Project) => void) {
  const openButton = element<HTMLButtonElement>('open-layer-screen')
  const dialog = element<HTMLDialogElement>('layer-dialog')
  const screen = element('layer-screen') as HTMLElement & { webkitRequestFullscreen?: () => void }
  const doc = document as Document & SafariFullscreen
  const exitButton = element('close-layer-screen')
  const colorButton = element('layer-view-color')
  const grayButton = element('layer-view-gray')
  const zoomIn = element<HTMLButtonElement>('layer-zoom-in')
  const zoomOut = element<HTMLButtonElement>('layer-zoom-out')
  const doneButton = element<HTMLButtonElement>('layer-done')
  const undoButton = element<HTMLButtonElement>('layer-undo')
  const usedInk = element<HTMLSelectElement>('layer-ink-used')
  const inkList = element('layer-ink-matches')
  const sample = element('layer-swatch').parentElement!
  const log = element('layer-session-log')
  let project: Project | undefined
  let raster: HTMLCanvasElement | undefined
  let layers: PaletteRow[] = []
  let inks: readonly InventoryItem[] = []
  let view: Mode = 'grises'
  let camera = DEFAULT_CAMERA
  let gray: HTMLCanvasElement | undefined
  let masks: LayerMasks | undefined
  let chosen: PaletteRow | undefined
  let inkChoices: LayerInk[] = []
  let native = false

  const canvas = new MotifCanvas(element<HTMLCanvasElement>('layer-motif'), (fragment) => {
    choose(layers.find(({ index }) => index === fragment?.paletteIndex))
  }, changeCamera, (context) => masks?.draw(context))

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
      canvas.update({ ...project, view: 'mapa', camera }, undefined, (view === 'grises' && gray) || raster)
    } catch (error) {
      fail(error)
    }
  }

  function changeCamera(next: Camera) {
    camera = { ...next }
    setText('layer-zoom-reset', Math.round(camera.zoom * 100) + ' %')
    zoomOut.disabled = camera.zoom <= 1
    zoomIn.disabled = camera.zoom >= 8
    draw()
  }

  function changeView(next: Mode) {
    view = next
    colorButton.setAttribute('aria-pressed', String(view === 'color'))
    grayButton.setAttribute('aria-pressed', String(view === 'grises'))
    draw()
  }

  function renderMatches() {
    const { bottles, mix } = chosen ? recommendLayerInks(chosen.entry, inks) : { bottles: [], mix: undefined }
    const matches = mix ? [bottles[0], mix, ...bottles.slice(1)] : bottles
    const otherChoices: LayerInk[] = chosen ? usableBottles(inks)
      .filter(({ id }) => !bottles.some(({ components }) => components[0].id === id))
      .map(({ id, name }) => ({ label: name, components: [{ id, parts: 1 }] })) : []
    inkChoices = [...matches, ...otherChoices]
    element('layer-no-inks').hidden = !!matches.length
    element('layer-ink-reference').hidden = !matches.length
    inkList.replaceChildren(...matches.map((ink, i) => {
      const item = document.createElement('li')
      const swatch = document.createElement('span')
      swatch.className = 'swatch'
      swatch.setAttribute('aria-hidden', 'true')
      swatch.style.backgroundColor = ink.hex
      const info = document.createElement('div')
      const name = document.createElement('strong')
      name.textContent = ink.label
      const detail = document.createElement('small')
      detail.className = 'helper'
      const type = ink.approximate ? 'Mezcla aproximada' : i === 0 ? 'Tinta más parecida' : 'Alternativa'
      detail.textContent = `${type} · ΔE00 ${formats.value.format(ink.score)}`
      info.append(name, detail)
      item.append(swatch, info)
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
    if (otherChoices.length) usedInk.append(optionGroup('Otras tintas disponibles', otherChoices, matches.length))
    const best = matches.reduce((index, ink, i) => ink.score < matches[index].score ? i : index, 0)
    usedInk.value = matches.length ? String(best) : ''
  }

  function showProgress() {
    if (!project) return
    const { done, total, next } = layerProgress(layers, project.progress, chosen?.index)
    const chosenDone = !!chosen && done.has(chosen.index)
    masks?.mark(done)
    setText('layer-progress', `${done.size} de ${total} ${total === 1 ? 'capa hecha' : 'capas hechas'}`)
    setText('layer-next', total && done.size === total ? '¡Diseño completo!' : next
      ? `Sugerida: capa ${layers.indexOf(next) + 1} · ${next.entry.hex}` : '')
    doneButton.hidden = !chosen || chosenDone
    undoButton.hidden = !chosen || !canUndoLayer(chosen, project.progress)
    element('layer-ink-used-field').hidden = !chosen || chosenDone || !inkChoices.length
    element('layer-sample-done').hidden = !chosenDone
  }

  function choose(layer: PaletteRow | undefined) {
    chosen = layer
    sample.hidden = element('layer-ink-options').hidden = !layer
    element('layer-prompt').hidden = !!layer
    if (layer) {
      const { entry, zones } = layer
      const value = entry.kind === 'gris' ? entry.value : (100 - entry.lab.l) / 10
      setText('layer-sample-title', `Capa ${layers.indexOf(layer) + 1} · ${entry.hex}`)
      setText('layer-sample-detail', `Gris ${formats.value.format(value)} de 10 · ${zones} ${zones === 1 ? 'zona' : 'zonas'}`)
      element('layer-swatch').style.backgroundColor = entry.hex
    }
    renderMatches()
    try {
      masks?.select(layer?.index)
      showProgress()
      draw()
    } catch (error) {
      fail(error)
    }
  }

  function mark(done: boolean) {
    if (!project || !chosen) return
    const match = usedInk.value ? inkChoices[Number(usedInk.value)] : undefined
    const ink = done && match ? { label: match.label, components: match.components } : undefined
    const next = setLayerDone(project, chosen, layers.indexOf(chosen) + 1, done, ink)
    if (next === project) return
    commit(next)
    const control = done ? undoButton : doneButton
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
    document.documentElement.classList.add('layer-screen-open')
    if (screen.requestFullscreen && doc.fullscreenEnabled) {
      void screen.requestFullscreen().then(() => { if (!dialog.open) leaveNativeFullscreen() }).catch(() => {})
    } else {
      try { screen.webkitRequestFullscreen?.() } catch { /* The fixed dialog is already open. */ }
    }
    try {
      masks = new LayerMasks(project.map)
      camera = DEFAULT_CAMERA
      view = project.mode
      renderSessionLog(project.log, log)
      element('layer-prompt').textContent = layers.length
        ? 'Toca una zona del mapa para elegir su capa.'
        : 'No hay zonas para seleccionar. Revisa la configuración de capas.'
      changeCamera(DEFAULT_CAMERA)
      changeView(project.mode)
      choose(undefined)
    } catch (error) {
      fail(error)
    }
  }

  function close() {
    if (!dialog.open) return
    native = false
    leaveNativeFullscreen()
    dialog.close()
    document.documentElement.classList.remove('layer-screen-open')
    canvas.update()
    masks?.release()
    masks = undefined
    releaseCanvas(gray)
    gray = undefined
    openButton.focus({ preventScroll: true })
  }

  function fullscreenChanged() {
    if (fullscreenElement() === screen) {
      if (!dialog.open) leaveNativeFullscreen()
      else native = true
    } else if (native) close()
  }

  openButton.addEventListener('click', open)
  exitButton.addEventListener('click', close)
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close() })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !dialog.open) return
    event.preventDefault()
    close()
  })
  document.addEventListener('fullscreenchange', fullscreenChanged)
  document.addEventListener('webkitfullscreenchange', fullscreenChanged)
  colorButton.addEventListener('click', () => changeView('color'))
  grayButton.addEventListener('click', () => changeView('grises'))
  zoomOut.addEventListener('click', () => canvas.zoom(2 / 3))
  zoomIn.addEventListener('click', () => canvas.zoom(1.5))
  element('layer-zoom-reset').addEventListener('click', () => changeCamera(DEFAULT_CAMERA))
  doneButton.addEventListener('click', () => mark(true))
  undoButton.addEventListener('click', () => mark(false))

  return {
    update(snapshot: Project | undefined, image: HTMLCanvasElement | undefined, rows: PaletteRow[], available: InventoryItem[], busy: boolean) {
      const previous = project
      const previousInks = inks
      if (dialog.open && (!snapshot || snapshot.map.labels !== previous?.map.labels)) close()
      project = snapshot
      raster = image
      layers = rows
      inks = available
      openButton.hidden = !project
      openButton.disabled = busy
      if (!dialog.open || !project) return
      try {
        if (previousInks !== inks) renderMatches()
        if (project.log !== previous?.log) renderSessionLog(project.log, log)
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
