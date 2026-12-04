import { describe, expect, it } from 'vitest'
import {
  angleDelta, angleLabel, clampView, fitScale, gestureView, normalizeAngle, panBy, passesRotationThreshold, placeAt,
  rotateBy, ROTATION_THRESHOLD, toImage, toScreen, twoFingerView, viewMatrix, viewOf, viewScale, wheelRotation, zoomAround,
} from '../src/view-transform'
import type { Point, Stage, View } from '../src/view-transform'

// Lienzo apaisado con una imagen vertical, como la payasa en un iPad horizontal.
const stage: Stage = { width: 800, height: 500, padding: 12, imageWidth: 300, imageHeight: 600 }
const view = (angle: number, zoom = 1, x = 0.5, y = 0.5): View => ({ zoom, x, y, angle })
const near = (actual: Point, expected: Point, digits = 9) => {
  expect(actual.x).toBeCloseTo(expected.x, digits)
  expect(actual.y).toBeCloseTo(expected.y, digits)
}
const center = { x: stage.width / 2, y: stage.height / 2 }
const rotate = (p: Point, around: Point, degrees: number): Point => {
  const r = degrees * Math.PI / 180
  const dx = p.x - around.x, dy = p.y - around.y
  return { x: around.x + dx * Math.cos(r) - dy * Math.sin(r), y: around.y + dx * Math.sin(r) + dy * Math.cos(r) }
}

describe('Encuadre con giro: pantalla ↔ imagen', () => {
  it('a 0° y 100 % coincide con el encaje anterior (centrado, margen de 12 px)', () => {
    const scale = Math.min((800 - 24) / 300, (500 - 24) / 600)
    expect(viewScale(stage, view(0))).toBe(scale)
    expect(viewMatrix(stage, view(0))).toEqual({
      a: scale, b: 0, c: -0, d: scale, e: 400 - 150 * scale, f: 250 - 300 * scale,
    })
    near(toScreen(stage, view(0), { x: 0, y: 0 }), { x: 400 - 150 * scale, y: 250 - 300 * scale })
  })

  for (const angle of [0, 90, 180, 270, 45, -30, 37, 359.5]) {
    for (const [zoom, x, y] of [[1, 0.5, 0.5], [2.5, 0.2, 0.8], [8, 1, 0]]) {
      it(`ida y vuelta a ${angle}° con zoom ${zoom} y centro (${x}, ${y})`, () => {
        const v = view(angle, zoom, x, y)
        for (const p of [{ x: 0, y: 0 }, { x: 300, y: 600 }, { x: 17.25, y: 431.5 }, { x: 150, y: 300 }]) {
          near(toImage(stage, v, toScreen(stage, v, p)), p)
        }
        for (const s of [{ x: 0, y: 0 }, { x: 799, y: 3 }, center]) near(toScreen(stage, v, toImage(stage, v, s)), s)
        // El punto (x, y) de la imagen está siempre en el centro del lienzo.
        near(toScreen(stage, v, { x: x * 300, y: y * 600 }), center)
      })
    }
  }

  it('la matriz del lienzo y toScreen dan el mismo punto', () => {
    const v = view(-30, 1.7, 0.3, 0.6)
    const { a, b, c, d, e, f } = viewMatrix(stage, v)
    const p = { x: 123, y: 456 }
    near(toScreen(stage, v, p), { x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f })
  })

  it('gira en sentido horario: a 90° la esquina superior izquierda pasa a la superior derecha', () => {
    const corner = toScreen(stage, view(90), { x: 0, y: 0 })
    const opposite = toScreen(stage, view(90), { x: 300, y: 600 })
    expect(corner.x).toBeGreaterThan(center.x)
    expect(corner.y).toBeLessThan(center.y)
    expect(opposite.x).toBeLessThan(center.x)
    expect(opposite.y).toBeGreaterThan(center.y)
    // Múltiplos de 90°: matriz exacta, sin restos de coma flotante.
    const { a, b, c, d } = viewMatrix(stage, view(90))
    expect([a, Math.abs(d)]).toEqual([0, 0])
    expect(b).toBeGreaterThan(0)
    expect(c).toBeLessThan(0)
  })

  it('a 100 % la imagen girada cabe entera dentro del margen en cualquier ángulo', () => {
    for (const angle of [0, 15, 45, 90, 135, 180, 222, 270, 330]) {
      const v = view(angle)
      const corners = [[0, 0], [300, 0], [0, 600], [300, 600]].map(([x, y]) => toScreen(stage, v, { x, y }))
      const xs = corners.map((p) => p.x), ys = corners.map((p) => p.y)
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(12 - 1e-9)
      expect(Math.max(...xs)).toBeLessThanOrEqual(788 + 1e-9)
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(12 - 1e-9)
      expect(Math.max(...ys)).toBeLessThanOrEqual(488 + 1e-9)
      // Y la llena en al menos una dirección.
      expect(Math.max(...xs) - Math.min(...xs) > 775.99 || Math.max(...ys) - Math.min(...ys) > 475.99).toBe(true)
    }
    expect(fitScale(stage, 90)).toBeCloseTo(Math.min(776 / 600, 476 / 300))
    expect(fitScale(stage, 270)).toBe(fitScale(stage, 90))
  })
})

