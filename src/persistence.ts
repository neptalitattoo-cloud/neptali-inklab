import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import { DEFAULT_CAMERA, PROJECT_VERSION } from './core/model'
import type { Camera, Project, Settings } from './core/model'
import type { InventoryItem } from './core/inventory'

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

export class ProjectStore {
  private database?: ReturnType<typeof openDB<InkLabDB>>
  private lastWrite: Promise<unknown> = Promise.resolve()
  private lastProjectWrite = this.lastWrite
  private readonly imageBytes = new WeakMap<Blob, ArrayBuffer>()
  private savedAssets?: Pick<Project, 'original' | 'map'> & { assetId: string }

  constructor(private readonly name = 'neptali-inklab') {}

  private get db() {
    return this.database ??= openDB<InkLabDB>(this.name, 4, {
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
    const tx = (await this.db).transaction(['projects', 'projectAssets', 'camera'])
    const [state, assets, camera] = await Promise.all([
      tx.objectStore('projects').get('active'),
      tx.objectStore('projectAssets').get('active'),
      tx.objectStore('camera').get('active'),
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
      log: project.log ?? [],
    }
  }

  save(project: Project | null): Promise<unknown> {
    this.lastProjectWrite = this.enqueueWrite(async (db) => {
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
      if (saved?.map === map && saved.original.blob === original.blob && saved.original.name === original.name) {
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
      const tx = db.transaction(['projects', 'projectAssets', 'camera'], 'readwrite')
      await Promise.all([
        tx.objectStore('projects').put({ ...state, assetId: id }, 'active'),
        tx.objectStore('projectAssets').put({ original: { name, type: blob.type, bytes }, map }, 'active'),
        tx.objectStore('camera').put(camera, 'active'),
        tx.done,
      ])
      this.savedAssets = { original, map, assetId: id }
    })
    return this.lastProjectWrite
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
    return Array.isArray(stored) ? stored : []
  }

  saveInventory(items: InventoryItem[]): Promise<unknown> {
    return this.enqueueWrite((db) => db.put('inventory', items, 'extras'))
  }

  async loadUnavailableInks(): Promise<Set<string>> {
    await this.lastWrite.catch(() => {})
    const stored = await (await this.db).get('inventory', 'availability')
    return new Set(stored && !Array.isArray(stored) ? stored.unavailableIds : [])
  }

  saveUnavailableInks(ids: ReadonlySet<string>): Promise<unknown> {
    const unavailableIds = [...ids]
    return this.enqueueWrite((db) => db.put('inventory', { unavailableIds }, 'availability'))
  }

  private enqueueWrite(write: (db: IDBPDatabase<InkLabDB>) => Promise<unknown>) {
    this.lastWrite = this.lastWrite.catch(() => {}).then(async () => write(await this.db))
    return this.lastWrite
  }
}
