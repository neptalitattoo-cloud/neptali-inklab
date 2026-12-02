import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, PROJECT_VERSION } from '../src/core/model'
import type { Project } from '../src/core/model'
import { buildMap } from '../src/core/segment'
import { ProjectStore } from '../src/persistence'

function fixture(): Project {
  const data = Uint8ClampedArray.of(216, 76, 65, 255, 0, 0, 0, 0, 216, 76, 65, 255)
  const map = buildMap({ data, width: 3, height: 1 }, 'color', DEFAULT_SETTINGS, 9.5)
  return {
    version: PROJECT_VERSION, mode: 'color', settings: DEFAULT_SETTINGS, widthCm: 9.5,
    original: { name: 'motivo.png', blob: new Blob([data], { type: 'image/png' }) },
    map, view: 'original', camera: { zoom: 1.5, x: 0.3, y: 0.7 },
    customInks: [{ id: 'rojo', nombre: 'Rojo', fabricante: '', linea: '', referencia: 'Rojo', fuente: '',
      fecha: '2026-12-02', tipo: 'color', evidencia: 'manual', hex: '#D84C41' }],
    caps: [{ id: 'cap-1', name: 'Rojo', fillMl: 0.8, capacityMl: 1, inkId: 'rojo' }],
    progress: { 'F-0001': { status: 'hecho', capId: 'cap-1' }, 'F-0002': { status: 'pendiente', capId: 'cap-1' } },
    selectedId: 'F-0002',
  }
}

describe('IndexedDB', () => {
  it('reabre el proyecto con el Blob, etiquetas, asignaciones y selección exactos', async () => {
    const project = fixture()
    await new ProjectStore('round-trip').save(project)
    const restored = await new ProjectStore('round-trip').load()
    expect(restored).toEqual(project)
    expect(restored?.map.labels).toBeInstanceOf(Uint32Array)
    expect(restored?.original.blob.type).toBe('image/png')
    expect(await restored?.original.blob.arrayBuffer()).toEqual(await project.original.blob.arrayBuffer())
  })

  it('respeta el orden de guardados concurrentes y borra con Nuevo proyecto', async () => {
    const store = new ProjectStore('write-order')
    const project = fixture()
    const first = store.save(project)
    const second = store.save({ ...project, selectedId: 'F-0001' })
    await Promise.all([first, second])
    expect((await store.load())?.selectedId).toBe('F-0001')
    await store.save(null)
    expect(await new ProjectStore('write-order').load()).toBeUndefined()
  })

  it('restaura mapas anteriores con el mínimo por defecto y conserva el valor 0 guardado', async () => {
    const store = new ProjectStore('legacy-settings')
    const project = fixture()
    await store.save(project)
    const { grayLimit, colorLimit, smoothing, ignoreWhite } = project.settings
    const db = await openDB('legacy-settings')
    await db.put('projects', { ...project, settings: { grayLimit, colorLimit, smoothing, ignoreWhite } }, 'active')
    db.close()
    expect(await store.load()).toEqual(project)

    await store.save({ ...project, settings: { ...project.settings, minAreaMm2: 0 } })
    expect((await store.load())?.settings.minAreaMm2).toBe(0)
  })
})
