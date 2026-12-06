#!/usr/bin/env node
// Construye el catálogo completo de tintas de Killer Ink a partir de las páginas
// públicas «Nach Farbe suchen» (una por familia de color) guardadas como texto.
//
// Uso:
//   node scripts/catalogo-killer-ink.mjs <carpeta-raw> <salida-completa.json> [salida-recortada.json] [fuentes-oficiales.json]
//
// El cuarto argumento (officialPath) es otro archivo de fuentes oficiales; por defecto,
// scripts/fuentes-oficiales.json (junto a este script).
//
// Cada archivo de <carpeta-raw> se llama como la familia (rot.txt, blau.txt, ...).
// Formatos aceptados por línea:
//   1) compacto:  Nombre del producto;precio-con-IVA;1|0   (1 = en stock)
//   2) texto de la página tal como lo devuelve un lector (WebFetch / «guardar como texto»):
//      bloques «In den Warenkorb» | «Nicht auf Lager», luego el nombre y el precio «21,42 € 18,00 €».
//
// El script NO descarga nada: killerinktattoo.de está detrás de un reto de Cloudflare
// para clientes sin navegador (HTTP 403 «Just a moment...»), y no se debe saltar.
// Los colores salen solo del nombre y de la familia de la tienda: son aproximados.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SITE = 'https://www.killerinktattoo.de'
const FAMILY_URL = (slug) => `${SITE}/tattoo-farben/nach-farbe-suchen/${slug}`
const SEARCH = `${SITE}/search?sSearch=`

const FAMILIES = {
  schwarz: { es: 'negro', hex: '#151515' },
  weiss: { es: 'blanco', hex: '#F6F6F2' },
  grau: { es: 'gris', hex: '#7F7F7F' },
  braun: { es: 'marrón', hex: '#6E4428' },
  rot: { es: 'rojo', hex: '#C21F2E' },
  gelb: { es: 'amarillo', hex: '#F2C21B' },
  orange: { es: 'naranja', hex: '#EE7D1F' },
  rosa: { es: 'rosa', hex: '#EE7EA8' },
  violett: { es: 'violeta', hex: '#713E9C' },
  blau: { es: 'azul', hex: '#1E5DAE' },
  grun: { es: 'verde', hex: '#2C8A3F' },
}

const BRANDS = [
  [/^World Famous Limitless/i, 'World Famous Limitless'],
  [/^Platinum by Dynamic/i, 'Dynamic Color (Platinum)'],
  [/^Viking by Dynamic/i, 'Viking Ink by Dynamic'],
  [/^Dynamic /i, 'Dynamic Color'],
  [/^Kuro Sumi Imperial/i, 'Kuro Sumi Imperial'],
  [/^Kokkai Sumi/i, 'Kokkai Sumi'],
  [/^Raw Pigments Platinum/i, 'Raw Platinum Pigments'],
  [/Radiant Evolved/i, 'Radiant Evolved'],
  [/^The Inked Army/i, 'The Inked Army'],
  [/^Quantum/i, 'Quantum'],
  [/^Intenze/i, 'Intenze'],
  [/^UNISTAR/i, 'Unistar Colours'],
  [/^VBRNT/i, 'VBRNT Ink'],
  [/^I AM INK/i, 'I AM INK'],
  [/^Premier Products/i, 'Premier Products'],
  [/^Polybius/i, 'Polybius'],
  [/^Panthera/i, 'Panthera'],
  [/^Eclipse/i, 'Eclipse'],
  [/^KILLERBLACK/i, 'KILLERBLACK'],
  [/^Kwadron/i, 'Kwadron Inx'],
  [/^Carbon Black/i, 'Carbon Black'],
  [/^VOID/i, 'VOID'],
]

const SET_RE = /\bset\b|collection|\b\d+\s*x\s*30\s*ml/i

