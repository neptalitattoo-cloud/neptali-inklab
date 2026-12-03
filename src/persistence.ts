import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import { DEFAULT_CAMERA, PROJECT_VERSION } from './core/model'
import type { Camera, Project, Settings } from './core/model'
import type { InventoryItem } from './core/inventory'

type StoredImage = { name: string; type: string; bytes: ArrayBuffer }
type StoredAvailability = { unavailableIds: string[] }
type StoredProject = Omit<Project, 'settings' | 'camera' | 'original'> & {
  original: Project['original'] | StoredImage
  camera?: Camera
  settings: Omit<Settings, 'minAreaMm2'> & Partial<Pick<Settings, 'minAreaMm2'>>
}

interface InkLabDB extends DBSchema {
  projects: { key: 'active'; value: StoredProject }
  camera: { key: 'active'; value: Camera }
  inventory: { key: 'extras' | 'availability'; value: InventoryItem[] | StoredAvailability }
}

export class ProjectStore {
  private database?: ReturnType<typeof openDB<InkLabDB>>
  private lastWrite: Promise<unknown> = Promise.resolve()
  private lastProjectWrite = this.lastWrite
  private readonly imageBytes = new WeakMap<Blob, ArrayBuffer>()

  constructor(private readonly name = 'neptali-inklab') {}

  private get db() {
    return this.database ??= openDB<InkLabDB>(this.name, 3, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) db.createObjectStore('projects')
        if (oldVersion < 2 && !db.objectStoreNames.contains('camera')) db.createObjectStore('camera')
        if (oldVersion < 3 && !db.objectStoreNames.contains('inventory')) db.createObjectStore('inventory')
      },
    }).catch((error: unknown) => {
      this.database = undefined
      throw error
    })
  }

  async load(): Promise<Project | undefined> {
    await this.lastWrite.catch(() => {})
    const tx = (await this.db).transaction(['projects', 'camera'])
    const [project, camera] = await Promise.all([
      tx.objectStore('projects').get('active'),
      tx.objectStore('camera').get('active'),
      tx.done,
    ])
    if (!project) return
    if (project.version !== PROJECT_VERSION) throw new Error('El formato del proyecto guardado es incompatible.')
    const stored = project.original
    const bytes = 'bytes' in stored ? stored.bytes : await stored.blob.arrayBuffer()
    const type = 'bytes' in stored ? stored.type : stored.blob.type
    const blob = new Blob([bytes], { type })
    this.imageBytes.set(blob, bytes)
    return {
      ...project,
      original: { name: stored.name, blob },
      camera: camera ?? project.camera ?? DEFAULT_CAMERA,
      settings: { ...project.settings, minAreaMm2: project.settings.minAreaMm2 ?? 0 },
      log: project.log ?? [],
    }
  }

  save(project: Project | null): Promise<unknown> {
    this.lastProjectWrite = this.enqueueWrite(async (db) => {
      // Bytes are independent of WebKit's temporary file backing for a restored Blob.
      let original: StoredImage | undefined
      if (project) {
        const { blob, name } = project.original
        const bytes = this.imageBytes.get(blob) ?? await blob.arrayBuffer()
        this.imageBytes.set(blob, bytes)
        original = { name, type: blob.type, bytes }
      }
      const tx = db.transaction(['projects', 'camera'], 'readwrite')
      const projects = tx.objectStore('projects')
      const cameras = tx.objectStore('camera')
      if (project && original) {
        const { camera, ...snapshot } = project
        await Promise.all([projects.put({ ...snapshot, original }, 'active'), cameras.put(camera, 'active'), tx.done])
      } else {
        await Promise.all([projects.delete('active'), cameras.delete('active'), tx.done])
      }
    })
    return this.lastProjectWrite
  }

  saveCamera(camera: Camera): Promise<unknown> {
    const projectWrite = this.lastProjectWrite
    return this.enqueueWrite(async (db) => {
      await projectWrite
      return db.put('camera', camera, 'active')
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
