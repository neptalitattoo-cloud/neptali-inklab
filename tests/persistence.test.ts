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
    log: [],
    selectedId: 'F-0002',
  }
}

describe('IndexedDB', () => {
  it('reabre el proyecto con el Blob, etiquetas, asignaciones y selección exactos', async () => {
    const project = fixture()
    project.modeSource = 'manual'
    project.detection = { mode: 'grises', colorShare: 0.02, paperBackground: true }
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

  it('restaura mapas anteriores con la limpieza desactivada y recupera su cámara', async () => {
    const project = fixture()
    const { grayLimit, colorLimit, smoothing, ignoreWhite } = project.settings
    const db = await openDB('legacy-settings', 1, {
      upgrade(db) { db.createObjectStore('projects') },
    })
    await db.put('projects', { ...project, settings: { grayLimit, colorLimit, smoothing, ignoreWhite } }, 'active')
    db.close()
    const store = new ProjectStore('legacy-settings')
    const uncleaned = { ...project, settings: { ...project.settings, minAreaMm2: 0 } }
    expect(await store.load()).toEqual(uncleaned)

    await store.save(uncleaned)
    expect(await store.load()).toEqual(uncleaned)
  })

  it('guarda la cámara sin reescribir el proyecto y la restablece al sustituirlo', async () => {
    const name = 'camera-only'
    const store = new ProjectStore(name)
    const project = fixture()
    await store.save(project)
    const db = await openDB(name)
    const before = await db.get('projects', 'active')
    const put = IDBObjectStore.prototype.put
    const writtenStores: string[] = []
    IDBObjectStore.prototype.put = function (...args) {
      writtenStores.push(this.name)
      return put.apply(this, args)
    }
    const camera = { zoom: 3, x: 0.8, y: 0.1 }
    try {
      await store.saveCamera(camera)
    } finally {
      IDBObjectStore.prototype.put = put
    }
    expect(writtenStores).toEqual(['camera'])
    expect(await db.get('projects', 'active')).toEqual(before)
    expect(await new ProjectStore(name).load()).toEqual({ ...project, camera })
    await Promise.all([store.saveCamera(camera), store.save(project)])
    expect((await store.load())?.camera).toEqual(project.camera)
    await store.save(null)
    expect(await db.get('camera', 'active')).toBeUndefined()
    db.close()
  })

  it('conserva la cámara guardada si falla la escritura del proyecto al que pertenece el nuevo encuadre', async () => {
    const store = new ProjectStore('camera-after-failure')
    const project = fixture()
    await store.save(project)
    const replacement = { ...project, original: { ...project.original, name: 'reemplazo.png' } }
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args)
      if (this.name === 'camera' && this.transaction.objectStoreNames.contains('projects')) this.transaction.abort()
      return request
    }
    try {
      const save = store.save(replacement)
      const zoom = store.saveCamera({ ...project.camera, zoom: 3 })
      await Promise.all([expect(save).rejects.toThrow(), expect(zoom).rejects.toThrow()])
    } finally {
      IDBObjectStore.prototype.put = put
    }
    expect(await store.load()).toEqual(project)
    await store.save(replacement)
    expect(await store.load()).toEqual(replacement)
  })

  it('guarda tintas añadidas en el inventario local', async () => {
    const store = new ProjectStore('inventory-extras')
    expect(await store.loadInventory()).toEqual([])
    const item = {
      id: 'ink-salem', brand: 'World Famous', name: 'Salem', size: '30ml', sku: 'SALEM-30',
      role: 'color' as const, origin: 'manual' as const, approxHex: '#4A5D3A',
    }
    await store.saveInventory([item])
    expect(await new ProjectStore('inventory-extras').loadInventory()).toEqual([item])
  })

  it('conserva la disponibilidad al recargar o borrar el proyecto, y permite reactivar por SKU', async () => {
    const name = 'inventory-availability'
    const store = new ProjectStore(name)
    const ink = 'ink-radevo30-barred'
    expect(await store.loadUnavailableInks()).toEqual(new Set())
    await store.save(fixture())
    await store.saveUnavailableInks(new Set([ink]))
    await store.save(null)
    const reopened = new ProjectStore(name)
    expect(await reopened.load()).toBeUndefined()
    expect(await reopened.loadUnavailableInks()).toEqual(new Set([ink]))
    await reopened.saveUnavailableInks(new Set())
    expect(await new ProjectStore(name).loadUnavailableInks()).toEqual(new Set())
  })

  it('completa el registro vacío al abrir un proyecto anterior', async () => {
    const project = fixture()
    const { log: _log, ...legacy } = project
    const store = new ProjectStore('legacy-log')
    await store.save(legacy as Project)
    expect((await store.load())?.log).toEqual([])
  })
})
