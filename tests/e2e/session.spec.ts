import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test as base } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'
import { PNG } from 'pngjs'
import { hexToRgb, labToHex, neutralHex, rgbToLab } from '../../src/core/color-space'
import type { FragmentMap } from '../../src/core/model'

const test = base.extend({
  context: async ({ context, browserName, playwright, headless, launchOptions, viewport, isMobile, hasTouch, deviceScaleFactor, baseURL }, use) => {
    if (browserName !== 'webkit') {
      await use(context)
      return
    }
    // WebKit's ephemeral context cannot store Blobs in IndexedDB on Linux.
    const persistent = await playwright.webkit.launchPersistentContext('', {
      ...launchOptions, headless, viewport, isMobile, hasTouch, deviceScaleFactor, baseURL,
    })
    try {
      await use(persistent)
    } finally {
      await persistent.close()
    }
  },
})

async function open(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Elegir imagen' })).toBeEnabled()
}

function grayFile() {
  const img = new PNG({ width: 640, height: 640 })
  const rectangles = [
    { x: 90, y: 120, w: 160, h: 140, gray: 119 },
    { x: 390, y: 120, w: 160, h: 140, gray: 119 },
    { x: 90, y: 365, w: 90, h: 105, gray: 0 },
    { x: 210, y: 365, w: 90, h: 105, gray: 59 },
    { x: 330, y: 365, w: 90, h: 105, gray: 185 },
    { x: 450, y: 365, w: 90, h: 105, gray: 255 },
  ]
  for (const { x, y, w, h, gray } of rectangles) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) img.data.set([gray, gray, gray, 255], (row * img.width + col) * 4)
    }
  }
  return { name: 'Sombras de control.png', mimeType: 'image/png', buffer: PNG.sync.write(img) }
}

function speckFile() {
  const image = new PNG({ width: 64, height: 64 })
  image.data.fill(255)
  image.data.set([0, 0, 0, 255], (32 * 64 + 32) * 4)
  return { name: 'Mota de control.png', mimeType: 'image/png', buffer: PNG.sync.write(image) }
}

async function trackDiscardedCanvases(page: Page) {
  await page.addInitScript(() => {
    const canvases: HTMLCanvasElement[] = []
    document.createElement = new Proxy(document.createElement, {
      apply(create, receiver, args) {
        const element = Reflect.apply(create, receiver, args)
        if (element instanceof HTMLCanvasElement) canvases.push(element)
        return element
      },
    })
    Object.defineProperty(window, 'discardedCanvases', {
      value: () => canvases.filter((canvas) => canvas.width === 0 && canvas.height === 0).length,
    })
  })
  return () => page.evaluate<number>('window.discardedCanvases()')
}

async function tapMotif(page: Page, x: number, y: number, width = 640, height = 640, scroll = true) {
  const canvas = page.locator('#motif')
  await expect(canvas).toBeVisible()
  const point = await canvas.evaluate(async (element, { x, y, width, height, scroll }) => {
    // Let the mobile compositor apply the scroll before reading viewport coordinates.
    if (scroll) element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const bounds = element.getBoundingClientRect()
    const padding = bounds.width < 500 ? 22 : 36
    const scale = Math.min((bounds.width - 2 * padding) / width, (bounds.height - 2 * padding) / height)
    return {
      x: bounds.x + bounds.width / 2 + (x - width / 2) * scale,
      y: bounds.y + bounds.height / 2 + (y - height / 2) * scale,
    }
  }, { x, y, width, height, scroll })
  await page.touchscreen.tap(point.x, point.y)
}

/** Color (RGB) del lienzo de la mesa en el centro de un píxel del mapa, con el mismo encaje que tapMotif. */
async function motifPixel(page: Page, point: { x: number; y: number }, size: { width: number; height: number }) {
  return page.locator('#motif').evaluate(async (element, { x, y, width, height }) => {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const canvas = element as HTMLCanvasElement
    const bounds = canvas.getBoundingClientRect()
    const padding = bounds.width < 500 ? 22 : 36
    const scale = Math.min((bounds.width - 2 * padding) / width, (bounds.height - 2 * padding) / height)
    const sx = bounds.width / 2 + (x + .5 - width / 2) * scale
    const sy = bounds.height / 2 + (y + .5 - height / 2) * scale
    const data = canvas.getContext('2d')!.getImageData(Math.floor(sx * canvas.width / bounds.width), Math.floor(sy * canvas.height / bounds.height), 1, 1).data
    return Array.from(data).slice(0, 3)
  }, { ...point, ...size })
}

async function screenshot(page: Page, info: TestInfo, frame: string) {
  const directory = process.env.INKLAB_SCREENSHOTS
  const filename = frame + '-' + info.project.name + '.png'
  if (directory) await mkdir(directory, { recursive: true })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: directory ? path.join(directory, filename) : info.outputPath(filename), fullPage: true })
}

async function startCap(page: Page, name: string) {
  await page.getByRole('button', { name: 'Nuevo cap' }).tap()
  await page.getByLabel('Nombre del cap').fill(name)
  await page.getByLabel('Capacidad útil (ml)').fill('1')
  await page.getByLabel('Llenado (ml)').fill('0.8')
}

async function saveCatalogCap(page: Page) {
  await page.getByLabel('Tinta del inventario').selectOption('ink-dynamic1oz-union')
  await page.getByRole('button', { name: 'Guardar cap' }).tap()
  await expect(page.getByRole('dialog')).toBeHidden()
}

const id = (page: Page) => page.locator('#fragment-id')
const status = (page: Page) => page.locator('#status-chip')
const cap = (page: Page) => page.locator('#fragment-cap')
const step = (page: Page, n: number) => page.locator(`[data-step="${n}"]`)
const completion = (page: Page) => page.locator('#completion-text')
const cleanup = (page: Page) => page.getByLabel('Quitar motas menores de')
const advanced = (page: Page) => page.locator('#advanced')
const more = (page: Page) => advanced(page).locator('summary')
const isPhone = (info: TestInfo) => /iphone|android/.test(info.project.name)
async function reachable(locator: ReturnType<Page['locator']>, info: TestInfo) {
  if (isPhone(info)) {
    await locator.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  }
  await expect(locator).toBeInViewport({ ratio: 1 })
}
const saved = (page: Page) => expect(page.locator('#save-state')).toHaveText('Guardado en este dispositivo')

async function savedMapSize(page: Page, edit?: 'legacy' | 'dimensions' | 'version') {
  return page.evaluate(async (edit) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('neptali-inklab')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      return await new Promise<number[]>((resolve, reject) => {
        const tx = db.transaction(['projects', 'projectAssets'], edit ? 'readwrite' : 'readonly')
        const assets = tx.objectStore('projectAssets')
        const readAssets = assets.get('active')
        readAssets.onsuccess = () => {
          const { map, original } = readAssets.result
          if (edit === 'legacy' || edit === 'version') {
            const projects = tx.objectStore('projects')
            const readState = projects.get('active')
            readState.onsuccess = () => {
              const state = readState.result
              if (edit === 'version') state.version = -1
              else {
                delete state.settings.minAreaMm2
                delete state.modeSource
                delete state.detection
              }
              projects.put(state, 'active')
            }
            if (edit === 'legacy') {
              const { name, bytes, type } = original
              assets.put({ map, original: { name, blob: new Blob([bytes], { type }) } }, 'active')
            }
          }
          if (edit === 'dimensions') {
            map.width *= 2
            map.height /= 2
            assets.put({ map, original }, 'active')
          }
        }
        tx.oncomplete = () => resolve([readAssets.result.map.width, readAssets.result.map.height])
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  }, edit)
}

test('PNG y sombras independientes con el mismo cap, recarga y proyecto nuevo', async ({ page }) => {
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 5 capas')
  await step(page, 1).tap()
  await expect(page.getByLabel('Ancho del tatuaje (cm)')).toHaveValue('7')
  await step(page, 2).tap()
  await expect(page.getByLabel('Cuántos tonos')).toHaveValue('5')
  await page.getByRole('button', { name: 'Dibujo original', exact: true }).tap()
  await tapMotif(page, 172, 190)
  await expect(id(page)).toHaveText('F-0001')
  // La pestaña del mapa se llama «Zonas» desde el rediseño de cartas (antes «Mapa»).
  await page.getByRole('button', { name: 'Zonas', exact: true }).tap()
  await expect(id(page)).toHaveText('F-0001')
  await expect(page.locator('#fragment-tone')).toHaveText('gris 5 de 10')
  await expect(page.locator('#fragment-area')).toHaveText('267,97 mm²')

  await startCap(page, 'Cap de sombra')
  await page.getByLabel('Llenado (ml)').fill('1.01')
  await page.getByLabel('Tinta del inventario').selectOption('ink-dynamic1oz-union')
  await page.getByRole('button', { name: 'Guardar cap' }).tap()
  await expect(page.locator('#cap-error')).toHaveText('El llenado supera la capacidad útil.')
  await page.getByLabel('Llenado (ml)').fill('0.8')
  await saveCatalogCap(page)
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#fragment-ink')).toHaveText(/Tinta · Dynamic Union Black Ink/)

  await tapMotif(page, 470, 190)
  await expect(id(page)).toHaveText('F-0002')
  await expect(page.locator('#fragment-tone')).toHaveText('gris 5 de 10')
  await cap(page).selectOption({ label: 'Cap de sombra' })
  await tapMotif(page, 172, 190)
  await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
  await expect(status(page)).toHaveText('Hecha')
  await expect(completion(page)).toHaveText('Hechas 1 de 6 zonas')
  await expect(page.locator('#completion-area')).toHaveText('267,97 mm² completados')

  await tapMotif(page, 470, 190)
  await expect(status(page)).toHaveText('Pendiente')
  await expect(cap(page)).toHaveValue('cap-1')
  await saved(page)
  await page.reload()
  await expect(id(page)).toHaveText('F-0002')
  await expect(status(page)).toHaveText('Pendiente')
  await expect(cap(page)).toHaveValue('cap-1')
  await tapMotif(page, 172, 190)
  await expect(status(page)).toHaveText('Hecha')
  await expect(cap(page)).toHaveValue('cap-1')
  await step(page, 4).tap()
  await cap(page).selectOption('reserva')
  await expect(page.locator('#fragment-ink')).toHaveText('Tinta · Reserva de piel (0 ml)')
  await saved(page)

  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Nuevo proyecto' }).tap()
  await expect(page.locator('#save-state')).toHaveText('Guardado local')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Elegir imagen' })).toBeEnabled()
  await expect(page.locator('#motif')).toBeHidden()
})

test('guía de cinco pasos con la payasa, limpieza y restauración', async ({ page }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'persist', { value: async () => false })
  })
  await open(page)
  const checklist = page.getByRole('navigation', { name: 'Guía de cinco pasos' })
  await expect(checklist.getByRole('button')).toHaveCount(5)
  for (const [i, name] of ['Cargar dibujo', 'Elegir grises o color', 'Tocar una zona', 'Asignar cap/tinta', 'Marcar hecha'].entries()) {
    await expect(step(page, i + 1)).toHaveAccessibleName(new RegExp(`^${i + 1} ${name}$`))
  }
  await expect(step(page, 1)).toHaveAttribute('aria-current', 'step')
  await expect(advanced(page)).toHaveJSProperty('open', false)
  await expect(cleanup(page)).toBeHidden()

  const example = page.getByRole('button', { name: 'Cargar ejemplo' })
  await reachable(page.getByRole('button', { name: 'Elegir imagen' }), info)
  await reachable(example, info)
  await screenshot(page, info, '01-inicio')
  await example.tap()
  await expect(page.locator('#file-detail')).toHaveText('payasa_chicana.jpg · 864 × 1152 px')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 5 capas')
  await expect(step(page, 1).locator('.step-check')).toBeVisible()
  const tick = await step(page, 1).locator('.step-check').boundingBox()
  const number = await step(page, 1).locator('.step-number').boundingBox()
  expect(tick!.x).toBeGreaterThanOrEqual(number!.x + number!.width)
  await expect(step(page, 2)).toHaveAttribute('aria-current', 'step')
  await expect(page.getByLabel('Cuántos tonos')).toHaveValue('5')
  await reachable(page.getByRole('progressbar'), info)
  await expect(completion(page)).toHaveText(/^Hechas 0 de [1-9]\d* zonas$/)
  const cleanedText = (await completion(page).textContent())!
  const cleanedCount = Number(cleanedText.match(/de (\d+) zonas/)![1])
  await saved(page)
  await screenshot(page, info, '02-ejemplo-cargado')

  const chooseZone = page.getByRole('button', { name: 'Elegir una zona' })
  await reachable(chooseZone, info)
  await chooseZone.tap()
  await expect(step(page, 3)).toHaveAttribute('aria-current', 'step')
  await expect(step(page, 2).locator('.step-check')).toBeVisible()
  await expect(page.getByText('Toca una zona del dibujo para verla')).toBeVisible()
  await more(page).tap()
  await expect(advanced(page)).toHaveJSProperty('open', true)
  await expect(advanced(page).getByLabel('Suavizar bordes leves')).not.toBeChecked()
  await expect(advanced(page).getByLabel('Ignorar blanco del papel')).not.toBeChecked()
  await expect(advanced(page).getByRole('button', { name: 'Restablecer zoom' })).toBeVisible()
  await expect(cleanup(page)).toHaveValue('0.25')
  await screenshot(page, info, '07-mas-opciones-abierto')

  await cleanup(page).selectOption('0')
  await expect(cleanup(page)).toBeEnabled()
  const originalCount = Number((await completion(page).textContent())!.match(/de (\d+) zonas/)![1])
  expect(originalCount).toBeGreaterThan(cleanedCount)
  console.log(`payasa_chicana.jpg · ${info.project.name} · ${originalCount} zonas sin limpieza → ${cleanedCount} con 0,25 mm²`)
  await cleanup(page).selectOption('0.25')
  await expect(completion(page)).toHaveText(cleanedText)
  await more(page).tap()

  await tapMotif(page, 498, 577, 864, 1152, isPhone(info))
  await expect(id(page)).toHaveText(/^F-\d+$/)
  const cheek = (await id(page).textContent())!
  await expect(page.locator('#fragment-tone')).toHaveText(/^gris (0|2,5) de 10$/)
  await expect(step(page, 4)).toHaveAttribute('aria-current', 'step')
  await expect(step(page, 3).locator('.step-check')).toBeVisible()
  await reachable(page.getByRole('button', { name: 'Nuevo cap' }), info)
  await startCap(page, 'Cap de mejilla')
  await page.getByLabel('¿Qué tinta lleva?').selectOption({ label: 'Mezcla propia (partes)' })
  await page.getByLabel('Negro', { exact: true }).fill('Negro de ejemplo')
  await page.getByLabel('Diluyente', { exact: true }).fill('Solución de ejemplo')
  await page.locator('#ingredient-parts-2').fill('3')
  await expect(page.locator('#cap-output')).toHaveText('Negro de ejemplo · 0,20 ml / Solución de ejemplo · 0,60 ml')
  await page.getByRole('button', { name: 'Guardar cap' }).tap()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(step(page, 4).locator('.step-check')).toBeVisible()
  await expect(step(page, 5)).toHaveAttribute('aria-current', 'step')
  await expect(cap(page)).toHaveValue('cap-1')
  await saved(page)
  await screenshot(page, info, '03-zona-con-cap')

  const finished = page.getByRole('button', { name: 'Hecha', exact: true })
  await reachable(finished, info)
  await page.getByRole('button', { name: 'En curso', exact: true }).tap()
  await expect(status(page)).toHaveText('En curso')
  await finished.tap()
  await expect(status(page)).toHaveText('Hecha')
  await expect(step(page, 5).locator('.step-check')).toBeVisible()
  await expect(completion(page)).toHaveText(`Hechas 1 de ${cleanedCount} zonas`)
  await expect(page.getByRole('progressbar')).not.toHaveJSProperty('value', 0)
  await saved(page)
  await screenshot(page, info, '04-zona-terminada')

  await tapMotif(page, 621, 343, 864, 1152)
  await expect(id(page)).not.toHaveText(cheek)
  await expect(page.locator('#fragment-tone')).toHaveText(/^gris (7,5|10) de 10$/)
  await expect(status(page)).toHaveText('Pendiente')
  await expect(cap(page)).toHaveValue('')
  await expect(completion(page)).toHaveText(`Hechas 1 de ${cleanedCount} zonas`)
  await tapMotif(page, 498, 577, 864, 1152)
  await expect(id(page)).toHaveText(cheek)
  await saved(page)

  await page.reload()
  await expect(id(page)).toHaveText(cheek)
  await expect(status(page)).toHaveText('Hecha')
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#assigned-ink')).toContainText('0,60 ml')
  await expect(completion(page)).toHaveText(`Hechas 1 de ${cleanedCount} zonas`)
  await expect(advanced(page)).toHaveJSProperty('open', false)
  await screenshot(page, info, '05-sesion-restaurada')

  await page.getByRole('button', { name: 'Siguiente zona pendiente' }).tap()
  await expect(id(page)).not.toHaveText(cheek)
  await expect(status(page)).toHaveText('Pendiente')
})

