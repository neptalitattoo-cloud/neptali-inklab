import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import { PROJECT_VERSION } from './core/model'
import type { Project } from './core/model'

interface InkLabDB extends DBSchema {
  projects: { key: 'active'; value: Project }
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
    if (project && project.version !== PROJECT_VERSION) throw new Error('El formato del proyecto guardado es incompatible.')
    return project
  }

  save(project: Project | null): Promise<unknown> {
    this.lastWrite = this.lastWrite.catch(() => {}).then(async () => {
      const db = await this.db
      return project ? db.put('projects', project, 'active') : db.delete('projects', 'active')
    })
    return this.lastWrite
  }
}
