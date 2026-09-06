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
 * Detects the content rectangle by trimming a uniform border.
 *
 * Declines rather than guesses: a room scene or flat-lay has no uniform border ring, and
 * inventing a box there would be worse than starting the merchant from the whole image.
 */
export function detectArtworkInset(bm: Bitmap): DetectionResult {
  if (bm.width < 4 || bm.height < 4) {
    return { inset: wholeImage(), background: null, quality: 'no-uniform-border' }
  }

  // ── 1. Border ring reference colour ──
  const ring = Math.max(2, Math.round(Math.min(bm.width, bm.height) * 0.01))
  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  const ringPixels: Array<[number, number]> = []

  for (let y = 0; y < bm.height; y++) {
    const vertical = y < ring || y >= bm.height - ring
    for (let x = 0; x < bm.width; x++) {
      if (!vertical && x >= ring && x < bm.width - ring) continue
      ringPixels.push([x, y])
      const i = at(bm, x, y)
      rs.push(bm.data[i])
      gs.push(bm.data[i + 1])
      bs.push(bm.data[i + 2])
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

  let top = 0
  while (top < bm.height && !rowHasContent(top)) top++
  if (top >= bm.height) {
    // Wholly uniform: nothing to trim to. Not a failure, just no content.
    return { inset: wholeImage(), background: bg, quality: 'no-uniform-border' }
  }

  let bottom = bm.height - 1
  while (bottom > top && !rowHasContent(bottom)) bottom--

  let left = 0
  while (left < bm.width && !colHasContent(left)) left++
  let right = bm.width - 1
  while (right > left && !colHasContent(right)) right--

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
  const result = detectArtworkInset(bm)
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
