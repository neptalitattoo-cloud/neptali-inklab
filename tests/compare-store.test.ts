// ComparisonStore: carga diferida del catálogo (con error y reintento) y caché del lienzo recoloreado.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import { hexToRgb, rgbToLab } from '../src/core/color-space'
import { parseCatalog } from '../src/core/compare'
import { MIX_PRESETS, OWNED_ITEMS } from '../src/core/inventory'
import { DEFAULT_CAMERA, DEFAULT_SETTINGS, PROJECT_VERSION, type Project } from '../src/core/model'
import { applicationOrder } from '../src/core/order'
import { buildMap } from '../src/core/segment'

const loadFullCatalog = vi.hoisted(() => vi.fn())
// loadCatalogSets: los sets de fábrica (nuevo, opcional en el JSON); aquí no hay ninguno.
vi.mock('../src/core/catalog-full', () => ({ loadFullCatalog, loadCatalogSets: async () => [] }))

const { ComparisonStore } = await import('../src/compare-view')

/** Lienzo 2D mínimo: guarda el último ImageData pintado. */
class FakeCanvas {
  painted?: Uint8ClampedArray
  imagesCreated = 0
  constructor(public width: number, public height: number, private pixels = new Uint8ClampedArray(width * height * 4)) {}
  getContext() {
    return {
      getImageData: () => ({ data: this.pixels.slice() }),
      createImageData: (width: number, height: number) => {
        this.imagesCreated++
        return { width, height, data: new Uint8ClampedArray(width * height * 4) }
      },
      putImageData: (image: { data: Uint8ClampedArray }) => { this.painted = image.data.slice() },
    }
  }
}

const created: FakeCanvas[] = []

beforeEach(() => {
  created.length = 0
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = new FakeCanvas(0, 0)
      created.push(canvas)
      return canvas
    },
  })
  loadFullCatalog.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

function fixture() {
  // Un rojo y un azul, dos píxeles cada uno.
  const colors = ['#C41E3A', '#C41E3A', '#2E6DB5', '#2E6DB5']
  const data = Uint8ClampedArray.from(colors.flatMap((hex) => [...hexToRgb(hex), 255]))
  const map = buildMap({ data, width: 4, height: 1 }, 'color', { ...DEFAULT_SETTINGS, minAreaMm2: 0 }, 7)
  const rows = applicationOrder(map)
  const project: Project = {
    version: PROJECT_VERSION, mode: 'color', settings: DEFAULT_SETTINGS, widthCm: 7,
    original: { name: 'prueba.png', blob: new Blob() }, view: 'mapa', camera: DEFAULT_CAMERA,
    map, selectedId: null, progress: {}, customInks: [], caps: [], log: [],
  }
  const raster = new FakeCanvas(4, 1, data) as unknown as HTMLCanvasElement
  const red = rows.find(({ entry }) => entry.kind === 'color' && entry.lab.a > 30)!
  const redPixel = colors.indexOf('#C41E3A')
  return { map, rows, project, raster, red, redPixel }
}

const pixelOf = (canvas: HTMLCanvasElement | undefined, i: number) => [...(canvas as unknown as FakeCanvas).painted!.slice(i * 4, i * 4 + 4)]