// Palabras clave de color → sRGB aproximado. Se prueba la más larga primero.
const KEYWORDS = {
  // negros y blancos
  'pitch black': '#0E0E0E', 'triple black': '#0C0C0C', 'extreme black': '#0D0D0D', 'deep black': '#101010',
  'true black': '#111111', 'lining black': '#141414', 'liner black': '#141414', 'black liner': '#141414',
  'outlining': '#151515', 'outlinex': '#151515', 'black': '#151515', 'blk': '#151515', 'darkest': '#1B1B1B',
  'mixing white': '#F4F4F0', 'off white': '#EFEBE0', 'bright white': '#FAFAFA', 'opaque white': '#F8F8F8',
  'heavy white': '#F8F8F8', 'blending white': '#F2F2EE', 'white': '#F6F6F2', 'whiteout': '#FAFAFA',
  'hell frozen over': '#F3F6F8',
  // grises
  'extra light whitewash': '#E4E4E2', 'light whitewash': '#D9D9D7', 'medium whitewash': '#C4C4C2', 'dark whitewash': '#AEAEAC',
  'extra light graywash': '#B4B4B4', 'light graywash': '#9C9C9C', 'medium graywash': '#727272', 'dark graywash': '#4A4A4A',
  'light greywash': '#9C9C9C', 'medium greywash': '#727272', 'light grey wash': '#9C9C9C', 'medium grey wash': '#727272',
  'dark grey wash': '#4A4A4A', 'angel greywash': '#A6A6A6', 'saint greywash': '#7A7A7A', 'sinner greywash': '#4C4C4C',
  'greywash 1': '#8E8E8E', 'greywash 2': '#5E5E5E', 'greystar 1': '#B9B9B9', 'greystar 2': '#9A9A9A', 'greystar 3': '#767676', 'greystar 4': '#525252',
  'light level 1': '#9E9E9E', 'medium level 2': '#6E6E6E', 'dark level 3': '#424242',
  'unishader #1': '#8A8A8A', 'unishader #2': '#696969', 'unishader #3': '#4B4B4B', 'unishader #4': '#2E2E2E',
  'victor portugal soft': '#8D8D8D', 'victor portugal medium': '#626262', 'victor portugal dark': '#3C3C3C', 'victor portugal lining': '#161616',
  'silvano fiato - extra light': '#A9A9A9', 'silvano fiato - light': '#8A8A8A', 'silvano fiato - dark': '#3E3E3E', 'silvano fiato - black': '#1A1A1A',
  'pancho 1': '#B0B0B0', 'pancho 2': '#8C8C8C', 'pancho 3': '#666666', 'pancho 4': '#444444',
  'no cap 01': '#A8A8A8', 'no cap 02': '#8A8A8A', 'no cap 03': '#6C6C6C', 'no cap 04': '#4E4E4E', 'no cap 05': '#323232', 'no cap 06': '#161616',
  'stone wash': '#7A7A78', 'warm opaque grey': '#8C857C', 'cool opaque grey': '#848A90', 'silver kaze': '#9EA3A8',
  'calcite grey': '#C9C7C2', 'dolomite grey': '#A5A39E', 'limestone grey': '#8E8B85', 'serpentine grey': '#5F625C',
  'marble white': '#E3E1DC', 'marble black': '#2A2A2A', 'goth grey': '#4D4D52', 'khaki grey': '#8A8670', 'grey leaves': '#7D8277',
  'metal grey': '#5A5D61', 'cloud grey': '#B9BCC0', 'platinum': '#C9CBCC', 'grandpa': '#9A9A9A', 'slate': '#6B7078', 'coal': '#3A3A3A',
  'gandalf the gray': '#A0A0A0', 'long john silver': '#B3B6B8', 'ash wednesday': '#8C8A87', 'cement shoes': '#6F6F6D', 'plutonium': '#4F5352',
  'sea of darkness': '#22262A', 'sea turtle': '#5C6660', 'nik\'s grey': '#7B7B7B',
  'gray': '#808080', 'grey': '#808080',
  // marrones y pieles
  'chocolate': '#4A2C1D', 'maroon': '#6A1E24', 'copper': '#B0643A', 'desert sand': '#D4B48C', 'tobacco brown': '#6B4A2B',
  'tan line': '#D2A06A', 'tan': '#C89B6A', 'beige': '#E3CBA6', 'brick wall': '#9A4A33', 'clay brown': '#9C5A3C', 'fur brown': '#8B5A3C',
  'seal brown': '#4B3326', 'kin brown': '#7A4A2A', 'james brown': '#5C3A22', 'sangria': '#7A1E2E', 'black cherry': '#3E1420',
  'extra light': '#000001', 'skintone': '#D9A07A', 'skin tone': '#C98C64', 'skin': '#E6B49A', 'flesh': '#E9B79C', 'nude': '#E2B49A',
  'brown': '#6E4428',
  // rojos
  'blood': '#7E0F18', 'crimson': '#A4152C', 'scarlet': '#D21F2B', 'candy apple': '#C8102E', 'ruby port': '#7A1530', 'ruby': '#A3122D',
  'cherry': '#A51D2D', 'tomato': '#E0402B', 'lava': '#D7261E', 'fire': '#E02A1B', 'torch': '#D8331F', 'hot red': '#E3172B',
  'coral red': '#F0503F', 'coral': '#F47A63', 'rose': '#D9477A', 'begonia': '#E14E6A', 'brick': '#9A3B2C', 'clay red': '#A6412F',
  'peony red': '#C42446', 'magenta': '#C0187A', 'fuchsia': '#C2208A', 'berry': '#9C1F4E', 'raspberry': '#C21E56',
  'red rum': '#8E1622', 'red grape': '#6E2148', 'red': '#C21F2E',
  // naranjas y amarillos
  'red orange': '#E9502A', 'tangerine': '#F28C28', 'carrot': '#EE6F1F', 'mango': '#F59E2A', 'tulip': '#F07D2C', 'melon': '#F7A36A',
  'salmon': '#F39C82', 'peach': '#F6BC93', 'creamsicle': '#F8B279', 'sunset': '#F06A2A', 'ochre': '#C58A2A', 'mustard': '#D1A626',
  'orange': '#EE7D1F', 'gold': '#D4A32A', 'lemon': '#F4E04D', 'banana': '#F6DE6C', 'daffodil': '#F7D23E', 'sunflower': '#F4C21A',
  'sunbeam': '#F7D84B', 'highlighter': '#EFF23A', 'honey': '#E0A62E', 'sand': '#D8BB8A', 'yellow': '#F2C21B',
  // rosas y violetas
  'bubblegum': '#F49AC1', 'flamingo': '#F58FA5', 'blush': '#F3B3B8', 'sakura': '#F6BDCB', 'hot pink': '#EC3F8C', 'neon pink': '#F23D99',
  'shocking pink': '#EE2B8E', 'deep pink': '#D9307A', 'light pink': '#F5B4CB', 'pink': '#EE7EA8', 'azalea': '#E4518B', 'foxglove': '#B9407E',
  'orchid': '#B565A7', 'carnation': '#F2A2B6', 'lavender': '#B39DDB', 'lilac': '#C3A3D3', 'mauve': '#A97BA0', 'pansy': '#5B2A7A',
  'tyrian': '#66023C', 'plum': '#5E2A55', 'eggplant': '#43223F', 'beetroot': '#7A1F4B', 'night shade': '#3B2A55', 'nightshade': '#2D2E5E',
  'violet': '#6F3FA6', 'purple': '#713E9C', 'murasaki': '#8C6BAE',
  // azules
  'navy': '#1D2D5A', 'ultramarine': '#2638A0', 'cobalt': '#1F48A6', 'klein': '#1D2FA8', 'azure': '#2E8BD6', 'baby blue': '#9CCBEA',
  'sky': '#7DBCE6', 'cyan': '#00A3DA', 'process blue': '#0088CE', 'turquoise': '#22B2B8', 'teal': '#11807F', 'lagoon': '#1C8C93',
  'ice blue': '#BFE0EF', 'blue gray': '#7B8C9E', 'blue grey': '#7B8C9E', 'abyss': '#13284F', 'deep blue': '#163676', 'dark blue': '#1A2F6E',
  'light blue': '#8BC3E6', 'ocean': '#2172A6', 'arctic': '#CFE6EE', 'storm': '#46607A', 'atlantic': '#1F4E8C', 'blue': '#1E5DAE',
  // verdes
  'mint': '#9ED9B8', 'jade': '#2E9E78', 'emerald': '#1E8A52', 'kelly': '#2FA33F', 'forest': '#1F5B32', 'pine': '#1E4D35', 'fir': '#284F38',
  'olive': '#6B7A2A', 'camo': '#5B6436', 'camouflage': '#5B6436', 'avocado': '#6E8B3D', 'ivy': '#2F6B3A', 'moss': '#5F6F35',
  'lime': '#9BCB3B', 'kiwi': '#8DBB3C', 'wasabi': '#A3C25A', 'matcha': '#9DB36A', 'grass': '#4E9A3A', 'algae': '#4D7A45',
  'sea grass': '#5E8C5A', 'atomic': '#6CD23E', 'bright green': '#36B54A', 'pastel green': '#B6E0B4', 'light green': '#86C98A',
  'dark green': '#1E5A30', 'viper': '#4CA545', 'goblin': '#5E8A2E', 'ogre': '#7C8C3A', 'sewage': '#6C6A3A', 'pickle': '#7D9A3A',
  'agave': '#5E9C88', 'shamrock': '#53B66E', 'gator': '#4E6E2E', 'snake': '#3E8A3E', 'garden': '#4E9A4A', 'green': '#2C8A3F',
}
// «extra light» no es un color: es un modificador (se borra arriba con un valor centinela).
delete KEYWORDS['extra light']
// Colores base genéricos: solo dicen la familia, no el tono. Pierden frente a cualquier palabra más
// específica del nombre («Mint Green» → mint, «Blue Sky» → sky, «Lemon Yellow» → lemon, «Lime Green» → lime)
// y, si son lo único que coincide, la tinta queda con confianza baja (salvo «black»/«white» en las
// familias negra/blanca, donde el color base ya es el tono).
const BASE_COLORS = new Set([
  'red', 'blue', 'green', 'yellow', 'orange', 'pink', 'purple', 'violet', 'brown', 'grey', 'gray', 'black', 'blk', 'white',
  'cyan', 'magenta',
])
const KEY_ORDER = Object.keys(KEYWORDS)
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const KEY_RE = Object.fromEntries(KEY_ORDER.map((key) => [key, new RegExp('(^|[^a-z])' + escapeRe(key) + '([^a-z]|$)')]))
/** Especificidad: primero lo que no es un color base; a igualdad, la palabra clave más larga. */
const specificity = (key) => (BASE_COLORS.has(key) ? 0 : 1000) + key.length

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const rgbToHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase()
const mix = (hex, target, t) => { const a = hexToRgb(hex); const b = hexToRgb(target); return rgbToHex(a.map((v, i) => v + (b[i] - v) * t)) }

