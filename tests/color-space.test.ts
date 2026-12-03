import { describe, expect, it } from 'vitest'
import { deltaE2000 } from '../src/core/color-space'

// Sharma, Wu and Dalal, supplemental CIEDE2000 reference pairs.
// https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/dataNprograms/ciede2000testdata.txt
const pairs = [
  [50, 2.6772, -79.7751, 50, 0, -82.7485, 2.0425],
  [50, 3.1571, -77.2803, 50, 0, -82.7485, 2.8615],
  [50, 2.8361, -74.0200, 50, 0, -82.7485, 3.4412],
  [50, 0, 0, 50, -1, 2, 2.3669],
  [50, 2.49, -0.001, 50, -2.49, 0.0009, 7.1792],
  [50, 2.49, -0.001, 50, -2.49, 0.0010, 7.1792],
  [50, 2.49, -0.001, 50, -2.49, 0.0011, 7.2195],
  [50, -0.001, 2.49, 50, 0.0010, -2.49, 4.8045],
  [50, -0.001, 2.49, 50, 0.0011, -2.49, 4.7461],
  [50, 2.5, 0, 73, 25, -18, 27.1492],
  [63.0109, -31.0961, -5.8663, 62.8187, -29.7946, -4.0864, 1.2630],
  [6.7747, -0.2908, -2.4247, 5.8714, -0.0985, -2.2286, 0.6377],
]

describe('CIEDE2000', () => {
  for (const [i, [l1, a1, b1, l2, a2, b2, expected]] of pairs.entries()) {
    it(`reproduce el par de Sharma ${i + 1} en ambas direcciones`, () => {
      const first = { l: l1, a: a1, b: b1 }
      const second = { l: l2, a: a2, b: b2 }
      expect(deltaE2000(first, second)).toBeCloseTo(expected, 4)
      expect(deltaE2000(second, first)).toBeCloseTo(expected, 4)
    })
  }
})