test('copia de seguridad: exporta desde el aviso, rechaza un cap inválido y restaura el progreso', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'persist', { value: async () => false })
    Object.defineProperty(navigator, 'canShare', { value: () => false })
  })
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await tapMotif(page, 172, 190)
  await startCap(page, 'Cap de la copia')
  await saveCatalogCap(page)
  await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
  await saved(page)

  await step(page, 1).tap()
  const notice = page.locator('#backup #storage-note')
  await expect(notice).toBeVisible()
  const downloaded = page.waitForEvent('download')
  await notice.getByRole('button', { name: 'Exportar ahora' }).tap()
  const download = await downloaded
  expect(download.suggestedFilename()).toBe('inklab-proyecto-sombras-de-control.json')
  await expect(page.locator('#backup-feedback')).toContainText('Proyecto exportado.')
  const file = (await download.path())!

  await step(page, 5).tap()
  await page.getByRole('button', { name: 'Pendiente', exact: true }).tap()
  await saved(page)
  await step(page, 1).tap()
  const inventoryCount = page.locator('#inventory-count')
  const countBefore = (await inventoryCount.textContent())!
  const invalid = JSON.parse(await readFile(file, 'utf8'))
  delete invalid.project.caps[0].inkId
  invalid.image.name = 'Proyecto que debe rechazarse.png'
  invalid.inventory.extras.push({ id: 'tinta-de-prueba', brand: 'Prueba', name: 'Roja', role: 'color', origin: 'manual', approxHex: '#D84C41' })
  const fileInput = page.locator('#project-file')
  await fileInput.setInputFiles({ name: 'copia-dañada.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalid)) })
  await expect(page.locator('#backup-feedback')).toContainText('El cap 1 no es válido')
  await page.reload()
  await expect(page.locator('#file-detail')).toContainText('Sombras de control.png')
  await expect(status(page)).toHaveText('Pendiente')
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(inventoryCount).toHaveText(countBefore)

  await step(page, 1).tap()
  page.once('dialog', (dialog) => void dialog.accept())
  await fileInput.setInputFiles(file)
  await expect(status(page)).toHaveText('Hecha')
  await expect(cap(page)).toHaveValue('cap-1')
  await step(page, 1).tap()
  await expect(page.locator('#backup-feedback')).toContainText('Proyecto importado: Sombras de control.png.')
  await saved(page)
  await page.reload()
  await expect(status(page)).toHaveText('Hecha')
  await expect(cap(page)).toHaveValue('cap-1')
})

test('color conserva el punto carbón y restaura la tinta manual', async ({ page }, info) => {
  await open(page)
  await step(page, 2).tap()
  await page.getByRole('button', { name: 'Color', exact: true }).tap()
  await page.getByLabel('Cuántos colores').selectOption('3')
  await more(page).tap()
  await page.getByLabel('Ignorar blanco del papel').check()
  await more(page).tap()
  await page.locator('#image-input').setInputFiles(path.resolve('test-assets/Control_tres_colores.png'))
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 3 capas')
  // Application order: darkest first (L* 15 → 52 → 53), each with its share of the design.
  await expect(page.locator('#palette .layer-title')).toHaveText(['Capa 1 · #24272A', 'Capa 2 · #D84C41', 'Capa 3 · #3D8C82'])
  await expect(page.locator('#palette li').first()).toContainText(/[\d,]+ % · 2 zonas/)
  await tapMotif(page, 130, 170)
  await expect(page.locator('#fragment-tone')).toHaveText('#24272A')
  const circle = await id(page).textContent()
  await tapMotif(page, 392, 424)
  await expect(page.locator('#fragment-tone')).toHaveText('#24272A')
  await expect(id(page)).not.toHaveText(circle!)
  await expect(page.locator('#fragment-area')).toHaveText('2,64 mm²')
  await tapMotif(page, 525, 500)
  await expect(page.locator('#fragment-tone')).toHaveText('#D84C41')
  const red = await id(page).textContent()
  await startCap(page, 'Cap rojo')
  await page.locator('#cap-source').selectOption('color')
  await page.getByLabel('Nombre de la tinta').fill('Rojo de referencia')
  await page.getByLabel('Hex de referencia digital').fill('#D84C41')
  await page.getByRole('button', { name: 'Guardar cap' }).tap()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
  await saved(page)
  await page.reload()
  await expect(id(page)).toHaveText(red!)
  await expect(status(page)).toHaveText('Hecha')
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#fragment-ink')).toHaveText('Tinta · Rojo de referencia · #D84C41')
  await expect(page.getByLabel('Ignorar blanco del papel')).toBeChecked()
  await screenshot(page, info, '06-color')
})

test('el ejemplo en color carga el osito y separa tintas propias de las recomendadas', async ({ page }, info) => {
  await open(page)
  await page.getByRole('button', { name: 'Ejemplo a color' }).tap()
  await expect(page.locator('#file-detail')).toHaveText('osito_color.jpg · 512 × 512 px')
  await expect(page.locator('#palette .layer-title').first()).toHaveText(/^Capa 1 · #[0-9A-F]{6}$/)
  await expect(page.getByLabel('Ignorar blanco del papel')).toBeChecked()

  await tapMotif(page, 317, 409, 512, 512)
  await expect(page.locator('#fragment-tone')).toHaveText(/^#/)
  await expect(page.getByLabel('Tinta de la zona')).toBeVisible()
  const suggestions = page.locator('#ink-suggestions button')
  await expect(suggestions.first()).toBeVisible()
  const wishlist = page.getByRole('heading', { name: 'Por comprar en Killer Ink' })
  if (await wishlist.isVisible()) {
    await expect(page.getByRole('link', { name: /Buscar en Killer Ink/ }).first()).toHaveAttribute('href', /killerinktattoo\.de/)
    await expect(page.locator('#wishlist-box')).toContainText(/Tinta nueva recomendada|Naranja|óxido|Verde|piel|Marrones/)
  }
  const label = ((await suggestions.first().locator('strong').textContent()) ?? '').trim()
  await suggestions.first().tap()
  await expect(page.locator('#fragment-ink')).toContainText(label)
  await expect(page.locator('#session-log li').first()).toContainText(label)

  await step(page, 4).tap()
  const addInk = page.getByRole('button', { name: 'Añadir tinta' })
  await addInk.scrollIntoViewIfNeeded()
  await addInk.tap()
  const inkDialog = page.getByRole('dialog', { name: 'Añadir tinta' })
  await inkDialog.getByLabel('Marca').fill('Prueba')
  await inkDialog.getByLabel('Nombre').fill('Naranja de ensayo')
  await inkDialog.getByLabel('Tamaño').fill('30ml')
  await inkDialog.getByRole('button', { name: 'Guardar tinta' }).tap()
  await expect(inkDialog).toBeHidden()
  await expect(page.getByLabel('Tinta de la zona')).toContainText('Naranja de ensayo')

  await page.locator('#catalog-file').setInputFiles({
    name: 'ficha.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('brand,name,size,sku,role,approxHex\nEternal,Lipstick Red,30ml,ET-LIP,color,#B01234\n'),
  })
  await expect(page.locator('#import-feedback')).toContainText('Importadas 1 tinta')
  await expect(page.getByLabel('Tinta de la zona')).toContainText(/Lipstick Red/)
  await screenshot(page, info, '07-osito-color')
})

test('panel de imagen y capas en grises con la payasa', async ({ page }, info) => {
  await open(page)
  await expect(page.getByRole('heading', { name: 'Imagen del proyecto' })).toBeVisible()
  await page.getByRole('button', { name: 'Cargar ejemplo', exact: true }).tap()
  const count = page.locator('#palette-count')
  const layers = page.getByRole('list', { name: 'Capas en orden de aplicación' })
  await expect(count).toHaveText('Detectadas 5 capas')
  await expect(layers.locator('.layer-title')).toHaveText(['Capa 1 · Gris 10', 'Capa 2 · Gris 7,5', 'Capa 3 · Gris 5', 'Capa 4 · Gris 2,5', 'Capa 5 · Gris 0'])
  await expect(layers.getByRole('listitem').first()).toContainText(/[\d,]+ % · \d+ zonas?\s*Pendiente/)
  const limit = page.getByLabel('Cuántos tonos')
  await limit.selectOption('3')
  await expect(count).toHaveText('Detectadas 3 capas')
  await expect(layers.getByRole('listitem')).toHaveCount(3)
  await saved(page)
  await page.reload()
  await expect(limit).toHaveValue('3')
  await expect(count).toHaveText('Detectadas 3 capas')
  await page.getByRole('button', { name: 'Volver a la cantidad automática' }).tap()
  await expect(count).toHaveText('Detectadas 5 capas')
  await expect(page.locator('body')).toHaveJSProperty('scrollLeft', 0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
  await screenshot(page, info, 'capas-grises-payasa')
})

test('osito en color con búsqueda de tintas por SKU, disponibilidad guardada y compras separadas', async ({ page }, info) => {
  await open(page)
  const panel = page.locator('#inventory-panel')
  const search = panel.getByRole('searchbox', { name: 'Buscar por SKU o nombre' })
  const availability = panel.getByRole('list', { name: 'Disponibilidad de tintas y diluyentes' })
  const red = availability.getByRole('checkbox', { name: /Barcelona Red.*RADEVO30-BARRED/ })
  await panel.locator(':scope > summary').tap()
  await expect(availability.getByRole('checkbox')).toHaveCount(19)
  await search.fill('RADEVO30-BARRED')
  await expect(availability.getByRole('checkbox')).toHaveCount(1)
  await expect(red).toBeChecked()
  await red.uncheck()
  await expect(page.locator('#save-state')).toHaveText('Disponibilidad guardada en este dispositivo')
  await page.getByRole('button', { name: 'Ejemplo a color', exact: true }).tap()
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 10 capas')
  await page.getByLabel('Cuántos colores').selectOption('2')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 2 capas')
  await saved(page)
  await page.reload()
  await expect(page.getByLabel('Cuántos colores')).toHaveValue('2')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 2 capas')

  await page.locator('#palette .palette-chip').first().tap()
  const inkPick = page.getByLabel('Tinta de la zona')
  await expect(inkPick.locator('option[value="item:ink-radevo30-barred"]')).toHaveCount(0)
  await panel.locator(':scope > summary').tap()
  await search.fill('barred')
  await expect(red).not.toBeChecked()
  await panel.getByRole('button', { name: 'Añadir tinta por SKU' }).tap()
  await expect(red).toBeChecked()
  const feedback = panel.locator('#inventory-feedback')
  await expect(feedback).toHaveText('Barcelona Red se marcó como disponible.')
  await panel.getByRole('button', { name: 'Añadir tinta por SKU' }).tap()
  await expect(feedback).toHaveText('Barcelona Red ya está disponible.')
  await expect(inkPick.locator('option[value="item:ink-radevo30-barred"]')).toHaveCount(1)
  await panel.getByText('Por comprar', { exact: true }).tap()
  const wishlist = panel.getByRole('list', { name: 'Tintas recomendadas para comprar' })
  await expect(wishlist.getByRole('link').first()).toHaveAttribute('href', /killerinktattoo\.de/)
  await expect(wishlist.getByRole('checkbox')).toHaveCount(0)
  await expect(availability.getByRole('checkbox')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
  await step(page, 2).tap()
  await page.getByRole('button', { name: 'Volver a la cantidad automática' }).tap()
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 10 capas')
  await screenshot(page, info, 'capas-color-osito-y-tintas')

  await search.fill('white')
  await panel.getByRole('button', { name: 'Añadir tinta por SKU' }).tap()
  await expect(feedback).toContainText('Hay varias coincidencias.')
  await expect(page.getByRole('dialog', { name: 'Añadir tinta' })).toBeHidden()
  await search.fill('NUEVA-30')
  await expect(panel.getByText('No hay coincidencias.', { exact: false })).toBeVisible()
  await panel.getByRole('button', { name: 'Añadir tinta por SKU' }).tap()
  const dialog = page.getByRole('dialog', { name: 'Añadir tinta' })
  await expect(dialog.getByLabel('SKU', { exact: true })).toHaveValue('NUEVA-30')
  await dialog.getByLabel('Marca').fill('Prueba')
  await dialog.getByLabel('Nombre', { exact: true }).fill('Verde de prueba')
  await dialog.getByLabel('SKU', { exact: true }).fill('RADEVO30-BARRED')
  await dialog.getByRole('button', { name: 'Guardar tinta' }).tap()
  await expect(dialog.getByRole('alert')).toContainText('El SKU RADEVO30-BARRED ya pertenece a Barcelona Red.')
  await dialog.getByLabel('SKU', { exact: true }).fill('NUEVA-30')
  await dialog.getByRole('button', { name: 'Guardar tinta' }).tap()
  await expect(feedback).toHaveText('Verde de prueba se añadió a Mis tintas.')
  await expect(availability.getByRole('checkbox', { name: /NUEVA-30/ })).toBeChecked()
  await page.locator('#palette .palette-chip').first().tap()
  await expect(inkPick.locator('option[value="item:ink-nueva-30"]')).toHaveCount(1)
})

test('restaura el inventario si falla el proyecto y protege los datos de inventario que no pudo leer', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('failInventoryRead')) return
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'inventory') throw new Error('Fallo de lectura de inventario de prueba')
      return get.call(this, key)
    }
  })
  await open(page)
  const panel = page.locator('#inventory-panel')
  const showInventory = () => panel.locator(':scope > summary').tap()
  const importInk = (name: string, sku: string) => page.locator('#catalog-file').setInputFiles({
    name: 'ficha.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`brand,name,size,sku,role,approxHex\nPrueba,${name},30ml,${sku},color,#B01234\n`),
  })
  const red = panel.getByRole('checkbox', { name: /Barcelona Red/ })
  const blue = panel.getByRole('checkbox', { name: /Nice Blue/ })
  const extra = panel.getByRole('checkbox', { name: /Tinta guardada/ })
  const feedback = panel.locator('#inventory-feedback')
  await showInventory()
  await red.uncheck()
  await importInk('Tinta guardada', 'GUARDADA-30')
  await expect(extra).toBeChecked()
  await page.locator('#image-input').setInputFiles(grayFile())
  await saved(page)
  await savedMapSize(page, 'version')
  await page.reload()
  await expect(page.locator('#app-error')).toContainText('El formato del proyecto guardado es incompatible.')
  await showInventory()
  await expect(extra).toBeChecked()
  await expect(red).not.toBeChecked()

  await page.evaluate(() => sessionStorage.setItem('failInventoryRead', '1'))
  await page.reload()
  await expect(page.getByRole('button', { name: 'Elegir imagen' })).toBeEnabled()
  await showInventory()
  await expect(feedback).toContainText('No se pudo leer la disponibilidad.')
  await blue.tap()
  await expect(blue).toBeChecked()
  await importInk('Tinta bloqueada', 'BLOQUEADA-30')
  await expect(feedback).toContainText('No se pudieron leer las tintas añadidas.')

  await page.evaluate(() => sessionStorage.removeItem('failInventoryRead'))
  await page.reload()
  await expect(page.getByRole('button', { name: 'Elegir imagen' })).toBeEnabled()
  await showInventory()
  await expect(extra).toBeChecked()
  await expect(red).not.toBeChecked()
  await expect(blue).toBeChecked()
  await expect(panel.getByRole('checkbox', { name: /Tinta bloqueada/ })).toHaveCount(0)
})

