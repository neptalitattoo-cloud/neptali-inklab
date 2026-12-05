// Fuentes oficiales (cartas, fotos, fichas de ingredientes) aplicadas por scripts/catalogo-killer-ink.mjs.
import { describe, expect, it } from 'vitest'
import { applyOfficial, resolveSets } from '../scripts/catalogo-killer-ink.mjs'
import catalogSource from '../src/core/catalogo-killer-ink-completo.json'
import official from '../scripts/fuentes-oficiales.json'

const base = () => [
  { id: 'a', brand: 'World Famous Limitless', name: 'Fire Red', families: ['rot'], approxHex: '#E02020', approxLab: { l: 0, a: 0, b: 0 }, confidence: 'baja' },
  { id: 'b', brand: 'Quantum', name: 'Plutonium', families: ['grun'], approxHex: '#40C040', approxLab: { l: 0, a: 0, b: 0 }, confidence: 'baja' },
]

describe('applyOfficial', () => {
  it('la carta oficial sustituye al color estimado y guarda fuente, pigmentos y versión UE', () => {
    const [wfl, other] = applyOfficial(base(), {
      brands: { 'World Famous Limitless': { 'Fire Red': { hex: '#b2291e', source: 'carta-oficial', sourceUrl: 'https://x/book.pdf', confidence: 'alta', line: 'Limitless', pigments: ['CI 12475'] } } },
    }) as Record<string, unknown>[]
    expect(wfl).toMatchObject({ approxHex: '#B2291E', source: 'carta-oficial', sourceUrl: 'https://x/book.pdf', confidence: 'alta', line: 'Limitless', pigments: ['CI 12475'], pigmentsStatus: 'publicados', reach: 'ue-killer-ink', lowConfidence: false })
    expect((wfl.approxLab as { l: number }).l).toBeGreaterThan(30)
    expect(other).toMatchObject({ approxHex: '#40C040', source: 'estimado', pigments: null, pigmentsStatus: 'desconocido', reach: 'ue-killer-ink', lowConfidence: true })
  })

  it('un hex mal formado no se aplica', () => {
    const [wfl] = applyOfficial(base(), { brands: { 'World Famous Limitless': { 'Fire Red': { hex: 'rojo', source: 'carta-oficial' } } } }) as Record<string, unknown>[]
    expect(wfl).toMatchObject({ approxHex: '#E02020', source: 'estimado' })
  })
})

describe('resolveSets', () => {
  it('deduce las tintas de los sets cuando el nombre lo permite', () => {
    const inks = [
      { id: 'y1', brand: 'World Famous Limitless', name: "Sasha O'Kharin - Y-1" },
      { id: 'y2', brand: 'World Famous Limitless', name: "Sasha O'Kharin - Y-2" },
      { id: 'b1', brand: 'World Famous Limitless', name: "Sasha O'Kharin - B-1" },
    ]
    const [yellow, unknown] = resolveSets([
      { id: 's1', brand: 'World Famous Limitless', name: "Sasha O'Kharin RGBY Yellow Set - 4x" },
      { id: 's2', brand: 'Dynamic Color (Platinum)', name: 'Lagoon Set 5x' },
    ], inks)
    expect(yellow.inkIds).toEqual(['y1', 'y2'])
    expect(unknown.inkIds).toEqual([])
  })
})

describe('Catálogo publicado', () => {
  const inks = (catalogSource as { inks: Record<string, unknown>[] }).inks
  it('cada tinta lleva fuente, versión UE y ningún precio', () => {
    for (const ink of inks) {
      expect(['carta-oficial', 'foto-oficial', 'estimado']).toContain(ink.source)
      expect(ink.reach).toBe('ue-killer-ink')
      expect(ink).not.toHaveProperty('priceEur')
      if (ink.source !== 'estimado') expect(String(ink.sourceUrl ?? '')).toMatch(/^https:\/\//)
    }
  })
  it('las fuentes oficiales no llevan precios ni datos de pedido', () => {
    expect(JSON.stringify(official)).not.toMatch(/€|\bEUR\b|price|preis|bestell|\border/i)
  })
})
