import { calculateCap, validateFill } from './core/caps'
import { CATALOG } from './core/catalog'
import type { Cap, Ingredient, Ink } from './core/model'
import { element, errorText, formats, setText } from './ui'

const dialog = element<HTMLDialogElement>('cap-dialog')
const form = element<HTMLFormElement>('cap-form')
const source = element<HTMLSelectElement>('cap-source')
const choice = element<HTMLSelectElement>('ink-choice')
const value = (id: string) => element<HTMLInputElement>(id).value.trim()
const number = (id: string) => element<HTMLInputElement>(id).valueAsNumber

type NewCap = Omit<Extract<Cap, { inkId: string }>, 'id'> | Omit<Extract<Cap, { formula: unknown }>, 'id'>

export function connectCapForm(onSave: (cap: NewCap, ink?: Ink) => void) {
  const slots = ['Negro', 'Blanco', 'Diluyente']
  const rows = slots.map((kind, i) => {
    const row = document.createElement('div')
    row.className = 'ingredient-row'
    row.innerHTML = `
      <label>${kind}<input id="ingredient-name-${i}" maxlength="80" placeholder="Producto"></label>
      <label>Partes<input id="ingredient-parts-${i}" type="number" min="0" step="any" inputmode="decimal" value="${i === 0 ? 1 : 0}"></label>
      <label>ml/gota<input id="ingredient-drop-${i}" type="number" min="0" step="any" inputmode="decimal" placeholder="Opcional"></label>
    `
    return row
  })
  element('ingredients').replaceChildren(...rows)

  const readIngredients = (): Ingredient[] => slots.map((kind, i) => {
    const calibrationId = 'ingredient-drop-' + i
    return {
      name: value('ingredient-name-' + i) || kind,
      parts: number('ingredient-parts-' + i),
      mlPerDrop: value(calibrationId) ? number(calibrationId) : undefined,
    }
  })

  let inventory: readonly Ink[] = CATALOG

  const update = () => {
    element('cap-error').hidden = true
    element('catalog-fields').hidden = source.value !== 'catalogo'
    choice.disabled = source.value !== 'catalogo'
    element('color-fields').hidden = source.value !== 'color'
    element('formula-fields').hidden = source.value !== 'formula'
    element<HTMLInputElement>('ink-name').required = source.value === 'color'
    element<HTMLInputElement>('ink-hex').required = source.value === 'color'
    element<HTMLInputElement>('ink-hex').disabled = source.value !== 'color'
    for (const row of rows) {
      for (const input of row.querySelectorAll('input')) input.disabled = source.value !== 'formula'
    }
    const ink = inventory.find(({ id }) => id === choice.value)
    const link = element<HTMLAnchorElement>('ink-source')
    link.hidden = !ink?.fuente
    if (ink?.fuente) link.href = ink.fuente

    if (source.value !== 'formula') return
    try {
      const result = calculateCap(number('cap-fill'), number('cap-capacity'), readIngredients())
      setText('cap-output', result.filter(({ ml }) => ml > 0).map(({ name, ml, drops }) => {
        const volume = formats.volume.format(ml) + ' ml'
        const estimated = drops === undefined ? '' : ' (≈ ' + formats.value.format(drops) + ' gotas)'
        return name + ' · ' + volume + estimated
      }).join(' / '))
    } catch (error) {
      setText('cap-output', errorText(error))
    }
  }

  form.addEventListener('input', update)
  form.addEventListener('change', update)
  element('close-cap').addEventListener('click', () => dialog.close())
  element('cancel-cap').addEventListener('click', () => dialog.close())

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const base = { name: value('cap-name'), capacityMl: number('cap-capacity'), fillMl: number('cap-fill') }
    try {
      validateFill(base.fillMl, base.capacityMl)
      if (!base.name) throw new Error('Escribe un nombre para el cap.')
      switch (source.value) {
        case 'formula': {
          const ingredients = readIngredients()
          calculateCap(base.fillMl, base.capacityMl, ingredients)
          if (ingredients.some(({ parts }, i) => parts > 0 && !value('ingredient-name-' + i))) {
            throw new Error('Identifica cada producto con partes mayores que cero.')
          }
          onSave({ ...base, formula: { name: 'Fórmula de ' + base.name, origin: 'manual', ingredients } })
          break
        }
        case 'color': {
          const nombre = value('ink-name')
          const hex = value('ink-hex').toUpperCase()
          if (!nombre || !/^#[0-9A-F]{6}$/.test(hex)) throw new Error('Escribe el nombre y un hex de seis dígitos.')
          const ink: Ink = {
            id: 'tinta-' + Date.now(),
            tipo: 'color',
            evidencia: 'manual',
            nombre,
            hex,
            fabricante: value('ink-maker'),
            linea: value('ink-line'),
            referencia: nombre,
            fuente: '',
            fecha: new Date().toISOString().slice(0, 10),
          }
          onSave({ ...base, inkId: ink.id }, ink)
          break
        }
        default:
          if (!choice.value || choice.value === 'reserva') throw new Error('Selecciona una tinta para el cap.')
          onSave({ ...base, inkId: choice.value })
      }
      dialog.close()
    } catch (error) {
      const message = element('cap-error')
      message.textContent = errorText(error)
      message.hidden = false
    }
  })

  return (inks: Ink[]) => {
    form.reset()
    inventory = [...CATALOG, ...inks]
    choice.replaceChildren(
      new Option('Elige una tinta', ''),
      ...inventory.map((ink) => {
        const option = new Option(ink.tipo === 'reserva' ? 'Reserva de piel (0 ml, disponible en la ficha)' : ink.nombre, ink.id)
        option.disabled = ink.tipo === 'reserva'
        return option
      }),
    )
    choice.options[0].disabled = true
    choice.required = true
    choice.selectedIndex = 0
    update()
    dialog.showModal()
  }
}