describe('Carga del catálogo', () => {
  it('si falla, guarda el error, avisa una vez y no reintenta solo aunque un oyente vuelva a pedirlo (sin bucle)', async () => {
    const store = new ComparisonStore()
    const listener = vi.fn()
    // Como main.ts antes: cada aviso volvía a pintar y a pedir el catálogo.
    store.onChange(() => {
      listener()
      void store.load()
    })
    loadFullCatalog.mockRejectedValue(new Error('Failed to fetch dynamically imported module'))
    await store.load()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(loadFullCatalog).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.ready).toBe(false)
    expect(store.error).toMatch(/^No se pudo cargar el catálogo\. .*Failed to fetch/)
    // Más peticiones (entrar en «Con tintas», abrir el cuentagotas): tampoco reintentan.
    await store.load()
    expect(loadFullCatalog).toHaveBeenCalledTimes(1)
  })

  it('«Reintentar» vuelve a pedirlo; si llega, quita el error y avisa', async () => {
    const store = new ComparisonStore()
    const listener = vi.fn()
    store.onChange(listener)
    loadFullCatalog.mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
    await store.load()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.error).not.toMatch(/recarga/)
    // Si «Reintentar» también falla, se aconseja recargar la página.
    loadFullCatalog.mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
    await store.retry()
    expect(store.error).toMatch(/Si sigue fallando, recarga la página\.$/)
    expect(listener).toHaveBeenCalledTimes(3)

    const catalog = parseCatalog(catalogSource)
    loadFullCatalog.mockResolvedValueOnce(catalog)
    await store.retry()
    expect(store.ready).toBe(true)
    expect(store.error).toBeUndefined()
    expect(store.catalog).toBe(catalog)
    // Aviso al quitar el error (la interfaz vuelve a «Cargando…») y al llegar el catálogo.
    expect(listener).toHaveBeenCalledTimes(5)
    expect(store.brands().length).toBeGreaterThan(0)
    // Ya cargado: no se vuelve a pedir.
    await store.load()
    await store.retry()
    expect(loadFullCatalog).toHaveBeenCalledTimes(3)
  })

  it('dos peticiones simultáneas comparten la misma descarga', async () => {
    const store = new ComparisonStore()
    loadFullCatalog.mockResolvedValue(parseCatalog(catalogSource))
    await Promise.all([store.load(), store.load()])
    expect(loadFullCatalog).toHaveBeenCalledTimes(1)
  })
})

describe('Lienzo recoloreado', () => {
  it('marcar «Hecho» con otra tinta o desmarcar un bote cambia el lienzo de Mis tintas', () => {
    const { project, rows, raster, red, redPixel } = fixture()
    const store = new ComparisonStore()
    store.update(project, raster, rows, OWNED_ITEMS)
    const first = store.canvas('mis-tintas', false)!
    expect(pixelOf(first, redPixel)).toEqual([...hexToRgb('#C41E3A'), 255])
    // Sin cambios: el mismo lienzo, sin repintar.
    const painted = (first as unknown as FakeCanvas).painted
    expect(store.canvas('mis-tintas', false)).toBe(first)
    expect((first as unknown as FakeCanvas).painted).toBe(painted)

    // «Hecho» con Nice Blue: la capa roja pasa a azul.
    const blue = OWNED_ITEMS.find(({ sku }) => sku === 'RADEVO30-NICBLU')!
    const done = {
      ...project,
      log: [{
        action: 'hecho' as const, layer: 1, hex: red.entry.hex, grayValue: null, zoneIds: red.zoneIds, at: '2026-12-05T10:00:00.000Z',
        ink: { label: 'Nice Blue', components: [{ id: blue.id, parts: 1 }] },
      }],
    }
    store.update(done, raster, rows, OWNED_ITEMS)
    const afterDone = store.canvas('mis-tintas', false)!
    expect(afterDone).toBe(first) // un solo lienzo, repintado
    expect(pixelOf(afterDone, redPixel)).toEqual([...hexToRgb(blue.approxHex!), 255])
    expect(store.layer(red.index)!.mine).toMatchObject({ label: 'Nice Blue', assigned: true })

    // Desmarcar Barcelona Red (sin «Hecho»): la capa roja usa otra tinta.
    const withoutRed = OWNED_ITEMS.filter(({ sku }) => sku !== 'RADEVO30-BARRED')
    store.update(project, raster, rows, withoutRed)
    const afterUncheck = store.canvas('mis-tintas', false)!
    expect(pixelOf(afterUncheck, redPixel)).not.toEqual([...hexToRgb('#C41E3A'), 255])
    expect(store.layer(red.index)!.mine.label).not.toBe('Barcelona Red')

    // Un lavado anotado también se pinta (mezcla aproximada, no el bote).
    const wash = MIX_PRESETS[1]
    store.update({
      ...project,
      log: [{ ...done.log[0], ink: { label: wash.name, components: [{ id: wash.blackId, parts: 1 }, { id: wash.solutionId, parts: 2 }] } }],
    }, raster, rows, OWNED_ITEMS)
    const [r, g, b] = pixelOf(store.canvas('mis-tintas', false), redPixel)
    expect(r === g && g === b).toBe(true)
    expect(rgbToLab(r, g, b).l).toBeGreaterThan(30)
  })

  it('guarda un solo lienzo y un solo ImageData, y release() los libera', async () => {
    const { project, rows, raster } = fixture()
    const store = new ComparisonStore()
    loadFullCatalog.mockResolvedValue(parseCatalog(catalogSource))
    await store.load()
    store.update(project, raster, rows, OWNED_ITEMS)
    const mine = store.canvas('mis-tintas', false)!
    const catalog = store.canvas('catalogo', true)!
    expect(catalog).toBe(mine)
    expect(created).toHaveLength(1)
    expect(created[0].imagesCreated).toBe(1)
    store.canvas('mis-tintas', true)
    expect(created[0].imagesCreated).toBe(1)

    store.release()
    expect(mine.width).toBe(0)
    const again = store.canvas('mis-tintas', false)!
    expect(again).not.toBe(mine)
    expect(created).toHaveLength(2)
    // Otro mapa (imagen nueva) también libera el lienzo anterior.
    const next = fixture()
    store.update(next.project, next.raster, next.rows, OWNED_ITEMS)
    expect(again.width).toBe(0)
  })

  it('sin catálogo la vista Catálogo no tiene lienzo', () => {
    const { project, rows, raster } = fixture()
    const store = new ComparisonStore()
    store.update(project, raster, rows, OWNED_ITEMS)
    expect(store.canvas('catalogo', false)).toBeUndefined()
    expect(store.canvas('mis-tintas', false)).toBeDefined()
  })
})