// The reported bug: a color image uploaded with the default settings came out as a gray map.
test('subir una imagen a color en Automático da un mapa a color (orden, % y zona por chip)', async ({ page }, info) => {
  await open(page)
  await expect(page.getByRole('button', { name: 'Automático' })).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#image-input').setInputFiles(path.resolve('src/assets/osito_color.jpg'))
  await expect(page.locator('#file-detail')).toHaveText('osito_color.jpg · 512 × 512 px')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 10 capas')
  await expect(page.locator('#mode-detected')).toHaveText(/^Modo: Color \(detectado automáticamente\) · \d+ % del dibujo con color · fondo de papel ignorado$/)
  await expect(page.getByRole('button', { name: 'Automático' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Color', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: 'Grises', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByLabel('Cuántos colores')).toHaveValue('10')
  const options = page.getByLabel('Cuántos colores').locator('option')
  await expect(options).toHaveCount(39)
  await expect(options.first()).toHaveText('2')
  await expect(options.last()).toHaveText('40')
  const chips = page.locator('#palette .palette-chip')
  await expect(chips).toHaveCount(10)
  await expect(chips.first()).toHaveAccessibleName(/^Capa 1 · #[0-9A-F]{6}, [\d,]+ % del diseño/)
  expect(await chips.locator('.layer-ink').allTextContents()).toContain('sin bote cercano')
  // The map really contains saturated colors (red/orange and green), not just grays.
  const hexes = (await chips.allTextContents()).map((text) => text.match(/#[0-9A-F]{6}/)![0])
  const saturated = hexes.filter((hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return Math.max(r, g, b) - Math.min(r, g, b) > 80
  })
  expect(saturated.length).toBeGreaterThanOrEqual(3)
  const box = await chips.first().boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(44)
  await chips.first().tap()
  await expect(id(page)).toHaveText(/^F-\d+$/)
  await expect(page.locator('#fragment-tone')).toHaveText(hexes[0])
  await saved(page)
  await screenshot(page, info, '08-subida-color-automatica')
  await step(page, 1).tap()
  await expect(page.getByRole('button', { name: 'Automático', exact: true })).toBeHidden()
  await expect(page.locator('#replacement-mode-help')).toBeVisible()

  // A manual choice overrides the detected mode until the user applies the suggestion.
  page.on('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Nuevo proyecto' }).tap()
  await page.locator('#image-input').setInputFiles(path.resolve('src/assets/payasa_chicana.jpg'))
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 5 capas')
  await expect(page.locator('#mode-detected')).toContainText('Modo: Grises (detectado automáticamente)')
  await page.getByRole('button', { name: 'Color', exact: true }).tap()
  await expect(page.getByRole('button', { name: 'Automático' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#palette .layer-title').first()).toHaveText(/^Capa 1 · #[0-9A-F]{6}$/)
  await expect(page.locator('#mode-warning')).toContainText('Parece en grises')
  await page.getByRole('button', { name: 'Usar Grises' }).tap()
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 5 capas')
  await expect(page.getByRole('button', { name: 'Grises', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('se adapta a la pantalla: sin desplazamiento horizontal y botones táctiles grandes', async ({ page }, info) => {
  await open(page)
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(await fits()).toBe(true)
  const big = async (names: string[]) => {
    for (const name of names) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox()
      expect(box, name).not.toBeNull()
      expect(box!.height, name).toBeGreaterThanOrEqual(44)
    }
  }
  await big(['Automático', 'Grises', 'Color', 'Elegir imagen', 'Cargar ejemplo', 'Ejemplo a color'])
  await page.getByRole('button', { name: 'Ejemplo a color' }).tap()
  await expect(page.locator('#palette .layer-title').first()).toHaveText(/^Capa 1 · #[0-9A-F]{6}$/)
  expect(await fits()).toBe(true)
  await big(['Automático', 'Grises', 'Color', 'Elegir una zona', 'Nuevo proyecto'])
  const canvas = await page.locator('#motif').boundingBox()
  const viewport = page.viewportSize()!
  expect(canvas!.width).toBeLessThanOrEqual(viewport.width)
  expect(canvas!.height).toBeGreaterThanOrEqual(280)
  expect(viewport).toEqual(info.project.use.viewport)
  expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]))
    .toEqual([viewport.width, viewport.height, info.project.use.deviceScaleFactor])
  await screenshot(page, info, '09-pantalla')
  await tapMotif(page, 317, 409, 512, 512)
  await expect(page.getByLabel('Tinta de la zona')).toBeInViewport({ ratio: 1 })
  expect(await fits()).toBe(true)
})

test('mantiene el modo manual, su aviso y el progreso al cancelar y recargar', async ({ page }) => {
  const osito = path.resolve('src/assets/osito_color.jpg')
  const automatic = page.getByRole('button', { name: 'Automático', exact: true })
  const gray = page.getByRole('button', { name: 'Grises', exact: true })
  const useColor = page.getByRole('button', { name: 'Usar Color', exact: true })
  const warning = page.locator('#mode-warning')
  await open(page)
  await page.getByRole('region', { name: 'Cargar dibujo' }).getByRole('button', { name: 'Grises', exact: true }).tap()
  await expect(gray).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#image-input').setInputFiles(osito)
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 4 capas')
  await expect(warning).toContainText('Parece a color')
  await page.locator('#palette .palette-chip').first().tap()
  await step(page, 5).tap()
  await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
  const progress = await completion(page).textContent()
  expect(progress).toMatch(/^Hechas 1 de /)
  await saved(page)
  await step(page, 2).tap()

  const rejected = page.waitForEvent('dialog').then(async (dialog) => {
    expect(dialog.message()).toContain('Se perderán sus asignaciones y estados')
    await dialog.dismiss()
  })
  await automatic.tap()
  await rejected
  await expect(automatic).toBeEnabled()
  await expect(automatic).toHaveAttribute('aria-pressed', 'false')
  await expect(gray).toHaveAttribute('aria-pressed', 'true')
  await expect(warning).toContainText('Parece a color')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 4 capas')
  await expect(completion(page)).toHaveText(progress!)
  await page.reload()
  await expect(status(page)).toHaveText('Hecha')
  await step(page, 2).tap()
  await expect(gray).toHaveAttribute('aria-pressed', 'true')
  await expect(warning).toContainText('Parece a color')

  page.once('dialog', (dialog) => void dialog.accept())
  await useColor.tap()
  await expect(page.getByRole('button', { name: 'Color', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(warning).toBeHidden()
  await expect(page.locator('#palette .layer-title').first()).toHaveText(/^Capa 1 · #[0-9A-F]{6}$/)
  await saved(page)
  await gray.tap()
  await expect(gray).toHaveAttribute('aria-pressed', 'true')
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Nuevo proyecto' }).tap()
  await expect(automatic).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#image-input').setInputFiles(osito)
  await expect(automatic).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#palette .layer-title').first()).toHaveText(/^Capa 1 · #[0-9A-F]{6}$/)
  await saved(page)
  await page.reload()
  await expect(automatic).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#mode-detected')).toContainText('Modo: Color (detectado automáticamente)')
})

test('reduce un JPEG de 12 MP, lo restaura y acepta WebP', async ({ page }) => {
  await open(page)
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 4000
    canvas.height = 3000
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#000'
    context.fillRect(0, 0, 2000, canvas.height)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const input = page.locator('#image-input')
  await input.setInputFiles({ name: 'Foto de 12 MP.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes, 'base64') })
  const detail = page.locator('#file-detail')
  await expect(detail).toHaveText('Foto de 12 MP.jpg · 2309 × 1732 px')
  await expect(page.getByRole('button', { name: /^Capa \d+ · Gris 0,/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Capa 1 · Gris 10,/ })).toBeVisible()
  await openDropper(page)
  await sampleLayer(page, { x: 550, y: 866 }, { width: 2309, height: 1732 })
  await expect(page.locator('#layer-sample-title')).toHaveText('Capa 1 · Gris 10')
  await page.getByRole('button', { name: 'Salir', exact: true }).tap()
  await saved(page)
  await page.reload()
  await expect(detail).toHaveText('Foto de 12 MP.jpg · 2309 × 1732 px')
  expect(await savedMapSize(page)).toEqual([2309, 1732])
  page.once('dialog', (dialog) => void dialog.accept())
  // A 16 × 16 WebP with two gray patches, for browsers that only decode WebP.
  const webp = Buffer.from('UklGRigAAABXRUJQVlA4IBwAAABQAQCdASoQABAAAUAmJaQABHQAAP2z//2Q0AAA', 'base64')
  await input.setInputFiles({ name: 'Motivo.webp', mimeType: 'image/webp', buffer: webp })
  await expect(detail).toHaveText('Motivo.webp · 16 × 16 px')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 2 capas')
  await saved(page)
})

test('JPEG orienta mediante EXIF y conserva la orientación al recargar', async ({ page }) => {
  await open(page)
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 100
    canvas.height = 60
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, 100, 60)
    context.fillStyle = '#000'
    context.fillRect(0, 0, 50, 60)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const jpeg = Buffer.from(bytes, 'base64')
  // APP1 with a little-endian TIFF IFD containing only orientation 6 (90° clockwise).
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
  await page.locator('#image-input').setInputFiles({
    name: 'Orientación 6.jpg', mimeType: 'image/jpeg',
    buffer: Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]),
  })
  const detail = page.locator('#file-detail')
  await expect(detail).toHaveText('Orientación 6.jpg · 60 × 100 px')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 2 capas')
  await saved(page)
  await page.reload()
  await expect(detail).toHaveText('Orientación 6.jpg · 60 × 100 px')
})

test('el ancho vuelve a limpiar el mapa y pide confirmación si se perdería trabajo', async ({ page }) => {
  const discarded = await trackDiscardedCanvases(page)
  await open(page)
  await page.locator('#image-input').setInputFiles(speckFile())
  await expect(completion(page)).toHaveText('Hechas 0 de 2 zonas')
  await tapMotif(page, 32.5, 32.5, 64, 64)
  await expect(id(page)).toHaveText('F-0002')
  await step(page, 5).tap()
  await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
  await step(page, 1).tap()
  const width = page.getByLabel('Ancho del tatuaje (cm)')

  const rejected = page.waitForEvent('dialog').then(async (dialog) => {
    await dialog.dismiss()
    expect(dialog.message()).toContain('Se perderán sus asignaciones y estados')
  })
  await width.fill('2')
  await width.press('Tab')
  await rejected
  await expect(width).toHaveValue('7')
  await expect(completion(page)).toHaveText('Hechas 1 de 2 zonas')
  await expect(id(page)).toHaveText('F-0002')
  expect(await discarded()).toBe(1)

  const accepted = page.waitForEvent('dialog').then((dialog) => dialog.accept())
  await width.fill('2')
  await width.press('Tab')
  await accepted
  await expect(width).toHaveValue('2')
  await expect(completion(page)).toHaveText('Hechas 0 de 1 zona')
  await expect(id(page)).toBeHidden()
  await saved(page)
  expect(await discarded()).toBe(2)
  await page.reload()
  await expect(completion(page)).toHaveText('Hechas 0 de 1 zona')
})

for (const name of ['Cargar ejemplo', 'Elegir imagen']) {
  test(`${name} conserva el cap y el progreso al cancelar y reemplaza al confirmar`, async ({ page }) => {
    const discarded = await trackDiscardedCanvases(page)
    await open(page)
    await page.locator('#image-input').setInputFiles(grayFile())
    await tapMotif(page, 172, 190)
    await startCap(page, 'Cap de sombra')
    await saveCatalogCap(page)
    await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
    await saved(page)

    async function replace(accept: boolean) {
      await step(page, 1).tap()
      const button = page.getByRole('button', { name })
      const confirmation = page.waitForEvent('dialog').then(async (dialog) => {
        if (accept) await dialog.accept()
        else await dialog.dismiss()
        expect(dialog.message()).toBe('¿Crear un proyecto nuevo? Se eliminará el proyecto local actual.')
      })
      if (name === 'Elegir imagen') {
        const [picker] = await Promise.all([page.waitForEvent('filechooser'), button.tap()])
        await picker.setFiles(speckFile())
      } else {
        await button.tap()
      }
      await confirmation
    }

    await replace(false)
    await expect(page.locator('#file-detail')).toHaveText('Sombras de control.png · 640 × 640 px')
    await expect(completion(page)).toHaveText('Hechas 1 de 6 zonas')
    expect(await discarded()).toBe(0)
    await page.reload()
    await expect(status(page)).toHaveText('Hecha')
    await expect(cap(page)).toHaveValue('cap-1')

    await replace(true)
    await expect(page.locator('#file-detail')).toContainText(
      name === 'Elegir imagen' ? 'Mota de control.png' : 'payasa_chicana.jpg',
    )
    await expect(completion(page)).toHaveText(/^Hechas 0 de /)
    await saved(page)
    expect(await discarded()).toBe(2)
    await page.reload()
    await page.getByRole('button', { name: 'Siguiente zona pendiente' }).tap()
    await expect(cap(page).locator('option')).toHaveText(['Sin asignar', 'Reserva de piel · 0 ml'])
  })
}

test('recupera un mapa antiguo con la limpieza desactivada y mantiene su progreso al cambiar el ancho', async ({ page }) => {
  await open(page)
  await page.locator('#image-input').setInputFiles(speckFile())
  await expect(completion(page)).toHaveText('Hechas 0 de 2 zonas')
  await tapMotif(page, 32.5, 32.5, 64, 64)
  await expect(id(page)).toHaveText('F-0002')
  await step(page, 5).tap()
  await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
  await saved(page)
  await savedMapSize(page, 'legacy')
  await page.reload()
  await expect(status(page)).toHaveText('Hecha')
  await more(page).tap()
  await expect(cleanup(page)).toHaveValue('0')
  await step(page, 2).tap()
  await expect(page.getByRole('button', { name: 'Grises', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await step(page, 1).tap()
  const width = page.getByLabel('Ancho del tatuaje (cm)')
  await width.fill('2')
  await width.press('Tab')
  await expect(width).toHaveValue('2')
  await expect(completion(page)).toHaveText('Hechas 1 de 2 zonas')
  await expect(id(page)).toHaveText('F-0002')
  await saved(page)
  await page.reload()
  await expect(status(page)).toHaveText('Hecha')
  await expect(completion(page)).toHaveText('Hechas 1 de 2 zonas')
})

test('informa si las dimensiones del mapa guardado no coinciden y conserva el registro', async ({ page }) => {
  const discarded = await trackDiscardedCanvases(page)
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await expect(completion(page)).toHaveText('Hechas 0 de 6 zonas')
  await saved(page)
  const size = await savedMapSize(page, 'dimensions')
  await page.reload()
  await expect(page.locator('#app-error')).toHaveText(
    'No se pudo restaurar el proyecto local. La imagen original mide 640 × 640 px y el mapa guardado mide 1280 × 320 px. Las dimensiones deben coincidir.',
  )
  await expect(page.locator('#motif')).toBeHidden()
  expect(await discarded()).toBe(1)
  expect(await savedMapSize(page)).toEqual(size)
})

test('persiste el zoom y el progreso con roundRect ausente y tras un error de dibujo', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'roundRect', { value: undefined })
  })
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await tapMotif(page, 172, 190)
  await expect(id(page)).toHaveText('F-0001')
  await expect(page.locator('#app-error')).toBeHidden()
  await step(page, 5).tap()
  await page.evaluate(() => {
    const context = document.querySelector<HTMLCanvasElement>('#motif')!.getContext('2d')!
    const fillText = context.fillText
    context.fillText = () => {
      context.fillText = fillText
      throw new Error('Fallo de dibujo de prueba')
    }
  })
  await page.getByRole('button', { name: 'Hecha', exact: true }).tap()
  await expect(page.locator('#app-error')).toContainText('Fallo de dibujo de prueba')
  await saved(page)

  const zoom = page.getByRole('button', { name: 'Restablecer zoom' })
  await more(page).tap()
  await page.getByRole('button', { name: 'Aumentar zoom' }).tap()
  await expect(zoom).toHaveText('150 %')
  await saved(page)
  await page.reload()
  await expect(status(page)).toHaveText('Hecha')
  await more(page).tap()
  await expect(zoom).toHaveText('150 %')
  await zoom.tap()
  await expect(zoom).toHaveText('100 %')
  await saved(page)
})

async function readLayers(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('neptali-inklab')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      return await new Promise<Pick<import('../../src/core/model').FragmentMap, 'width' | 'height' | 'palette'> & {
        points: Array<{ x: number; y: number; index: number }>
      }>((resolve, reject) => {
        const request = db.transaction('projectAssets').objectStore('projectAssets').get('active')
        request.onsuccess = () => {
          const map = request.result?.map as import('../../src/core/model').FragmentMap | undefined
          if (!map) return reject(new Error('No se encontró el mapa guardado.'))
          const { width, height, fragments, palette, labels } = map
          const step = Math.max(2, Math.floor(Math.max(width, height) / 55))
          const points = []
          const offsets = [-step, 0, step]
          for (let y = step; y + step < height; y += step) {
            for (let x = step; x + step < width; x += step) {
              const label = labels[y * width + x]
              if (!label || !offsets.every((dy) => offsets.every((dx) => labels[(y + dy) * width + x + dx] === label))) continue
              points.push({ x, y, index: fragments[label - 1].paletteIndex })
            }
          }
          const fromCenter = ({ x, y }: ImagePoint) => Math.hypot(x / width - .5, y / height - .5)
          points.sort((a, b) => fromCenter(a) - fromCenter(b))
          resolve({ width, height, points, palette })
        }
        request.onerror = () => reject(request.error)
      })
    } finally {
      db.close()
    }
  })
}

type ImagePoint = { x: number; y: number }
type ImageSize = { width: number; height: number }
/** Encuadre centrado del cuentagotas: giro horario en grados y zoom sobre el encaje a 100 %. */
type Framing = { angle?: number; zoom?: number }

// Expected screen position of an image pixel's centre, computed independently of the app:
// at 100 % the rotated image fits inside the canvas minus a 12 px margin and is centred.
function layerPoint(page: Page, point: ImagePoint, size: ImageSize, { angle = 0, zoom = 1 }: Framing = {}) {
  return page.locator('#layer-motif').evaluate(async (canvas, { point, width, height, angle, zoom }) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const bounds = canvas.getBoundingClientRect()
    const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180)
    const boxWidth = width * Math.abs(cos) + height * Math.abs(sin)
    const boxHeight = width * Math.abs(sin) + height * Math.abs(cos)
    const scale = Math.min((bounds.width - 24) / boxWidth, (bounds.height - 24) / boxHeight) * zoom
    const dx = (point.x + .5 - width / 2) * scale, dy = (point.y + .5 - height / 2) * scale
    return {
      x: bounds.left + bounds.width / 2 + dx * cos - dy * sin,
      y: bounds.top + bounds.height / 2 + dx * sin + dy * cos,
    }
  }, { point, width: size.width, height: size.height, angle, zoom })
}

async function sampleLayer(page: Page, point: ImagePoint, size: ImageSize, framing?: Framing) {
  const { x, y } = await layerPoint(page, point, size, framing)
  await page.touchscreen.tap(x, y)
}

function screenPixel(page: Page, screen: ImagePoint) {
  return page.locator('#layer-motif').evaluate(async (element, { x, y }) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const canvas = element as HTMLCanvasElement
    const bounds = canvas.getBoundingClientRect()
    const sampleX = Math.floor((x - bounds.left) * canvas.width / bounds.width)
    const sampleY = Math.floor((y - bounds.top) * canvas.height / bounds.height)
    return Array.from(canvas.getContext('2d')!.getImageData(sampleX, sampleY, 1, 1).data).slice(0, 3)
  }, screen)
}

async function layerPixel(page: Page, point: ImagePoint, size: ImageSize, framing?: Framing) {
  return screenPixel(page, await layerPoint(page, point, size, framing))
}

async function layerScreenshot(page: Page, info: TestInfo, frame: string) {
  const directory = process.env.INKLAB_SCREENSHOTS
  if (!directory) return
  await mkdir(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, `${frame}-${info.project.name}.png`) })
}

const openDropper = (page: Page) => page.getByRole('button', { name: 'Pantalla completa · Cuentagotas' }).tap()

for (const example of [
  { title: 'payasa en grises', button: '#example-button', view: 'Grises', otherView: 'Color', file: 'payasa-grises' },
  { title: 'osito en color', button: '#example-color-button', view: 'Color', otherView: 'Grises', file: 'osito-color' },
]) {
  test(`cuentagotas con ${example.title}: tintas por SKU, vistas, check, registro y recarga`, async ({ page }, info) => {
    await open(page)
    await page.locator('#inventory-panel summary').first().tap()
    await page.getByLabel('Buscar por SKU o nombre').fill('RADEVO30-BARRED')
    const red = page.getByRole('checkbox', { name: /Barcelona Red/ })
    await red.uncheck()
    await page.getByRole('button', { name: 'Añadir tinta por SKU' }).tap()
    await expect(red).toBeChecked()
    await page.locator(example.button).tap()

    const palette = page.locator('#palette')
    await expect(palette.locator('button').first()).toBeVisible()
    await saved(page)
    const map = await readLayers(page)
    const first = map.points.find(({ index }) => {
      const entry = map.palette[index]
      return entry.kind === 'color' ? Math.hypot(entry.lab.a, entry.lab.b) > 24 : entry.value > 0 && entry.value < 10
    }) ?? map.points[0]
    const other = map.points.find(({ index }) => index !== first.index)!
    const entry = map.palette[first.index]
    const name = entry.kind === 'color' ? entry.hex : 'Gris ' + String(entry.value).replace('.', ',')
    const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })
    const progress = dialog.locator('#layer-progress')
    const total = await palette.locator('button').count() - await palette.locator('.layer-status').filter({ hasText: 'Reserva' }).count()
    const shown = dialog.getByRole('group', { name: 'Vista del mapa' })
    const layer = dialog.locator('#layer-sample-title')
    const done = dialog.getByRole('button', { name: 'Hecho', exact: true })
    const next = dialog.getByRole('button', { name: 'Siguiente capa' })
    const used = dialog.getByLabel('Tinta o mezcla usada')
    const usedSummary = dialog.locator('#layer-used-summary')
    const mainDraws = await page.evaluateHandle(() => {
      const state = { count: 0 }
      const context = document.querySelector<HTMLCanvasElement>('#motif')!.getContext('2d')!
      const clearRect = context.clearRect
      context.clearRect = (...args) => { state.count++; clearRect.apply(context, args) }
      return state
    })
    await openDropper(page)
    await expect(dialog).toBeVisible()
    await expect(shown.getByRole('button', { name: example.view })).toHaveAttribute('aria-pressed', 'true')
    await expect(progress).toHaveText(`0 de ${total} capas hechas`)

    const outsideBefore = await layerPixel(page, other, map)
    const before = await layerPixel(page, first, map)
    await sampleLayer(page, first, map)
    await expect(layer).toContainText(name)
    await expect(used).toHaveValue('')
    await expect(usedSummary).toHaveText('Sin tinta registrada')
    await expect(used.locator('option', { hasText: 'Reserva de piel' })).toHaveCount(1)
    await expect(used.locator('option', { hasText: /^Lavado / })).toHaveCount(5)
    if (example.view === 'Grises') {
      const matches = dialog.locator('#layer-ink-matches')
      const recommended = matches.locator('li').first()
      await expect(recommended).toContainText(/Lavado .*Recomendada/)
      await expect(matches.locator('li').filter({ hasText: 'Bitchin White' })).toContainText('Alternativa')
      // Los grises también muestran su ΔE00 (auditoría 2026-12-05, sugerencia 8), nunca un color.
      await expect(matches).toContainText(/ΔE00 \d/)
      await expect(matches).not.toContainText(/Mezcla por gotas|Barcelona Red/)
    }
    const outsideAfter = await layerPixel(page, other, map)
    expect(outsideAfter).not.toEqual(outsideBefore)
    await layerScreenshot(page, info, `${example.file}-cuentagotas-seleccion`)

    if (example.view === 'Color') await used.selectOption({ label: 'Barcelona Red' })
    else await used.selectOption(await used.locator('option', { hasText: /Lavado medio/ }).getAttribute('value') as string)
    const inkUsed = await used.locator('option:checked').textContent()
    await sampleLayer(page, first, map)
    await expect(usedSummary).toHaveText(inkUsed!)
    await done.tap()
    await expect(progress).toHaveText(`1 de ${total} capas hechas`)
    await expect(dialog.locator('#layer-next')).toContainText('Capa ')
    await expect(next).toBeFocused()
    expect(await mainDraws.evaluate(({ count }) => count)).toBe(0)
    const after = await layerPixel(page, first, map)
    for (const [i, channel] of before.entries()) {
      expect(Math.abs(after[i] - (channel * .65 + (i ? 80 : 255) * .35))).toBeLessThanOrEqual(3)
    }
    await dialog.locator('.layer-inspector-scroll').evaluate((section) => { section.scrollTop = 0 })
    await layerScreenshot(page, info, `${example.file}-capa-hecha-rojo`)
    await shown.getByRole('button', { name: example.otherView }).tap()
    await expect(layer).toContainText(name)
    await expect(progress).toHaveText(`1 de ${total} capas hechas`)
    const otherViewPixel = await layerPixel(page, first, map)
    if (example.otherView === 'Grises') {
      expect(otherViewPixel[0] - otherViewPixel[1]).toBeGreaterThan(55)
      expect(Math.abs(otherViewPixel[1] - otherViewPixel[2])).toBeLessThanOrEqual(2)
    } else {
      expect(otherViewPixel).toEqual(after)
    }

    expect(await page.evaluate(() => ({
      root: document.documentElement.scrollWidth <= innerWidth,
      overlay: document.querySelector('#layer-screen')!.scrollWidth <= innerWidth,
      targets: [...document.querySelectorAll('#layer-screen button:not([hidden])')]
        .filter((button) => button.getClientRects().length > 0)
        .every((button) => button.getBoundingClientRect().height >= 44 && button.getBoundingClientRect().width >= 44),
    }))).toEqual({ root: true, overlay: true, targets: true })
    await dialog.locator('#layer-session-log-box > summary').tap()
    const logEntry = dialog.locator('#layer-session-log > li').first()
    await expect(logEntry).toContainText(name)
    await expect(logEntry).toContainText(inkUsed!)
    await expect(logEntry.getByText(/\d+ zonas?/)).toBeVisible()
    // es-ES writes the hour without a leading zero before 10:00 («8:04»).
    await expect(logEntry.locator('time')).toHaveText(/\d{1,2}:\d{2}/)

    const suggestion = (await dialog.locator('#layer-next').textContent())!
    await next.tap()
    await expect(layer).toHaveText(suggestion)
    await dialog.locator('#layer-list-box > summary').tap()
    await expect(dialog.getByRole('button', { name: suggestion, exact: true })).toHaveAttribute('aria-pressed', 'true')

    await dialog.getByRole('button', { name: 'Salir', exact: true }).tap()
    await expect(dialog).toBeHidden()
    expect(await mainDraws.evaluate(({ count }) => count)).toBeGreaterThan(0)
    await saved(page)
    await page.reload()
    await saved(page)
    await expect(palette.locator('.layer-status[data-status=hecho]')).toHaveCount(1)
    await openDropper(page)
    await expect(progress).toHaveText(`1 de ${total} capas hechas`)
    expect(await layerPixel(page, first, map)).toEqual(after)
    await dialog.locator('#layer-session-log-box > summary').tap()
    await expect(logEntry).toContainText(inkUsed!)
    await sampleLayer(page, first, map)
    await dialog.getByRole('button', { name: 'Deshacer', exact: true }).tap()
    await expect(progress).toHaveText(`0 de ${total} capas hechas`)
    await expect(usedSummary).toHaveText(inkUsed!)
    await expect(logEntry).toContainText('Marca deshecha')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(palette.locator('.layer-status[data-status=hecho]')).toHaveCount(0)
  })
}

test('pantalla completa nativa: salir sin keydown cierra aunque el evento de entrada llegue tarde o mezclado', async ({ page, browserName, isMobile }) => {
  // Mobile WebKit (like Safari on iPhone) drops the Fullscreen API, fakes included: there the screen
  // is only the fixed dialog, covered by «el diálogo fijo distingue arrastre y zoom…».
  test.skip(browserName === 'webkit' && isMobile, 'sin API de pantalla completa en WebKit móvil')
  // WebKit: Escape leaves native fullscreen without a keydown, and the entering `fullscreenchange`
  // can be dispatched only after that, so every event reads «not fullscreen». Deterministic fake:
  // the promise resolves at once and the events wait in a queue until the test flushes them.
  await page.addInitScript(() => {
    let current: Element | null = null
    let queued = 0
    const flush = () => { for (; queued > 0; queued--) document.dispatchEvent(new Event('fullscreenchange')) }
    Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => true, configurable: true })
    Object.defineProperty(Document.prototype, 'fullscreenElement', { get: () => current, configurable: true })
    Object.defineProperty(Element.prototype, 'requestFullscreen', {
      configurable: true,
      value(this: Element) { current = this; queued++; return Promise.resolve() },
    })
    Object.defineProperty(Document.prototype, 'exitFullscreen', {
      configurable: true,
      value() { current = null; queued++; return Promise.resolve() },
    })
    Object.assign(window, {
      fakeFullscreen: {
        flush,
        /** The browser's own Escape: out of fullscreen, no keydown, then the queued events. */
        escape() { if (current) { current = null; queued++ } flush() },
        active: () => current !== null,
      },
    })
  })
  type Fake = { fakeFullscreen: { flush(): void, escape(): void, active(): boolean } }
  const fake = (action: 'flush' | 'escape') => page.evaluate((name) => (window as unknown as Fake).fakeFullscreen[name](), action)
  const active = () => page.evaluate(() => (window as unknown as Fake).fakeFullscreen.active())
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await page.locator('#gray-limit').selectOption('2')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 2 capas')
  await saved(page)
  const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })

  // First opening: the entering event has not arrived yet when the browser's Escape leaves fullscreen.
  await openDropper(page)
  await expect(dialog).toBeVisible()
  expect(await active()).toBe(true)
  await fake('escape')
  await expect(dialog).toBeHidden()

  // «Salir» and reopen before the previous exit's event arrives: that late event must not close the new one.
  await openDropper(page)
  await fake('flush')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Salir', exact: true }).tap()
  await expect(dialog).toBeHidden()
  expect(await active()).toBe(false)
  await openDropper(page)
  await expect(dialog).toBeVisible()
  await fake('flush')
  await expect(dialog).toBeVisible()
  expect(await active()).toBe(true)
  // …and the browser's Escape in this opening still closes it.
  await fake('escape')
  await expect(dialog).toBeHidden()
})

