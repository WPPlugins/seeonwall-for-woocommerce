// GENERATED FILE — DO NOT EDIT.
// Copied from frontend-shopify/src/lib/artworkDetect.ts
// by shopify/scripts/sync-poster-inset.mjs. Edit the source and re-run
// `npm run sync-inset` in shopify/.
import { parsePosterInset, serializePosterInset, type PosterInset } from './posterInset'
import { constrainInset } from './insetGeometry'

/**
 * Finds the artwork inside a mockup product image (ADR 092).
 *
 * DOM-free on purpose: it takes raw pixels so it can be tested without a canvas. The
 * browser half lives in `imagePixels.ts`.
 *
 * What this produces is a **starting point, not an answer**. On a framed mockup the trim
 * finds the frame's *outer* edge, not the print inside it, so the merchant still has to
 * check and adjust. The UI copy has to say so.
 */

export interface Bitmap {
  /** RGBA, 4 bytes per pixel, row-major — the shape `CanvasRenderingContext2D.getImageData` returns. */
  data: Uint8ClampedArray
  width: number
  height: number
}

export type DetectionQuality = 'detected' | 'no-uniform-border'

export interface DetectionResult {
  /** Always a rectangle the storefront parser accepts. */
  inset: PosterInset
  /** The background colour that was trimmed, when one was found. */
  background: [number, number, number] | null
  quality: DetectionQuality
}

/**
 * Per-channel tolerance when deciding whether a pixel is background.
 *
 * Set by measured JPEG noise, not guessed: on a real catalogue the same generated field
 * read as both (247,242,239) and (247,241,238), and shadow gradients push further.
 */
const COLOR_TOL = 12

/** Fraction of the border ring that must match the median before we trust it as a field. */
const UNIFORM_RATIO = 0.95

/** Below this alpha a pixel is transparent, which counts as background. */
const ALPHA_FLOOR = 8

/** Rendition size both sides of a fingerprint comparison must be computed at. */
export const FINGERPRINT_PX = 256

/** Tolerances for calling two images the same mockup template. */
const BOX_TOL_PP = 1.0
const BACKGROUND_TOL = 8
const ASPECT_TOL = 0.01

export interface TemplateFingerprint {
  box: PosterInset
  background: [number, number, number]
  /** Source width / height, so two differently-shaped canvases never match. */
  canvasAspect: number
}

function at(bm: Bitmap, x: number, y: number): number {
  return (y * bm.width + x) * 4
}

