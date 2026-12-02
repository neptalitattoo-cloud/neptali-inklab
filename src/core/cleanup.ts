import { visitNeighbors } from './grid'

// Use the original four-connected regions and their shared edge lengths for one pass.
export function cleanSpecks(indices: Int8Array, width: number, pixelMm2: number, minAreaMm2: number): Int8Array {
  if (minAreaMm2 <= pixelMm2) return indices

  const size = indices.length
  const labels = new Uint32Array(size)
  const pixels = new Uint32Array(size)
  const ends = new Uint32Array(size + 1)
  let regionCount = 0
  let tail = 0
  for (let first = 0; first < size; first++) {
    const color = indices[first]
    if (color < 0 || labels[first]) continue
    const region = ++regionCount
    function enqueue(pixel: number) {
      if (labels[pixel] || indices[pixel] !== color) return
      labels[pixel] = region
      pixels[tail++] = pixel
    }
    let head = tail
    enqueue(first)
    for (; head < tail; head++) visitNeighbors(pixels[head], width, size, enqueue)
    ends[region] = tail
  }

  const regionColor = (region: number) => indices[pixels[ends[region - 1]]]
  const targets = new Uint32Array(regionCount + 1)
  const boundary = new Map<number, number>()
  for (let region = 1; region <= regionCount; region++) {
    const start = ends[region - 1]
    const end = ends[region]
    if ((end - start) * pixelMm2 >= minAreaMm2) continue
    boundary.clear()
    function countEdge(pixel: number) {
      const neighbor = labels[pixel]
      if (neighbor && neighbor !== region) boundary.set(neighbor, (boundary.get(neighbor) ?? 0) + 1)
    }
    for (let i = start; i < end; i++) visitNeighbors(pixels[i], width, size, countEdge)

    let longest = 0
    let lowestColor = Infinity
    for (const [neighbor, length] of boundary) {
      const color = regionColor(neighbor)
      if (length > longest || (length === longest && (color < lowestColor ||
          (color === lowestColor && neighbor < targets[region])))) {
        targets[region] = neighbor
        longest = length
        lowestColor = color
      }
    }
  }

  // Follow chains of touching specks to their destination. A cycle becomes one
  // region with its lowest palette index, so adjacent specks never swap colors.
  const colors = new Int8Array(regionCount + 1).fill(-1)
  const seen = new Uint32Array(regionCount + 1)
  for (let region = 1; region <= regionCount; region++) {
    let target = region
    while (colors[target] < 0 && targets[target] && seen[target] !== region) {
      seen[target] = region
      target = targets[target]
    }
    if (colors[target] < 0) {
      let color = regionColor(target)
      if (targets[target]) {
        for (let member = targets[target]; member !== target; member = targets[member]) {
          color = Math.min(color, regionColor(member))
        }
      }
      colors[target] = color
    }
    const color = colors[target]
    for (let member = region; colors[member] < 0; member = targets[member]) colors[member] = color
  }

  const cleaned = indices.slice()
  for (let i = 0; i < size; i++) {
    if (labels[i]) cleaned[i] = colors[labels[i]]
  }
  return cleaned
}