test('el diálogo fijo distingue arrastre y zoom, permite elegir por teclado y excluye la reserva del total', async ({ page, context, browserName }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined })
    Object.defineProperty(Element.prototype, 'webkitRequestFullscreen', { value: undefined })
  })
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await page.locator('#gray-limit').selectOption('2')
  await expect(page.locator('#palette-count')).toHaveText('Detectadas 2 capas')
  await saved(page)
  const map = await readLayers(page)
  await openDropper(page)
  const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })
  expect(await dialog.locator('.layer-toolbar').evaluate((toolbar) =>
    toolbar.dispatchEvent(new Event('gesturestart', { bubbles: true, cancelable: true })))).toBe(false)
  const canvas = dialog.locator('canvas')
  const box = (await canvas.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 25, y + 10, { steps: 3 })
  await page.mouse.up()
  await expect(dialog.locator('#layer-prompt')).toBeVisible()

  await canvas.evaluate((element) => {
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'scale', { value: 1.5 })
      element.dispatchEvent(event)
    }
  })
  await expect(dialog.locator('#layer-zoom-reset')).toHaveText('150 %')
  await expect(dialog.locator('#layer-prompt')).toBeVisible()
  const resetZoom = dialog.getByRole('button', { name: 'Restablecer zoom' })
  await resetZoom.tap()
  await canvas.evaluate(async (element) => {
    element.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -120, cancelable: true }))
    document.getElementById('layer-zoom-reset')!.click()
    await new Promise((resolve) => setTimeout(resolve, 350))
  })
  await expect(resetZoom).toHaveText('100 %')

  if (browserName === 'chromium') {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: x - 20, y, id: 0 }, { x: x + 20, y, id: 1 }],
    })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: x - 40, y: y + 6, id: 0 }, { x: x + 40, y: y + 6, id: 1 }],
    })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
    await expect(dialog.locator('#layer-zoom-reset')).toHaveText('200 %')
    await expect(dialog.locator('#layer-prompt')).toBeVisible()
    await resetZoom.tap()
  }

  const left = { x: 130, y: 405 }, right = { x: 250, y: 405 }, paperPoint = { x: 130, y: 170 }
  const rightBefore = await layerPixel(page, right, map)
  const paperBefore = await layerPixel(page, paperPoint, map)
  await sampleLayer(page, left, map)
  await expect(dialog.locator('#layer-sample-detail')).toContainText('2 zonas')
  expect((await layerPixel(page, right, map))[0]).toBeGreaterThan(rightBefore[0] + 45)
  expect(await layerPixel(page, paperPoint, map)).not.toEqual(paperBefore)
  const done = dialog.getByRole('button', { name: 'Hecho', exact: true })
  await done.tap()
  const [red, green] = await layerPixel(page, right, map)
  expect(red - green).toBeGreaterThan(55)
  await expect(dialog.locator('#layer-progress')).toHaveText('1 de 1 capa hecha')
  await expect(dialog.getByText('¡Diseño completo!')).toBeVisible()
  await dialog.locator('#layer-list-box > summary').tap()
  const paper = dialog.getByRole('button', { name: 'Capa 2 · Gris 0', exact: true })
  await paper.press('Enter')
  await expect(paper).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('#layer-ink-matches li').first()).toContainText('Reserva de piel')
  await expect(done).toBeHidden()
  const black = dialog.getByRole('button', { name: 'Capa 1 · Gris 10', exact: true })
  await black.press('Space')
  await expect(black).toHaveAttribute('aria-pressed', 'true')
  await expect(paper).toHaveAttribute('aria-pressed', 'false')
  await expect(dialog.locator('#layer-session-log > li').first()).toContainText('Sin tinta registrada')
  await dialog.getByRole('button', { name: 'Deshacer', exact: true }).tap()
  await expect(dialog.locator('#layer-progress')).toHaveText('0 de 1 capa hecha')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => document.dispatchEvent(new Event('gesturestart', { cancelable: true })))).toBe(true)
})

// Four flat colour blocks on white paper, placed asymmetrically on a landscape image, so a tap
// mapped without the rotation (or with the wrong one) lands on another block or on the paper.
const blocks = {
  navy: { x: 60, y: 60, w: 200, h: 110, rgb: [30, 50, 120] },
  red: { x: 300, y: 60, w: 240, h: 110, rgb: [210, 40, 40] },
  green: { x: 60, y: 200, w: 140, h: 110, rgb: [40, 150, 70] },
  orange: { x: 230, y: 200, w: 310, h: 110, rgb: [240, 150, 40] },
} as const
type Block = keyof typeof blocks
const rotationSize = { width: 600, height: 360 }
const centre = (name: Block) => ({ x: blocks[name].x + blocks[name].w / 2, y: blocks[name].y + blocks[name].h / 2 })

function rotationFile() {
  const image = new PNG(rotationSize)
  image.data.fill(255)
  for (const { x, y, w, h, rgb } of Object.values(blocks)) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) image.data.set([...rgb, 255], (row * image.width + col) * 4)
    }
  }
  return { name: 'Giro de control.png', mimeType: 'image/png', buffer: PNG.sync.write(image) }
}

/** Opens the dropper on the rotation image and returns the layer hex of each block. */
async function openRotation(page: Page) {
  await open(page)
  await page.locator('#image-input').setInputFiles(rotationFile())
  await expect(page.locator('#palette .layer-title').first()).toHaveText(/^Capa 1 · #[0-9A-F]{6}$/)
  await saved(page)
  const { palette } = await readLayers(page)
  const hexOf = (rgb: readonly number[]) => {
    const distance = (hex: string) => Math.hypot(...[1, 3, 5].map((i, c) => parseInt(hex.slice(i, i + 2), 16) - rgb[c]))
    return palette.map(({ hex }) => hex).sort((a, b) => distance(a) - distance(b))[0]
  }
  const hex = Object.fromEntries(Object.entries(blocks).map(([name, { rgb }]) => [name, hexOf(rgb)])) as Record<Block, string>
  expect(new Set(Object.values(hex)).size).toBe(4)
  await openDropper(page)
  const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })
  await expect(dialog).toBeVisible()
  return { dialog, hex }
}

function expectRedMark(after: number[], before: number[]) {
  for (const [i, channel] of before.entries()) {
    expect(Math.abs(after[i] - (channel * .65 + (i ? 80 : 255) * .35))).toBeLessThanOrEqual(3)
  }
}