/** Median is deliberate: one dark scanline from a drop shadow must not drag the reference. */
function medianChannel(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

function isBackground(bm: Bitmap, x: number, y: number, bg: [number, number, number]): boolean {
  const i = at(bm, x, y)
  if (bm.data[i + 3] < ALPHA_FLOOR) return true
  return (
    Math.abs(bm.data[i] - bg[0]) <= COLOR_TOL &&
    Math.abs(bm.data[i + 1] - bg[1]) <= COLOR_TOL &&
    Math.abs(bm.data[i + 2] - bg[2]) <= COLOR_TOL
  )
}

/** The full-image rectangle, used whenever detection declines to guess. */
function wholeImage(): PosterInset {
  return { left: 0, top: 0, width: 100, height: 100 }
}

/**
 * The sides of the image that must be a plain field: all four, only the top and the bottom
 * (`rows`), or only the left and the right (`columns`).
 */
type Sides = 'ring' | 'rows' | 'columns'

/**
 * Detects the content rectangle by trimming a uniform border.
 *
 * A border on two opposite sides only is also a border: a landscape photo on a square canvas
 * has bars above and below it, and the photo touches the left and right edges (ADR 354
 * decision 14).
 *
 * Declines rather than guesses: a room scene or flat-lay has no uniform border, and
 * inventing a box there would be worse than starting the merchant from the whole image.
 */
export function detectArtworkInset(bm: Bitmap): DetectionResult {
  const ring = trimBorder(bm, 'ring')
  // A plain ring is the answer, also when there is nothing inside it to trim to.
  if (ring.background) return ring
  for (const sides of ['rows', 'columns'] as const) {
    const bars = trimBorder(bm, sides)
    if (bars.quality === 'detected') return bars
  }
  return ring
}

function trimBorder(bm: Bitmap, sides: Sides): DetectionResult {
  if (bm.width < 4 || bm.height < 4) {
    return { inset: wholeImage(), background: null, quality: 'no-uniform-border' }
  }

  // ── 1. Border reference colour ──
  const ring = Math.max(2, Math.round(Math.min(bm.width, bm.height) * 0.01))
  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  const ringPixels: Array<[number, number]> = []

  const take = (x: number, y: number) => {
    ringPixels.push([x, y])
    const i = at(bm, x, y)
    rs.push(bm.data[i])
    gs.push(bm.data[i + 1])
    bs.push(bm.data[i + 2])
  }
  // Only the strips are visited, not every pixel.
  for (let y = 0; y < bm.height; y++) {
    if (sides !== 'columns' && (y < ring || y >= bm.height - ring)) {
      for (let x = 0; x < bm.width; x++) take(x, y)
    } else if (sides !== 'rows') {
      for (let x = 0; x < ring; x++) take(x, y)
      for (let x = Math.max(ring, bm.width - ring); x < bm.width; x++) take(x, y)
    }
  }

  const bg: [number, number, number] = [medianChannel(rs), medianChannel(gs), medianChannel(bs)]

  // ── 2. Uniformity gate ──
  let matching = 0
  for (const [x, y] of ringPixels) {
    if (isBackground(bm, x, y, bg)) matching++
  }
  if (ringPixels.length === 0 || matching / ringPixels.length < UNIFORM_RATIO) {
    return { inset: wholeImage(), background: null, quality: 'no-uniform-border' }
  }

  // ── 3. Scan-trim ──
  // Consecutive non-background pixels, not merely a count of them: JPEG ringing scatters
  // stray pixels along an otherwise clean row, and counting totals would stop the trim on
  // the very first line while still reporting a confident detection. Artwork produces an
  // unbroken run; noise does not. A flood fill would need a stack for no extra accuracy.
  const minRunX = Math.max(2, Math.round(bm.width * 0.002))
  const minRunY = Math.max(2, Math.round(bm.height * 0.002))
  const rowHasContent = (y: number) => {
    let run = 0
    for (let x = 0; x < bm.width; x++) {
      if (isBackground(bm, x, y, bg)) run = 0
      else if (++run >= minRunX) return true
    }
    return false
  }
  const colHasContent = (x: number) => {
    let run = 0
    for (let y = 0; y < bm.height; y++) {
      if (isBackground(bm, x, y, bg)) run = 0
      else if (++run >= minRunY) return true
    }
    return false
  }

  // With bars on two sides, the other two sides are the edges of the content.
  let top = 0
  while (top < bm.height && !rowHasContent(top)) top++
  if (top >= bm.height) {
    // Wholly uniform: nothing to trim to. Not a failure, just no content.
    return { inset: wholeImage(), background: bg, quality: 'no-uniform-border' }
  }
  if (sides === 'columns') top = 0

  let bottom = bm.height - 1
  while (sides !== 'columns' && bottom > top && !rowHasContent(bottom)) bottom--

  let left = 0
  while (sides !== 'rows' && left < bm.width && !colHasContent(left)) left++
  let right = bm.width - 1
  while (sides !== 'rows' && right > left && !colHasContent(right)) right--

  // ── 4. To percentages, then prove it survives the storefront parser ──
  const raw = constrainInset({
    left: (left / bm.width) * 100,
    top: (top / bm.height) * 100,
    width: ((right - left + 1) / bm.width) * 100,
    height: ((bottom - top + 1) / bm.height) * 100,
  })

  const storable = parsePosterInset(serializePosterInset(raw))
  if (!storable) {
    return { inset: wholeImage(), background: bg, quality: 'no-uniform-border' }
  }

  return { inset: storable, background: bg, quality: 'detected' }
}

/**
 * Characterises the mockup template an image was generated from, for bulk matching.
 *
 * Returns null when the image has no uniform border — a template we cannot characterise is
 * one we must not group other products by. Both sides of a comparison must be computed from
 * a bitmap of the same [FINGERPRINT_PX] rendition, or quantisation drift eats the tolerance.
 */
export function fingerprint(bm: Bitmap): TemplateFingerprint | null {
  // The ring only, as the backend port (`MockupTemplate.kt`) does, so that both sides agree.
  const result = trimBorder(bm, 'ring')
  if (result.quality !== 'detected' || !result.background) return null
  if (bm.width <= 0 || bm.height <= 0) return null
  return {
    box: result.inset,
    background: result.background,
    canvasAspect: bm.width / bm.height,
  }
}

/**
 * Whether two images came from the same mockup template.
 *
 * Compares the padding geometry and the field colour, and deliberately ignores what is
 * *inside* the box — the artwork is the variable, the template is the constant. That is the
 * whole premise of bulk apply.
 */
export function fingerprintsMatch(
  a: TemplateFingerprint | null,
  b: TemplateFingerprint | null,
): boolean {
  if (!a || !b) return false
  if (Math.abs(a.canvasAspect - b.canvasAspect) > ASPECT_TOL * Math.max(a.canvasAspect, b.canvasAspect)) {
    return false
  }
  for (let c = 0; c < 3; c++) {
    if (Math.abs(a.background[c] - b.background[c]) > BACKGROUND_TOL) return false
  }
  return (
    Math.abs(a.box.left - b.box.left) <= BOX_TOL_PP &&
    Math.abs(a.box.top - b.box.top) <= BOX_TOL_PP &&
    Math.abs(a.box.width - b.box.width) <= BOX_TOL_PP &&
    Math.abs(a.box.height - b.box.height) <= BOX_TOL_PP
  )
}

/** Cells per side of the grid that {@link mockupTemplate} compares. */
const TEMPLATE_GRID = 32

/** Segments per side of the artwork box that {@link mockupTemplate} reads along each edge. */
const EDGE_SEGMENTS = 8

/**
 * Mean channel difference above which one cell of two images is different. JPEG noise and
 * resampling change a cell by a few levels. A different wall, frame or shadow changes it more.
 */
const TEMPLATE_CELL_TOL = 12

/** Fraction of the compared cells that can be different in two images of one template. */
const TEMPLATE_DIFFERENT_RATIO = 0.03

type Rgb = [number, number, number]

/** The part of an image around a known artwork box (see {@link mockupTemplate}). */
export interface MockupTemplate {
  box: PosterInset
  /** The fingerprint of an image with a plain border. When set, it is the whole match. */
  border: TemplateFingerprint | null
  /** One mean colour per grid cell, null for a cell at the box. */
  cells: Array<Rgb | null>
  /** The mean colour just outside each edge segment of the box, null where that is off the image. */
  edges: Array<Rgb | null>
  canvasAspect: number
}

/** The box in pixels, and the margin in pixels that artwork bleed and resampling can cross. */
function pixelBox(bm: Bitmap, box: PosterInset) {
  return {
    l: (box.left / 100) * bm.width,
    r: ((box.left + box.width) / 100) * bm.width,
    t: (box.top / 100) * bm.height,
    b: ((box.top + box.height) / 100) * bm.height,
    m: Math.max(2, Math.round(Math.min(bm.width, bm.height) * 0.01)),
  }
}

/** Mean colour of a pixel rectangle, clipped to the image. Null when nothing is left. */
function meanColour(bm: Bitmap, x0: number, y0: number, x1: number, y1: number): Rgb | null {
  const xa = Math.max(0, Math.round(x0))
  const xb = Math.min(bm.width, Math.round(x1))
  const ya = Math.max(0, Math.round(y0))
  const yb = Math.min(bm.height, Math.round(y1))
  if (xb <= xa || yb <= ya) return null
  const sum: Rgb = [0, 0, 0]
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const i = at(bm, x, y)
      sum[0] += bm.data[i]
      sum[1] += bm.data[i + 1]
      sum[2] += bm.data[i + 2]
    }
  }
  const n = (xb - xa) * (yb - ya)
  return [sum[0] / n, sum[1] / n, sum[2] / n]
}

