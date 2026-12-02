import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import { DEFAULT_CAMERA, PROJECT_VERSION } from './core/model'
import type { Camera, Project, Settings } from './core/model'

type StoredProject = Omit<Project, 'settings' | 'camera'> & {
  camera?: Camera
  settings: Omit<Settings, 'minAreaMm2'> & Partial<Pick<Settings, 'minAreaMm2'>>
}

interface InkLabDB extends DBSchema {
  projects: { key: 'active'; value: StoredProject }
  camera: { key: 'active'; value: Camera }
}

export class ProjectStore {
  private database?: ReturnType<typeof openDB<InkLabDB>>
  private lastWrite: Promise<unknown> = Promise.resolve()
  private lastProjectWrite = this.lastWrite

  constructor(private readonly name = 'neptali-inklab') {}

  private get db() {
    return this.database ??= openDB<InkLabDB>(this.name, 2, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) db.createObjectStore('projects')
        db.createObjectStore('camera')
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
    return {
      ...project,
      camera: camera ?? project.camera ?? DEFAULT_CAMERA,
      settings: { ...project.settings, minAreaMm2: project.settings.minAreaMm2 ?? 0 },
    }
  }

  save(project: Project | null): Promise<unknown> {
    this.lastProjectWrite = this.enqueueWrite(async (db) => {
      const tx = db.transaction(['projects', 'camera'], 'readwrite')
      const projects = tx.objectStore('projects')
      const cameras = tx.objectStore('camera')
      if (project) {
        const { camera, ...snapshot } = project
        await Promise.all([projects.put(snapshot, 'active'), cameras.put(camera, 'active'), tx.done])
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

  private enqueueWrite(write: (db: IDBPDatabase<InkLabDB>) => Promise<unknown>) {
    this.lastWrite = this.lastWrite.catch(() => {}).then(async () => write(await this.db))
    return this.lastWrite
  }
}
