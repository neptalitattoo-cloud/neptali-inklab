import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'
import { PNG } from 'pngjs'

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

async function tapMotif(page: Page, x: number, y: number, width = 640, height = 640) {
  const canvas = page.locator('#motif')
  await canvas.scrollIntoViewIfNeeded()
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('No se encontró el lienzo.')
  const padding = bounds.width < 500 ? 22 : 36
  const scale = Math.min((bounds.width - 2 * padding) / width, (bounds.height - 2 * padding) / height)
  await page.touchscreen.tap(
    bounds.x + bounds.width / 2 + (x - width / 2) * scale,
    bounds.y + bounds.height / 2 + (y - height / 2) * scale,
  )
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
  await page.getByLabel('Catálogo de referencia').selectOption({ label: 'IAMINK SUMI 2' })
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
const saved = (page: Page) => expect(page.locator('#save-state')).toHaveText('Guardado en este dispositivo')

test('PNG y sombras independientes con el mismo cap, recarga y proyecto nuevo', async ({ page }) => {
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await expect(page.locator('#palette-count')).toHaveText('5 tonos en uso')
  await step(page, 1).tap()
  await expect(page.getByLabel('Ancho del tatuaje (cm)')).toHaveValue('7')
  await step(page, 2).tap()
  await expect(page.getByLabel('Cuántos tonos')).toHaveValue('5')
  await page.getByRole('button', { name: 'Dibujo original', exact: true }).tap()
  await tapMotif(page, 172, 190)
  await expect(id(page)).toHaveText('F-0001')
  await page.getByRole('button', { name: 'Mapa', exact: true }).tap()
  await expect(id(page)).toHaveText('F-0001')
  await expect(page.locator('#fragment-tone')).toHaveText('gris 5 de 10')
  await expect(page.locator('#fragment-area')).toHaveText('267,97 mm²')

  await startCap(page, 'Cap de sombra')
  await page.getByLabel('Llenado (ml)').fill('1.01')
  await page.getByLabel('Catálogo de referencia').selectOption({ label: 'IAMINK SUMI 2' })
  await page.getByRole('button', { name: 'Guardar cap' }).tap()
  await expect(page.locator('#cap-error')).toHaveText('El llenado supera la capacidad útil.')
  await page.getByLabel('Llenado (ml)').fill('0.8')
  await saveCatalogCap(page)
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#fragment-ink')).toHaveText('Tinta · IAMINK SUMI 2')

  await tapMotif(page, 470, 190)
  await expect(id(page)).toHaveText('F-0002')
  await expect(page.locator('#fragment-tone')).toHaveText('gris 5 de 10')
  await cap(page).selectOption({ label: 'Cap de sombra' })
  await tapMotif(page, 172, 190)
  await page.getByRole('button', { name: 'Terminado', exact: true }).tap()
  await expect(status(page)).toHaveText('Terminado')
  await expect(completion(page)).toHaveText('Terminadas 1 de 6 zonas')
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
  await expect(status(page)).toHaveText('Terminado')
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
  await open(page)
  const checklist = page.getByRole('navigation', { name: 'Guía de cinco pasos' })
  await expect(checklist.locator('button')).toHaveText([
    '1 Cargar dibujo', '2 Elegir grises o color', '3 Tocar una zona', '4 Asignar cap/tinta', '5 Marcar terminado',
  ], { useInnerText: true })
  await expect(step(page, 1)).toHaveAttribute('aria-current', 'step')
  await expect(advanced(page)).toHaveJSProperty('open', false)
  await expect(cleanup(page)).toBeHidden()

  const example = page.getByRole('button', { name: 'Cargar ejemplo' })
  await expect(example).toBeInViewport({ ratio: 1 })
  await screenshot(page, info, '01-inicio')
  await example.tap()
  await expect(page.locator('#file-detail')).toHaveText('payasa_chicana.jpg · 864 × 1152 px')
  await expect(page.locator('#palette-count')).toHaveText('5 tonos en uso')
  await expect(step(page, 1).locator('.step-check')).toBeVisible()
  await expect(step(page, 2)).toHaveAttribute('aria-current', 'step')
  await expect(page.getByLabel('Cuántos tonos')).toHaveValue('5')
  await expect(page.getByRole('progressbar')).toBeInViewport({ ratio: 1 })
  await expect(completion(page)).toHaveText(/^Terminadas 0 de [1-9]\d* zonas$/)
  const cleanedText = (await completion(page).textContent())!
  const cleanedCount = Number(cleanedText.match(/de (\d+) zonas/)![1])
  await saved(page)
  await screenshot(page, info, '02-ejemplo-cargado')

  const chooseZone = page.getByRole('button', { name: 'Elegir una zona' })
  await expect(chooseZone).toBeInViewport({ ratio: 1 })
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

  await tapMotif(page, 498, 577, 864, 1152)
  await expect(id(page)).toHaveText(/^F-\d+$/)
  const cheek = (await id(page).textContent())!
  await expect(page.locator('#fragment-tone')).toHaveText(/^gris (0|2,5) de 10$/)
  await expect(step(page, 4)).toHaveAttribute('aria-current', 'step')
  await expect(step(page, 3).locator('.step-check')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Nuevo cap' })).toBeInViewport({ ratio: 1 })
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

  const finished = page.getByRole('button', { name: 'Terminado', exact: true })
  await expect(finished).toBeInViewport({ ratio: 1 })
  await page.getByRole('button', { name: 'Trabajando', exact: true }).tap()
  await expect(status(page)).toHaveText('Trabajando')
  await finished.tap()
  await expect(status(page)).toHaveText('Terminado')
  await expect(step(page, 5).locator('.step-check')).toBeVisible()
  await expect(completion(page)).toHaveText(`Terminadas 1 de ${cleanedCount} zonas`)
  await expect(page.getByRole('progressbar')).not.toHaveJSProperty('value', 0)
  await saved(page)
  await screenshot(page, info, '04-zona-terminada')

  await tapMotif(page, 616, 358, 864, 1152)
  await expect(id(page)).not.toHaveText(cheek)
  await expect(page.locator('#fragment-tone')).toHaveText(/^gris (7,5|10) de 10$/)
  await expect(status(page)).toHaveText('Pendiente')
  await expect(cap(page)).toHaveValue('')
  await expect(completion(page)).toHaveText(`Terminadas 1 de ${cleanedCount} zonas`)
  await tapMotif(page, 498, 577, 864, 1152)
  await expect(id(page)).toHaveText(cheek)
  await saved(page)

  await page.reload()
  await expect(id(page)).toHaveText(cheek)
  await expect(status(page)).toHaveText('Terminado')
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#assigned-ink')).toContainText('0,60 ml')
  await expect(completion(page)).toHaveText(`Terminadas 1 de ${cleanedCount} zonas`)
  await expect(advanced(page)).toHaveJSProperty('open', false)
  await screenshot(page, info, '05-sesion-restaurada')

  await page.getByRole('button', { name: 'Siguiente zona pendiente' }).tap()
  await expect(id(page)).not.toHaveText(cheek)
  await expect(status(page)).toHaveText('Pendiente')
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
  await expect(page.locator('#palette-count')).toHaveText('3 colores en uso')
  await expect(page.locator('#palette li')).toHaveText(['#24272A', '#3D8C82', '#D84C41'])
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
  await page.getByRole('button', { name: 'Terminado', exact: true }).tap()
  await saved(page)
  await page.reload()
  await expect(id(page)).toHaveText(red!)
  await expect(status(page)).toHaveText('Terminado')
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#fragment-ink')).toHaveText('Tinta · Rojo de referencia · #D84C41')
  await expect(page.getByLabel('Ignorar blanco del papel')).toBeChecked()
  await screenshot(page, info, '06-color')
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
  await expect(page.locator('#palette-count')).toHaveText('2 tonos en uso')
  await saved(page)
  await page.reload()
  await expect(detail).toHaveText('Orientación 6.jpg · 60 × 100 px')
})

test('el ancho vuelve a limpiar el mapa y pide confirmación si se perdería trabajo', async ({ page }) => {
  await open(page)
  const image = new PNG({ width: 64, height: 64 })
  image.data.fill(255)
  image.data.set([0, 0, 0, 255], (32 * 64 + 32) * 4)
  await page.locator('#image-input').setInputFiles({
    name: 'Mota de control.png', mimeType: 'image/png', buffer: PNG.sync.write(image),
  })
  await expect(completion(page)).toHaveText('Terminadas 0 de 2 zonas')
  await tapMotif(page, 32.5, 32.5, 64, 64)
  await expect(id(page)).toHaveText('F-0002')
  await step(page, 5).tap()
  await page.getByRole('button', { name: 'Terminado', exact: true }).tap()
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
  await expect(completion(page)).toHaveText('Terminadas 1 de 2 zonas')
  await expect(id(page)).toHaveText('F-0002')

  const accepted = page.waitForEvent('dialog').then((dialog) => dialog.accept())
  await width.fill('2')
  await width.press('Tab')
  await accepted
  await expect(width).toHaveValue('2')
  await expect(completion(page)).toHaveText('Terminadas 0 de 1 zona')
  await expect(id(page)).toBeHidden()
  await saved(page)
  await page.reload()
  await expect(completion(page)).toHaveText('Terminadas 0 de 1 zona')
})