function differs(a: Rgb, b: Rgb): boolean {
  return (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3 > TEMPLATE_CELL_TOL
}

function templateCells(bm: Bitmap, box: PosterInset): Array<Rgb | null> {
  const { l, r, t, b, m } = pixelBox(bm, box)
  const cells: Array<Rgb | null> = []
  for (let gy = 0; gy < TEMPLATE_GRID; gy++) {
    for (let gx = 0; gx < TEMPLATE_GRID; gx++) {
      const x0 = Math.floor((gx * bm.width) / TEMPLATE_GRID)
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * bm.width) / TEMPLATE_GRID))
      const y0 = Math.floor((gy * bm.height) / TEMPLATE_GRID)
      const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * bm.height) / TEMPLATE_GRID))
      // A cell at the box, or within the margin of it, can hold artwork, so it is not compared.
      const nearBox = x1 > l - m && x0 < r + m && y1 > t - m && y0 < b + m
      cells.push(nearBox ? null : meanColour(bm, x0, y0, x1, y1))
    }
  }
  return cells
}

/**
 * One strip per edge segment of the box, `m` px wide, at a distance of `m` px from the edge:
 * outside the box when `side` is -1, inside it when `side` is 1.
 */
function edgeStrips(bm: Bitmap, box: PosterInset, side: -1 | 1): Array<Rgb | null> {
  const { l, r, t, b, m } = pixelBox(bm, box)
  const near = side === 1 ? m : -2 * m
  const far = near + m
  const strips: Array<Rgb | null> = []
  for (let s = 0; s < EDGE_SEGMENTS; s++) {
    const x0 = l + ((r - l) * s) / EDGE_SEGMENTS
    const x1 = l + ((r - l) * (s + 1)) / EDGE_SEGMENTS
    const y0 = t + ((b - t) * s) / EDGE_SEGMENTS
    const y1 = t + ((b - t) * (s + 1)) / EDGE_SEGMENTS
    strips.push(
      meanColour(bm, x0, t + near, x1, t + far),
      meanColour(bm, x0, b - far, x1, b - near),
      meanColour(bm, l + near, y0, l + far, y1),
      meanColour(bm, r - far, y0, r - near, y1),
    )
  }
  return strips
}