function rgbToLab([r8, g8, b8]) {
  const lin = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
  const r = lin(r8), g = lin(g8), b = lin(b8)
  const f = (t) => t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047)
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b)
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883)
  const round = (v) => Math.round(v * 10) / 10
  return { l: round(116 * y - 16), a: round(500 * (x - y)), b: round(200 * (y - z)) }
}

/** L*, croma y tono (grados) de un hex. */
function lch(hex) {
  const { l, a, b } = rgbToLab(hexToRgb(hex))
  return { l, c: Math.hypot(a, b), h: (Math.atan2(b, a) * 180 / Math.PI + 360) % 360 }
}

/**
 * ¿El color de la palabra clave cabe en la familia de color de la tienda? Familias neutras: croma bajo
 * (y claro en blanco). Familias de color: algo de croma y tono a menos de 90° del color típico de la
 * familia (el turquesa cabe en azul y en verde; la menta no cabe en azul).
 */
export function fitsFamily(hex, family) {
  const key = lch(hex)
  const fam = lch(FAMILIES[family].hex)
  // La tienda pone greywashes y lavados tanto en negro como en gris (y algún gris claro en blanco).
  if (family === 'schwarz' || family === 'grau') return key.c < 20
  if (family === 'weiss') return key.l > 60 && key.c < 20
  if (family === 'braun' && key.c < 15) return true
  if (key.c < 6) return false
  const diff = Math.abs(key.h - fam.h)
  return Math.min(diff, 360 - diff) < 90
}

