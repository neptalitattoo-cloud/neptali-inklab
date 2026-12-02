import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import { DEFAULT_SETTINGS, PROJECT_VERSION } from './core/model'
import type { Project, Settings } from './core/model'

type StoredProject = Omit<Project, 'settings'> & {
  settings: Omit<Settings, 'minAreaMm2'> & Partial<Pick<Settings, 'minAreaMm2'>>
}

interface InkLabDB extends DBSchema {
  projects: { key: 'active'; value: StoredProject }
}

export class ProjectStore {
  private database?: ReturnType<typeof openDB<InkLabDB>>
  private lastWrite: Promise<unknown> = Promise.resolve()

  constructor(private readonly name = 'neptali-inklab') {}

  private get db() {
    return this.database ??= openDB<InkLabDB>(this.name, 1, {
      upgrade(db) { db.createObjectStore('projects') },
    }).catch((error: unknown) => {
      this.database = undefined
      throw error
    })
  }

  async load(): Promise<Project | undefined> {
    await this.lastWrite.catch(() => {})
    const project = await (await this.db).get('projects', 'active')
    if (!project) return
    if (project.version !== PROJECT_VERSION) throw new Error('El formato del proyecto guardado es incompatible.')
    return {
      ...project,
      settings: { ...project.settings, minAreaMm2: project.settings.minAreaMm2 ?? DEFAULT_SETTINGS.minAreaMm2 },
    }
  }

  save(project: Project | null): Promise<unknown> {
    this.lastWrite = this.lastWrite.catch(() => {}).then(async () => {
      const db = await this.db
      return project ? db.put('projects', project, 'active') : db.delete('projects', 'active')
    })
    return this.lastWrite
  }
}
