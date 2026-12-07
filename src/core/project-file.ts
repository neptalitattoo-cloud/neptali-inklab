// «Exportar proyecto» / «Importar proyecto» (auditoría 2026-12-05, A1): un archivo .json con el estado del
// proyecto, el mapa y la imagen original en base64, con versión de esquema. Módulo puro (sin DOM): la
// lectura valida todo antes de tocar nada y da errores en español claro.
//
// Formato (schema 1):
// { app: 'neptali-inklab', kind: 'proyecto', schema: 1,
//   project: { version, mode, modeSource?, detection?, settings, widthCm, customInks, caps, progress, log,
//              selectedId, view, camera },
//   map: { width, height, palette, fragments, labels: { encoding: 'rle-u32', base64 } },
//   image: { name, type, base64 },
//   inventory?: { extras: InventoryItem[] } }
// Las etiquetas del mapa van comprimidas por tramos (valor, longitud): un mapa de 4 MP ocupa unos cientos de kB.
import { calculateCap, validateFill } from './caps'
import { restoreInkLabels, restoreInventoryItem, withoutDates, type InventoryItem } from './inventory'
import {
  DEFAULT_CAMERA, GRAY_LIMITS, PROJECT_VERSION,
  type Camera, type Cap, type Fragment, type FragmentMap, type Ingredient, type Ink, type LayerInk, type PaletteEntry, type Progress, type Project,
  type SessionLogEntry, type Settings, type Status,
} from './model'

export const PROJECT_FILE_APP = 'neptali-inklab'
export const PROJECT_FILE_SCHEMA = 1
/** Límite del archivo y de la imagen (una foto de 48 MP en JPEG ronda los 20 MB). */
export const MAX_PROJECT_FILE_BYTES = 120 * 1024 * 1024
const MAX_IMAGE_BYTES = 80 * 1024 * 1024
const FILE_TOO_LARGE = 'El archivo supera el límite de importación de 120 MB.'
const MAX_MAP_PIXELS = 4096 * 4096
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

export interface ProjectFile {
  project: Project
  /** Tintas añadidas o marcadas en «Mis tintas» que viajaban con el proyecto (se fusionan, nunca se borran). */
  extras: InventoryItem[]
}

// ---------------------------------------------------------------- base64

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

// ---------------------------------------------------------------- etiquetas del mapa (RLE)

export function encodeLabels(labels: Uint32Array): string {
  const runs: number[] = []
  for (let i = 0; i < labels.length;) {
    const value = labels[i]
    let j = i + 1
    while (j < labels.length && labels[j] === value) j++
    runs.push(value, j - i)
    i = j
  }
  return bytesToBase64(new Uint8Array(Uint32Array.from(runs).buffer))
}

export function decodeLabels(text: string, length: number): Uint32Array {
  const bytes = base64ToBytes(text)
  if (bytes.length % 8) throw new Error('Las zonas del mapa están dañadas.')
  const runs = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  const labels = new Uint32Array(length)
  let at = 0
  for (let i = 0; i < runs.length; i += 2) {
    const value = runs[i], count = runs[i + 1]
    if (!count || at + count > length) throw new Error('Las zonas del mapa están dañadas.')
    labels.fill(value, at, at + count)
    at += count
  }
  if (at !== length) throw new Error('Las zonas del mapa están incompletas.')
  return labels
}

// ---------------------------------------------------------------- exportar

/** Texto del archivo .json del proyecto (con la imagen original y, si se pasan, las tintas añadidas). */
export async function encodeProjectFile(project: Project, extras: readonly InventoryItem[] = []): Promise<string> {
  const { original, map, ...state } = project
  if (original.blob.size > MAX_IMAGE_BYTES) fail('La imagen original supera el límite de importación de 80 MB.')
  const file = {
    app: PROJECT_FILE_APP,
    kind: 'proyecto',
    schema: PROJECT_FILE_SCHEMA,
    project: { ...state, customInks: state.customInks.map(withoutDates) },
    map: {
      width: map.width, height: map.height, palette: map.palette, fragments: map.fragments,
      labels: { encoding: 'rle-u32', base64: encodeLabels(map.labels) },
    },
    image: { name: original.name, type: original.blob.type || 'image/png', base64: '' },
    inventory: { extras: extras.map(withoutDates) },
  }
  // El base64 añade cuatro bytes por cada grupo de tres bytes de la imagen. Se comprueba
  // el tamaño UTF-8 del resto antes de leer o convertir una imagen grande.
  const overhead = JSON.stringify(file)
  const base64Size = Math.ceil(original.blob.size / 3) * 4
  if (overhead.length * 3 + base64Size > MAX_PROJECT_FILE_BYTES &&
      new Blob([overhead]).size + base64Size > MAX_PROJECT_FILE_BYTES) fail(FILE_TOO_LARGE)
  const bytes = new Uint8Array(await original.blob.arrayBuffer())
  file.image.base64 = bytesToBase64(bytes)
  return JSON.stringify(file)
}