/**
 * Reads the mockup template of an image whose artwork box is known, for example because the
 * merchant set it. An image with a plain border is matched by its {@link fingerprint}, which
 * also finds where the artwork is. Any other image, for example a room scene with a gradient
 * wall, a floor and a shadow, is matched by the pixels around the box.
 * Compute it from a bitmap of the [FINGERPRINT_PX] rendition.
 */
export function mockupTemplate(bm: Bitmap, box: PosterInset): MockupTemplate | null {
  if (bm.width <= 0 || bm.height <= 0) return null
  return {
    box,
    border: fingerprint(bm),
    cells: templateCells(bm, box),
    edges: edgeStrips(bm, box, -1),
    canvasAspect: bm.width / bm.height,
  }
}

/**
 * Whether {@link matchesMockupTemplate} can match anything against `template`. False when the
 * image has no plain border and the box leaves no cell of the image around it.
 */
export function canMatchMockupTemplate(template: MockupTemplate): boolean {
  return template.border !== null || template.cells.some((cell) => cell !== null)
}

/**
 * Whether `bm` comes from the same mockup template, with its artwork in the box of the template.
 *
 * With a plain border, the fingerprints must match: the same field colour and the same artwork
 * box. Otherwise the pixels around the box must be the same, and the artwork must fill the box:
 * just inside the edges of the box, most of `bm` must not look like the template just outside
 * them. Thus an image with smaller artwork, artwork in a different place, or no artwork in the
 * box does not match. The artwork itself is not compared.
 * Compute both sides from a bitmap of the same [FINGERPRINT_PX] rendition.
 */
export function matchesMockupTemplate(template: MockupTemplate, bm: Bitmap): boolean {
  if (bm.width <= 0 || bm.height <= 0) return false
  const aspect = bm.width / bm.height
  if (Math.abs(template.canvasAspect - aspect) > ASPECT_TOL * Math.max(template.canvasAspect, aspect)) {
    return false
  }
  if (template.border) return fingerprintsMatch(template.border, fingerprint(bm))

  const cells = templateCells(bm, template.box)
  let compared = 0
  let different = 0
  template.cells.forEach((a, i) => {
    const b = cells[i]
    if (!a || !b) return
    compared++
    if (differs(a, b)) different++
  })
  if (compared === 0 || different > compared * TEMPLATE_DIFFERENT_RATIO) return false

  const inside = edgeStrips(bm, template.box, 1)
  let edges = 0
  let background = 0
  template.edges.forEach((outside, i) => {
    const strip = inside[i]
    if (!outside || !strip) return
    edges++
    if (!differs(outside, strip)) background++
  })
  return background * 2 <= edges
}
