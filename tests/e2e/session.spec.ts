import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'
import { PNG } from 'pngjs'

async function open(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Importar imagen' })).toBeEnabled()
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

async function tapMotif(page: Page, x: number, y: number) {
  const canvas = page.locator('#motif')
  await canvas.scrollIntoViewIfNeeded()
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('No se encontró el lienzo.')
  const padding = bounds.width < 500 ? 22 : 36
  const side = Math.min(bounds.width, bounds.height) - 2 * padding
  await page.touchscreen.tap(
    bounds.x + (bounds.width - side) / 2 + x / 640 * side,
    bounds.y + (bounds.height - side) / 2 + y / 640 * side,
  )
}

async function screenshot(page: Page, info: TestInfo, frame: string) {
  const directory = process.env.INKLAB_SCREENSHOTS
  const filename = frame + '-' + info.project.name + '.png'
  if (directory) await mkdir(directory, { recursive: true })
  await page.screenshot({ path: directory ? path.join(directory, filename) : info.outputPath(filename), fullPage: true })
}

async function startCap(page: Page, name: string) {
  await page.getByRole('button', { name: 'Crear cap' }).tap()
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
const saved = (page: Page) => expect(page.locator('#save-state')).toHaveText('Guardado en este dispositivo')

test('PNG y sombras independientes con el mismo cap, recarga y proyecto nuevo', async ({ page }) => {
  await open(page)
  await page.locator('#image-input').setInputFiles(grayFile())
  await expect(page.locator('#palette-count')).toHaveText('5 valores en uso')
  await expect(page.getByLabel('Ancho real')).toHaveValue('7')
  await expect(page.getByLabel('Máximo de valores')).toHaveValue('5')
  await page.getByRole('button', { name: 'Original', exact: true }).tap()
  await tapMotif(page, 172, 190)
  await expect(id(page)).toHaveText('F-0001')
  await page.getByRole('button', { name: 'Mapa', exact: true }).tap()
  await expect(id(page)).toHaveText('F-0001')
  await expect(page.locator('#fragment-tone')).toHaveText('5 / 10')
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
  await expect(page.locator('#fragment-tone')).toHaveText('5 / 10')
  await cap(page).selectOption({ label: 'Cap de sombra' })
  await tapMotif(page, 172, 190)
  await page.getByRole('button', { name: 'Hecho', exact: true }).tap()
  await expect(status(page)).toHaveText('hecho')
  await expect(page.locator('#completion-text')).toHaveText('Hechos 1 de 6 · 267,97 mm² completados')

  await tapMotif(page, 470, 190)
  await expect(status(page)).toHaveText('pendiente')
  await expect(cap(page)).toHaveValue('cap-1')
  await saved(page)
  await page.reload()
  await expect(id(page)).toHaveText('F-0002')
  await expect(status(page)).toHaveText('pendiente')
  await expect(cap(page)).toHaveValue('cap-1')
  await tapMotif(page, 172, 190)
  await expect(status(page)).toHaveText('hecho')
  await expect(cap(page)).toHaveValue('cap-1')
  await cap(page).selectOption('reserva')
  await expect(page.locator('#fragment-ink')).toHaveText('Tinta · Reserva de piel (0 ml)')
  await saved(page)

  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: 'Nuevo proyecto' }).tap()
  await expect(page.locator('#save-state')).toHaveText('Guardado local')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Importar imagen' })).toBeEnabled()
  await expect(page.locator('#motif')).toBeHidden()
})

test('demostración gris y fórmula en la ficha', async ({ page }, info) => {
  await open(page)
  await screenshot(page, info, '01-inicio')
  await page.getByRole('button', { name: 'Probar con un motivo de ejemplo' }).tap()
  await expect(page.locator('#palette-count')).toHaveText('5 valores en uso')
  await saved(page)
  await screenshot(page, info, '02-mapa-grises-5-valores')
  await tapMotif(page, 455, 364)
  await expect(id(page)).toHaveText(/^F-\d+$/)
  const fragmentId = await id(page).textContent()
  await startCap(page, 'Cap de sombra')
  await page.locator('#cap-source').selectOption('formula')
  await page.getByLabel('Negro', { exact: true }).fill('Negro de ejemplo')
  await page.getByLabel('Diluyente', { exact: true }).fill('Solución de ejemplo')
  await page.locator('#ingredient-parts-2').fill('3')
  await expect(page.locator('#cap-output')).toHaveText('Negro de ejemplo · 0,20 ml / Solución de ejemplo · 0,60 ml')
  await page.getByRole('button', { name: 'Guardar cap' }).tap()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(cap(page)).toHaveValue('cap-1')
  await saved(page)
  await screenshot(page, info, '03-fragmento-con-cap')
  await page.getByRole('button', { name: 'En curso', exact: true }).tap()
  await expect(status(page)).toHaveText('en curso')
  await page.getByRole('button', { name: 'Hecho', exact: true }).tap()
  await expect(status(page)).toHaveText('hecho')
  await saved(page)
  await screenshot(page, info, '04-fragmento-hecho')
  await page.reload()
  await expect(id(page)).toHaveText(fragmentId!)
  await expect(status(page)).toHaveText('hecho')
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#fragment-ink')).toContainText('0,60 ml')
  await screenshot(page, info, '05-sesion-restaurada')
})

test('color conserva el punto carbón y restaura la tinta manual', async ({ page }, info) => {
  await open(page)
  await page.getByRole('button', { name: 'Color', exact: true }).tap()
  await page.getByLabel('Máximo de colores').selectOption('3')
  await page.getByLabel('Ignorar blanco del papel').check()
  await page.locator('#image-input').setInputFiles(path.resolve('test-assets/Control_tres_colores.png'))
  await expect(page.locator('#palette-count')).toHaveText('3 colores en uso')
  await expect(page.locator('#palette li')).toHaveText(['#24272A', '#3D8C82', '#D84C41'])
  await tapMotif(page, 130, 170)
  await expect(page.locator('#fragment-tone')).toHaveText('#24272A')
  const circle = await id(page).textContent()
  await tapMotif(page, 392, 424)
  await expect(page.locator('#fragment-tone')).toHaveText('#24272A')
  await expect(id(page)).not.toHaveText(circle!)
  await tapMotif(page, 525, 500)
  await expect(page.locator('#fragment-tone')).toHaveText('#D84C41')
  const red = await id(page).textContent()
  await startCap(page, 'Cap rojo')
  await page.locator('#cap-source').selectOption('color')
  await page.getByLabel('Nombre de la tinta').fill('Rojo de referencia')
  await page.getByLabel('Hex de referencia digital').fill('#D84C41')
  await page.getByRole('button', { name: 'Guardar cap' }).tap()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByRole('button', { name: 'Hecho', exact: true }).tap()
  await saved(page)
  await page.reload()
  await expect(id(page)).toHaveText(red!)
  await expect(status(page)).toHaveText('hecho')
  await expect(cap(page)).toHaveValue('cap-1')
  await expect(page.locator('#fragment-ink')).toHaveText('Tinta · Rojo de referencia · #D84C41')
  await expect(page.getByLabel('Ignorar blanco del papel')).toBeChecked()
  await screenshot(page, info, '06-modo-color')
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
  await expect(page.locator('#palette-count')).toHaveText('2 valores en uso')
  await saved(page)
  await page.reload()
  await expect(detail).toHaveText('Orientación 6.jpg · 60 × 100 px')
})