test('cuentagotas con giro: botones de 90° y 15°, teclas [ ], toque y marca roja girados y encuadre conservado', async ({ page, isMobile }, info) => {
  const { dialog, hex } = await openRotation(page)
  const angle = dialog.locator('#layer-rotate-reset')
  const zoom = dialog.locator('#layer-zoom-reset')
  const title = dialog.locator('#layer-sample-title')
  // Hidden live region: the new angle is announced after a button, a key or a gesture.
  const announced = dialog.locator('#layer-rotate-status')
  await expect(angle).toHaveText('0°')
  await expect(angle).toHaveAccessibleName('Restablecer giro (0°)')
  await expect(announced).toHaveAttribute('role', 'status')
  await expect(announced).toHaveText('')
  await expect(dialog.getByRole('button', { name: 'Girar 15° a la izquierda' })).toHaveAttribute('aria-keyshortcuts', '[')
  await expect(dialog.getByRole('button', { name: 'Girar 15° a la derecha' })).toHaveAttribute('aria-keyshortcuts', ']')

  await dialog.getByRole('button', { name: 'Girar 90° a la derecha' }).tap()
  await expect(angle).toHaveText('90°')
  await expect(angle).toHaveAccessibleName('Restablecer giro (90°)')
  await expect(announced).toHaveText('Giro del mapa: 90°')
  const turned = { angle: 90 }
  const before = await layerPixel(page, centre('red'), rotationSize, turned)
  await sampleLayer(page, centre('red'), rotationSize, turned)
  await expect(title).toContainText(hex.red)
  await dialog.getByRole('button', { name: 'Hecho', exact: true }).tap()
  await expect(dialog.locator('#layer-progress')).toHaveText(/^1 de \d capas hechas$/)
  // The red mark is drawn with the same transform as the image: it sits where the block was tapped.
  expectRedMark(await layerPixel(page, centre('red'), rotationSize, turned), before)
  await sampleLayer(page, centre('green'), rotationSize, turned)
  await expect(title).toContainText(hex.green)
  await layerScreenshot(page, info, 'giro-90-marca-roja')

  await page.keyboard.press(']')
  await expect(angle).toHaveText('105°')
  await expect(announced).toHaveText('Giro del mapa: 105°')
  await page.keyboard.press('[')
  await page.keyboard.press('[')
  await expect(angle).toHaveText('75°')
  await expect(announced).toHaveText('Giro del mapa: 75°')
  await dialog.getByRole('button', { name: 'Girar 15° a la izquierda' }).tap()
  await expect(angle).toHaveText('60°')
  await dialog.getByRole('button', { name: 'Girar 90° a la izquierda' }).tap()
  await expect(angle).toHaveText('330°')
  await expect(announced).toHaveText('Giro del mapa: 330°')
  await sampleLayer(page, centre('navy'), rotationSize, { angle: 330 })
  await expect(title).toContainText(hex.navy)
  await dialog.getByRole('button', { name: 'Restablecer giro' }).tap()
  await expect(angle).toHaveText('0°')
  await expect(announced).toHaveText('Giro del mapa: 0°')
  await sampleLayer(page, centre('orange'), rotationSize)
  await expect(title).toContainText(hex.orange)

  // Zoom and rotation together; switching Color/Grises keeps both. Zooming leaves the angle
  // button untouched (the camera callback runs on every frame of a gesture).
  const angleWrites = await angle.evaluate(async (button) => {
    const observer = new MutationObserver(() => {})
    observer.observe(button, { attributes: true, childList: true, characterData: true, subtree: true })
    document.getElementById('layer-zoom-in')!.click()
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const records = observer.takeRecords().length
    observer.disconnect()
    return records
  })
  expect(angleWrites).toBe(0)
  await expect(zoom).toHaveText('150 %')
  await dialog.getByRole('button', { name: 'Girar 90° a la derecha' }).tap()
  await expect(zoom).toHaveText('150 %')
  await expect(angle).toHaveText('90°')
  await sampleLayer(page, centre('navy'), rotationSize, { angle: 90, zoom: 1.5 })
  await expect(title).toContainText(hex.navy)
  const shown = dialog.getByRole('group', { name: 'Vista del mapa' })
  await shown.getByRole('button', { name: 'Grises' }).tap()
  await expect(shown.getByRole('button', { name: 'Grises' })).toHaveAttribute('aria-pressed', 'true')
  await expect(zoom).toHaveText('150 %')
  await expect(angle).toHaveText('90°')
  await sampleLayer(page, centre('red'), rotationSize, { angle: 90, zoom: 1.5 })
  await expect(title).toContainText(hex.red)
  await dialog.getByRole('button', { name: 'Restablecer zoom' }).tap()
  await expect(zoom).toHaveText('100 %')
  await expect(angle).toHaveText('90°')

  if (!isMobile) {
    // Shift + the mouse wheel over the map: 15° per notch, announced once the wheel stops.
    const box = (await dialog.locator('canvas').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.down('Shift')
    await page.mouse.wheel(0, 100)
    await page.keyboard.up('Shift')
    await expect(angle).toHaveText('105°')
    await expect(announced).toHaveText('Giro del mapa: 105°')
    await expect(zoom).toHaveText('100 %')
  }

  // As with the zoom, the screen opens straight again.
  await dialog.getByRole('button', { name: 'Salir', exact: true }).tap()
  await expect(dialog).toBeHidden()
  await openDropper(page)
  await expect(angle).toHaveText('0°')
  await expect(zoom).toHaveText('100 %')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

type Fingers = [ImagePoint, ImagePoint]

/** Two touch points, symmetric around `mid`, with integer coordinates. */
function fingersAt(mid: ImagePoint, degrees: number, radius = 80): Fingers {
  const dx = Math.round(radius * Math.cos(degrees * Math.PI / 180)), dy = Math.round(radius * Math.sin(degrees * Math.PI / 180))
  return [{ x: mid.x - dx, y: mid.y - dy }, { x: mid.x + dx, y: mid.y + dy }]
}
const segmentAngle = ([a, b]: Fingers) => Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI
const segmentLength = ([a, b]: Fingers) => Math.hypot(b.x - a.x, b.y - a.y)

const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

// Playwright has no native rotation gesture: dispatch Pointer Events for two touch pointers.
// In each step one finger moves and then the other before the next frame, as a browser delivers them.
function twoFingerGesture(page: Page, steps: Fingers[]) {
  return page.locator('#layer-motif').evaluate(async (canvas, steps) => {
    const fire = (type: string, pointerId: number, { x, y }: { x: number; y: number }) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId, pointerType: 'touch', isPrimary: pointerId === 101, clientX: x, clientY: y,
      button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true,
    }))
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const [[a, b], ...moves] = steps
    fire('pointerdown', 101, a)
    fire('pointerdown', 102, b)
    for (const [a, b] of moves) {
      fire('pointermove', 101, a)
      fire('pointermove', 102, b)
      await frame()
    }
    const [lastA, lastB] = steps.at(-1)!
    fire('pointerup', 101, lastA)
    fire('pointerup', 102, lastB)
  }, steps)
}

test('cuentagotas con giro de dos dedos: 37° alrededor del punto medio, toque correcto y marca roja', async ({ page, context, browserName }, info) => {
  const { dialog, hex } = await openRotation(page)
  const angle = dialog.locator('#layer-rotate-reset')
  const title = dialog.locator('#layer-sample-title')
  // The fingers turn around a point of the green block, far from the centre of the image and of
  // the canvas: turning around any other pivot would move every other point a long way.
  const mid0 = await layerPoint(page, { x: 130, y: 255 }, rotationSize)
  const mid = { x: Math.round(mid0.x), y: Math.round(mid0.y) }
  // Points 12 px inside the edges of two blocks: a mapping off by a few pixels picks another layer.
  const redEdge = await layerPoint(page, { x: 312, y: 158 }, rotationSize) // red 300–540 × 60–170, bottom-left
  const navyEdge = await layerPoint(page, { x: 248, y: 72 }, rotationSize) // navy 60–260 × 60–170, top-right

  // 0° → 15° passes the rotation threshold without turning the image; 15° → 52° turns it 37°.
  const steps = [0, 15, 52].map((degrees) => fingersAt(mid, degrees))
  await twoFingerGesture(page, steps)
  const turn = segmentAngle(steps[2]) - segmentAngle(steps[1])
  const ratio = segmentLength(steps[2]) / segmentLength(steps[1])
  expect(Math.round(turn)).toBe(37)
  await expect(angle).toHaveText(Math.round(turn) + '°')
  await expect(dialog.locator('#layer-prompt')).toBeVisible()
  expect(Number((await dialog.locator('#layer-zoom-reset').textContent())!.replace(/\D/g, ''))).toBeGreaterThan(100)
  await expect(dialog.locator('#layer-rotate-status')).toHaveText('Giro del mapa: 37°')

  // The image turned rigidly around the fingers' midpoint: the block under the fingers stays there
  // and any other point turned 37° around it.
  const r = turn * Math.PI / 180
  const turned = (p: ImagePoint) => ({
    x: mid.x + ratio * ((p.x - mid.x) * Math.cos(r) - (p.y - mid.y) * Math.sin(r)),
    y: mid.y + ratio * ((p.x - mid.x) * Math.sin(r) + (p.y - mid.y) * Math.cos(r)),
  })
  const red = turned(redEdge), navy = turned(navyEdge)
  const before = await screenPixel(page, red)
  await page.touchscreen.tap(mid.x, mid.y)
  await expect(title).toContainText(hex.green)
  await page.touchscreen.tap(red.x, red.y)
  await expect(title).toContainText(hex.red)
  await dialog.getByRole('button', { name: 'Hecho', exact: true }).tap()
  expectRedMark(await screenPixel(page, red), before)
  await page.touchscreen.tap(navy.x, navy.y)
  await expect(title).toContainText(hex.navy)
  await layerScreenshot(page, info, 'giro-37-dos-dedos')

  if (browserName === 'chromium') {
    // Real touches through the browser's input pipeline, beyond the synthetic events.
    const cdp = await context.newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', fingers?: Fingers) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: fingers ? fingers.map(({ x, y }, id) => ({ x, y, id })) : [],
    })
    await touch('touchStart', fingersAt(mid, 0))
    for (const degrees of [6, 15, 30, 45]) {
      await touch('touchMove', fingersAt(mid, degrees))
      await nextFrame(page)
    }
    await touch('touchEnd')
    await expect(angle).not.toHaveText('37°')
    const shown = Number((await angle.textContent())!.replace('°', ''))
    expect(shown).toBeGreaterThan(37)
    expect(shown).toBeLessThanOrEqual(37 + 45)
    await expect(title).toContainText(hex.navy)

    // A pinch with the fingers 40 px apart, each trembling 8 px across (up to 15°), only zooms.
    const zoom = dialog.locator('#layer-zoom-reset')
    const zoomBefore = Number((await zoom.textContent())!.replace(/\D/g, ''))
    await touch('touchStart', [{ x: mid.x - 20, y: mid.y }, { x: mid.x + 20, y: mid.y }])
    for (let i = 1; i <= 6; i++) {
      const half = 20 + i * 10, shake = i % 2 ? 8 : -8
      await touch('touchMove', [{ x: mid.x - half, y: mid.y + shake }, { x: mid.x + half, y: mid.y - shake }])
      await nextFrame(page)
    }
    await touch('touchEnd')
    await cdp.detach()
    await expect(angle).toHaveText(shown + '°')
    expect(Number((await zoom.textContent())!.replace(/\D/g, ''))).toBeGreaterThan(zoomBefore)
    await expect(title).toContainText(hex.navy)
  }
})

test('cuentagotas: «Ver original» muestra la imagen subida solo mientras se mantiene y conserva el giro', async ({ page, context, browserName }, info) => {
  const { dialog, hex } = await openRotation(page)
  const angle = dialog.locator('#layer-rotate-reset')
  const zoom = dialog.locator('#layer-zoom-reset')
  const title = dialog.locator('#layer-sample-title')
  const hold = dialog.getByRole('button', { name: 'Ver original' })
  const badge = dialog.locator('#layer-original-badge')
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await expect(hold).toHaveAccessibleDescription(/Mantén pulsado/)
  expect(await hold.evaluate((button) => {
    const style = getComputedStyle(button)
    return {
      select: style.userSelect || style.getPropertyValue('-webkit-user-select'),
      touch: style.touchAction,
      menu: button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    }
  })).toEqual({ select: 'none', touch: 'none', menu: false })

  await dialog.getByRole('button', { name: 'Girar 90° a la derecha' }).tap()
  await dialog.getByRole('button', { name: 'Aumentar zoom' }).tap()
  const framing = { angle: 90, zoom: 1.5 }
  await sampleLayer(page, centre('navy'), rotationSize, framing)
  await expect(title).toContainText(hex.navy)
  await dialog.getByRole('button', { name: 'Hecho', exact: true }).tap()
  await dialog.getByRole('group', { name: 'Vista del mapa' }).getByRole('button', { name: 'Grises' }).tap()
  const mapPixel = await layerPixel(page, centre('navy'), rotationSize, framing)
  expect(Math.abs(mapPixel[2] - blocks.navy.rgb[2])).toBeGreaterThan(20)
  const isOriginal = async () => {
    const pixel = await layerPixel(page, centre('navy'), rotationSize, framing)
    return pixel.every((channel, i) => Math.abs(channel - blocks.navy.rgb[i]) <= 4)
  }

  // Mouse: shown while held, back to the same map, zoom and rotation on release.
  const box = (await hold.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await expect(badge).toBeVisible()
  expect(await isOriginal()).toBe(true)
  await layerScreenshot(page, info, 'ver-original-mantenido')
  await page.mouse.up()
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await expect(badge).toBeHidden()
  expect(await layerPixel(page, centre('navy'), rotationSize, framing)).toEqual(mapPixel)
  await expect(angle).toHaveText('90°')
  await expect(zoom).toHaveText('150 %')

  // Leaving the button lets go too.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height + 120, { steps: 3 })
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await page.mouse.up()
  expect(await layerPixel(page, centre('navy'), rotationSize, framing)).toEqual(mapPixel)

  // Keyboard: hold Space. Touching or clicking the map while the original is shown selects nothing
  // and keeps it, even though the mouse click takes the focus away from the button.
  await hold.focus()
  await page.keyboard.down(' ')
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  expect(await isOriginal()).toBe(true)
  await sampleLayer(page, centre('orange'), rotationSize, framing)
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  const orange = await layerPoint(page, centre('orange'), rotationSize, framing)
  await page.mouse.click(orange.x, orange.y)
  await expect(hold).not.toBeFocused()
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  expect(await isOriginal()).toBe(true)
  await expect(title).toContainText(hex.navy)
  // Letting go of the key goes back to the map, wherever the focus is now.
  await page.keyboard.up(' ')
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  expect(await layerPixel(page, centre('navy'), rotationSize, framing)).toEqual(mapPixel)
  // Space and Enter pressed and released are short holds, never the sticky mode below.
  await hold.focus()
  await page.keyboard.press(' ')
  await page.keyboard.press('Enter')
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await hold.focus()
  await page.keyboard.down('Enter')
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.up('Enter')
  expect(await layerPixel(page, centre('navy'), rotationSize, framing)).toEqual(mapPixel)
  await sampleLayer(page, centre('orange'), rotationSize, framing)
  await expect(title).toContainText(hex.orange)

  if (browserName === 'chromium') {
    // A real finger: touch and hold, then lift.
    const cdp = await context.newCDPSession(page)
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 0 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await expect(hold).toHaveAttribute('aria-pressed', 'true')
    expect(await isOriginal()).toBe(true)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
    await expect(hold).toHaveAttribute('aria-pressed', 'false')
    await expect(angle).toHaveText('90°')
  }

  // The system taking the touch (pointercancel) or the page being hidden lets go as well.
  const touchHold = (type: string) => hold.evaluate((button, type) => button.dispatchEvent(new PointerEvent(type, {
    pointerId: 77, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true,
  })), type)
  const hidePage = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete (document as { hidden?: boolean }).hidden
  })
  await touchHold('pointerdown')
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await touchHold('pointercancel')
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await touchHold('pointerdown')
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await hidePage()
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  // (The orange layer is selected now, so the map pixel differs from `mapPixel`.)
  expect(await isOriginal()).toBe(false)

  // Assistive technology that can only click (a click with detail 0: Voice Control, VO+Space,
  // NVDA browse mode) leaves it on until another click, Escape or the window losing focus.
  const assistiveClick = () => hold.evaluate((button) => (button as HTMLButtonElement).click())
  await assistiveClick()
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await expect(badge).toBeVisible()
  expect(await isOriginal()).toBe(true)
  await sampleLayer(page, centre('navy'), rotationSize, framing)
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await expect(title).toContainText(hex.orange)
  await assistiveClick()
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await assistiveClick()
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  // The first Escape only leaves the original; the screen stays open.
  await page.keyboard.press('Escape')
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await expect(dialog).toBeVisible()
  await assistiveClick()
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await assistiveClick()
  await hidePage()
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  // A mouse click (detail 1) is a press and release: it never leaves the original on.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  expect(await isOriginal()).toBe(false)

  // Escape while holding closes and resets the button.
  await hold.focus()
  await page.keyboard.down(' ')
  await expect(hold).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.up(' ')
  await expect(dialog).toBeHidden()
  await openDropper(page)
  await expect(hold).toHaveAttribute('aria-pressed', 'false')
  await expect(badge).toBeHidden()
  await dialog.getByRole('button', { name: 'Salir', exact: true }).tap()
  await expect(dialog).toBeHidden()
})