/**
 * Color aproximado por el nombre y las familias de la tienda. Devuelve también la familia principal:
 * la primera de la tienda en la que cabe el color elegido (no la primera por orden alfabético).
 */
export function estimateColor(cleanName, families) {
  const text = cleanName.toLowerCase()
  const matches = KEY_ORDER.filter((key) => KEY_RE[key].test(text)).sort((a, b) => specificity(b) - specificity(a))
  const fitting = (key) => families.find((family) => fitsFamily(KEYWORDS[key], family))
  // La palabra más específica que cabe en alguna familia de la tienda; si ninguna cabe, la más específica.
  const keyword = matches.find(fitting) ?? matches[0] ?? null
  const fitFamily = keyword ? fitting(keyword) : undefined
  const family = fitFamily ?? families[0]
  const familyHex = FAMILIES[family].hex
  let hex = keyword ? KEYWORDS[keyword] : familyHex
  // Tonos piel graduados: Unistar «Skintone 1…13» y Kokkai «Skintone - Extra Light…Extra Dark».
  const skinStep = text.match(/skintone (\d+)/)
  const skinWord = text.match(/skintone - (extra light|light|medium|dark|extra dark)/)
  if (skinStep || skinWord) {
    const t = skinStep ? (Number(skinStep[1]) - 1) / 12 : { 'extra light': 0, light: 0.25, medium: 0.5, dark: 0.75, 'extra dark': 1 }[skinWord[1]]
    return { hex: mix('#F1D3BC', '#5A3826', t), keyword: 'skintone', confidence: 'media', family, contradicts: false }
  }
  const isGreyScale = ['schwarz', 'weiss', 'grau'].includes(family)
  // Los grises con nivel explícito ya traen su valor; el resto admite modificadores.
  const preset = keyword && /wash|level|unishader|portugal|fiato|pancho \d|no cap|greystar|white|black/.test(keyword)
  if (!preset) {
    if (/extra light/.test(text)) hex = mix(hex, '#FFFFFF', 0.6)
    else if (/pastel|very light|soft pale|whisper/.test(text)) hex = mix(hex, '#FFFFFF', 0.5)
    else if (/\blight\b/.test(text) && !/light (blue|pink|green)/.test(keyword ?? '')) hex = mix(hex, '#FFFFFF', 0.4)
    if (/extra dark/.test(text)) hex = mix(hex, '#000000', 0.5)
    else if (/deepest|\bdeep\b(?! (blue|pink|black))/.test(text)) hex = mix(hex, '#000000', 0.35)
    else if (/\bdark\b/.test(text) && !/dark (blue|green)/.test(keyword ?? '')) hex = mix(hex, '#000000', 0.3)
    // Escalas numeradas de World Famous («Light Pink 1/2/3», «Dark Red 1/2»): cada paso oscurece un poco.
    const step = text.match(/\b([1-4])\b(?! ?ml)/)
    if (step && !isGreyScale && Number(step[1]) > 1) hex = mix(hex, '#000000', 0.07 * (Number(step[1]) - 1))
  }
  // Si la palabra clave contradice todas las familias de la tienda (p. ej. «Mint Breeze» solo en azul), se
  // mezcla a medias hacia el color típico de la familia y la confianza baja.
  const contradicts = !!keyword && !fitFamily
  if (contradicts) hex = mix(hex, familyHex, 0.5)
  if (!keyword) hex = familyHex
  // Confianza baja: sin palabra clave, solo un color base genérico (salvo negro/blanco en su familia) o
  // una palabra que contradice la familia de la tienda.
  const baseOnly = !!keyword && BASE_COLORS.has(keyword) &&
    !((keyword === 'black' || keyword === 'blk') && family === 'schwarz') && !(keyword === 'white' && family === 'weiss')
  const confidence = !keyword || baseOnly || contradicts ? 'baja' : 'media'
  return { hex, keyword, confidence, family, contradicts }
}

