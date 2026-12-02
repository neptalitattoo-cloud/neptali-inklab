import type { Ingredient } from './model'

export function validateFill(fillMl: number, capacityMl: number): void {
  if (!Number.isFinite(capacityMl) || capacityMl <= 0) throw new Error('La capacidad debe ser mayor que cero.')
  if (!Number.isFinite(fillMl) || fillMl <= 0) throw new Error('El llenado debe ser mayor que cero.')
  if (fillMl > capacityMl) throw new Error('El llenado supera la capacidad útil.')
}

export function calculateCap(fillMl: number, capacityMl: number, ingredients: Ingredient[]) {
  validateFill(fillMl, capacityMl)
  for (const { parts, mlPerDrop } of ingredients) {
    if (!Number.isFinite(parts) || parts < 0) throw new Error('Las partes deben ser números no negativos.')
    if (mlPerDrop !== undefined && (!Number.isFinite(mlPerDrop) || mlPerDrop <= 0)) {
      throw new Error('La calibración debe ser mayor que cero.')
    }
  }
  const total = ingredients.reduce((sum, { parts }) => sum + parts, 0)
  if (!Number.isFinite(total) || total <= 0) throw new Error('La suma de las partes debe ser mayor que cero.')

  return ingredients.map(({ name, parts, mlPerDrop }) => {
    const ml = fillMl * (parts / total)
    return { name, ml, drops: mlPerDrop === undefined ? undefined : ml / mlPerDrop }
  })
}
