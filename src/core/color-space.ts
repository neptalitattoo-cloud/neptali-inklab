import type { Lab } from './model'

// CIE 1931 2° observer, D65 reference white for sRGB. XYZ is normalized to Y=1.
const WHITE_X = 0.95047
const WHITE_Z = 1.08883
const EPSILON = 216 / 24389
const KAPPA = 24389 / 27

const linear = Float64Array.from({ length: 256 }, (_, byte) => {
  const s = byte / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
})

const labCurve = (t: number) => t > EPSILON ? Math.cbrt(t) : (KAPPA * t + 16) / 116
const inverseCurve = (t: number) => t ** 3 > EPSILON ? t ** 3 : (116 * t - 16) / KAPPA
const luminance = (r: number, g: number, b: number) =>
  0.2126729 * r + 0.7151522 * g + 0.0721750 * b

export function lightness(r: number, g: number, b: number): number {
  return Math.min(100, 116 * labCurve(luminance(linear[r], linear[g], linear[b])) - 16)
}

export function rgbToLab(red: number, green: number, blue: number): Lab {
  const r = linear[red], g = linear[green], b = linear[blue]
  const x = labCurve((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE_X)
  const y = labCurve(luminance(r, g, b))
  const z = labCurve((0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / WHITE_Z)
  return { l: Math.min(100, 116 * y - 16), a: 500 * (x - y), b: 200 * (y - z) }
}

function toByte(linearValue: number): number {
  const c = Math.max(0, Math.min(1, linearValue))
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))
}

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
}

export function hexToRgb(hex: string): [number, number, number] {
  const rgb = Number.parseInt(hex.slice(1), 16)
  return [rgb >> 16, (rgb >> 8) & 255, rgb & 255]
}

export function labToHex({ l, a, b }: Lab): string {
  const fy = (l + 16) / 116
  const x = WHITE_X * inverseCurve(fy + a / 500)
  const y = inverseCurve(fy)
  const z = WHITE_Z * inverseCurve(fy - b / 200)
  return rgbToHex(
    toByte( 3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
    toByte(-0.9692660 * x + 1.8760108 * y + 0.0415560 * z),
    toByte( 0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
  )
}

export function neutralHex(l: number): string {
  const byte = toByte(inverseCurve((l + 16) / 116))
  return rgbToHex(byte, byte, byte)
}

export const labDistanceSquared = (a: Lab, b: Lab): number =>
  (a.l - b.l) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2

// CIEDE2000 with unit parametric factors. Sharma, Wu and Dalal (2005).
export function deltaE2000(first: Lab, second: Lab): number {
  const radians = Math.PI / 180
  const chromaRatio = (c: number) => c ** 7 / (c ** 7 + 25 ** 7)
  const meanChroma = (Math.hypot(first.a, first.b) + Math.hypot(second.a, second.b)) / 2
  const correction = (1 - Math.sqrt(chromaRatio(meanChroma))) / 2
  const polar = ({ a, b }: Lab) => {
    const adjustedA = a * (1 + correction)
    const hue = Math.atan2(b, adjustedA) / radians
    return { c: Math.hypot(adjustedA, b), h: hue < 0 ? hue + 360 : hue }
  }
  const { c: c1, h: h1 } = polar(first)
  const { c: c2, h: h2 } = polar(second)
  const neutral = c1 * c2 === 0
  const hueDifference = h2 - h1
  const deltaHue = neutral ? 0 : hueDifference > 180 ? hueDifference - 360
    : hueDifference < -180 ? hueDifference + 360 : hueDifference
  const meanHue = neutral ? h1 + h2 : Math.abs(hueDifference) <= 180 ? (h1 + h2) / 2
    : ((h1 + h2) / 2 + 180) % 360
  const cos = (degrees: number) => Math.cos(degrees * radians)
  const hueWeight = 1 - 0.17 * cos(meanHue - 30) + 0.24 * cos(2 * meanHue)
    + 0.32 * cos(3 * meanHue + 6) - 0.20 * cos(4 * meanHue - 63)
  const lightnessOffset = ((first.l + second.l) / 2 - 50) ** 2
  const lightnessWeight = 1 + 0.015 * lightnessOffset / Math.sqrt(20 + lightnessOffset)
  const adjustedChroma = (c1 + c2) / 2
  const chromaWeight = 1 + 0.045 * adjustedChroma
  const hueScale = 1 + 0.015 * adjustedChroma * hueWeight
  const rotation = 30 * Math.exp(-(((meanHue - 275) / 25) ** 2))
  const interaction = -2 * Math.sqrt(chromaRatio(adjustedChroma)) * Math.sin(2 * rotation * radians)
  const lightnessTerm = (second.l - first.l) / lightnessWeight
  const chromaTerm = (c2 - c1) / chromaWeight
  const hueTerm = 2 * Math.sqrt(c1 * c2) * Math.sin(deltaHue * radians / 2) / hueScale
  return Math.sqrt(lightnessTerm ** 2 + chromaTerm ** 2 + hueTerm ** 2 + interaction * chromaTerm * hueTerm)
}