function detectBrand(name) {
  for (const [pattern, brand] of BRANDS) if (pattern.test(name)) return brand
  return 'Otra'
}

function cleanName(raw) {
  return raw
    .replace(/^Komplettes Set mit 5 /i, '')
    .replace(/^(World Famous Limitless|Platinum by Dynamic|Viking by Dynamic|Kuro Sumi Imperial|Kokkai Sumi|Raw Pigments Platinum|Radiant Evolved|The Inked Army|Quantum|Intenze Ink|UNISTAR Colours™|VBRNT INK|Premier Products|Polybius Ink|Panthera( Black)? Ink|Panthera|KILLERBLACK|Kwadron Inx™|Carbon Black|I AM INK)(?=[\s-]|$)/i, '')
    .replace(/\b(Tattoofarbe|Tattoo Farbe|Tattoo Ink|Tattoo Color|Tattoo Colour|Ink|Tattoo)\b/gi, '')
    .replace(/\(Gold Label\)/i, '')
    .replace(/\(EU REACH[^)]*\)|\(1 ?oz\)|\(5 oz\)|\(8 oz\)/gi, '')
    .replace(/\b\d+\s*ml\b/gi, '')
    .replace(/^[\s\-–:]+|[\s\-–:]+$/g, '')
    .replace(/\s*-\s*-\s*/g, ' - ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–]+|[\s\-–]+$/g, '')
}

function parseCompact(text) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [name, price, stock] = line.split(';')
    return { name: name.trim(), price: price ? Number(price.replace(',', '.')) : null, inStock: stock?.trim() === '1' }
  })
}

function parsePageText(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const status = lines[i].match(/^(?:- )?(In den Warenkorb|Nicht auf Lager)\s*(.*)$/)
    if (!status) continue
    const inStock = status[1] === 'In den Warenkorb'
    let name = status[2] || lines[++i]
    let price = null
    for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
      const m = lines[j].match(/(?:Ab:\s*)?(\d+,\d{2})\s*€/)
      if (m) { price = Number(m[1].replace(',', '.')); break }
      if (/^(?:- )?(In den Warenkorb|Nicht auf Lager)/.test(lines[j])) break
    }
    if (name) out.push({ name, price, inStock })
  }
  return out
}

