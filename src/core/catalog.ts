import type { Ink } from './model'

const IAMINK = 'https://ftwiamink.com/iamink-tattoo-ink-compliant-with-the-eu-reach-regulation/'
const QUANTUM = 'https://quantumtattooink.eu/gray-wash/revenge-of-the-sith-gray-wash-set-gold-label/'
const PANTHERA = 'https://pantheraink.it/products/'

function entry(
  id: string, fabricante: string, linea: string, referencia: string,
  tipo: Exclude<Ink['tipo'], 'color'>, fuente: string, nombre = referencia,
): Ink {
  return { id, nombre, fabricante, linea, referencia, fuente, tipo, fecha: '2026-12-02', evidencia: 'catálogo' }
}

export const CATALOG: readonly Ink[] = [
  ...[1, 2, 3, 4].map((n) => entry('sumi-' + n, 'IAMINK', 'SUMI', 'SUMI ' + n, 'greywash', IAMINK, 'IAMINK SUMI ' + n)),
  ...[1, 2, 3].map((n) => entry('silver-' + n, 'IAMINK', 'Silver', 'Silver ' + n, 'gris con blanco', IAMINK, 'IAMINK Silver ' + n)),
  entry('panthera-light', 'Panthera Ink', 'Sumy UE', 'Light Sumy UE', 'greywash', PANTHERA + 'light-sumy-eu-reach-conform/', 'Panthera Light Sumy UE'),
  entry('panthera-dark', 'Panthera Ink', 'Sumy UE', 'Dark Sumy UE', 'greywash', PANTHERA + 'dark-sumy-eu-reach-conform/', 'Panthera Dark Sumy UE'),
  ...['Ultraclaro', 'Claro', 'Medio', 'Oscuro'].map((shade, i) => entry(
    'quantum-' + i, 'Quantum', 'Gold Label', 'Revenge of the Sith · ' + shade,
    'greywash', QUANTUM, 'Quantum Gold Label · Revenge of the Sith · ' + shade,
  )),
  entry('negro-puro', 'Genérico', 'Referencia de estudio', 'Negro puro', 'negro', IAMINK),
  entry('reserva', 'Neptali InkLab', 'Referencia de estudio', 'Reserva de piel', 'reserva', 'https://quantumtattooink.eu/blog-everything-you-need-to-know-about-organic-tattoo-inks/a-stepbystep-guide-to-creating-the-perfect-gray-wash/'),
]
