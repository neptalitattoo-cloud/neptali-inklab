import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import { DEFAULT_CAMERA, PROJECT_VERSION } from './core/model'
import type { Camera, Project, Settings } from './core/model'
import { restoreInkLabels, restoreInventoryItem, withoutDates, type InventoryItem } from './core/inventory'

type StoredImage = { name: string; type: string; bytes: ArrayBuffer }
type StoredAvailability = { unavailableIds: string[] }
type StoredAssets = {
  original: Project['original'] | StoredImage
  map: Project['map']
}
type StoredState = Omit<Project, 'settings' | 'camera' | 'original' | 'map'> & {
  settings: Omit<Settings, 'minAreaMm2'> & Partial<Pick<Settings, 'minAreaMm2'>>
}
type LegacyProject = StoredState & StoredAssets & {
  camera?: Camera
}
type ActiveState = StoredState & { assetId: string }

interface InkLabDB extends DBSchema {
  projects: { key: 'active'; value: ActiveState | LegacyProject }
  projectAssets: { key: 'active'; value: StoredAssets }
  camera: { key: 'active'; value: Camera }
  inventory: { key: 'extras' | 'availability'; value: InventoryItem[] | StoredAvailability }
}

const assetId = () => crypto.getRandomValues(new Uint32Array(4)).join('-')

/** Qué cambió en otra pestaña (B17): el proyecto o las tintas. */
export type ExternalChange = 'proyecto' | 'tintas' | 'version'

/**
 * Pide al navegador que no borre el almacenamiento de esta web (A1). Safari (ITP) puede borrar los datos de
 * una web tras 7 días sin visitarla si no es persistente. Devuelve true si ya lo era o lo concede, false si
 * lo niega y undefined si el navegador no lo permite. Nunca lanza.
 */
export async function requestPersistentStorage(storage: StorageManager | undefined = globalThis.navigator?.storage): Promise<boolean | undefined> {
  try {
    if (!storage?.persist) return undefined
    if (await storage.persisted?.()) return true
    return await storage.persist()
  } catch {
    return undefined
  }
}

export class ProjectStore {
  private database?: ReturnType<typeof openDB<InkLabDB>>
  private lastWrite: Promise<unknown> = Promise.resolve()
  private lastProjectWrite = this.lastWrite
  private readonly imageBytes = new WeakMap<Blob, ArrayBuffer>()
  private savedAssets?: Pick<Project, 'original' | 'map'> & { assetId: string }
  private readonly tab = assetId()
  private channel?: BroadcastChannel
  private readonly listeners = new Set<(change: ExternalChange) => void>()

  constructor(private readonly name = 'neptali-inklab') {
    // B17: con dos pestañas abiertas, cada una avisa a las demás cuando guarda (gana la última que escribe).
    try {
      if (typeof BroadcastChannel === 'function') {
        this.channel = new BroadcastChannel(name)
        this.channel.onmessage = ({ data }: MessageEvent<{ tab?: string; change?: ExternalChange }>) => {
          if (data?.tab && data.tab !== this.tab && data.change) this.emit(data.change)
        }
      }
    } catch {
      this.channel = undefined
    }
  }

  /** Avisos de cambios hechos en otra pestaña (o de una versión nueva de la base que pide cerrar esta). */
  onExternalChange(listener: (change: ExternalChange) => void) {
    this.listeners.add(listener)
  }

  private emit(change: ExternalChange) {
    for (const listener of this.listeners) listener(change)
  }

  private announce(change: ExternalChange) {
    try { this.channel?.postMessage({ tab: this.tab, change }) } catch { /* La pestaña se está cerrando. */ }
  }

