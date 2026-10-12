// GENERATED FILE — DO NOT EDIT.
// Copied from frontend-shopify/src/lib/insetGeometry.ts
// by shopify/scripts/sync-poster-inset.mjs. Edit the source and re-run
// `npm run sync-inset` in shopify/.
import { parsePosterInset, serializePosterInset, type PosterInset } from './posterInset'

/**
 * Geometry for the artwork-inset editor (ADR 092).
 *
 * Deliberately DOM-free so it can be tested without a browser: the drag handlers in
 * `PosterInsetEditor` are a thin shell over these functions, and this is where the
 * mistakes that would ship silently actually live.
 */

/**
 * Smallest box the editor will produce, in percentage points. Anything smaller is a
 * mis-drag rather than an intent, and a sub-pixel source rect makes the compositor clamp
 * to a one-pixel crop.
 */
export const MIN_EXTENT_PCT = 2

export type DragMode = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

/**
 * Clamps a rectangle into something the storefront will actually honour.
 *
 * The invariant this exists to guarantee: whatever comes out must survive
 * `parsePosterInset(serializePosterInset(x))`. A box the editor permits but the parser
 * rejects makes every surface fall back to the uncropped image, with no error logged
 * anywhere — the merchant sees their crop ignored and has nothing to go on.
 *
 * Note the hard clamp at 100 rather than the parser's 100.0001: that tolerance is a
 * rounding allowance for merchant-typed values, not licence for us to emit 100.00005.
 */
export function constrainInset(r: PosterInset): PosterInset {
  const width = clamp(r.width, MIN_EXTENT_PCT, 100)
  const height = clamp(r.height, MIN_EXTENT_PCT, 100)
  const left = clamp(r.left, 0, 100 - width)
  const top = clamp(r.top, 0, 100 - height)
  return { left, top, width, height }
}

/**
 * Applies a pointer drag, in percentage-point deltas, to the rectangle the drag started on.
 *
 * Resizes clamp rather than invert — dragging the west handle past the east edge stops at
 * [MIN_EXTENT_PCT] instead of flipping the box inside out. `move` clamps the translation
 * itself rather than each edge independently, so shoving the box into a corner slides it
 * instead of shrinking it.
 */
export function applyDrag(start: PosterInset, mode: DragMode, dxPct: number, dyPct: number): PosterInset {
  if (mode === 'move') {
    return {
      left: clamp(start.left + dxPct, 0, 100 - start.width),
      top: clamp(start.top + dyPct, 0, 100 - start.height),
      width: start.width,
      height: start.height,
    }
  }

  let { left, top, width, height } = start

  if (mode === 'w' || mode === 'nw' || mode === 'sw') {
    // The right edge is fixed, so the left edge may not cross it (less the minimum).
    const right = start.left + start.width
    left = clamp(start.left + dxPct, 0, right - MIN_EXTENT_PCT)
    width = right - left
  } else if (mode === 'e' || mode === 'ne' || mode === 'se') {
    width = clamp(start.width + dxPct, MIN_EXTENT_PCT, 100 - start.left)
  }

  if (mode === 'n' || mode === 'nw' || mode === 'ne') {
    const bottom = start.top + start.height
    top = clamp(start.top + dyPct, 0, bottom - MIN_EXTENT_PCT)
    height = bottom - top
  } else if (mode === 's' || mode === 'sw' || mode === 'se') {
    height = clamp(start.height + dyPct, MIN_EXTENT_PCT, 100 - start.top)
  }

  return constrainInset({ left, top, width, height })
}

/**
 * The box's real aspect ratio, in pixels.
 *
 * The four numbers are percentages of the image's width and of its height *separately*, so
 * `width / height` is only the aspect when the source image is square. On a 2000×1000
 * image, `{0,0,50,100}` is a 1000×1000 box — 1:1, not 1:2.
 *
 * Mockup generators emit square canvases, which is exactly why this is dangerous: the naive
 * version passes every hand-check on the catalogues this feature targets, then silently
 * distorts every shop whose photos are 4:5.
 */
export function insetAspect(r: PosterInset, imageW: number, imageH: number): number {
  const w = (r.width / 100) * imageW
  const h = (r.height / 100) * imageH
  return h > 0 ? w / h : 0
}

export type AspectSeverity = 'ok' | 'minor' | 'severe'

export interface AspectCheck {
  boxAspect: number
  declaredAspect: number
  /** |boxAspect / declaredAspect − 1| */
  deviation: number
  severity: AspectSeverity
  /** What the box would print as, holding the declared height. */
  impliedWidthCm: number
  /** What the box would print as, holding the declared width. */
  impliedHeightCm: number
}

const MINOR_DEVIATION = 0.01
const SEVERE_DEVIATION = 0.03
// Looser than SEVERE_DEVIATION: a small spread between sizes is a merchant choice, not an error.
const SIZES_DEVIATION = 0.05
// With `cover` and `auto` the preview crops the image to each size and does not distort it,
// or distorts it by at most 8%. A difference of up to 15% is acceptable, so 45x60 and 80x120
// can share one image.
const COVER_DEVIATION = 0.15

/** How the preview puts an image into a size of other proportions: crop, crop and distort, or distort. */
export type PosterFit = 'auto' | 'cover' | 'stretch'

