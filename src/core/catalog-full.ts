import { parseCatalog, parseCatalogSets, type CatalogInk, type CatalogSet } from './compare'

let loading: Promise<{ inks: CatalogInk[]; sets: CatalogSet[] }> | undefined

/**
 * Catálogo completo de Killer Ink (~665 tintas, ~410 kB de JSON sin comprimir). Se importa de forma diferida para no
 * engordar el arranque: Vite lo separa en su propio fragmento y solo se descarga al comparar.
 */
function loadData() {
  loading ??= import('./catalogo-killer-ink-completo.json').then((module) => {
    const raw = module.default as Parameters<typeof parseCatalog>[0]
    const inks = parseCatalog(raw)
    return { inks, sets: parseCatalogSets(raw, inks) }
  })
  loading.catch(() => { loading = undefined })
  return loading
}

export function loadFullCatalog(): Promise<CatalogInk[]> {
  return loadData().then(({ inks }) => inks)
}

/** Sets de fábrica del catálogo (vacío si el JSON no trae `sets`). */
export function loadCatalogSets(): Promise<CatalogSet[]> {
  return loadData().then(({ sets }) => sets)
}