test('cuentagotas: barra superior compacta con giro y «Ver original», sin desbordes y con botones de 44 px', async ({ page }, info) => {
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await saved(page)
  await openDropper(page)
  const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })
  // `inset` stands in for the safe areas of a notched phone (env(safe-area-inset-*) is 0 here).
  const layout = (inset = 0) => page.evaluate(async (inset) => {
    const screen = document.querySelector<HTMLElement>('#layer-screen')!
    screen.style.paddingLeft = screen.style.paddingRight = inset ? inset + 'px' : ''
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const toolbar = document.querySelector<HTMLElement>('.layer-toolbar')!
    const buttons = [...toolbar.querySelectorAll('button')].filter((button) => button.getClientRects().length > 0)
      .map((button) => ({ name: button.getAttribute('aria-label') ?? button.textContent!.trim(), box: button.getBoundingClientRect() }))
    const overlaps = buttons.flatMap((a, i) => buttons.slice(i + 1).filter((b) =>
      a.box.left < b.box.right - 0.5 && b.box.left < a.box.right - 0.5 && a.box.top < b.box.bottom - 0.5 && b.box.top < a.box.bottom - 0.5,
    ).map((b) => a.name + ' / ' + b.name))
    // Rows are the distinct heights of the buttons themselves, so a group that wraps inside
    // (the rotation buttons and «Ver original», for example) counts as another row.
    const tops = buttons.map(({ box }) => box.top).sort((a, b) => a - b)
    return {
      fits: document.documentElement.scrollWidth <= innerWidth && screen.scrollWidth <= innerWidth &&
        toolbar.scrollWidth <= toolbar.clientWidth,
      small: buttons.filter(({ box }) => box.width < 44 || box.height < 44).map(({ name }) => name),
      outside: buttons.filter(({ box }) => box.left < inset || box.right > innerWidth - inset).map(({ name }) => name),
      overlaps,
      rows: tops.filter((top, i) => i === 0 || top - tops[i - 1] > 12).length,
      landscape: innerWidth > innerHeight,
      map: document.querySelector('#layer-motif')!.getBoundingClientRect().height,
      count: buttons.length,
      verb: getComputedStyle(document.querySelector('.hold-verb')!).position !== 'absolute',
    }
  }, inset)
  for (const turn of ['0°', '345°']) {
    if (turn !== '0°') await dialog.getByRole('button', { name: 'Girar 15° a la izquierda' }).tap()
    await expect(dialog.locator('#layer-rotate-reset')).toHaveText(turn)
    const result = await layout()
    expect(result, turn).toMatchObject({ fits: true, small: [], outside: [], overlaps: [] })
    expect(result.count).toBe(12)
    expect(result.rows, turn).toBeLessThanOrEqual(result.landscape ? 1 : 2)
    expect(result.map).toBeGreaterThanOrEqual(200)
  }
  await layerScreenshot(page, info, 'barra-giro')
  const leave = async () => {
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    // A window in native fullscreen cannot be resized.
    await expect.poll(() => page.evaluate(() => !document.fullscreenElement)).toBe(true)
  }
  await leave()

  // In every project: 375 px (iPhone SE/mini) and 360 px (a common Android width) in portrait, where
  // «Ver original» shows as «original», and a phone in landscape with the ~47 px safe areas of a
  // notch on each side, which must stay on one row.
  for (const { width, height, inset, rows, verb } of [
    { width: 375, height: 812, inset: 0, rows: 2, verb: false },
    { width: 360, height: 780, inset: 0, rows: 2, verb: false },
    { width: 844, height: 390, inset: 47, rows: 1, verb: false },
  ]) {
    await page.setViewportSize({ width, height })
    await openDropper(page)
    await expect(dialog).toBeVisible()
    const result = await layout(inset)
    const size = `${width} × ${height}, márgenes de ${inset} px`
    expect(result, size).toMatchObject({ fits: true, small: [], outside: [], overlaps: [], count: 12, verb })
    expect(result.rows, size).toBeLessThanOrEqual(rows)
    expect(result.map, size).toBeGreaterThanOrEqual(200)
    await expect(dialog.getByRole('button', { name: 'Ver original' })).toBeVisible()
    await layerScreenshot(page, info, `barra-giro-${width}x${height}`)
    await leave()
  }
})

// ---------------------------------------------------------------- Comparar: Original · Mis tintas · Catálogo Killer Ink

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
/** Color esperado en el lienzo: la capa elegida lleva un velo claro si es oscura (layer-masks.ts). */
const withVeil = (color: number[], veil: boolean) =>
  veil ? color.map((channel, i) => channel * (1 - 76 / 255) + [255, 245, 220][i] * 76 / 255) : color
const darkLayer = (entry: Awaited<ReturnType<typeof readLayers>>['palette'][number]) =>
  entry.kind === 'color' ? entry.lab.l < 50 : entry.value > 5
function expectColor(pixel: number[], expected: number[], tolerance = 4) {
  for (const [i, channel] of expected.entries()) {
    expect(Math.abs(pixel[i] - channel), `${pixel} ≈ ${expected.map(Math.round)}`).toBeLessThanOrEqual(tolerance)
  }
}

/** Sin desplazamiento horizontal; botones de al menos 44 × 44 px y enlaces de al menos 44 px de alto. */
function compareLayout(page: Page) {
  return page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('.compare-bar')!
    const targets = [...document.querySelectorAll<HTMLElement>('#layer-screen button, #layer-screen a[href]')]
      .filter((target) => target.getClientRects().length > 0)
    return {
      fits: document.documentElement.scrollWidth <= innerWidth && document.querySelector('#layer-screen')!.scrollWidth <= innerWidth &&
        bar.scrollWidth <= bar.clientWidth,
      small: targets.filter((target) => {
        const box = target.getBoundingClientRect()
        return box.height < 44 || (target.tagName === 'BUTTON' && box.width < 44)
      }).map((target) => target.textContent!.trim()),
      map: document.querySelector('#layer-motif')!.getBoundingClientRect().height,
    }
  })
}

type CompareName = 'Mapa' | 'Original' | 'Con mis tintas' | 'Catálogo Killer Ink'

/** Captura del cuentagotas (solo la ventana, sin la página de detrás) en INKLAB_SCREENSHOTS o en los resultados. */
async function compareScreenshot(page: Page, info: TestInfo, frame: string) {
  if (process.env.INKLAB_SCREENSHOTS) return layerScreenshot(page, info, frame)
  await page.screenshot({ path: info.outputPath(`${frame}-${info.project.name}.png`) })
}

async function openCompare(page: Page, button: string) {
  await open(page)
  await page.locator(button).tap()
  await expect(page.locator('#palette button').first()).toBeVisible()
  await saved(page)
  const map = await readLayers(page)
  await openDropper(page)
  const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })
  const menu = dialog.getByRole('group', { name: 'Comparar vistas' })
  const score = dialog.locator('#layer-compare-score')
  await expect(menu.getByRole('button', { name: 'Mapa' })).toHaveAttribute('aria-pressed', 'true')
  // The catalog is a lazy chunk: the summary shows both scores once it has arrived.
  await expect(score).toContainText(/Con mis tintas ΔE \d+,\d · Catálogo ΔE \d+,\d/)
  await expect(score).toContainText('colores aproximados')
  const view = async (name: CompareName) => {
    const target = menu.getByRole('button', { name, exact: true })
    await target.tap()
    await expect(target).toHaveAttribute('aria-pressed', 'true')
    await expect(menu.locator('[aria-pressed=true]')).toHaveCount(1)
  }
  const fidelity = async () => {
    await expect(score).toContainText(/Fidelidad: ΔE medio \d+,\d · (muy fiel|aceptable|lejos) · colores aproximados/)
    return Number(await score.getAttribute('data-score'))
  }
  return { dialog, menu, score, map, view, fidelity }
}

test('comparar en el cuentagotas con el osito: Original, Mis tintas y Catálogo Killer Ink', async ({ page }, info) => {
  const { dialog, menu, score, map, view, fidelity } = await openCompare(page, '#example-color-button')
  const title = dialog.locator('#layer-sample-title')
  const card = dialog.locator('#layer-compare')
  const mineRow = card.locator('.compare-row[data-kind=mine]')
  const catalogRow = card.locator('.compare-row[data-kind=catalog]')
  const badge = dialog.locator('#layer-original-badge')
  await expect(menu.getByRole('button')).toHaveText(['Mapa', 'Original', 'Con mis tintas', /^Catálogo/])

  // Original ≠ mapa, sin selección ni marcas.
  const probes = map.points.filter((point, i, all) => all.findIndex(({ index }) => index === point.index) === i).slice(0, 6)
  const mapPixels = []
  for (const point of probes) mapPixels.push(await layerPixel(page, point, map))
  await view('Original')
  await expect(badge).toBeVisible()
  await expect(score).toContainText('referencia')
  const originalPixels = []
  for (const point of probes) originalPixels.push(await layerPixel(page, point, map))
  expect(originalPixels).not.toEqual(mapPixels)
  // El original no tiene capas: tocarlo no elige ninguna.
  await sampleLayer(page, probes[0], map)
  await expect(dialog.locator('#layer-prompt')).toBeVisible()
  await compareScreenshot(page, info, 'comparar-osito-original')

  // Mis tintas: busca una capa cuyo mejor bote del catálogo sea «Por comprar».
  await view('Con mis tintas')
  await expect(badge).toBeHidden()
  const mine = await fidelity()
  let point = probes[0]
  for (const candidate of probes) {
    await sampleLayer(page, candidate, map)
    await expect(catalogRow).toBeVisible()
    point = candidate
    if (await catalogRow.locator('.compare-tag.buy').count()) break
  }
  await expect(catalogRow).toContainText('Por comprar')
  const veil = darkLayer(map.palette[point.index])
  const mineHex = (await mineRow.getAttribute('data-hex'))!
  expectColor(await layerPixel(page, point, map), withVeil(rgb(mineHex), veil))
  await expect(mineRow).toContainText(/ΔE00 \d+,\d/)
  // WCAG 2.5.3: el nombre accesible empieza por el texto visible.
  const link = catalogRow.getByRole('link', { name: /^Ver en la tienda: .+ \(Killer Ink, se abre en otra pestaña\)$/ })
  await expect(link).toHaveAttribute('href', /^https:\/\/www\.killerinktattoo\.de\/search\?sSearch=/)
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', /noopener/)
  // «Por comprar» solo con una mejora de al menos 2 ΔE00.
  await expect(card.locator('.compare-gain')).toContainText(/Mejora con el catálogo: \d+,\d ΔE00 menos/)
  expect(Number(await card.locator('.compare-gain').getAttribute('data-gain'))).toBeGreaterThanOrEqual(2)
  await card.scrollIntoViewIfNeeded()
  await compareScreenshot(page, info, 'comparar-osito-mis-tintas')

  // Catálogo: pinta la tinta del catálogo y se parece más (o igual) al original.
  await view('Catálogo Killer Ink')
  const catalog = await fidelity()
  expect(catalog).toBeLessThanOrEqual(mine)
  console.log(`Fidelidad del osito (${info.project.name}): Con mis tintas ΔE ${mine.toFixed(2)} · Catálogo ΔE ${catalog.toFixed(2)}`)
  // Rangos esperados (antes solo se escribían en consola). Motor único: «Con mis tintas» ≈ 5,2 y catálogo ≈ 2,5.
  expect(mine).toBeLessThan(8)
  expect(catalog).toBeLessThan(3)
  info.annotations.push({ type: 'fidelidad-osito', description: `Mis tintas ${mine.toFixed(2)} · Catálogo ${catalog.toFixed(2)}` })
  const catalogHex = (await catalogRow.getAttribute('data-hex'))!
  expectColor(await layerPixel(page, point, map), withVeil(rgb(catalogHex), veil))
  await card.scrollIntoViewIfNeeded()
  await compareScreenshot(page, info, 'comparar-osito-catalogo')

  // Grises sobre el catálogo: el mismo mapa en grises (una capa sin elegir, con el velo oscuro casi neutro).
  const other = probes.find(({ index }) => index !== point.index)!
  const mapViews = dialog.getByRole('group', { name: 'Vista del mapa' })
  await mapViews.getByRole('button', { name: 'Grises' }).tap()
  const grayPixel = await layerPixel(page, other, map)
  expect(Math.abs(grayPixel[0] - grayPixel[2])).toBeLessThanOrEqual(4)
  await mapViews.getByRole('button', { name: 'Color' }).tap()

  // Filtro de marcas: quitar la marca sugerida cambia la tinta y se recuerda en el dispositivo.
  const brand = (await catalogRow.getAttribute('data-brand'))!
  const brands = dialog.locator('#layer-brands-box')
  await brands.locator('summary').tap()
  await expect(brands.locator('summary')).toContainText('22 de 22')
  await brands.locator(`input[value="${brand}"]`).uncheck()
  await expect(brands.locator('summary')).toContainText('21 de 22')
  await expect(catalogRow).not.toHaveAttribute('data-brand', brand)
  expect(Number(await score.getAttribute('data-score'))).toBeGreaterThanOrEqual(catalog - 1e-9)
  expect(await page.evaluate(() => localStorage.getItem('neptali-inklab:catalogo-marcas-excluidas'))).toContain(brand)
  const filteredHex = (await catalogRow.getAttribute('data-hex'))!
  expectColor(await layerPixel(page, point, map), withVeil(rgb(filteredHex), veil))
  await brands.getByRole('button', { name: 'Ninguna' }).tap()
  await expect(brands.locator('summary')).toContainText('0 de 22')
  await expect(catalogRow).not.toContainText('Por comprar')
  await brands.getByRole('button', { name: 'Todas' }).tap()
  await expect(brands.locator('summary')).toContainText('22 de 22')
  await expect(catalogRow).toHaveAttribute('data-hex', catalogHex)

  // Convive con el giro de 90°, «Hecho» (marca roja), «Ver original» y el cuentagotas.
  await dialog.getByRole('button', { name: 'Girar 90° a la derecha' }).tap()
  const turned = { angle: 90 }
  const layer = (await title.textContent())!
  await dialog.getByRole('button', { name: 'Hecho', exact: true }).tap()
  await expect(dialog.locator('#layer-sample-done')).toBeVisible()
  const red = await layerPixel(page, point, map, turned)
  expectColor(red, rgb(catalogHex).map((channel, i) => channel * .65 + (i ? 80 : 255) * .35))
  const hold = dialog.getByRole('button', { name: 'Ver original' })
  await hold.focus()
  await page.keyboard.down(' ')
  await expect(badge).toBeVisible()
  expect(await layerPixel(page, point, map, turned)).not.toEqual(red)
  await sampleLayer(page, other, map, turned)
  await expect(title).toHaveText(layer)
  await page.keyboard.up(' ')
  await expect(badge).toBeHidden()
  expect(await layerPixel(page, point, map, turned)).toEqual(red)
  await expect(menu.getByRole('button', { name: 'Catálogo Killer Ink' })).toHaveAttribute('aria-pressed', 'true')
  await sampleLayer(page, other, map, turned)
  await expect(title).not.toHaveText(layer)

  const layout = await compareLayout(page)
  expect(layout).toMatchObject({ fits: true, small: [] })
  expect(layout.map).toBeGreaterThanOrEqual(200)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  // La vista elegida no se guarda: al volver a abrir empieza en «Mapa».
  await openDropper(page)
  await expect(menu.getByRole('button', { name: 'Mapa' })).toHaveAttribute('aria-pressed', 'true')
})

test('comparar en el cuentagotas con la payasa en grises: lavados propios frente al catálogo', async ({ page }, info) => {
  const { dialog, map, view, fidelity } = await openCompare(page, '#example-button')
  const card = dialog.locator('#layer-compare')
  const point = map.points.find(({ index }) => {
    const entry = map.palette[index]
    return entry.kind === 'gris' && entry.value > 2 && entry.value <= 7.5
  })!
  const veil = darkLayer(map.palette[point.index])
  await view('Original')
  await compareScreenshot(page, info, 'comparar-payasa-original')
  await view('Con mis tintas')
  const mine = await fidelity()
  await sampleLayer(page, point, map)
  const mineRow = card.locator('.compare-row[data-kind=mine]')
  // A2: «Con mis tintas» usa la recomendación del cuentagotas (la de menor ΔE00), no un lavado fijo por valor.
  const recommended = dialog.locator('#layer-ink-matches li').first()
  await expect(recommended).toContainText('Recomendada')
  const mineName = (await mineRow.locator('dd strong, strong').first().textContent())!.trim()
  await expect(recommended).toContainText(mineName)
  // En Grises, cada tinta se pinta con el gris neutro de su misma L* (displayHex); la recomendada puede ser
  // un lavado o un bote casi neutro (blanco o negro), cuyo hex no es exactamente gris.
  const grayOf = (hex: string) => rgb(neutralHex(rgbToLab(...hexToRgb(hex)).l))
  const mineHex = (await mineRow.getAttribute('data-hex'))!
  const [r, g, b] = grayOf(mineHex)
  expect(r === g && g === b).toBe(true)
  expectColor(await layerPixel(page, point, map), withVeil(grayOf(mineHex), veil))
  await compareScreenshot(page, info, 'comparar-payasa-mis-tintas')
  await view('Catálogo Killer Ink')
  const catalog = await fidelity()
  console.log(`Fidelidad de la payasa (${info.project.name}): Con mis tintas ΔE ${mine.toFixed(2)} · Catálogo ΔE ${catalog.toFixed(2)}`)
  // Antes de la auditoría (lavado fijo por valor de gris) daba ΔE 10,6.
  expect(mine).toBeLessThan(8)
  expect(catalog).toBeLessThan(3)
  // El catálogo parte de Mis tintas y solo cambia con una mejora de 2 ΔE00: nunca queda peor.
  expect(catalog).toBeLessThanOrEqual(mine + 1e-9)
  const catalogHex = (await card.locator('.compare-row[data-kind=catalog]').getAttribute('data-hex'))!
  expectColor(await layerPixel(page, point, map), withVeil(grayOf(catalogHex), veil))
  await compareScreenshot(page, info, 'comparar-payasa-catalogo')
  expect(await compareLayout(page)).toMatchObject({ fits: true, small: [] })
})