function slug(text) {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

export function build(rawDir) {
  const byName = new Map()
  for (const file of readdirSync(rawDir).filter((f) => f.endsWith('.txt')).sort()) {
    const family = basename(file, '.txt')
    if (!FAMILIES[family]) continue
    const text = readFileSync(join(rawDir, file), 'utf8')
    const rows = text.includes(';') ? parseCompact(text) : parsePageText(text)
    for (const row of rows) {
      const entry = byName.get(row.name) ?? { ...row, families: [] }
      if (!entry.families.includes(family)) entry.families.push(family)
      entry.inStock = entry.inStock || row.inStock
      entry.price = entry.price ?? row.price
      byName.set(row.name, entry)
    }
  }
  const inks = [], sets = []
  for (const row of byName.values()) {
    const brand = detectBrand(row.name)
    const name = cleanName(row.name) || row.name
    const sizeMatch = row.name.match(/(\d+)\s*ml/i)
    const color = estimateColor(name, row.families)
    const record = {
      id: 'ki-' + slug(brand + ' ' + name),
      brand,
      name,
      productTitle: row.name,
      // Todas las familias de la tienda; la primera es la principal (en la que cabe el color estimado).
      families: [color.family, ...row.families.filter((family) => family !== color.family)],
      size: sizeMatch ? sizeMatch[1] + ' ml' : 'varios tamaños',
      priceEur: row.price,
      inStock: row.inStock,
      sku: null,
      productUrl: null,
      imageUrl: null,
      searchUrl: SEARCH + encodeURIComponent(row.name),
      sourceUrls: row.families.map(FAMILY_URL),
      approxHex: color.hex,
      approxLab: rgbToLab(hexToRgb(color.hex)),
      colorSource: !color.keyword ? 'solo familia de color de la tienda'
        : color.contradicts ? `nombre («${color.keyword}») mezclado con la familia de la tienda, que lo contradice`
        : BASE_COLORS.has(color.keyword) ? `solo color base del nombre («${color.keyword}») + familia de la tienda`
        : `nombre («${color.keyword}») + familia de la tienda`,
      confidence: color.confidence,
      lowConfidence: color.confidence === 'baja',
    }
    if (SET_RE.test(row.name)) sets.push(record)
    else inks.push(record)
  }
  // Ids únicos
  const seen = new Map()
  for (const ink of inks) {
    const n = (seen.get(ink.id) ?? 0) + 1
    seen.set(ink.id, n)
    if (n > 1) ink.id += '-' + n
  }
  inks.sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name))
  return { inks, sets }
}


const OFFICIAL_SOURCES = ['carta-oficial', 'foto-oficial']
const CONFIDENCES = ['alta', 'media', 'baja']
const PIGMENTS_STATUSES = ['publicados', 'no-publica', 'desconocido']
const REACH_VALUES = ['ue-killer-ink', 'restringida']
const isHttpUrl = (value) => typeof value === 'string' && /^https?:\/\//i.test(value.trim())

/**
 * Aplica los colores y pigmentos de fuentes oficiales (scripts/fuentes-oficiales.json) a las tintas.
 * Prioridad: carta oficial del fabricante > foto oficial (aprox.) > estimado por el nombre.
 * Todo lo que vende Killer Ink DE es la versión UE (`reach: 'ue-killer-ink'`), salvo que la ficha de la
 * versión de Killer Ink diga que lleva sustancias restringidas (`reach: 'restringida'` en la fuente).
 * Los campos se validan contra listas cerradas: un valor desconocido se avisa con `warn` y no se aplica
 * (un hex sin `source` válido no se usa: no se podría decir de dónde sale).
 */
export function applyOfficial(inks, official, warn = (message) => console.warn(message)) {
  const brands = official?.brands ?? {}
  for (const ink of inks) {
    const o = brands[ink.brand]?.[ink.name]
    const where = `${ink.brand} · ${ink.name}`
    if (o?.reach !== undefined && !REACH_VALUES.includes(o.reach)) warn(`Aviso: ${where}: reach «${o.reach}» no válido (ue-killer-ink | restringida); se usa ue-killer-ink.`)
    ink.line = typeof o?.line === 'string' && o.line.trim() ? o.line.trim() : null
    ink.reach = o?.reach === 'restringida' ? 'restringida' : 'ue-killer-ink'
    // Pigmentos: lista de códigos (vacía = la marca no los publica) o nada.
    let pigments = null
    if (Array.isArray(o?.pigments)) pigments = o.pigments.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim())
    else if (o?.pigments !== undefined && o?.pigments !== null) warn(`Aviso: ${where}: pigments debe ser una lista; se ignora.`)
    const derived = pigments?.length ? 'publicados' : pigments ? 'no-publica' : 'desconocido'
    let status = derived
    if (o?.pigmentsStatus !== undefined) {
      if (!PIGMENTS_STATUSES.includes(o.pigmentsStatus)) warn(`Aviso: ${where}: pigmentsStatus «${o.pigmentsStatus}» no válido; se deduce de pigments (${derived}).`)
      else if (o.pigmentsStatus === 'publicados' && !pigments?.length) {
        // Contradicción (p. ej. la tinta no aparece en la ficha de ingredientes): no se sabe.
        warn(`Aviso: ${where}: pigmentsStatus «publicados» sin pigmentos; se usa desconocido.`)
        pigments = null
        status = 'desconocido'
      } else status = o.pigmentsStatus
    }
    ink.pigments = pigments
    ink.pigmentsStatus = status
    ink.pigmentsUrl = isHttpUrl(o?.pigmentsUrl) ? o.pigmentsUrl.trim() : null
    ink.note = typeof o?.note === 'string' && o.note.trim() ? o.note.trim() : undefined
    if (isHttpUrl(o?.productUrl)) ink.productUrl = o.productUrl.trim()
    const hexOk = typeof o?.hex === 'string' && /^#[0-9A-F]{6}$/i.test(o.hex)
    const sourceOk = OFFICIAL_SOURCES.includes(o?.source)
    if (o?.hex !== undefined && !hexOk) warn(`Aviso: ${where}: hex «${o.hex}» no válido; el color queda estimado.`)
    if (hexOk && !sourceOk) warn(`Aviso: ${where}: source «${o.source}» no válido (carta-oficial | foto-oficial); el color queda estimado.`)
    if (hexOk && sourceOk) {
      ink.approxHex = o.hex.toUpperCase()
      ink.approxLab = rgbToLab(hexToRgb(ink.approxHex))
      ink.source = o.source
      ink.sourceUrl = isHttpUrl(o.sourceUrl) ? o.sourceUrl.trim() : null
      if (!CONFIDENCES.includes(o.confidence)) {
        const fallback = o.source === 'carta-oficial' ? 'alta' : 'media'
        warn(`Aviso: ${where}: confidence «${o.confidence}» no válida; se usa ${fallback}.`)
        ink.confidence = fallback
      } else ink.confidence = o.confidence
      ink.colorSource = ink.note ?? o.source
    } else {
      ink.source = 'estimado'
      ink.sourceUrl = null
    }
    ink.lowConfidence = ink.confidence === 'baja'
  }
  return inks
}

