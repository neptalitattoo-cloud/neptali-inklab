import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/core/model'
import { applicationOrder, layerStatus } from '../src/core/order'
import { buildMap } from '../src/core/segment'

const raster = (...pixels: Array<readonly [number, number, number, number]>) => ({
  data: Uint8ClampedArray.from(pixels.flat()), width: pixels.length, height: 1,
})

describe('Capas del mapa', () => {
  it('agrupa zonas desconectadas, calcula la proporción del dibujo visible y ordena de oscuro a claro', () => {
    const black = [0, 0, 0, 255] as const
    const white = [255, 255, 255, 255] as const
    const source = raster(black, white, black, [0, 0, 0, 0], white, white)
    const map = buildMap(source, 'grises', DEFAULT_SETTINGS, 7)
    expect(map.palette).toHaveLength(5)
    const layers = applicationOrder(map)
    expect(layers.map(({ entry }) => entry.hex)).toEqual(['#000000', '#FFFFFF'])
    expect(layers.map(({ share, zones }) => ({ share, zones }))).toEqual([
      { share: 0.4, zones: 2 }, { share: 0.6, zones: 2 },
    ])
    expect(layers.map(({ largestId }) => largestId)).toEqual(['F-0001', 'F-0004'])
  })

  it('cuenta los colores que sobreviven a la fusión perceptual y admite un máximo elegido', () => {
    const source = raster([216, 76, 65, 255], [217, 76, 65, 255], [0, 0, 0, 255], [220, 230, 249, 255])
    const automatic = applicationOrder(buildMap(source, 'color', DEFAULT_SETTINGS, 7))
    expect(automatic).toHaveLength(3)
    expect(automatic[1]).toMatchObject({ share: 0.5, zones: 1 })
    const limited = applicationOrder(buildMap(source, 'color', { ...DEFAULT_SETTINGS, colorLimit: 2 }, 7))
    expect(limited).toHaveLength(2)
  })

  it('considera hecha una capa cuando se completan todas sus zonas', () => {
    const source = raster([0, 0, 0, 255], [255, 255, 255, 255], [0, 0, 0, 255])
    const [dark] = applicationOrder(buildMap(source, 'grises', DEFAULT_SETTINGS, 7))
    const [left, right] = dark.zoneIds
    expect(layerStatus(dark, {})).toBe('pendiente')
    expect(layerStatus(dark, { [left]: { status: 'en curso' } })).toBe('en curso')
    expect(layerStatus(dark, { [left]: { status: 'hecho' } })).toBe('en curso')
    expect(layerStatus(dark, { [left]: { status: 'hecho' }, [right]: { status: 'hecho' } })).toBe('hecho')
  })
})