// Desde el rediseño de cartas, la mesa tiene las pestañas «Zonas · Original · Esténcil · Con tintas» y
// «Mis tintas | Catálogo» es un selector dentro de «Con tintas» (antes eran botones de la misma fila).
test('comparar en la mesa de dibujo: Mis tintas y Catálogo Killer Ink con puntuación y tarjeta de capa', async ({ page }, info) => {
  await open(page)
  await page.getByRole('button', { name: 'Ejemplo a color' }).tap()
  await expect(page.locator('#palette .layer-title').first()).toBeVisible()
  await saved(page)
  const map = await readLayers(page)
  const tools = page.getByRole('group', { name: 'Vista del dibujo' })
  const inks = page.getByRole('group', { name: 'Pintar con' })
  // Se lee «Zonas · Original · Esténcil · Con tintas»; los nombres accesibles son los completos.
  await expect(tools.getByRole('button')).toHaveCount(4)
  await expect(tools.locator('[aria-hidden=true]')).toHaveText('Original')
  for (const name of ['Zonas', 'Dibujo original', 'Esténcil', 'Con tintas']) {
    const box = (await tools.getByRole('button', { name, exact: true }).boundingBox())!
    expect(box.height, name).toBeGreaterThanOrEqual(44)
    expect(box.width, name).toBeGreaterThanOrEqual(44)
  }
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const scoreLine = page.locator('#compare-score')
  const panel = page.locator('#compare-panel')
  await expect(panel).toBeHidden()

  // Con tintas abre Mis tintas. La tarjeta no se queda en «Cargando catálogo…» (auditoría, hallazgo 3).
  await tools.getByRole('button', { name: 'Con tintas' }).tap()
  await expect(tools.getByRole('button', { name: 'Con tintas' })).toHaveAttribute('aria-pressed', 'true')
  await expect(inks.getByRole('button', { name: 'Con mis tintas' })).toHaveAttribute('aria-pressed', 'true')
  await expect(tools.getByRole('button', { name: 'Zonas', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect(scoreLine).toContainText(/Fidelidad: ΔE medio \d+,\d/)
  const mine = Number(await scoreLine.getAttribute('data-score'))
  const point = map.points[0]
  await tapMotif(page, point.x, point.y, map.width, map.height)
  const mineRow = page.locator('#compare-layer .compare-row[data-kind=mine]')
  await expect(mineRow).toBeVisible()
  await expect(page.locator('#compare-layer .compare-gain')).not.toContainText('Cargando')
  await expect(page.locator('#compare-layer .compare-gain')).toHaveAttribute('data-gain', /\d/)
  // El lienzo de la mesa está recoloreado: un píxel de la capa elegida tiene el color de Mis tintas, tal
  // cual o bajo el velo naranja (55/255) si cae en la zona seleccionada. Se mira el punto de esa capa más
  // alejado del toque, lejos de la etiqueta de la zona.
  const tint = (hex: string) => rgb(hex).map((channel, i) => channel * (1 - 55 / 255) + [255, 118, 63][i] * 55 / 255)
  const probe = map.points.filter(({ index }) => index === point.index)
    .sort((a, b) => Math.hypot(b.x - point.x, b.y - point.y) - Math.hypot(a.x - point.x, a.y - point.y))[0]
  const painted = async (hex: string) => {
    const pixel = await motifPixel(page, probe, map)
    const close = (expected: number[]) => expected.every((channel, i) => Math.abs(pixel[i] - channel) <= 6)
    expect(close(rgb(hex)) || close(tint(hex)), `${pixel} ≈ ${hex}`).toBe(true)
  }
  await painted((await mineRow.getAttribute('data-hex'))!)

  await inks.getByRole('button', { name: 'Con el catálogo Killer Ink' }).tap()
  await expect(scoreLine).toContainText(/Fidelidad: ΔE medio \d+,\d · (muy fiel|aceptable|lejos) · colores aproximados/)
  expect(Number(await scoreLine.getAttribute('data-score'))).toBeLessThanOrEqual(mine)
  const catalogRow = page.locator('#compare-layer .compare-row[data-kind=catalog]')
  await expect(catalogRow).toBeVisible()
  await painted((await catalogRow.getAttribute('data-hex'))!)
  expect(await fits()).toBe(true)
  await screenshot(page, info, 'comparar-osito-mesa-catalogo')

  await tools.getByRole('button', { name: 'Dibujo original' }).tap()
  await expect(panel).toBeHidden()
  await expect(tools.getByRole('button', { name: 'Con tintas' })).toHaveAttribute('aria-pressed', 'false')
  // Volver a «Con tintas» recuerda el catálogo.
  await tools.getByRole('button', { name: 'Con tintas' }).tap()
  await expect(tools.getByRole('button', { name: 'Dibujo original' })).toHaveAttribute('aria-pressed', 'false')
  await expect(panel).toBeVisible()
  await expect(inks.getByRole('button', { name: 'Con el catálogo Killer Ink' })).toHaveAttribute('aria-pressed', 'true')
  await tools.getByRole('button', { name: 'Zonas', exact: true }).tap()
  await expect(panel).toBeHidden()
  expect(await fits()).toBe(true)
})

// ---------------------------------------------------------------- Cartas por zona, pestañas y Mis tintas

/** Proporción de píxeles con color (máx − mín > 40) en el lienzo de la mesa. */
function motifColorShare(page: Page) {
  return page.locator('#motif').evaluate(async (element) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const canvas = element as HTMLCanvasElement
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let colored = 0, painted = 0
    for (let i = 0; i < data.length; i += 16) {
      if (!data[i + 3]) continue
      painted++
      if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 40) colored++
    }
    return painted ? colored / painted : 0
  })
}

/** Sin desplazamiento horizontal; botones ≥ 44 × 44 px y enlaces ≥ 44 px de alto dentro del selector. */
function cardsLayout(page: Page, selector: string) {
  return page.evaluate((selector) => {
    const targets = [...document.querySelectorAll<HTMLElement>(`${selector} button, ${selector} a[href]`)]
      .filter((target) => target.getClientRects().length > 0)
    return {
      fits: document.documentElement.scrollWidth <= innerWidth,
      small: targets.filter((target) => {
        const box = target.getBoundingClientRect()
        return box.height < 44 || (target.tagName === 'BUTTON' && box.width < 44)
      }).map((target) => {
        const box = target.getBoundingClientRect()
        return `${target.tagName} ${target.textContent!.trim()} ${Math.round(box.width)}×${Math.round(box.height)}`
      }),
    }
  }, selector)
}

/** Captura de la ventana con `target` arriba, en INKLAB_SCREENSHOTS o en los resultados de la prueba. */
async function cardsScreenshot(page: Page, info: TestInfo, frame: string, target?: ReturnType<Page['locator']>) {
  const directory = process.env.INKLAB_SCREENSHOTS
  const file = `${frame}-${info.project.name}.png`
  if (directory) await mkdir(directory, { recursive: true })
  if (target) await target.evaluate((element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await page.screenshot({ path: directory ? path.join(directory, file) : info.outputPath(file) })
}

async function openCards(page: Page, button: string) {
  await open(page)
  await page.locator(button).tap()
  await expect(page.locator('#palette button').first()).toBeVisible()
  await saved(page)
  const cards = page.locator('#cards-list > li.zone-cards')
  await expect(cards.first()).toBeVisible()
  // El catálogo (fragmento diferido) llega después: entonces el aviso cita su origen.
  await expect(page.locator('#cards-origin')).toContainText('Catálogo de Killer Ink')
  return cards
}

const SIMILARITY_LABEL = /^(IDÉNTICA|MUY PARECIDA|PARECIDA|APROXIMADA|LEJANA)$/
const SOURCE = /^(Carta oficial|Foto oficial \(aprox\.\)|Estimado|Color indicado por ti \(aprox\.\))/

test('cartas por zona con el osito: insignia, parecido, fuente, muestras, tienda, chips y pestañas', async ({ page }, info) => {
  const cards = await openCards(page, '#example-color-button')
  const map = await readLayers(page)
  const count = await cards.count()
  // Los chips de zona son la fila «Capas del mapa» (el osito no tiene capa de papel: una por carta).
  const chips = page.getByRole('list', { name: 'Capas en orden de aplicación' }).locator('button[data-index]')
  await expect(chips).toHaveCount(count)
  await expect(page.locator('#cards-order summary')).toHaveText(`Orden de aplicación: ${count} pasos, de oscuro a claro`)
  await expect(page.locator('#cards-order ol > li')).toHaveCount(count)
  await expect(page.locator('#cards-note')).toContainText('Colores aproximados.')

  // Carta de tinta propia: nombre, marca, insignia, «Parecido NN %», dato, pigmentos, zona y tres muestras.
  const own = cards.first().locator('.ink-card[data-kind=propia]')
  await expect(own.locator('.ink-name')).not.toBeEmpty()
  await expect(own.locator('.ink-brand')).not.toBeEmpty()
  await expect(own.locator('.ink-badge')).toHaveText(SIMILARITY_LABEL)
  const facts = own.locator('.ink-fact')
  await expect(facts.locator('dt')).toHaveText(['Parecido', 'Dato', 'Pigmentos', 'Zona'])
  await expect(facts.nth(0).locator('dd')).toHaveText(/^\d{1,3} % · ΔE00 \d+,\d$/)
  await expect(facts.nth(1).locator('dd')).toHaveText(SOURCE)
  await expect(facts.nth(2).locator('dd')).toHaveText(/^(CI \d+|La marca no publica pigmentos|Pigmentos no disponibles)/)
  await expect(facts.nth(3).locator('dd')).toHaveText(/^(< 1|[\d,]+) % del diseño$/)
  await expect(own.locator('.ink-sample')).toHaveText(['Diseño', 'Recién hecha', 'Sanada'])
  await expect(own.locator('figcaption')).toContainText('aproximada')
  const percent = Number((await facts.nth(0).locator('strong').textContent())!.replace(' %', ''))
  const score = Number(await own.getAttribute('data-score'))
  expect(percent).toBe(Math.max(0, Math.min(100, Math.round(100 - 5 * score))))
  await expect(own.getByRole('button', { name: /^Guardar carta/ })).toBeVisible()

  // «Por comprar»: carta aparte con su tienda (target _blank, rel noopener) y la etiqueta UE de Killer Ink DE.
  const buyZone = cards.filter({ has: page.locator('.ink-card[data-kind=comprar]') }).first()
  const buy = buyZone.locator('.ink-card[data-kind=comprar]')
  await expect(buy).toBeVisible()
  await expect(buy.locator('.ink-tag.buy')).toHaveText('Por comprar')
  await expect(buy.locator('.ink-tag.eu')).toHaveText('Versión UE (Killer Ink DE)')
  const shop = buy.getByRole('link', { name: /^Tienda ↗: / })
  await expect(shop).toHaveAttribute('href', /^https:\/\/www\.killerinktattoo\.de\//)
  await expect(shop).toHaveAttribute('target', '_blank')
  await expect(shop).toHaveAttribute('rel', /noopener/)
  const ownScore = Number(await buyZone.locator('.ink-card[data-kind=propia]').getAttribute('data-score'))
  const mixTo = await buyZone.locator('.mix-card').count() ? Number(await buyZone.locator('.mix-card').getAttribute('data-to')) : Infinity
  expect(Math.min(ownScore, mixTo) - Number(await buy.getAttribute('data-score'))).toBeGreaterThanOrEqual(2)
  // Ninguna tinta propia como «Por comprar».
  for (const name of await page.locator('.ink-card[data-kind=comprar] .ink-name').allTextContents()) {
    expect(name, name).not.toMatch(/^(Barcelona Red|Union Black|Nice Blue|Golden Memory|Blue Shark)$/i)
  }

  // Nota de alergia en una zona roja.
  await expect(page.locator('.ink-note.allergy').first()).toHaveText(/pigmentos rojos.*prueba de parche/)

  // Chips: tocar uno selecciona la capa (su zona más grande) y marca su carta.
  const chip = chips.nth(Math.min(2, count - 1))
  await chip.tap()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  const index = (await chip.getAttribute('data-index'))!
  await expect(page.locator(`#cards-list > li[data-index="${index}"]`)).toHaveClass(/is-selected/)
  await expect(page.locator('#fragment-tone')).toHaveText(map.palette[Number(index)].hex)
  await expect(page.locator('#palette [aria-pressed=true]')).toHaveCount(1)
  // El % del chip es el mismo que «Zona» en la carta (sin papel).
  const share = (await chip.locator('small').first().textContent())!.split(' · ')[0]
  await expect(page.locator(`#cards-list > li[data-index="${index}"] .ink-fact`).nth(3).locator('dd').first()).toHaveText(`${share} del diseño`)

  // Pestañas: Esténcil (negro sobre blanco) y Con tintas cambian el lienzo.
  const tools = page.getByRole('group', { name: 'Vista del dibujo' })
  const zones = await motifColorShare(page)
  expect(zones).toBeGreaterThan(0.2)
  await tools.getByRole('button', { name: 'Esténcil' }).tap()
  await expect(tools.getByRole('button', { name: 'Esténcil' })).toHaveAttribute('aria-pressed', 'true')
  // Solo queda color en el resaltado de la zona elegida.
  expect(await motifColorShare(page)).toBeLessThan(zones / 3)
  const probe = map.points.find(({ index: layer }) => String(layer) !== index)!
  expectColor(await motifPixel(page, probe, map), [255, 255, 255], 2)
  await cardsScreenshot(page, info, 'cartas-osito-estencil', page.locator('.workspace-head'))
  await tools.getByRole('button', { name: 'Con tintas' }).tap()
  await expect(page.locator('#compare-score')).toContainText(/Fidelidad: ΔE medio/)
  expect(await motifPixel(page, probe, map)).not.toEqual([255, 255, 255])
  expect(await motifColorShare(page)).toBeGreaterThan(0.2)
  await cardsScreenshot(page, info, 'cartas-osito-con-tintas', page.locator('.workspace-head'))

  // Ocultar pliega el mapa; Ampliar abre el cuentagotas a pantalla completa.
  await page.getByRole('button', { name: 'Ocultar' }).tap()
  await expect(page.locator('#motif')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Mostrar' })).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Mostrar' }).tap()
  await expect(page.locator('#motif')).toBeVisible()
  await page.getByRole('button', { name: 'Ampliar' }).tap()
  const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // Diseño y accesibilidad: sin desbordes ni objetivos táctiles pequeños en pestañas, chips y cartas.
  expect(await cardsLayout(page, ':is(#view-tools, #stage-actions, #palette-bar, #compare-panel, #cards-panel)')).toMatchObject({ fits: true, small: [] })
  await tools.getByRole('button', { name: 'Zonas', exact: true }).tap()
  await cardsScreenshot(page, info, 'cartas-osito-cartas', page.locator('#cards-panel'))

  // Guardar carta: sin Web Share descarga un PNG.
  await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }))
  const download = page.waitForEvent('download')
  await own.getByRole('button', { name: /^Guardar carta/ }).tap()
  expect((await download).suggestedFilename()).toMatch(/^carta-capa-1-[a-z0-9-]+\.png$/)
})

test('cartas por zona con la payasa en grises: lavado por gotas, esténcil y Mis tintas', async ({ page }, info) => {
  const cards = await openCards(page, '#example-button')
  const layers = await readLayers(page)
  // El papel (Gris 0) no lleva carta: una carta por capa con tinta.
  const inked = layers.palette.filter((entry) => !(entry.kind === 'gris' && entry.value === 0))
  await expect(cards).toHaveCount(inked.length)
  // Un gris medio: el lavado de Union Black con Shading Solution por gotas mejora a la tinta sola.
  const mix = page.locator('.mix-card').first()
  await expect(mix).toBeVisible()
  await expect(mix.locator('.mix-recipe')).toHaveText(/^\d gotas? Union Black( Ink)? \+ \d gotas? Shading Solution = \d gotas · Mezcla$/)
  await expect(mix.locator('.mix-gain')).toHaveText(/^Mejora ΔE \d+,\d → \d+,\d frente a la mejor tinta sola$/)
  expect(Number(await mix.getAttribute('data-from')) - Number(await mix.getAttribute('data-to'))).toBeGreaterThanOrEqual(2)
  await expect(mix.locator('.ink-tag')).toContainText(['aproximado'])
  await cardsScreenshot(page, info, 'cartas-payasa-cartas', page.locator('#cards-panel'))
  expect(await cardsLayout(page, '#cards-panel')).toMatchObject({ fits: true, small: [] })
  const tools = page.getByRole('group', { name: 'Vista del dibujo' })
  await tools.getByRole('button', { name: 'Esténcil' }).tap()
  await expect(tools.getByRole('button', { name: 'Esténcil' })).toHaveAttribute('aria-pressed', 'true')
  await cardsScreenshot(page, info, 'cartas-payasa-estencil', page.locator('.workspace-head'))
  await tools.getByRole('button', { name: 'Con tintas' }).tap()
  await expect(page.locator('#compare-score')).toContainText(/Fidelidad: ΔE medio/)
  await cardsScreenshot(page, info, 'cartas-payasa-con-tintas', page.locator('.workspace-head'))
  await page.locator('#open-inks-page').tap()
  await expect(page.getByRole('dialog', { name: 'Mis tintas' })).toBeVisible()
  await expect(page.locator('#inks-list li').first()).toBeVisible()
  await cardsScreenshot(page, info, 'cartas-payasa-mis-tintas')
  expect(await cardsLayout(page, '#inks-dialog')).toMatchObject({ fits: true, small: [] })
})

