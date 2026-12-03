// The same four-neighbour rule is used for segmentation and for the paper mask.
export function visitNeighbors(
  index: number, width: number, size: number, visit: (neighbor: number) => void,
): void {
  const x = index % width
  if (x > 0) visit(index - 1)
  if (x + 1 < width) visit(index + 1)
  if (index >= width) visit(index - width)
  if (index + width < size) visit(index + width)
}

export function visitBorder(width: number, height: number, visit: (index: number) => void): void {
  if (!width || !height) return
  for (let x = 0; x < width; x++) {
    visit(x)
    if (height > 1) visit((height - 1) * width + x)
  }
  for (let y = 1; y < height - 1; y++) {
    visit(y * width)
    if (width > 1) visit(y * width + width - 1)
  }
}

export function borderMask(width: number, height: number, matches: (index: number) => boolean): Uint8Array {
  const size = width * height
  const mask = new Uint8Array(size)
  const queue = new Uint32Array(size)
  let tail = 0
  const enqueue = (index: number) => {
    if (mask[index] || !matches(index)) return
    mask[index] = 1
    queue[tail++] = index
  }
  visitBorder(width, height, enqueue)
  for (let head = 0; head < tail; head++) visitNeighbors(queue[head], width, size, enqueue)
  return mask
}