describe('Ángulos', () => {
  it('normaliza a [0, 360) y muestra grados enteros', () => {
    expect(normalizeAngle(-30)).toBe(330)
    expect(normalizeAngle(720 + 45)).toBe(45)
    expect(Object.is(normalizeAngle(-0), 0)).toBe(true)
    expect(normalizeAngle(360)).toBe(0)
    expect(angleLabel(45)).toBe('45°')
    expect(angleLabel(-30)).toBe('330°')
    expect(angleLabel(359.6)).toBe('0°')
    expect(angleLabel(36.6)).toBe('37°')
  })

  it('la diferencia más corta cruza el 0', () => {
    expect(angleDelta(170, -170)).toBe(20)
    expect(angleDelta(-170, 170)).toBe(-20)
    expect(angleDelta(10, 350)).toBe(-20)
    expect(angleDelta(0, 180)).toBe(180)
  })

  it('viewOf acepta cámaras guardadas sin ángulo', () => {
    expect(viewOf({ zoom: 2, x: 0.1, y: 0.9 })).toEqual({ zoom: 2, x: 0.1, y: 0.9, angle: 0 })
    expect(viewOf({ zoom: 1, x: 0.5, y: 0.5, angle: -90 }).angle).toBe(270)
  })

  it('normalizeAngle nunca devuelve 360 ni −0 y un valor no finito da 0', () => {
    // Antes, −1e-15 daba 360: sameView lo trataba como distinto de 0 y cancelaba gestos.
    expect(normalizeAngle(-1e-15)).toBe(0)
    expect(normalizeAngle(-Number.MIN_VALUE)).toBe(0)
    for (const value of [NaN, Infinity, -Infinity]) expect(normalizeAngle(value)).toBe(0)
    expect(Object.is(normalizeAngle(-720), 0)).toBe(true)
    expect(normalizeAngle(-1e-9)).toBeCloseTo(360 - 1e-9, 12)
    expect(normalizeAngle(360 * 1000 + 37)).toBe(37)
    for (const value of [-1e-15, -1e-300, -359.9999999999999, 359.99999999999994, 719.9999999999999, -1e20, 1e20]) {
      const angle = normalizeAngle(value)
      expect(angle, String(value)).toBeGreaterThanOrEqual(0)
      expect(angle, String(value)).toBeLessThan(360)
      // Idempotente: el eco de la cámara compara ángulos ya normalizados.
      expect(normalizeAngle(angle)).toBe(angle)
    }
    expect(viewOf({ zoom: 1, x: 0.5, y: 0.5, angle: NaN }).angle).toBe(0)
    expect(clampView(view(NaN, 2))).toEqual(view(0, 2))
  })
})