test('página Mis tintas: buscar, filtrar marca, solo las mías y marcar cambia la recomendación', async ({ page }, info) => {
  const cards = await openCards(page, '#example-color-button')
  // Una zona con «Por comprar»: marcar esa tinta como propia la convierte en tu tinta.
  const zone = cards.filter({ has: page.locator('.ink-card[data-kind=comprar]') }).first()
  const index = (await zone.getAttribute('data-index'))!
  const target = zone.locator('.ink-card[data-kind=comprar]')
  const inkId = (await target.getAttribute('data-id'))!
  const inkName = (await target.locator('.ink-name').textContent())!
  const brand = (await target.locator('.ink-brand').textContent())!.split(' · ')[0]

  await page.locator('#open-inks-page').tap()
  const dialog = page.getByRole('dialog', { name: 'Mis tintas' })
  await expect(dialog).toBeVisible()
  const list = dialog.getByRole('list', { name: /Tintas/ })
  await expect(list.locator('li').first()).toBeVisible()
  // Buscar: un bote de los pedidos aparece marcado y no se puede desmarcar aquí.
  const search = dialog.getByLabel('Buscar')
  await search.fill('Barcelona')
  const barcelona = list.locator('li', { hasText: 'Barcelona Red' }).first()
  await expect(barcelona.getByRole('checkbox')).toBeChecked()
  await expect(barcelona.getByRole('checkbox')).toBeDisabled()
  await expect(barcelona).toContainText('De tus pedidos')
  // Filtro de marca.
  await search.fill('')
  const brandSelect = dialog.getByLabel('Marca', { exact: true })
  await expect(brandSelect.locator('option').first()).toHaveText('Todas las marcas')
  await brandSelect.selectOption(brand)
  const brands = await list.locator('.ink-row-text small').allTextContents()
  expect(brands.length).toBeGreaterThan(0)
  expect(brands.every((text) => text.startsWith(brand))).toBe(true)
  await brandSelect.selectOption('')
  // Solo las mías: todas marcadas.
  const onlyMine = dialog.getByRole('switch', { name: 'Ver solo las mías' })
  await onlyMine.check()
  const boxes = list.getByRole('checkbox')
  expect(await boxes.count()).toBeGreaterThan(5)
  for (const box of await boxes.all()) await expect(box).toBeChecked()
  await onlyMine.uncheck()
  await cardsScreenshot(page, info, 'cartas-osito-mis-tintas')
  expect(await cardsLayout(page, '#inks-dialog')).toMatchObject({ fits: true, small: [] })

  // Marcar la tinta «Por comprar»: pasa a ser tuya y la carta de la zona cambia.
  await search.fill(inkName)
  const row = list.locator(`input[value="${inkId}"]`)
  await expect(row).not.toBeChecked()
  await row.check()
  await expect(dialog.locator('#inks-feedback')).toContainText('se añadió a Mis tintas')
  await expect(page.locator('#save-state')).toHaveText('Catálogo actualizado en este dispositivo')
  await dialog.getByRole('button', { name: 'Cerrar Mis tintas' }).tap()
  const updated = page.locator(`#cards-list > li[data-index="${index}"]`)
  await expect(updated.locator('.ink-card[data-kind=propia]')).toHaveAttribute('data-id', inkId)
  await expect(updated.locator(`.ink-card[data-kind=comprar][data-id="${inkId}"]`)).toHaveCount(0)

  // Se guarda en IndexedDB: tras recargar sigue siendo tuya.
  await page.reload()
  await expect(page.locator(`#cards-list > li[data-index="${index}"] .ink-card[data-kind=propia]`)).toHaveAttribute('data-id', inkId)
  // Desmarcarla la devuelve a «Por comprar».
  await page.locator('#open-inks-page').tap()
  await dialog.getByLabel('Buscar').fill(inkName)
  await list.locator(`input[value="${inkId}"]`).uncheck()
  await dialog.getByRole('button', { name: 'Cerrar Mis tintas' }).tap()
  await expect(page.locator(`#cards-list > li[data-index="${index}"] .ink-card[data-kind=comprar]`)).toHaveAttribute('data-id', inkId)
})

test('Heavy Flow aparece como rojo propio estimado y con nota de alergia', async ({ page }) => {
  const image = new PNG({ width: 120, height: 120 })
  for (let i = 0; i < image.data.length; i += 4) image.data.set([194, 31, 46, 255], i)
  await open(page)
  await page.locator('#image-input').setInputFiles({ name: 'Rojo de control.png', mimeType: 'image/png', buffer: PNG.sync.write(image) })
  const card = page.locator('.ink-card[data-kind=propia][data-id=ki-quantum-heavy-flow]')
  await expect(card).toHaveAttribute('data-hex', '#C21F2E')
  await expect(card.locator('.ink-fact').filter({ hasText: 'Dato' }).locator('dd')).toHaveText('Estimado')
  await expect(card).toContainText('confianza baja')
  await expect(card.locator('.ink-note.allergy')).toHaveText(/pigmentos rojos.*prueba de parche/)

  await page.locator('#open-inks-page').tap()
  const dialog = page.getByRole('dialog', { name: 'Mis tintas' })
  await dialog.getByLabel('Buscar').fill('Heavy Flow')
  const row = dialog.locator('#inks-list li').filter({ hasText: 'Heavy Flow' })
  await expect(row.getByRole('checkbox')).toBeChecked()
  await expect(row.getByRole('checkbox')).toBeDisabled()
  await expect(row.locator('.swatch')).toHaveCSS('background-color', 'rgb(194, 31, 46)')
  await expect(row.getByText('Estimado', { exact: true })).toBeVisible()
  await expect(row).not.toContainText(/por confirmar/i)
})

test('las copias antiguas con un extra que comparte id conservan el bote del pedido al reabrir', async ({ page }) => {
  await open(page)
  page.on('dialog', (dialog) => void dialog.accept())
  for (const { file, hex, label, allergy } of [
    { file: 'heavy-flow-pedido', hex: '#C21F2E', label: 'Heavy Flow', allergy: true },
    { file: 'eclipse-black-pedido', hex: '#151515', label: 'Black Tattoofarbe', allergy: false },
  ]) {
    await page.locator('#project-file').setInputFiles(path.resolve('tests/fixtures/a980a6c-' + file + '.json'))
    await expect(page.locator('#file-detail')).toContainText(file + '.png')
    await saved(page)
    await page.reload()
    await expect(page.locator('#file-detail')).toContainText(file + '.png')
    await expect(status(page)).toHaveText('Hecha')
    await expect(cap(page)).toHaveValue('cap-1')
    const card = page.locator('#cards-list .ink-card[data-kind=propia]').filter({ hasText: 'Tu elección' })
    await expect(card).toHaveAttribute('data-hex', hex)
    await expect(card).toContainText(label)
    await expect(card.locator('.ink-note.allergy')).toHaveCount(allergy ? 1 : 0)
    await expect(page.locator('#session-log')).toContainText(label)
    await expect(page.locator('#session-log')).not.toContainText('color por confirmar')
    await step(page, 1).tap()
  }
})

test('Heavy Flow conserva la elección y la receta al importar una colisión, desmarcar el bote y reabrir', async ({ page }) => {
  const image = new PNG({ width: 80, height: 80 })
  for (let i = 0; i < image.data.length; i += 4) image.data.set(i < image.data.length / 2 ? [194, 31, 46, 255] : [196, 118, 23, 255], i)
  const legacy = { id: 'ink-heavy-flow', brand: 'Quantum Gold Label', name: 'Heavy Flow', role: 'negro', origin: 'imported' } as const
  const quantum = { ...legacy, id: 'ink-quantum-gold-label-heavy-flow' }
  const studio = { ...legacy, brand: 'Estudio' }
  const at = '2026-12-05T10:00:00.000Z'
  const label = 'Quantum Gold Label Heavy Flow · color por confirmar'
  await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }))
  await open(page)
  await page.locator('#image-input').setInputFiles({ name: 'Control rojo y naranja.png', mimeType: 'image/png', buffer: PNG.sync.write(image) })
  await saved(page)
  await step(page, 1).tap()
  const exported = page.waitForEvent('download')
  await page.locator('#export-project').tap()
  const backup = await exported
  const file = JSON.parse(await readFile((await backup.path())!, 'utf8'))
  const { palette, fragments }: FragmentMap = file.map
  const red = fragments.find(({ paletteIndex }) => palette[paletteIndex].hex === '#C21F2E')!
  const orange = fragments.find(({ paletteIndex }) => palette[paletteIndex].hex === '#C47617')!
  async function importProject(name: string, extras: (typeof legacy | typeof quantum | typeof studio)[]) {
    const text = JSON.stringify({ ...file, image: { ...file.image, name }, inventory: { extras } })
    page.once('dialog', (dialog) => void dialog.accept())
    await page.locator('#project-file').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(text) })
    await expect(page.locator('#file-detail')).toContainText(name)
    await saved(page)
  }
  await importProject('Inventario antiguo.png', [legacy])

  Object.assign(file.project, {
    selectedId: red.id,
    caps: [{ id: 'cap-1', name: 'Cap rojo', fillMl: 0.8, capacityMl: 1, inkId: quantum.id }],
    progress: { [red.id]: { status: 'hecho', capId: 'cap-1', assignment: { kind: 'bote', itemId: quantum.id, label, at } } },
    log: [{
      at, action: 'hecho', layer: orange.paletteIndex, hex: '#C47617', zoneIds: [orange.id],
      ink: { label: '2 Gold Member + 1 Heavy Flow', components: [{ id: 'ink-quagl30-golmem', parts: 2 }, { id: quantum.id, parts: 1 }] },
    }],
  })
  await importProject('Rojo y naranja.png', [quantum, studio])
  await expect(page.locator('#cards-list .ink-card[data-kind=propia]').filter({ hasText: 'Tu elección' })).toHaveAttribute('data-hex', '#C21F2E')
  const panel = page.locator('#inventory-panel')
  await panel.locator('summary').first().tap()
  await panel.getByLabel('Buscar por SKU o nombre').fill('Heavy Flow')
  const heavy = panel.locator('input[value="ink-heavy-flow"]')
  await expect(heavy.locator('..')).toContainText('Quantum Gold Label Heavy Flow')
  await expect(panel.getByRole('checkbox', { name: 'Estudio Heavy Flow' })).toBeChecked()
  await heavy.uncheck()
  await expect(page.locator('#save-state')).toHaveText('Disponibilidad guardada en este dispositivo')
  await page.reload()
  await expect(page.locator('#file-detail')).toContainText('Rojo y naranja.png')
  const redCard = page.locator(`#cards-list > li[data-index="${red.paletteIndex}"] .ink-card[data-kind=propia]`)
  await expect(redCard).toHaveAttribute('data-hex', '#C21F2E')
  await expect(redCard).toContainText('Tu elección')
  await expect(redCard.locator('.ink-note.allergy')).toBeVisible()
  const orangeCard = page.locator(`#cards-list > li[data-index="${orange.paletteIndex}"]`)
  const mix = orangeCard.locator('.mix-card[data-assigned=true]')
  await expect(mix.locator('.ink-note.allergy')).toBeVisible()
  await expect(mix.getByRole('listitem').filter({ hasText: 'Heavy Flow' }).locator('.mix-dot')).toHaveCSS('background-color', 'rgb(194, 31, 46)')

  await page.evaluate(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (line, ...args) {
      const { dataset } = document.documentElement
      dataset.pngText = `${dataset.pngText ?? ''} ${line}`
      fillText.call(this, line, ...args)
    }
  })
  const downloaded = page.waitForEvent('download')
  await orangeCard.locator('.ink-card[data-kind=propia] .ink-save').tap()
  const download = await downloaded
  const png = PNG.sync.read(await readFile((await download.path())!))
  expect(png.width).toBeGreaterThan(0)
  await expect(page.locator('html')).toHaveAttribute('data-png-text', /pigmentos rojos.*prueba de parche/)
})

test('mezcla por gotas en un caso controlado: un naranja entre dos tintas propias', async ({ page }) => {
  // Naranja = media en CIELAB de Barcelona Red (#C41E3A) y Faryel Yellow (#E8C84A), dos botes propios.
  const [red, yellow] = ['#C41E3A', '#E8C84A'].map((hex) => rgbToLab(...hexToRgb(hex)))
  const orange = hexToRgb(labToHex({ l: (red.l + yellow.l) / 2, a: (red.a + yellow.a) / 2, b: (red.b + yellow.b) / 2 }))
  const image = new PNG({ width: 300, height: 300 })
  image.data.fill(255)
  for (let y = 60; y < 240; y++) for (let x = 60; x < 240; x++) image.data.set([...orange, 255], (y * 300 + x) * 4)
  await open(page)
  await page.locator('#image-input').setInputFiles({ name: 'Naranja de control.png', mimeType: 'image/png', buffer: PNG.sync.write(image) })
  const mix = page.locator('#cards-list .mix-card').first()
  await expect(mix).toBeVisible()
  await expect(mix.locator('.mix-recipe')).toHaveText(/^\d gotas? .+ \+ \d gotas? .+ = \d gotas · Mezcla$/)
  await expect(mix.locator('.mix-gain')).toHaveText(/^Mejora ΔE \d+,\d → \d+,\d frente a la mejor tinta sola$/)
  expect(Number(await mix.getAttribute('data-from')) - Number(await mix.getAttribute('data-to'))).toBeGreaterThanOrEqual(2)
  expect(Number(await mix.getAttribute('data-to'))).toBeLessThan(3)
})

test('si el catálogo no se puede cargar: error con «Reintentar» en las cartas, sin bucle de recargas', async ({ page }) => {
  // Sin conexión (o con un fragmento caducado tras publicar): el fragmento del catálogo falla.
  let requests = 0
  let offline = true
  await page.route(/catalogo-killer-ink-completo-[^/]*\.js$/, (route) => {
    requests++
    return offline ? route.abort('internetdisconnected') : route.continue()
  })
  await open(page)
  await page.getByRole('button', { name: 'Ejemplo a color' }).tap()
  await expect(page.locator('#palette .layer-title').first()).toBeVisible()
  const origin = page.locator('#cards-origin')
  await expect(origin).toContainText('No se pudo cargar el catálogo')
  // El error llega también a cada carta (no se queda en «Cargando catálogo…»).
  await expect(page.locator('#cards-list .zone-buy-note').first()).toContainText('No se pudo cargar el catálogo')
  await expect(page.locator('#cards-list')).not.toContainText('Cargando')
  // Sin bucle: la app no vuelve a pedirlo sola.
  const first = requests
  expect(first).toBeLessThanOrEqual(1)
  await page.waitForTimeout(1500)
  expect(requests).toBe(first)
  // Entrar en «Con tintas» tampoco reintenta: muestra el error y «Reintentar».
  await page.getByRole('group', { name: 'Vista del dibujo' }).getByRole('button', { name: 'Con tintas' }).tap()
  await page.getByRole('group', { name: 'Pintar con' }).getByRole('button', { name: /^Con el catálogo/ }).tap()
  await expect(page.locator('#compare-score')).toContainText('No se pudo cargar el catálogo')
  await expect(page.locator('#compare-score').getByRole('button', { name: /^Reintentar/ })).toBeVisible()
  expect(requests).toBe(first)

  // Con conexión, «Reintentar» lo carga (o, si el navegador recuerda el fallo del módulo, pide recargar).
  offline = false
  await origin.getByRole('button', { name: /^Reintentar/ }).tap()
  await expect(origin).toContainText(/Catálogo de Killer Ink: \d+ tintas|recarga la página/)
  if (/recarga la página/.test((await origin.textContent())!)) {
    await page.reload()
    await expect(origin).toContainText(/Catálogo de Killer Ink: \d+ tintas/)
  }
  await expect(page.locator('#compare-score')).toContainText(/Fidelidad: ΔE medio \d+,\d/)
  await expect(page.locator('#cards-list')).not.toContainText('No se pudo cargar')
})

// Auditoría 2026-12-05, B9 y sugerencia 4: todos los desplegables visibles miden al menos 44 px de alto
// (en iPhone el «Registro de esta sesión» medía 22 px), en la página y en el cuentagotas.
test('tamaños táctiles: todos los desplegables visibles miden al menos 44 px', async ({ page }) => {
  const small = () => page.evaluate(() => [...document.querySelectorAll('summary')]
    .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
    .map((el) => ({ text: el.textContent!.trim().slice(0, 40), height: el.getBoundingClientRect().height }))
    .filter(({ height }) => height < 43.5))
  await open(page)
  await page.locator('#example-button').tap()
  await expect(page.locator('#palette button').first()).toBeVisible()
  await saved(page)
  expect(await small()).toEqual([])
  await openDropper(page)
  const dialog = page.getByRole('dialog', { name: 'Cuentagotas' })
  await expect(dialog.locator('#layer-session-log-box > summary')).toBeVisible()
  expect(await small()).toEqual([])
})