  private get db() {
    return this.database ??= openDB<InkLabDB>(this.name, 4, {
      // Otra pestaña abre una versión más nueva de la base: se cierra esta conexión para no bloquearla y
      // se avisa (habrá que recargar para seguir guardando).
      blocking: () => {
        void this.database?.then((db) => db.close()).catch(() => {})
        this.database = undefined
        this.emit('version')
      },
      terminated: () => { this.database = undefined },
      upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) db.createObjectStore('projects')
        if (oldVersion < 2 && !db.objectStoreNames.contains('camera')) db.createObjectStore('camera')
        if (oldVersion < 3 && !db.objectStoreNames.contains('inventory')) db.createObjectStore('inventory')
        const assets = db.createObjectStore('projectAssets')
        if (oldVersion === 0) return
        const projects = tx.objectStore('projects')
        const cameras = tx.objectStore('camera')
        void Promise.all([projects.get('active'), cameras.get('active')]).then(async ([legacy, savedCamera]) => {
          if (!legacy || !('map' in legacy)) return
          const { original, map, camera, ...state } = legacy
          await Promise.all([
            assets.put({ original, map }, 'active'),
            projects.put({ ...state, assetId: assetId() }, 'active'),
            !savedCamera && camera ? cameras.put(camera, 'active') : undefined,
          ])
        }).catch(() => {
          try { tx.abort() } catch { /* The transaction may have already aborted. */ }
        })
      },
    }).catch((error: unknown) => {
      this.database = undefined
      throw error
    })
  }

  async load(): Promise<Project | undefined> {
    await this.lastWrite.catch(() => {})
    const tx = (await this.db).transaction(['projects', 'projectAssets', 'camera', 'inventory'])
    const [state, assets, camera, extras] = await Promise.all([
      tx.objectStore('projects').get('active'),
      tx.objectStore('projectAssets').get('active'),
      tx.objectStore('camera').get('active'),
      tx.objectStore('inventory').get('extras'),
      tx.done,
    ])
    if (!state) return
    if (state.version !== PROJECT_VERSION || !('assetId' in state) || !assets) {
      throw new Error('El formato del proyecto guardado es incompatible.')
    }
    const { assetId, ...project } = state
    const { original: stored, map } = assets
    const bytes = 'bytes' in stored ? stored.bytes : await stored.blob.arrayBuffer()
    const type = 'bytes' in stored ? stored.type : stored.blob.type
    const blob = new Blob([bytes], { type })
    this.imageBytes.set(blob, bytes)
    const original = { name: stored.name, blob }
    this.savedAssets = { original, map, assetId }
    return {
      ...project,
      original,
      map,
      camera: camera ?? DEFAULT_CAMERA,
      settings: { ...project.settings, minAreaMm2: project.settings.minAreaMm2 ?? 0 },
      ...restoreInkLabels(project.progress ?? {}, project.log ?? [], Array.isArray(extras) ? extras : []),
      // Proyectos anteriores: las tintas propias traían `fecha` (de compra). Ya no se usa ni se muestra.
      customInks: (project.customInks ?? []).map(withoutDates),
    }
  }

  save(project: Project | null, importedInventory?: InventoryItem[]): Promise<unknown> {
    this.lastProjectWrite = this.enqueueWrite(async (db) => {
      await this.writeProject(db, project, importedInventory)
      this.announce('proyecto')
      if (importedInventory) this.announce('tintas')
    })
    return this.lastProjectWrite
  }

  private async writeProject(db: IDBPDatabase<InkLabDB>, project: Project | null, importedInventory?: InventoryItem[]) {
    { // Bloque conservado de la versión anterior (antes era el cuerpo de save()).
      if (!project) {
        const tx = db.transaction(['projects', 'projectAssets', 'camera'], 'readwrite')
        await Promise.all([
          tx.objectStore('projects').delete('active'),
          tx.objectStore('projectAssets').delete('active'),
          tx.objectStore('camera').delete('active'),
          tx.done,
        ])
        this.savedAssets = undefined
        return
      }
      const { original, map, camera, ...state } = project
      const saved = this.savedAssets
      if (!importedInventory && saved?.map === map && saved.original.blob === original.blob && saved.original.name === original.name) {
        const tx = db.transaction(['projects', 'camera'], 'readwrite')
        const projects = tx.objectStore('projects')
        const cameras = tx.objectStore('camera')
        const [current, savedCamera] = await Promise.all([projects.get('active'), cameras.get('active')])
        // Another tab may have replaced the assets since this tab last saved or opened them.
        if (current && 'assetId' in current && current.assetId === saved.assetId) {
          const sameCamera = savedCamera?.zoom === camera.zoom && savedCamera.x === camera.x && savedCamera.y === camera.y
          await Promise.all([
            projects.put({ ...state, assetId: saved.assetId }, 'active'),
            sameCamera ? undefined : cameras.put(camera, 'active'),
            tx.done,
          ])
          return
        }
        await tx.done
      }

      // Bytes are independent of WebKit's temporary file backing for a restored Blob.
      const { blob, name } = original
      const bytes = this.imageBytes.get(blob) ?? await blob.arrayBuffer()
      this.imageBytes.set(blob, bytes)
      const id = assetId()
      const stores = importedInventory ? ['projects', 'projectAssets', 'camera', 'inventory'] as const
        : ['projects', 'projectAssets', 'camera'] as const
      const tx = db.transaction(stores, 'readwrite')
      await Promise.all([
        tx.objectStore('projects').put({ ...state, assetId: id }, 'active'),
        tx.objectStore('projectAssets').put({ original: { name, type: blob.type, bytes }, map }, 'active'),
        tx.objectStore('camera').put(camera, 'active'),
        importedInventory && tx.objectStore('inventory').put(importedInventory.map(withoutDates), 'extras'),
        tx.done,
      ])
      this.savedAssets = { original, map, assetId: id }
    }
  }

  saveCamera(camera: Camera): Promise<unknown> {
    const projectWrite = this.lastProjectWrite
    return this.enqueueWrite(async (db) => {
      await projectWrite
      const tx = db.transaction(['projects', 'camera'], 'readwrite')
      const current = await tx.objectStore('projects').get('active')
      if (!current || !('assetId' in current) || current.assetId !== this.savedAssets?.assetId) {
        await tx.done
        throw new Error('El proyecto guardado ha cambiado.')
      }
      await Promise.all([tx.objectStore('camera').put(camera, 'active'), tx.done])
    })
  }

  async loadInventory(): Promise<InventoryItem[]> {
    await this.lastWrite.catch(() => {})
    const stored = await (await this.db).get('inventory', 'extras')
    return Array.isArray(stored) ? stored.map(restoreInventoryItem) : []
  }

  saveInventory(items: InventoryItem[]): Promise<unknown> {
    return this.enqueueWrite(async (db) => {
      await db.put('inventory', items.map(withoutDates), 'extras')
      this.announce('tintas')
    })
  }

  async loadUnavailableInks(): Promise<Set<string>> {
    await this.lastWrite.catch(() => {})
    const stored = await (await this.db).get('inventory', 'availability')
    return new Set(stored && !Array.isArray(stored) ? stored.unavailableIds : [])
  }

  saveUnavailableInks(ids: ReadonlySet<string>): Promise<unknown> {
    const unavailableIds = [...ids]
    return this.enqueueWrite(async (db) => {
      await db.put('inventory', { unavailableIds }, 'availability')
      this.announce('tintas')
    })
  }

  private enqueueWrite(write: (db: IDBPDatabase<InkLabDB>) => Promise<unknown>) {
    this.lastWrite = this.lastWrite.catch(() => {}).then(async () => write(await this.db))
    return this.lastWrite
  }
}