describe('Zoom, desplazamiento y límites con giro', () => {
  it('clampView limita el zoom, centra a 100 % y conserva el giro', () => {
    expect(clampView(view(45, 0.5, 0.1, 0.9))).toEqual(view(45))
    expect(clampView(view(-90, 20, -1, 2))).toEqual(view(270, 8, 0, 1))
    expect(clampView(view(0, 1 + 1e-12, 0.2, 0.2))).toEqual(view(0))
  })

  it('zoomAround mantiene fijo el punto bajo el ancla con la imagen girada', () => {
    const start = view(37, 1.5, 0.4, 0.55)
    const anchor = { x: 520, y: 180 }
    const image = toImage(stage, start, anchor)
    const zoomed = zoomAround(stage, start, 3, anchor)
    expect(zoomed.zoom).toBe(3)
    expect(zoomed.angle).toBe(37)
    near(toScreen(stage, zoomed, image), anchor)
  })

  it('panBy mueve la imagen con el dedo aunque esté girada', () => {
    for (const angle of [0, 90, 200, -30]) {
      const start = view(angle, 3, 0.5, 0.5)
      const finger = { x: 300, y: 260 }
      const image = toImage(stage, start, finger)
      const moved = panBy(stage, start, 40, -25)
      near(toScreen(stage, moved, image), { x: finger.x + 40, y: finger.y - 25 })
    }
  })

  it('a 100 % no se desplaza: el arrastre deja la imagen centrada', () => {
    expect(panBy(stage, view(90), 50, 50)).toEqual(view(90))
  })

  it('rotateBy gira alrededor del centro y conserva zoom y encuadre', () => {
    expect(rotateBy(view(350, 2, 0.3, 0.7), 15)).toEqual(view(5, 2, 0.3, 0.7))
    expect(rotateBy(view(0), -90)).toEqual(view(270))
  })

  it('placeAt sitúa un punto de la imagen bajo un punto de la pantalla', () => {
    const placed = placeAt(stage, view(120, 4), { x: 30, y: 40 }, { x: 100, y: 400 })
    near(toScreen(stage, placed, { x: 30, y: 40 }), { x: 100, y: 400 })
  })
})

