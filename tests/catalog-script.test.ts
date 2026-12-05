// Estimación de color por nombre de scripts/catalogo-killer-ink.mjs y forma del JSON recortado.
import { describe, expect, it } from 'vitest'
import { estimateColor, fitsFamily } from '../scripts/catalogo-killer-ink.mjs'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import { parseCatalog } from '../src/core/compare'

describe('Palabras clave por especificidad', () => {
  it('el modificador o color compuesto gana al color base', () => {
    expect(estimateColor('Mint Green', ['grun'])).toMatchObject({ keyword: 'mint', hex: '#9ED9B8', confidence: 'media' })
    expect(estimateColor('Gen-Z Blue Sky', ['blau'])).toMatchObject({ keyword: 'sky', confidence: 'media' })
    expect(estimateColor('Gen-Z 19 Color - Lemon Yellow', ['gelb'])).toMatchObject({ keyword: 'lemon', confidence: 'media' })
    expect(estimateColor('Lime Green', ['grun'])).toMatchObject({ keyword: 'lime', confidence: 'media' })
    expect(estimateColor('Jade Green', ['grun'])).toMatchObject({ keyword: 'jade', confidence: 'media' })
    // Entre palabras específicas, la más larga («light blue» frente a «sky»).
    expect(estimateColor('Light Blue Sky', ['blau']).keyword).toBe('light blue')
  })

  it('solo un color base genérico: confianza baja (salvo negro y blanco en su familia)', () => {
    expect(estimateColor('Red', ['rot'])).toMatchObject({ keyword: 'red', confidence: 'baja' })
    expect(estimateColor('Light Green 1 v2', ['grun'])).toMatchObject({ keyword: 'light green', confidence: 'media' })
    expect(estimateColor('Dark Purple 2', ['violett'])).toMatchObject({ keyword: 'purple', confidence: 'baja' })
    expect(estimateColor('Dynamic Union Black', ['schwarz'])).toMatchObject({ keyword: 'black', hex: '#151515', confidence: 'media' })
    expect(estimateColor('Bitchin White', ['weiss'])).toMatchObject({ keyword: 'white', confidence: 'media' })
    expect(estimateColor('Hi Papi', ['rosa'])).toMatchObject({ keyword: null, hex: '#EE7EA8', confidence: 'baja' })
  })

  it('si la palabra contradice la familia de la tienda, mezcla hacia la familia y baja la confianza', () => {
    const alone = estimateColor('Mint Breeze', ['blau'])
    expect(alone).toMatchObject({ keyword: 'mint', contradicts: true, confidence: 'baja', family: 'blau' })
    expect(alone.hex).not.toBe('#9ED9B8')
    // Con varias familias se queda con la que cabe, aunque no sea la primera por orden alfabético.
    expect(estimateColor('Mint Breeze', ['blau', 'grun'])).toMatchObject({ keyword: 'mint', contradicts: false, family: 'grun', hex: '#9ED9B8' })
    // Una palabra específica que no cabe cede ante una que sí («Ocean Green» en verde).
    expect(estimateColor('Ocean Green', ['grun'])).toMatchObject({ keyword: 'green', family: 'grun' })
    // Los greywashes caben en la familia negra de la tienda.
    expect(estimateColor('Victor Portugal Soft', ['schwarz'])).toMatchObject({ contradicts: false, confidence: 'media' })
    expect(fitsFamily('#11807F', 'blau')).toBe(true) // turquesa en azul
    expect(fitsFamily('#9ED9B8', 'blau')).toBe(false) // menta en azul
    expect(fitsFamily('#C21F2E', 'schwarz')).toBe(false)
  })
})

describe('JSON recortado del catálogo', () => {
  const catalog = parseCatalog(catalogSource)

  it('guarda todas las familias de la tienda, la principal primero, y no lleva precios', () => {
    expect(JSON.stringify(catalogSource)).not.toMatch(/price|€|\beur\b/i)
    for (const raw of catalogSource.inks) expect(Array.isArray(raw.families) && raw.families.length > 0).toBe(true)
    const breeze = catalog.find((ink) => ink.brand === 'The Inked Army' && ink.name === 'Mint Breeze')!
    expect(breeze.families).toEqual(['grun', 'blau'])
    expect(breeze.family).toBe('grun')
    const mint = catalog.find((ink) => ink.brand === 'Unistar Colours' && ink.name === 'Mint Green')!
    // Unistar publica sus hex: la carta oficial sustituye a la estimación por el nombre («mint» = #9ED9B8).
    expect(mint.approxHex).toBe('#B0D9C6')
  })

  it('acepta el formato antiguo con una sola `family`', () => {
    const [ink] = parseCatalog({ inks: [{ id: 'x', brand: 'B', name: 'N', family: 'rot', approxHex: '#C21F2E' }] })
    expect(ink).toMatchObject({ family: 'rot', families: ['rot'], confidence: 'media' })
  })
})
