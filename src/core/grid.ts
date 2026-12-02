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