describe('Gesto de dos dedos', () => {
  const start = (a: Point, b: Point, v: View) => ({ a, b, view: v })

  it('un pellizco sin giro equivale al zoom anterior alrededor del punto medio', () => {
    const v = view(0, 1.5, 0.45, 0.5)
    const a = { x: 350, y: 250 }, b = { x: 450, y: 250 }
    const next = twoFingerView(stage, start(a, b, v), { x: 300, y: 250 }, { x: 500, y: 250 }, false)
    expect(next.zoom).toBe(3)
    expect(next.angle).toBe(0)
    near(toScreen(stage, next, toImage(stage, v, { x: 400, y: 250 })), { x: 400, y: 250 })
  })

  it('el giro de los dedos es un giro rígido alrededor de su punto medio', () => {
    const v = view(0, 2, 0.5, 0.5)
    const mid = { x: 380, y: 230 }
    const a = { x: mid.x - 80, y: mid.y }, b = { x: mid.x + 80, y: mid.y }
    const next = twoFingerView(stage, start(a, b, v), rotate(a, mid, 37), rotate(b, mid, 37), true)
    expect(next.angle).toBeCloseTo(37, 9)
    // Misma escala en pantalla: el zoom compensa que el encaje a 100 % cambie con el giro.
    expect(viewScale(stage, next)).toBeCloseTo(viewScale(stage, v), 9)
    // El punto bajo los dedos sigue debajo y cualquier otro gira 37° alrededor del punto medio.
    near(toScreen(stage, next, toImage(stage, v, mid)), mid)
    for (const p of [{ x: 100, y: 300 }, { x: 200, y: 50 }]) {
      near(toScreen(stage, next, p), rotate(toScreen(stage, v, p), mid, 37))
    }
  })

  it('pellizco, giro y arrastre a la vez, también en sentido antihorario', () => {
    const v = view(90, 1.2, 0.5, 0.5)
    const a = { x: 300, y: 200 }, b = { x: 420, y: 260 }
    const mid0 = { x: 360, y: 230 }
    const image = toImage(stage, v, mid0)
    const shift = { x: 30, y: -10 }
    const a1 = rotate({ x: 360 + (a.x - 360) * 1.5 + shift.x, y: 230 + (a.y - 230) * 1.5 + shift.y }, { x: 390, y: 220 }, -30)
    const b1 = rotate({ x: 360 + (b.x - 360) * 1.5 + shift.x, y: 230 + (b.y - 230) * 1.5 + shift.y }, { x: 390, y: 220 }, -30)
    const next = twoFingerView(stage, start(a, b, v), a1, b1, true)
    expect(next.angle).toBeCloseTo(60, 9)
    expect(viewScale(stage, next)).toBeCloseTo(viewScale(stage, v) * 1.5, 9)
    near(toScreen(stage, next, image), { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 })
  })

  it('sin permiso de giro, el ángulo no cambia aunque giren los dedos', () => {
    const v = view(45, 2)
    const a = { x: 300, y: 250 }, b = { x: 500, y: 250 }
    const next = twoFingerView(stage, start(a, b, v), rotate(a, center, 30), rotate(b, center, 30), false)
    expect(next.angle).toBe(45)
    expect(next.zoom).toBeCloseTo(2, 9)
  })

  it('el umbral separa un pellizco con temblor de un giro', () => {
    const a = { x: 300, y: 250 }, b = { x: 500, y: 250 }
    const s = start(a, b, view(0))
    expect(passesRotationThreshold(s, rotate(a, center, ROTATION_THRESHOLD - 1), rotate(b, center, ROTATION_THRESHOLD - 1))).toBe(false)
    expect(passesRotationThreshold(s, rotate(a, center, -(ROTATION_THRESHOLD + 1)), rotate(b, center, -(ROTATION_THRESHOLD + 1)))).toBe(true)
  })

  it('con los dedos juntos, un temblor que supera los 10° no basta: hace falta separación o arco', () => {
    // Dedos a 40 px: un desvío de 8 px de un dedo ya son ≈11°, pero solo ≈8 px de arco.
    const a = { x: 380, y: 250 }, b = { x: 420, y: 250 }
    const s = start(a, b, view(0))
    const tremor = { x: 420, y: 258 }
    expect(Math.abs(angleDelta(0, Math.atan2(8, 40) * 180 / Math.PI))).toBeGreaterThan(ROTATION_THRESHOLD)
    expect(passesRotationThreshold(s, a, tremor)).toBe(false)
    // Ambos dedos en sentidos opuestos (≈22°) y separándose hasta 300 px: el ángulo se midió
    // sobre un segmento de 40 px, así que sigue siendo un pellizco.
    expect(passesRotationThreshold(s, { x: 250, y: 250 - 8 * 7.5 }, { x: 550, y: 250 + 8 * 7.5 })).toBe(false)
    // Un giro deliberado con los dedos juntos sí pasa en cuanto el arco llega a 25 px (≈36° a 40 px).
    const mid = { x: 400, y: 250 }
    expect(passesRotationThreshold(s, rotate(a, mid, 30), rotate(b, mid, 30))).toBe(false)
    expect(passesRotationThreshold(s, rotate(a, mid, 40), rotate(b, mid, 40))).toBe(true)
    // Con los dedos a 80 px o más basta el umbral en grados; a 60 px, 11° (11,5 px de arco) no.
    const wide = start({ x: 350, y: 250 }, { x: 450, y: 250 }, view(0))
    expect(passesRotationThreshold(wide, rotate(wide.a, mid, 11), rotate(wide.b, mid, 11))).toBe(true)
    const narrow = start({ x: 370, y: 250 }, { x: 430, y: 250 }, view(0))
    expect(passesRotationThreshold(narrow, rotate(narrow.a, mid, 11), rotate(narrow.b, mid, 11))).toBe(false)
  })

  it('reducir por debajo del 100 % vuelve a centrar, con el giro conservado', () => {
    const v = view(30, 1.1, 0.4, 0.4)
    const next = gestureView(stage, v, { x: 200, y: 200 }, { x: 260, y: 220 }, 0.5, 5)
    expect(next).toEqual(view(35))
  })

  it('el gesto de Safari con escala 2 en el centro solo cambia el zoom', () => {
    expect(gestureView(stage, view(0), center, center, 2, 0)).toEqual(view(0, 2))
  })
})

describe('Mayús + rueda', () => {
  it('gira 15° por muesca y en ambos ejes, con tope por evento', () => {
    expect(wheelRotation({ deltaX: 0, deltaY: 100, deltaMode: 0 }, 800)).toBe(15)
    expect(wheelRotation({ deltaX: -40, deltaY: 0, deltaMode: 0 }, 800)).toBe(-6)
    expect(wheelRotation({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 800)).toBeCloseTo(7.2)
    expect(wheelRotation({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 800)).toBe(15)
    expect(wheelRotation({ deltaX: 0, deltaY: -1000, deltaMode: 0 }, 800)).toBe(-15)
  })
})