describe('Cartas memorizadas por capa', () => {
  it('un cambio de progreso o registro sin otra elección devuelve las mismas cartas; otra elección rehace solo esa capa', () => {
    const { project, rows, raster, red } = fixture()
    const store = new ComparisonStore()
    store.update(project, raster, rows, OWNED_ITEMS)
    const first = store.cards()
    expect(first.length).toBeGreaterThan(1)
    // Marcar una zona en curso (otro objeto progress) sin elegir tinta: mismas cartas, mismo array.
    store.update({ ...project, progress: { [red.zoneIds[0]]: { status: 'en curso' } } as Project['progress'] }, raster, rows, OWNED_ITEMS)
    expect(store.cards()).toBe(first)

    // «Hecho» con un lavado en la capa roja: solo cambia su carta.
    const wash = MIX_PRESETS[1]
    const done = {
      ...project,
      log: [{
        action: 'hecho' as const, layer: 1, hex: red.entry.hex, grayValue: null, zoneIds: red.zoneIds, at: '2026-12-05T10:00:00.000Z',
        ink: { label: wash.name, components: [{ id: wash.blackId, parts: wash.blackParts }, { id: wash.solutionId, parts: wash.solutionParts }] },
      }],
    }
    store.update(done, raster, rows, OWNED_ITEMS)
    const second = store.cards()
    expect(second).not.toBe(first)
    for (const [i, card] of second.entries()) {
      if (card.index === red.index) {
        expect(card).not.toBe(first[i])
        expect(card.mix).toMatchObject({ assigned: true, mix: { name: 'Lavado medio' } })
      } else expect(card).toBe(first[i])
    }
    // Otras tintas disponibles: se rehacen todas.
    store.update(done, raster, rows, OWNED_ITEMS.slice(1))
    expect(store.cards().every((card, i) => card !== second[i])).toBe(true)
  })

  it('con el catálogo, los botes de los pedidos con carta oficial usan su color en toda la app (memorizado)', async () => {
    const store = new ComparisonStore()
    expect(store.colorReferences(OWNED_ITEMS)).toBe(OWNED_ITEMS)
    loadFullCatalog.mockResolvedValue(parseCatalog(catalogSource))
    await store.load()
    const references = store.colorReferences(OWNED_ITEMS)
    expect(references).not.toBe(OWNED_ITEMS)
    expect(store.colorReferences(OWNED_ITEMS)).toBe(references)
    expect(references.find(({ name }) => name === 'Light Pink 2')!.approxHex).toBe('#DC5C7F')
    expect(references.find(({ name }) => name === 'Barcelona Red')!.approxHex).toBe('#C41E3A') // estimado: se queda con el suyo
  })
})