/** Nombre de archivo seguro: «inklab-proyecto-payasa-chicana.json». */
export function projectFilename(project: Pick<Project, 'original'>): string {
  const base = project.original.name.replace(/\.[a-z0-9]+$/i, '')
  const slug = base.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `inklab-proyecto-${slug || 'dibujo'}.json`
}

// ---------------------------------------------------------------- importar (validación)

class FileError extends Error {}
const fail = (message: string): never => { throw new FileError(message) }

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isInt = (value: unknown): value is number => Number.isInteger(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const hasText = (value: unknown): value is string => isText(value) && !!value.trim()
const isHex = (value: unknown): value is string => isText(value) && /^#[0-9a-f]{6}$/i.test(value)
const STATUSES: Status[] = ['pendiente', 'en curso', 'hecho']

function lab(value: unknown) {
  return isObject(value) && isNumber(value.l) && isNumber(value.a) && isNumber(value.b)
}

function settingsOf(value: unknown): Settings {
  if (!isObject(value)) return fail('Faltan los ajustes del mapa.')
  const { grayLimit, colorLimit, smoothing, ignoreWhite, minAreaMm2 } = value
  if (!GRAY_LIMITS.includes(grayLimit as never) || !isInt(colorLimit) || colorLimit < 2 || colorLimit > 40 ||
      typeof smoothing !== 'boolean' || typeof ignoreWhite !== 'boolean' || (minAreaMm2 !== undefined && (!isNumber(minAreaMm2) || minAreaMm2 < 0))) {
    fail('Los ajustes del mapa no son válidos.')
  }
  return { grayLimit: grayLimit as Settings['grayLimit'], colorLimit: colorLimit as number, smoothing: smoothing as boolean, ignoreWhite: ignoreWhite as boolean, minAreaMm2: (minAreaMm2 as number | undefined) ?? 0 }
}

function paletteOf(value: unknown): PaletteEntry[] {
  if (!Array.isArray(value) || !value.length || value.length > 64) return fail('La paleta del mapa no es válida.')
  return value.map((entry) => {
    if (isObject(entry) && entry.kind === 'gris' && isNumber(entry.value) && isHex(entry.hex)) return { kind: 'gris', value: entry.value, hex: entry.hex }
    if (isObject(entry) && entry.kind === 'color' && isHex(entry.hex) && lab(entry.lab)) {
      const { l, a, b } = entry.lab as { l: number; a: number; b: number }
      return { kind: 'color', hex: entry.hex, lab: { l, a, b } }
    }
    return fail('Un color de la paleta no es válido.')
  })
}

function fragmentsOf(value: unknown, palette: number): Fragment[] {
  if (!Array.isArray(value)) return fail('Faltan las zonas del mapa.')
  const ids = new Set<string>()
  return value.map((fragment) => {
    const point = (p: unknown) => isObject(p) && isNumber(p.x) && isNumber(p.y)
    if (!isObject(fragment) || !isText(fragment.id) || ids.has(fragment.id) || !isInt(fragment.paletteIndex) ||
        fragment.paletteIndex < 0 || fragment.paletteIndex >= palette || !isInt(fragment.pixelCount) || !isNumber(fragment.areaMm2) ||
        !isObject(fragment.bbox) || !isNumber(fragment.bbox.x) || !isNumber(fragment.bbox.y) || !isNumber(fragment.bbox.width) ||
        !isNumber(fragment.bbox.height) || !point(fragment.centroid) || !point(fragment.label)) {
      return fail('Una zona del mapa no es válida.')
    }
    ids.add(fragment.id)
    const { id, paletteIndex, pixelCount, areaMm2, bbox, centroid, label } = fragment as unknown as Fragment
    return { id, paletteIndex, pixelCount, areaMm2, bbox: { ...bbox }, centroid: { ...centroid }, label: { ...label } }
  })
}

function mapOf(value: unknown): FragmentMap {
  if (!isObject(value)) return fail('Falta el mapa del proyecto.')
  const { width, height } = value
  if (!isInt(width) || !isInt(height) || width < 1 || height < 1 || width * height > MAX_MAP_PIXELS) fail('El tamaño del mapa no es válido.')
  const palette = paletteOf(value.palette)
  const fragments = fragmentsOf(value.fragments, palette.length)
  const encoded = value.labels
  if (!isObject(encoded) || encoded.encoding !== 'rle-u32' || !isText(encoded.base64)) return fail('Faltan las zonas del mapa.')
  let labels: Uint32Array
  try {
    labels = decodeLabels(encoded.base64, (width as number) * (height as number))
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Las zonas del mapa están dañadas.')
  }
  for (let i = 0; i < labels.length; i++) if (labels[i] > fragments.length) fail('Las zonas del mapa no coinciden con su lista.')
  return { width: width as number, height: height as number, palette, fragments, labels }
}

function progressOf(value: unknown, ids: ReadonlySet<string>): Record<string, Progress> {
  if (!isObject(value)) return {}
  const progress: Record<string, Progress> = {}
  for (const [id, entry] of Object.entries(value)) {
    if (!ids.has(id) || !isObject(entry) || !STATUSES.includes(entry.status as Status)) continue
    progress[id] = entry as unknown as Progress
  }
  return progress
}

function capsOf(value: unknown): Cap[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) return fail('La lista de caps no es válida.')
  return value.map((cap, index) => {
    const invalid = () => fail(`El cap ${index + 1} no es válido. Revisa su tinta o los ingredientes de la mezcla.`)
    if (!isObject(cap) || !hasText(cap.id) || !hasText(cap.name) || !isNumber(cap.capacityMl) || !isNumber(cap.fillMl)) return invalid()
    const { id, name, capacityMl, fillMl } = cap
    try { validateFill(fillMl, capacityMl) } catch { return invalid() }
    if (hasText(cap.inkId)) return { id, name, capacityMl, fillMl, inkId: cap.inkId }
    const { formula } = cap
    if (!isObject(formula) || !hasText(formula.name) || (formula.origin !== 'manual' && formula.origin !== 'demostración') ||
        !Array.isArray(formula.ingredients)) return invalid()
    const ingredients: Ingredient[] = formula.ingredients.map((ingredient) => {
      if (!isObject(ingredient) || !isText(ingredient.name) || !isNumber(ingredient.parts) ||
          (ingredient.mlPerDrop !== undefined && !isNumber(ingredient.mlPerDrop))) return invalid()
      const { name, parts, mlPerDrop } = ingredient
      return { name, parts, ...(mlPerDrop !== undefined && { mlPerDrop }) }
    })
    try { calculateCap(fillMl, capacityMl, ingredients) } catch { return invalid() }
    return { id, name, capacityMl, fillMl, formula: { name: formula.name, origin: formula.origin, ingredients } }
  })
}

