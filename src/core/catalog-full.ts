import { parseCatalog, type CatalogInk } from './compare'

let loading: Promise<CatalogInk[]> | undefined

/**
 * Catálogo completo de Killer Ink (665 tintas, ~230 kB de JSON). Se importa de forma diferida para no
 * engordar el arranque: Vite lo separa en su propio fragmento y solo se descarga al comparar.
 */
export function loadFullCatalog(): Promise<CatalogInk[]> {
  loading ??= import('./catalogo-killer-ink-completo.json').then((module) => parseCatalog(module.default))
  loading.catch(() => { loading = undefined })
  return loading
}
