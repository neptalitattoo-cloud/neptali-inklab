// Fuentes oficiales (cartas, fotos, fichas de ingredientes) aplicadas por scripts/catalogo-killer-ink.mjs.
import { describe, expect, it, vi } from 'vitest'
import { applyOfficial, resolveSets, unmatchedOfficial } from '../scripts/catalogo-killer-ink.mjs'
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
    const warn = vi.fn()
    const [wfl] = applyOfficial(base(), { brands: { 'World Famous Limitless': { 'Fire Red': { hex: 'rojo', source: 'carta-oficial' } } } }, warn) as Record<string, unknown>[]
    expect(wfl).toMatchObject({ approxHex: '#E02020', source: 'estimado' })
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Fire Red: hex «rojo» no válido/))
  })

  it('reach «restringida» de la ficha de Killer Ink pasa a la tinta; un valor desconocido se avisa y queda versión UE', () => {
    const warn = vi.fn()
    const [restricted, typo] = applyOfficial(base(), {
      brands: {
        'World Famous Limitless': { 'Fire Red': { reach: 'restringida' } },
        Quantum: { Plutonium: { reach: 'prohibida' } },
      },
    }, warn) as Record<string, unknown>[]
    expect(restricted.reach).toBe('restringida')
    expect(typo.reach).toBe('ue-killer-ink')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Plutonium: reach «prohibida» no válido/))
  })

  it('un source desconocido no aplica el hex (queda estimado) y una confianza desconocida usa la de la fuente', () => {
    const warn = vi.fn()
    const [typo, noConfidence] = applyOfficial(base(), {
      brands: {
        'World Famous Limitless': { 'Fire Red': { hex: '#B2291E', source: 'carta-ofical', sourceUrl: 'https://x/book.pdf', confidence: 'alta' } },
        Quantum: { Plutonium: { hex: '#405040', source: 'foto-oficial', sourceUrl: 'https://x/foto.jpg', confidence: 'altísima' } },
      },
    }, warn) as Record<string, unknown>[]
    expect(typo).toMatchObject({ approxHex: '#E02020', source: 'estimado', sourceUrl: null, confidence: 'baja', lowConfidence: true })
    expect(noConfidence).toMatchObject({ approxHex: '#405040', source: 'foto-oficial', confidence: 'media', lowConfidence: false })
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/source «carta-ofical» no válido/))
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/confidence «altísima» no válida; se usa media/))
  })

  it('pigmentos: [] es «no-publica», se respeta un pigmentsStatus válido y «publicados» sin lista queda «desconocido»', () => {
    const warn = vi.fn()
    const inks = [...base(), { id: 'c', brand: 'Quantum', name: 'Lava', families: ['rot'], approxHex: '#D7261E', approxLab: { l: 0, a: 0, b: 0 }, confidence: 'media' }]
    const [empty, explicit, contradiction] = applyOfficial(inks, {
      brands: {
        'World Famous Limitless': { 'Fire Red': { pigments: [], pigmentsUrl: 'https://x/ficha.pdf' } },
        Quantum: { Plutonium: { pigmentsStatus: 'no-publica' }, Lava: { pigments: [], pigmentsStatus: 'publicados', pigmentsUrl: 'javascript:alert(1)' } },
      },
    }, warn) as Record<string, unknown>[]
    expect(empty).toMatchObject({ pigments: [], pigmentsStatus: 'no-publica', pigmentsUrl: 'https://x/ficha.pdf' })
    expect(explicit).toMatchObject({ pigments: null, pigmentsStatus: 'no-publica' })
    expect(contradiction).toMatchObject({ pigments: null, pigmentsStatus: 'desconocido', pigmentsUrl: null })
    expect(warn).toHaveBeenCalledTimes(1)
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
    expect(yellow.expectedCount).toBe(4)
    expect(unknown.inkIds).toEqual([])
    expect(unknown.expectedCount).toBe(5)
  })
})

describe('Catálogo publicado', () => {
  const inks = (catalogSource as { inks: Record<string, unknown>[] }).inks
  it('cada tinta lleva fuente, versión UE (o restringida) y ningún precio', () => {
    for (const ink of inks) {
      expect(['carta-oficial', 'foto-oficial', 'estimado']).toContain(ink.source)
      expect(['ue-killer-ink', 'restringida']).toContain(ink.reach)
      if (ink.pigmentsUrl !== null) expect(String(ink.pigmentsUrl)).toMatch(/^https?:\/\//)
      expect(ink).not.toHaveProperty('priceEur')
      if (ink.source !== 'estimado') expect(String(ink.sourceUrl ?? '')).toMatch(/^https:\/\//)
    }
  })
  it('cada clave de fuentes-oficiales.json corresponde a una tinta del catálogo', () => {
    const brands = (official as { brands: Record<string, Record<string, unknown>> }).brands
    expect(Object.values(brands).reduce((sum, names) => sum + Object.keys(names).length, 0)).toBeGreaterThan(300)
    expect(unmatchedOfficial(inks as { brand: string; name: string }[], official as never)).toEqual([])
  })
  it('conserva la ficha de pigmentos y avisa de los sets incompletos (Silvano Fiato «6x» con 5 tintas)', () => {
    expect(inks.filter((ink) => ink.pigmentsUrl).length).toBeGreaterThan(200)
    const sets = (catalogSource as { sets: { name: string; inkIds: string[]; expectedCount: number | null }[] }).sets
    const silvano = sets.find(({ name }) => /Silvano Fiato Blackwash Set/.test(name))!
    expect(silvano).toMatchObject({ expectedCount: 6 })
    expect(silvano.inkIds).toHaveLength(5)
  })
  it('las fuentes oficiales no llevan precios ni datos de pedido', () => {
    expect(JSON.stringify(official)).not.toMatch(/€|\bEUR\b|price|preis|bestell|\border/i)
  })
})