/** Claves «marca → nombre» de las fuentes oficiales que no corresponden a ninguna tinta. */
export function unmatchedOfficial(inks, official) {
  const known = new Set(inks.map((ink) => ink.brand + '\u0000' + ink.name))
  return Object.entries(official?.brands ?? {}).flatMap(([brand, names]) =>
    Object.keys(names).filter((name) => !known.has(brand + '\u0000' + name)).map((name) => `${brand} · ${name}`))
}

/**
 * Sets de fábrica con sus tintas cuando el nombre del set permite deducirlas; si no, `inkIds` queda vacío.
 * `expectedCount`: botes que dice el nombre («6x»), o null. Si es mayor que `inkIds.length`, faltan tintas.
 */
export function resolveSets(sets, inks) {
  const of = (brand, test) => inks.filter((i) => i.brand === brand && test(i.name)).map((i) => i.id)
  const rules = [
    [/Sasha O'Kharin RGBY (Blue|Green|Red|Yellow) Set/i, (m, s) => of(s.brand, (n) => new RegExp(`^Sasha O'Kharin - ${m[1][0]}-\\d`, 'i').test(n))],
    [/Silvano Fiato Blackwash Set/i, (m, s) => of(s.brand, (n) => /^Silvano Fiato - (Extra Light|Light|Dark|Black|Extreme Black)$/i.test(n))],
    [/^Grey Wash Set$/i, (m, s) => of(s.brand, (n) => /Grey Wash$/i.test(n))],
    [/Victor Portugal Set/i, (m, s) => of(s.brand, (n) => /^Victor Portugal (Soft|Medium|Dark|Darkest)$/i.test(n))],
  ]
  return sets.map((s) => {
    const rule = rules.find(([re]) => re.test(s.name))
    const m = rule && s.name.match(rule[0])
    const inkIds = rule ? rule[1](m, s) : []
    // «Set - 6x», «Set 5x»: cuántos botes trae el set según su nombre (para avisar si faltan en el catálogo).
    const count = s.name.match(/\b(\d+)\s*x\b/i)
    const expectedCount = count ? Number(count[1]) : null
    return { id: s.id, brand: s.brand, name: s.name, inkIds, expectedCount }
  })
}

/** ¿`path` está dentro del repositorio (la carpeta padre de scripts/)? */
function insideRepo(path) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const rel = relative(repo, resolve(path))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function countBy(list, key) {
  const out = {}
  for (const x of list) out[key(x)] = (out[key(x)] ?? 0) + 1
  return out
}
function perBrandSource(inks) {
  const out = {}
  for (const i of inks) (out[i.brand] ??= { 'carta-oficial': 0, 'foto-oficial': 0, estimado: 0 })[i.source]++
  return out
}

function main() {
  const [rawDir, fullOut, trimmedOut, officialPath] = process.argv.slice(2)
  if (!rawDir || !fullOut) {
    console.error('Uso: node scripts/catalogo-killer-ink.mjs <carpeta-raw> <salida-completa.json> [salida-recortada.json] [fuentes-oficiales.json]')
    console.error('  La salida completa lleva precios: fuera del repositorio. La recortada no. Por defecto las fuentes oficiales son scripts/fuentes-oficiales.json.')
    process.exit(1)
  }
  // La salida completa lleva precios (priceEur) y el texto en bruto también: nunca dentro del repositorio.
  if (insideRepo(fullOut)) {
    console.error('La salida completa lleva precios: escríbela fuera del repositorio (p. ej. /ruta/catalogo/killer-ink-catalogo-completo.json).')
    process.exit(1)
  }
  if (insideRepo(rawDir)) console.warn('Aviso: la carpeta raw está dentro del repositorio. Lleva precios; .gitignore excluye raw/, pero mejor guárdala fuera.')
  const { inks, sets } = build(rawDir)
  const defaultOfficial = join(dirname(fileURLToPath(import.meta.url)), 'fuentes-oficiales.json')
  let official = null
  try { official = JSON.parse(readFileSync(officialPath ?? defaultOfficial, 'utf8')) } catch { console.warn('Sin fuentes oficiales: todos los colores quedan como «Estimado».') }
  applyOfficial(inks, official)
  for (const key of unmatchedOfficial(inks, official)) console.warn(`Aviso: fuente oficial sin tinta en el catálogo: ${key}`)
  const factorySets = resolveSets(sets, inks)
  for (const set of factorySets) {
    if (set.inkIds.length && set.expectedCount && set.inkIds.length < set.expectedCount) {
      console.warn(`Aviso: el set «${set.brand} · ${set.name}» trae ${set.expectedCount} botes y solo se encontraron ${set.inkIds.length} en el catálogo.`)
    }
  }
  const today = new Date().toISOString().slice(0, 10)
  const perBrand = {}, lowConfidencePerBrand = {}
  for (const ink of inks) {
    perBrand[ink.brand] = (perBrand[ink.brand] ?? 0) + 1
    if (ink.lowConfidence) lowConfidencePerBrand[ink.brand] = (lowConfidencePerBrand[ink.brand] ?? 0) + 1
  }
  const meta = {
    version: 1,
    updated: today,
    provider: 'Killer Ink',
    source: Object.keys(FAMILIES).map(FAMILY_URL),
    method: 'Listados públicos «Nach Farbe suchen» leídos uno a uno (sin cuenta, sin consultas con «?», respetando robots.txt). Sets y colecciones se excluyen de las tintas sueltas.',
    colorNote: 'Color por tinta según su fuente (campo source): «carta-oficial» = carta de color o hex publicado por el fabricante; «foto-oficial» = color medido en la foto oficial de producto (aprox.); «estimado» = a partir del nombre y la familia de color de Killer Ink. Ninguno es una medición sobre piel.',
    limitations: [
      'SKU, URL de producto e imagen no aparecen en el texto del listado; se deja un enlace de búsqueda.',
      'Precio: el primero que muestra el listado (con IVA); «Ab:» indica el precio mínimo entre tamaños.',
      'Eternal no tiene tintas en los listados de color en la fecha de captura.',
    ],
    counts: { inks: inks.length, sets: sets.length, lowConfidence: inks.filter((i) => i.lowConfidence).length, perBrand, lowConfidencePerBrand, perSource: countBy(inks, (i) => i.source), perBrandSource: perBrandSource(inks), withPigments: inks.filter((i) => i.pigments?.length).length, restricted: inks.filter((i) => i.reach === 'restringida').length },
  }
  writeFileSync(fullOut, JSON.stringify({ ...meta, inks, sets, factorySets }, null, 2) + '\n')
  if (trimmedOut) {
    // Sin precios. `families`: todas las familias de la tienda, la principal primero.
    // `pigmentsUrl`: ficha de ingredientes (la carta la enlaza como «Ficha ↗»).
    const trimmed = inks.map(({ id, brand, name, line, families, size, inStock, searchUrl, productUrl, approxHex, approxLab, confidence, source, sourceUrl, pigments, pigmentsStatus, pigmentsUrl, reach, note }) =>
      ({ id, brand, name, line, families, size, inStock, searchUrl, productUrl, approxHex, approxLab, confidence, source, sourceUrl, pigments, pigmentsStatus, pigmentsUrl, reach, note }))
    writeFileSync(trimmedOut, JSON.stringify({ version: meta.version, updated: meta.updated, provider: meta.provider, colorNote: meta.colorNote, counts: meta.counts, inks: trimmed, sets: factorySets }) + '\n')
  }
  console.log(JSON.stringify(meta.counts, null, 2))
}

// Se puede importar desde las pruebas (estimateColor, fitsFamily) sin ejecutar nada.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
