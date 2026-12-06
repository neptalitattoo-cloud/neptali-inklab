// Matemática pura del encuadre: zoom, desplazamiento y giro libre del lienzo.
// Sin DOM, para poder probarla con Vitest. Coordenadas de pantalla en píxeles CSS
// relativos al lienzo; coordenadas de imagen en píxeles del mapa (0..width, 0..height).

import type { Camera } from './core/model'

export type Point = { x: number; y: number }

/** Lienzo (px CSS), margen del encuadre a 100 % y tamaño de la imagen (px del mapa). */
export interface Stage {
  width: number
  height: number
  padding: number
  imageWidth: number
  imageHeight: number
}

/**
 * Encuadre completo. `x`/`y` son el punto de la imagen (0–1) que queda en el centro del lienzo,
 * `zoom` es relativo al encaje a 100 % con el giro actual y `angle` va en grados, en sentido horario.
 */
export interface View { zoom: number; x: number; y: number; angle: number }

export type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number }

export const MIN_ZOOM = 1
export const MAX_ZOOM = 8
/** Grados que deben girar los dedos antes de que un pellizco empiece a girar la imagen. */
export const ROTATION_THRESHOLD = 10
/** Separación de los dedos (px CSS) a partir de la cual basta el umbral en grados. */
export const ROTATION_MIN_SPAN = 80
/** Con los dedos más juntos, arco mínimo (separación × giro en radianes, px CSS) que deben recorrer. */
export const ROTATION_MIN_ARC = 25
/** Grados por píxel de rueda con Mayús y tope por evento. */
const WHEEL_DEGREES_PER_PX = 0.15
const WHEEL_MAX_STEP = 15

export function viewOf(camera: Camera): View {
  return { zoom: camera.zoom, x: camera.x, y: camera.y, angle: normalizeAngle(camera.angle ?? 0) }
}

/** Ángulo en [0, 360). Un valor no finito da 0 para que un NaN no se propague a toda la vista. */
export function normalizeAngle(degrees: number) {
  if (!Number.isFinite(degrees)) return 0
  // Nunca devuelve 360 (p. ej. con −1e-15) ni −0.
  return ((degrees % 360) + 360) % 360
}

/** Texto del ángulo para la barra, p. ej. «45°» o «330°». */
export function angleLabel(degrees: number) {
  return (Math.round(normalizeAngle(degrees)) % 360) + '°'
}

/** Diferencia con signo más corta entre dos ángulos, en (−180, 180]. */
export function angleDelta(from: number, to: number) {
  const delta = normalizeAngle(to - from)
  return delta > 180 ? delta - 360 : delta
}

/** Coseno y seno exactos en múltiplos de 90° para no introducir sesgos de redondeo al dibujar. */
function cosSin(degrees: number): [number, number] {
  const angle = normalizeAngle(degrees)
  if (angle === 0) return [1, 0]
  if (angle === 90) return [0, 1]
  if (angle === 180) return [-1, 0]
  if (angle === 270) return [0, -1]
  const radians = angle * Math.PI / 180
  return [Math.cos(radians), Math.sin(radians)]
}

/** Escala que encaja la imagen girada completa dentro del lienzo menos el margen. */
export function fitScale(stage: Stage, angle: number) {
  const [cos, sin] = cosSin(angle).map(Math.abs)
  const { imageWidth: w, imageHeight: h } = stage
  const boxWidth = w * cos + h * sin
  const boxHeight = w * sin + h * cos
  return Math.max(0.01, Math.min((stage.width - stage.padding * 2) / boxWidth, (stage.height - stage.padding * 2) / boxHeight))
}

export function viewScale(stage: Stage, view: View) {
  return fitScale(stage, view.angle) * view.zoom
}

/** Matriz imagen → pantalla en el formato de `CanvasRenderingContext2D.transform(a, b, c, d, e, f)`. */
export function viewMatrix(stage: Stage, view: View): Matrix {
  const scale = viewScale(stage, view)
  const [cos, sin] = cosSin(view.angle)
  const a = scale * cos, b = scale * sin, c = -scale * sin, d = scale * cos
  const cx = view.x * stage.imageWidth, cy = view.y * stage.imageHeight
  return { a, b, c, d, e: stage.width / 2 - (a * cx + c * cy), f: stage.height / 2 - (b * cx + d * cy) }
}

export function toScreen(stage: Stage, view: View, point: Point): Point {
  const { a, b, c, d, e, f } = viewMatrix(stage, view)
  return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f }
}

/** Transformación inversa: el punto de la imagen bajo un punto de la pantalla. */
export function toImage(stage: Stage, view: View, point: Point): Point {
  const scale = viewScale(stage, view)
  const [cos, sin] = cosSin(view.angle)
  const dx = point.x - stage.width / 2, dy = point.y - stage.height / 2
  return {
    x: view.x * stage.imageWidth + (cos * dx + sin * dy) / scale,
    y: view.y * stage.imageHeight + (-sin * dx + cos * dy) / scale,
  }
}

export function clampZoom(zoom: number) {
  // Absorbe el error de coma flotante al volver al encaje tras un gesto.
  if (!Number.isFinite(zoom) || zoom < MIN_ZOOM + 1e-9) return MIN_ZOOM
  return Math.min(MAX_ZOOM, zoom)
}

/** Limita el zoom, centra la imagen a 100 % y mantiene el centro del lienzo sobre la imagen. */
export function clampView(view: View): View {
  const zoom = clampZoom(view.zoom)
  const angle = normalizeAngle(view.angle)
  if (zoom === MIN_ZOOM) return { zoom, x: 0.5, y: 0.5, angle }
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  return { zoom, x: clamp(view.x), y: clamp(view.y), angle }
}