/**
 * Compares the drawn box against the declared print size.
 *
 * Both renderers stretch the selected source rect into a box fixed by the centimetres
 * (`object-fit: fill` on the frontend, a scaling `drawImage` in the compositor), so a
 * mismatch here does not error — it silently distorts the artwork. Nothing on the render
 * path can catch it, which is why this check exists at the point a human draws the box.
 *
 * Returns null when the product has no declared size; there is nothing to compare against,
 * and the storefront will not render a button for it anyway.
 */
export function aspectCheck(
  r: PosterInset,
  imageW: number,
  imageH: number,
  posterWidthCm: number | null,
  posterHeightCm: number | null,
): AspectCheck | null {
  if (!posterWidthCm || !posterHeightCm || posterWidthCm <= 0 || posterHeightCm <= 0) return null

  const boxAspect = insetAspect(r, imageW, imageH)
  if (!Number.isFinite(boxAspect) || boxAspect <= 0) return null

  const declaredAspect = posterWidthCm / posterHeightCm
  const deviation = Math.abs(boxAspect / declaredAspect - 1)

  return {
    boxAspect,
    declaredAspect,
    deviation,
    severity: deviation < MINOR_DEVIATION ? 'ok' : deviation < SEVERE_DEVIATION ? 'minor' : 'severe',
    impliedWidthCm: posterHeightCm * boxAspect,
    impliedHeightCm: posterWidthCm / boxAspect,
  }
}

/**
 * Reshapes the box to the declared proportions, around its own centre.
 *
 * Adjusts whichever dimension has to move less, so a nearly-right box barely shifts. This
 * turns the aspect warning into one click rather than a fiddle with two handles — which is
 * the difference between merchants fixing it and merchants ignoring it.
 */
export function snapToDeclared(
  r: PosterInset,
  imageW: number,
  imageH: number,
  posterWidthCm: number,
  posterHeightCm: number,
): PosterInset {
  if (imageW <= 0 || imageH <= 0 || posterWidthCm <= 0 || posterHeightCm <= 0) return constrainInset(r)

  const declaredAspect = posterWidthCm / posterHeightCm
  // Target extents in percentage points, derived from the pixel aspect the box must hit.
  const widthFromHeight = (r.height * imageH * declaredAspect) / imageW
  const heightFromWidth = (r.width * imageW) / declaredAspect / imageH

  const shrinkWidth = Math.abs(widthFromHeight - r.width)
  const shrinkHeight = Math.abs(heightFromWidth - r.height)

  const centreX = r.left + r.width / 2
  const centreY = r.top + r.height / 2

  const next =
    shrinkWidth <= shrinkHeight
      ? { width: widthFromHeight, height: r.height }
      : { width: r.width, height: heightFromWidth }

  return constrainInset({
    left: centreX - next.width / 2,
    top: centreY - next.height / 2,
    width: next.width,
    height: next.height,
  })
}

export type SizeWarning = 'sizes' | 'image' | 'implausible'

/** Bounds of a plausible wall poster. The Shopify catalog scan uses the same bounds. */
const IMPLAUSIBLE_MIN_CM = 5
const IMPLAUSIBLE_MAX_CM = 300

/**
 * Finds a product whose sizes or image cannot preview correctly.
 *
 * `sizes`: one or more sizes do not have the proportions of the most common size.
 * `image`: the image does not have the proportions of the most common size.
 * With `stretch` each mismatch distorts the artwork. With `cover` and `auto` it mostly crops
 * the artwork, so a larger mismatch is acceptable.
 * `implausible`: a size is too small or too large for a poster, usually inches read as centimetres.
 *
 * @param sizes the print sizes in centimetres
 * @param imageAspect width / height of the part of the image the preview shows, or null
 * @param fit the poster fit of the shop
 */
export function sizeWarnings(
  sizes: ReadonlyArray<{ w: number; h: number }>,
  imageAspect: number | null,
  fit: PosterFit = 'auto',
): SizeWarning[] {
  const valid = sizes.filter((s) => s.w > 0 && s.h > 0)
  if (valid.length === 0) return []
  const ratios = valid.map((s) => s.w / s.h)
  const cover = fit !== 'stretch'
  const near = (a: number, b: number) => Math.abs(a / b - 1) < (cover ? COVER_DEVIATION : SEVERE_DEVIATION)
  const nearSize = (a: number, b: number) => Math.abs(a / b - 1) < (cover ? COVER_DEVIATION : SIZES_DEVIATION)
  const count = (r: number) => ratios.filter((o) => nearSize(o, r)).length
  const common = ratios.reduce((best, r) => (count(r) > count(best) ? r : best))

  const warnings: SizeWarning[] = []
  if (ratios.some((r) => !nearSize(r, common))) warnings.push('sizes')
  if (imageAspect && imageAspect > 0 && !near(imageAspect, common)) warnings.push('image')
  if (valid.some((s) => Math.min(s.w, s.h) < IMPLAUSIBLE_MIN_CM || Math.max(s.w, s.h) > IMPLAUSIBLE_MAX_CM)) {
    warnings.push('implausible')
  }
  return warnings
}

/** A centred box covering most of the image — the starting point when detection has nothing to offer. */
export function defaultInset(): PosterInset {
  return { left: 10, top: 10, width: 80, height: 80 }
}

/**
 * Round-trips a rectangle through the canonical string form, returning null if it would not
 * survive. Callers that are about to persist should use this rather than trusting
 * [constrainInset] — it is the same check the storefront will apply.
 */
export function toStorableInset(r: PosterInset): PosterInset | null {
  return parsePosterInset(serializePosterInset(constrainInset(r)))
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo
  if (hi < lo) return lo
  return Math.min(hi, Math.max(lo, v))
}