function isLayerInk(value: unknown): value is LayerInk {
  return isObject(value) && isText(value.label) && Array.isArray(value.components) &&
    value.components.every((part) => isObject(part) && hasText(part.id) && isNumber(part.parts) && part.parts > 0)
}

function logOf(value: unknown): SessionLogEntry[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) return fail('El registro de la sesión no es válido.')
  return value.map((entry, index) => {
    const invalid = () => fail(`La entrada ${index + 1} del registro no es válida. Revisa sus datos y los componentes de la tinta.`)
    if (!isObject(entry) || !isText(entry.at) || !Number.isFinite(Date.parse(entry.at))) return invalid()
    if (entry.action === 'hecho' || entry.action === 'deshecho') {
      if (!isInt(entry.layer) || !isHex(entry.hex) || !Array.isArray(entry.zoneIds) || !entry.zoneIds.every(isText) ||
          (entry.ink !== undefined && !isLayerInk(entry.ink))) return invalid()
    } else if (entry.action !== undefined || !isText(entry.fragmentId) || !isText(entry.tinta)) return invalid()
    return entry as unknown as SessionLogEntry
  })
}

function cameraOf(value: unknown): Camera {
  if (!isObject(value) || !isNumber(value.zoom) || !isNumber(value.x) || !isNumber(value.y)) return DEFAULT_CAMERA
  return { zoom: Math.min(8, Math.max(1, value.zoom)), x: value.x, y: value.y }
}