/** Ajusta el desplazamiento para que `image` quede bajo `screen`, sin cambiar zoom ni giro. */
export function placeAt(stage: Stage, view: View, image: Point, screen: Point): View {
  const scale = viewScale(stage, view)
  const [cos, sin] = cosSin(view.angle)
  const dx = screen.x - stage.width / 2, dy = screen.y - stage.height / 2
  return {
    ...view,
    x: (image.x - (cos * dx + sin * dy) / scale) / stage.imageWidth,
    y: (image.y - (-sin * dx + cos * dy) / scale) / stage.imageHeight,
  }
}

/** Zoom que mantiene fijo en pantalla el punto de la imagen bajo `anchor`. */
export function zoomAround(stage: Stage, view: View, zoom: number, anchor: Point): View {
  const image = toImage(stage, view, anchor)
  return clampView(placeAt(stage, { ...view, zoom: clampZoom(zoom) }, image, anchor))
}

/** Arrastra la imagen `dx`, `dy` píxeles de pantalla, con cualquier giro. */
export function panBy(stage: Stage, view: View, dx: number, dy: number): View {
  const center = { x: stage.width / 2, y: stage.height / 2 }
  const image = toImage(stage, view, center)
  return clampView(placeAt(stage, view, image, { x: center.x + dx, y: center.y + dy }))
}

/** Gira alrededor del centro del lienzo conservando el zoom. */
export function rotateBy(view: View, degrees: number): View {
  return clampView({ ...view, angle: view.angle + degrees })
}

/**
 * Escala por `ratio` y gira `degrees` el encuadre `start` de modo que el punto de la imagen
 * que estaba bajo `from` quede bajo `to`. La escala en pantalla sigue a los dedos aunque el
 * encaje a 100 % cambie con el giro.
 */
export function gestureView(stage: Stage, start: View, from: Point, to: Point, ratio: number, degrees: number): View {
  const image = toImage(stage, start, from)
  const angle = normalizeAngle(start.angle + degrees)
  const refit = angle === start.angle ? 1 : fitScale(stage, start.angle) / fitScale(stage, angle)
  const zoom = clampZoom(start.zoom * ratio * refit)
  return clampView(placeAt(stage, { ...start, zoom, angle }, image, to))
}

/** Ángulo del segmento a → b en grados (sentido horario en pantalla). */
export function fingerAngle(a: Point, b: Point) {
  return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI
}

export type TwoFingers = { a: Point; b: Point; view: View }

/** Pellizco, arrastre y giro de dos dedos alrededor de su punto medio. */
export function twoFingerView(stage: Stage, start: TwoFingers, a: Point, b: Point, rotate: boolean): View {
  const ratio = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) / Math.max(1, Math.hypot(start.b.x - start.a.x, start.b.y - start.a.y))
  const from = { x: (start.a.x + start.b.x) / 2, y: (start.a.y + start.b.y) / 2 }
  const to = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const degrees = rotate ? angleDelta(fingerAngle(start.a, start.b), fingerAngle(a, b)) : 0
  return gestureView(stage, start.view, from, to, ratio, degrees)
}

/**
 * Si los dedos han girado lo bastante para pasar de pellizco a giro. Además del umbral en grados,
 * con los dedos juntos el ángulo del segmento es ruidoso (8 px de temblor a 40 px ya son 11°), así
 * que se exige una separación mínima o un arco mínimo. Se usa la separación menor (al empezar o
 * ahora), porque el ángulo es tan preciso como el segmento más corto con el que se mide.
 */
export function passesRotationThreshold(start: TwoFingers, a: Point, b: Point) {
  const turn = Math.abs(angleDelta(fingerAngle(start.a, start.b), fingerAngle(a, b)))
  if (!(turn > ROTATION_THRESHOLD)) return false
  const span = Math.min(Math.hypot(start.b.x - start.a.x, start.b.y - start.a.y), Math.hypot(b.x - a.x, b.y - a.y))
  return span >= ROTATION_MIN_SPAN || span * turn * Math.PI / 180 >= ROTATION_MIN_ARC
}

/** Delta de rueda en píxeles: algunos navegadores lo envían en líneas (deltaMode 1) o en páginas (2). */
export function wheelPixels(delta: number, deltaMode: number, pageHeight: number) {
  return delta * (deltaMode === 1 ? 16 : deltaMode === 2 ? pageHeight : 1)
}

/** Grados para Mayús + rueda: la rueda vertical suele llegar como horizontal con Mayús. */
export function wheelRotation(event: { deltaX: number; deltaY: number; deltaMode: number }, pageHeight: number) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  const pixels = wheelPixels(delta, event.deltaMode, pageHeight)
  return Math.max(-WHEEL_MAX_STEP, Math.min(WHEEL_MAX_STEP, pixels * WHEEL_DEGREES_PER_PX))
}

/**
 * Zoom de Ctrl/⌘ + rueda (o pellizco del trackpad), con el delta normalizado a píxeles (B20). Un paso se
 * limita a ×2 o ÷2 para que una rueda por páginas no salte del 100 % al 800 %.
 */
export function wheelZoomFactor(event: { deltaY: number; deltaMode: number }, pageHeight: number) {
  const pixels = wheelPixels(event.deltaY, event.deltaMode, pageHeight)
  return Math.max(0.5, Math.min(2, Math.exp(-pixels * 0.0015)))
}
