export const GRAY_LIMITS = [2, 3, 5, 7, 11] as const
export const PROJECT_VERSION = 1

export type Mode = 'grises' | 'color'
export type ModeSource = 'auto' | 'manual'
export interface ModeDetection {
  mode: Mode
  /** Share of visible, non-paper pixels with clear chroma (0–1). */
  colorShare: number
  /** The border has enough pixels matching the paper estimate. */
  paperBackground: boolean
  paper?: Lab
  hasAccents?: boolean
}
export type Status = 'pendiente' | 'en curso' | 'hecho'
export type Lab = { l: number; a: number; b: number }
export type PaletteEntry =
  | { kind: 'gris'; value: number; hex: string }
  | { kind: 'color'; hex: string; lab: Lab }

export interface Fragment {
  id: string
  paletteIndex: number
  pixelCount: number
  areaMm2: number
  bbox: { x: number; y: number; width: number; height: number }
  centroid: { x: number; y: number }
  // An interior pixel for the label when the centroid falls outside a concave shape.
  label: { x: number; y: number }
}

export interface InkSample {
  lab: Lab
  soporte: string
  acabado: string
  /** Fecha de la muestra medida (no de compra). Opcional. */
  fecha?: string
}

export type InkType = 'greywash' | 'gris con blanco' | 'negro' | 'reserva' | 'color'

// Sin fecha de compra: los proyectos antiguos la traían (`fecha`) y se quita al leerlos (persistence.ts).
interface InkReference {
  id: string
  nombre: string
  fabricante: string
  linea: string
  referencia: string
  fuente: string
  evidencia: 'catálogo' | 'manual'
  muestras?: InkSample[]
}

export type Ink = InkReference & (
  | { tipo: Exclude<InkType, 'color'> }
  /** Sin hex: color sin referencia (por confirmar o importado sin color). */
  | { tipo: 'color'; hex?: string }
)

export interface Ingredient {
  name: string
  parts: number
  mlPerDrop?: number
}

export interface Formula {
  name: string
  origin: 'manual' | 'demostración'
  ingredients: Ingredient[]
}

export type Cap = {
  id: string
  name: string
  capacityMl: number
  fillMl: number
} & ({ inkId: string } | { formula: Formula })

export interface InkAssignment {
  kind: 'bote' | 'mezcla' | 'reserva'
  itemId?: string
  mixId?: string
  label: string
  origin?: 'owned' | 'imported' | 'manual' | 'wishlist'
  at: string
}

export interface ZoneLogEntry {
  action?: undefined
  fragmentId: string
  zona: string
  tinta: string
  kind: 'bote' | 'mezcla' | 'reserva'
  origin?: InkAssignment['origin']
  at: string
}

export interface LayerLogEntry {
  action: 'hecho' | 'deshecho'
  layer: number
  hex: string
  grayValue?: number | null
  zoneIds: string[]
  ink?: LayerInk
  at: string
}

export interface LayerInk {
  label: string
  components: { id: string; parts: number }[]
}

export type SessionLogEntry = ZoneLogEntry | LayerLogEntry

export interface Progress {
  status: Status
  beforeLayerCheck?: Exclude<Status, 'hecho'>
  capId?: string
  reserve?: true
  assignment?: InkAssignment
}

export interface Settings {
  grayLimit: (typeof GRAY_LIMITS)[number]
  colorLimit: number
  smoothing: boolean
  ignoreWhite: boolean
  minAreaMm2: number
}

export interface FragmentMap {
  width: number
  height: number
  palette: PaletteEntry[]
  // 0 is outside the motif. Positive labels index fragments (label - 1).
  labels: Uint32Array
  fragments: Fragment[]
}

// `angle` (grados, sentido horario) solo lo usa la pantalla completa del cuentagotas y no se guarda.
export interface Camera { zoom: number; x: number; y: number; angle?: number }

export const DEFAULT_CAMERA: Camera = { zoom: 1, x: 0.5, y: 0.5 }

export interface Project {
  version: typeof PROJECT_VERSION
  mode: Mode
  modeSource?: ModeSource
  detection?: ModeDetection
  settings: Settings
  widthCm: number
  original: { name: string; blob: Blob }
  map: FragmentMap
  customInks: Ink[]
  caps: Cap[]
  progress: Record<string, Progress>
  log: SessionLogEntry[]
  selectedId: string | null
  view: 'mapa' | 'original'
  camera: Camera
}

export const DEFAULT_SETTINGS: Settings = {
  grayLimit: 5,
  colorLimit: 10,
  smoothing: false,
  ignoreWhite: false,
  minAreaMm2: 0.25,
}

export const getProgress = (project: Project, id: string): Progress =>
  project.progress[id] ?? { status: 'pendiente' }

export function isPaperLayer(entry: PaletteEntry): boolean {
  return entry.kind === 'gris' && entry.value === 0
}

export function setProgress(project: Project, id: string, update: Partial<Progress>): Project {
  if (id !== project.selectedId) return project
  const previous = getProgress(project, id)
  const next = { ...previous, ...update }
  if (next.status !== previous.status) delete next.beforeLayerCheck
  const progress = { ...project.progress }
  if (next.status === 'pendiente' && !next.capId && !next.reserve && !next.assignment) delete progress[id]
  else progress[id] = next
  return { ...project, progress }
}

export function pixelArea(widthCm: number, imageWidth: number): number {
  return ((widthCm * 10) / imageWidth) ** 2
}

export function resizeProject(project: Project, widthCm: number): Project {
  const scale = pixelArea(widthCm, project.map.width)
  const fragments = project.map.fragments.map((fragment) => ({
    ...fragment, areaMm2: fragment.pixelCount * scale,
  }))
  return { ...project, widthCm, map: { ...project.map, fragments } }
}

// Keep work only when the region has the same pixels and the same palette entry.
export function replaceMap(project: Project, mode: Mode, settings: Settings, map: FragmentMap): Project {
  const progress: Project['progress'] = {}
  let selectedId: string | null = null
  if (project.mode === mode && project.map.width === map.width && project.map.height === map.height) {
    const candidates = new Uint32Array(project.map.fragments.length + 1)
    const conflicts = new Uint8Array(candidates.length)
    for (let i = 0; i < map.labels.length; i++) {
      const previous = project.map.labels[i]
      if (!previous || conflicts[previous]) continue
      const next = map.labels[i]
      if (!next || (candidates[previous] && candidates[previous] !== next)) conflicts[previous] = 1
      else candidates[previous] = next
    }
    for (const [index, before] of project.map.fragments.entries()) {
      if (before.id !== project.selectedId && !project.progress[before.id]) continue
      const after = map.fragments[candidates[index + 1] - 1]
      if (conflicts[index + 1] || !after || before.pixelCount !== after.pixelCount) continue
      const oldEntry = project.map.palette[before.paletteIndex]
      const newEntry = map.palette[after.paletteIndex]
      if (oldEntry.kind !== newEntry.kind || oldEntry.hex !== newEntry.hex) continue
      if (oldEntry.kind === 'gris' && newEntry.kind === 'gris' && oldEntry.value !== newEntry.value) continue
      if (project.progress[before.id]) progress[after.id] = project.progress[before.id]
      if (before.id === project.selectedId) selectedId = after.id
    }
  }
  return { ...project, mode, settings, map, selectedId, progress }
}