/** Valida un InventoryItem guardado o importado (sin fechas de compra). */
function extraOf(value: unknown): InventoryItem[] {
  if (!isObject(value) || !isText(value.id) || !isText(value.brand) || !isText(value.name)) return []
  if (!['negro', 'blanco', 'color', 'diluyente'].includes(value.role as string)) return []
  if (!['imported', 'manual'].includes(value.origin as string)) return []
  const item = restoreInventoryItem(value as unknown as InventoryItem)
  return [{ ...item, approxHex: isHex(item.approxHex) ? item.approxHex.toUpperCase() : undefined }]
}

/**
 * Lee y valida el archivo. Lanza un Error con el motivo (en español) si no es un proyecto de InkLab, si es
 * de una versión más nueva o si algo no cuadra. Quita las fechas de compra de las tintas antiguas.
 */
export function decodeProjectFile(text: string): ProjectFile {
  if (text.length > MAX_PROJECT_FILE_BYTES * 1.4) fail('El archivo es demasiado grande para un proyecto de InkLab.')
  let data: unknown
  try { data = JSON.parse(text) } catch { return fail('El archivo no es un proyecto de InkLab (no es un JSON válido).') }
  if (!isObject(data) || data.app !== PROJECT_FILE_APP || data.kind !== 'proyecto') return fail('El archivo no es un proyecto exportado desde InkLab.')
  if (!isInt(data.schema) || data.schema < 1) return fail('El archivo no indica una versión de proyecto válida.')
  if (data.schema > PROJECT_FILE_SCHEMA) return fail('El proyecto se exportó con una versión más nueva de InkLab. Recarga la página para actualizarla y vuelve a intentarlo.')
  const state = data.project
  if (!isObject(state)) return fail('Falta el estado del proyecto.')
  if (state.mode !== 'grises' && state.mode !== 'color') fail('El modo del proyecto no es válido.')
  if (!isNumber(state.widthCm) || state.widthCm <= 0) fail('El ancho del tatuaje no es válido.')
  const map = mapOf(data.map)
  const image = data.image
  if (!isObject(image) || !isText(image.base64) || !IMAGE_TYPES.includes(image.type as string)) return fail('Falta la imagen original (PNG, JPEG o WebP).')
  let bytes: Uint8Array
  try { bytes = base64ToBytes(image.base64) } catch { return fail('La imagen original está dañada.') }
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) fail('La imagen original está vacía o es demasiado grande.')
  const ids = new Set(map.fragments.map(({ id }) => id))
  const selectedId = isText(state.selectedId) && ids.has(state.selectedId) ? state.selectedId : null
  const customInks = (Array.isArray(state.customInks) ? state.customInks : [])
    .filter((ink): ink is Ink => isObject(ink) && isText(ink.id) && isText(ink.nombre) && isText(ink.tipo))
    .map((ink) => withoutDates(ink))
  const inventory = isObject(data.inventory) && Array.isArray(data.inventory.extras) ? data.inventory.extras : []
  const extras = inventory.flatMap(extraOf)
  const project: Project = {
    version: PROJECT_VERSION,
    mode: state.mode as Project['mode'],
    ...(state.modeSource === 'auto' || state.modeSource === 'manual') && { modeSource: state.modeSource },
    ...isObject(state.detection) && { detection: state.detection as unknown as Project['detection'] },
    settings: settingsOf(state.settings),
    widthCm: state.widthCm as number,
    original: { name: isText(image.name) && image.name.trim() ? image.name : 'imagen', blob: new Blob([bytes as BlobPart], { type: image.type as string }) },
    map,
    customInks,
    caps: capsOf(state.caps),
    ...restoreInkLabels(progressOf(state.progress, ids), logOf(state.log), extras),
    selectedId,
    view: state.view === 'original' ? 'original' : 'mapa',
    camera: cameraOf(state.camera),
  }
  return { project, extras }
}
