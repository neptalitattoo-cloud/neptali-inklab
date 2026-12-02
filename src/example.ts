import { rasterCanvas } from './image'

// Original flash for the demo. These neutral swatches occupy the five default anchors.
export async function makeExample(): Promise<Blob> {
  const size = 640
  const canvas = rasterCanvas(size, size)
  const mask = rasterCanvas(size, size)
  const ctx = mask.getContext('2d', { willReadFrequently: true })!
  const pixels = new ImageData(size, size)

  // Rasterize each stroke or shape with a binary coverage mask. The source
  // stays a five-ink drawing, including its smallest dots and hard edges.
  function paint(color: string, draw: () => void) {
    ctx.save()
    ctx.resetTransform()
    ctx.clearRect(0, 0, size, size)
    ctx.restore()
    draw()
    const { data } = ctx.getImageData(0, 0, size, size)
    const gray = Number.parseInt(color.slice(1, 3), 16)
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray
      pixels.data[i + 3] = 255
    }
  }

  const shape = (path: string, fill: string) => paint(fill, () => ctx.fill(new Path2D(path)))
  const stroke = (path: string, color: string, width: number) => paint(color, () => {
    ctx.lineWidth = width
    ctx.lineCap = 'round'
    ctx.stroke(new Path2D(path))
  })
  const dot = (x: number, y: number, r: number, fill: string) => paint(fill, () => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fill()
  })

  for (const side of [1, -1]) {
    ctx.save()
    ctx.translate(320, 0)
    ctx.scale(side, 1)
    shape('M 2 308 C 55 252 144 208 214 215 C 231 280 211 354 160 399 C 149 427 109 458 52 447 C 20 430 8 396 2 308 Z', '#080808')
    shape('M 14 330 C 56 322 107 320 162 356 C 150 406 115 442 67 438 C 31 435 20 388 14 330 Z', '#3B3B3B')
    shape('M 18 347 C 63 342 112 353 141 379 C 116 411 92 428 65 417 C 46 410 29 382 18 347 Z', '#777777')
    shape('M 42 367 C 68 372 91 382 112 398 C 82 415 55 400 42 367 Z', '#B9B9B9')
    shape('M 5 302 C 65 226 150 152 233 125 C 259 117 285 112 296 125 C 313 171 285 216 301 244 C 278 306 237 331 173 342 C 134 351 77 346 5 328 Z', '#080808')
    shape('M 14 309 C 80 239 162 174 238 145 C 260 137 278 132 285 138 C 292 160 281 183 271 206 C 259 231 265 248 282 250 C 253 298 218 317 164 331 C 109 344 62 328 14 319 Z', '#3B3B3B')
    shape('M 24 312 C 100 238 169 195 248 157 C 220 189 208 219 221 239 C 231 254 246 259 263 263 C 214 313 109 329 24 312 Z', '#777777')
    shape('M 26 315 C 97 279 150 229 214 192 C 199 227 203 249 221 265 C 181 291 104 322 26 315 Z', '#B9B9B9')
    shape('M 56 310 C 111 289 139 269 169 257 C 151 285 103 305 56 310 Z', '#FFFFFF')
    stroke('M 19 316 C 102 303 196 240 264 155 M 66 319 C 142 323 211 299 262 267 M 24 355 C 55 394 87 416 113 420', '#080808', 3)
    shape('M 135 256 C 162 225 205 210 231 225 C 223 249 197 273 164 276 C 151 273 140 267 135 256 Z', '#080808')
    shape('M 149 255 C 169 233 200 225 218 230 C 204 253 171 269 149 255 Z', '#B9B9B9')
    dot(182, 246, 10, '#3B3B3B')
    dot(185, 241, 3.5, '#FFFFFF')
    for (const [x, y, r] of [[266, 151, 3], [258, 172, 2.4], [248, 188, 2], [245, 280, 2.5], [228, 293, 3], [210, 301, 2.5], [187, 315, 3], [165, 321, 2.7], [74, 411, 2.6], [60, 400, 2.4]]) {
      dot(x, y, r, '#FFFFFF')
    }
    stroke('M 4 277 Q 13 225 48 200', '#080808', 4)
    stroke('M 46 201 Q 53 198 55 193', '#080808', 2)
    ctx.restore()
  }

  shape('M 320 247 C 342 247 344 274 331 288 C 344 325 338 379 320 412 C 302 379 296 325 309 288 C 296 274 298 247 320 247 Z', '#080808')
  shape('M 320 282 C 329 297 335 344 320 389 C 305 344 311 297 320 282 Z', '#777777')
  dot(320, 265, 8, '#B9B9B9')
  stroke('M 310 319 Q 320 326 330 319 M 310 335 Q 320 342 330 335 M 312 352 Q 320 359 328 352', '#080808', 3)
  shape('M 320 111 Q 326 132 341 137 Q 325 143 320 164 Q 315 143 299 137 Q 314 132 320 111 Z', '#3B3B3B')
  shape('M 320 448 Q 324 465 335 470 Q 324 474 320 492 Q 316 474 305 470 Q 316 465 320 448 Z', '#3B3B3B')
  dot(320, 503, 3, '#3B3B3B')
  dot(320, 515, 2, '#3B3B3B')
  canvas.getContext('2d')!.putImageData(pixels, 0, 0)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob)
    else reject(new Error('No se pudo crear el motivo de ejemplo.'))
  }, 'image/png'))
}
