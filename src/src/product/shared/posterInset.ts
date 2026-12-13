// GENERATED FILE — DO NOT EDIT.
// Copied from frontend-visualizer/src/utils/posterInset.ts
// by shopify/scripts/sync-poster-inset.mjs. Edit the source and re-run
// `npm run sync-inset` in shopify/.
/**
 * The sub-rectangle of a product image that holds the actual artwork, declared by the
 * merchant (ADR 092).
 *
 * Percentages of the source image, never pixels, so the value survives CDN resizing —
 * the same convention calibration and placement already use.
 */
export interface PosterInset {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Plain decimal only. `Number()` accepts `0x10` and `0b11`, which Kotlin's
 * `toDoubleOrNull` rejects (and vice versa for `1d`), so relying on the built-ins would
 * let one value crop on the canvas and not in the composited download. Must stay in
 * lockstep with `PosterInset.DECIMAL` on the backend.
 */
const DECIMAL = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/

/**
 * Parses `"left,top,width,height"`, returning null when the value is absent or
 * malformed in any way.
 *
 * Deliberately total: this arrives from a merchant-authored theme setting by way of a
 * query parameter, so a typo must degrade to the uncropped rendering we do today
 * rather than to a broken preview.
 */
export function parsePosterInset(raw: string | null | undefined): PosterInset | null {
  if (!raw) return null

  const parts = raw.split(',')
  if (parts.length !== 4) return null

  const tokens = parts.map((p) => p.trim())
  if (!tokens.every((tok) => DECIMAL.test(tok))) return null
  const values = tokens.map(Number)
  if (values.some((v) => !Number.isFinite(v))) return null

  const [left, top, width, height] = values
  if (left < 0 || top < 0) return null
  if (width <= 0 || height <= 0) return null
  // Tolerance absorbs a merchant rounding 33.333333 to 33.3333 four times over.
  if (left + width > 100.0001 || top + height > 100.0001) return null

  return { left, top, width, height }
}

/** Canonical string form — must match the backend's `PosterInset.serialize()`. */
export function serializePosterInset(inset: PosterInset): string {
  return [inset.left, inset.top, inset.width, inset.height]
    .map((v) => v.toFixed(4))
    .join(',')
}

/** The most pieces of a set: the most posters on one wall (ADR 292, ADR 297). */
export const MAX_PIECES = 8

/**
 * The pieces of an inset (ADR 297): one rectangle for a single poster, or 2 to 8 rectangles
 * joined by `;` for a set. The result is in reading order. Null when the value is absent or
 * malformed, or when two rectangles overlap.
 *
 * [parsePosterInset] gives null for a set. Thus a reader that does not know sets shows the full
 * image, as before sets. The backend has a copy (`PosterPieces.kt`). The tests of both copies
 * and of the plugin read `shared/posterPieces.vectors.json`.
 */
export function parsePosterPieces(raw: string | null | undefined): PosterInset[] | null {
  if (!raw) return null
  const parts = raw.split(';')
  if (parts.length > MAX_PIECES) return null
  const pieces: PosterInset[] = []
  for (const part of parts) {
    const piece = parsePosterInset(part)
    if (!piece) return null
    pieces.push(piece)
  }
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) {
      if (overlaps(pieces[i], pieces[j])) return null
    }
  }
  return readingOrder(pieces)
}

/** The canonical form of [pieces], in reading order. One piece gives [serializePosterInset]. */
export function serializePosterPieces(pieces: PosterInset[]): string {
  return readingOrder(pieces).map(serializePosterInset).join(';')
}

/** Touching edges are not an overlap. The margin absorbs the rounding to 4 decimals. */
function overlaps(a: PosterInset, b: PosterInset): boolean {
  const x = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const y = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  return x > 0.0001 && y > 0.0001
}

/**
 * The rows of [pieces], top to bottom, each left to right. A piece starts a new row when its
 * centre is more than half the mean piece height below the centre of the first piece of the row.
 */
export function pieceRows(pieces: PosterInset[]): PosterInset[][] {
  const meanHeight = pieces.reduce((sum, p) => sum + p.height, 0) / pieces.length
  const centre = (p: PosterInset) => p.top + p.height / 2
  const rows: PosterInset[][] = []
  for (const piece of [...pieces].sort((a, b) => centre(a) - centre(b))) {
    const row = rows[rows.length - 1]
    if (row && centre(piece) - centre(row[0]) <= meanHeight / 2) row.push(piece)
    else rows.push([piece])
  }
  return rows.map((row) => row.sort((a, b) => a.left - b.left))
}

function readingOrder(pieces: PosterInset[]): PosterInset[] {
  return ([] as PosterInset[]).concat(...pieceRows(pieces))
}

/** How the pieces of a set hang (ADR 297 section 3). The rectangles give it; it is not stored. */
export interface PiecesLayout {
  kind: 'row' | 'col' | 'grid'
  cols: number
}

/** One row is `row`, one piece in each row is `col`, else `grid` with the columns of the longest row. */
export function piecesLayout(pieces: PosterInset[]): PiecesLayout {
  if (pieces.length === 0) throw new Error('piecesLayout needs one or more pieces')
  const rows = pieceRows(pieces)
  if (rows.length === 1) return { kind: 'row', cols: pieces.length }
  if (rows.every((row) => row.length === 1)) return { kind: 'col', cols: 1 }
  return { kind: 'grid', cols: Math.max(...rows.map((row) => row.length)) }
}

/**
 * The styles of [posterInsetImageStyle]. A React style prop takes them. They are written out
 * here, not typed as React `CSSProperties`, because the snippet has no React and gets a copy of
 * this file (ADR 354 decision 14).
 */
export interface PosterInsetImageStyle {
  position: 'absolute'
  width: string
  height: string
  left: string
  top: string
  right: 'auto'
  bottom: 'auto'
}

/**
 * Inline styles that make the inset region fill its container.
 *
 * The image is blown up so that the selected sub-rectangle is exactly container-sized,
 * then shifted so that sub-rectangle's origin lands at the container's origin; the
 * container clips the rest. Scaling this way rather than with `transform: scale()`
 * keeps `object-fit: fill` doing its job — the artwork is still stretched to the exact
 * physical proportions the centimetres dictate, which is what the preview promises.
 *
 * Self-sufficient by design: it sets `position` itself rather than assuming the call
 * site's stylesheet already positions the image. An earlier version relied on that, and
 * the second call site's image is `position: static`, where `left`/`top` are inert — the
 * artwork scaled up but never shifted, so the crop silently showed the mockup's top-left
 * corner. `right`/`bottom` are cleared for the opposite reason: a stylesheet that does
 * set `inset: 0` would otherwise over-constrain the box.
 */
export function posterInsetImageStyle(inset: PosterInset): PosterInsetImageStyle {
  return {
    position: 'absolute',
    width: `${(10000 / inset.width).toFixed(4)}%`,
    height: `${(10000 / inset.height).toFixed(4)}%`,
    left: `${(-100 * inset.left / inset.width).toFixed(4)}%`,
    top: `${(-100 * inset.top / inset.height).toFixed(4)}%`,
    right: 'auto',
    bottom: 'auto',
  }
}

/**
 * How the artwork goes into a size of other proportions (ADR 260, ADR 276). `auto` stretches up to
 * 8% and crops the remainder, `cover` only crops, `stretch` only distorts.
 */
export type PosterFit = 'auto' | 'cover' | 'stretch'

/** `cover` or `stretch` only when the value says so. All other values give the default, `auto`. */
export function parsePosterFit(raw: string | null | undefined): PosterFit {
  return raw === 'cover' || raw === 'stretch' ? raw : 'auto'
}

/** The largest distortion that `auto` accepts: 8% (ADR 276). */
export const AUTO_MAX_STRETCH = 1.08

/**
 * The inset that the renderers fill the artwork area with (ADR 260, ADR 276). The renderers
 * stretch the inset into the area, so a crop that keeps some of the difference in proportions
 * distorts the artwork by that difference.
 *
 * - `stretch`: `inset` as given.
 * - `cover`: the centre with the proportions of the area. No distortion.
 * - `auto`: a difference of up to 8% is stretched. The crop removes only the remainder. A second
 *   call gives the same inset, as for `cover`: bookmarks and history keep the fitted inset, and
 *   the page fits it again.
 *
 * The backend has a copy for the other posters of a downloaded preview (`PosterFit.kt`). The tests
 * of both copies read `shared/posterFit.vectors.json`.
 *
 * @param imageAspect width / height of the full image, in pixels
 * @param sizeAspect width / height of the artwork area on the wall
 */
export function fitInset(
  inset: PosterInset | null,
  imageAspect: number,
  sizeAspect: number,
  fit: PosterFit,
): PosterInset | null {
  if (fit === 'stretch' || !(imageAspect > 0) || !(sizeAspect > 0)) return inset
  if (fit === 'cover') return coverInset(inset, imageAspect, sizeAspect)
  const r = inset ?? { left: 0, top: 0, width: 100, height: 100 }
  const ratio = (imageAspect * r.width) / r.height / sizeAspect
  const stretch = Math.min(AUTO_MAX_STRETCH, Math.max(1 / AUTO_MAX_STRETCH, ratio))
  return coverInset(inset, imageAspect, sizeAspect * stretch)
}

/**
 * The inset that `object-fit: cover` shows: the centre of `inset` (or of the full image) with
 * the proportions of the size (ADR 260).
 *
 * The result is an inset, so every renderer that crops to an inset also crops for `cover`:
 * the canvas, the backend compositor, bookmarks and shares. An inset that already has the
 * proportions of the size comes back unchanged.
 *
 * @param imageAspect width / height of the full image, in pixels
 * @param sizeAspect width / height of the size on the wall
 */
export function coverInset(
  inset: PosterInset | null,
  imageAspect: number,
  sizeAspect: number,
): PosterInset | null {
  if (!(imageAspect > 0) || !(sizeAspect > 0)) return inset
  const r = inset ?? { left: 0, top: 0, width: 100, height: 100 }
  const ratio = (imageAspect * r.width) / r.height / sizeAspect
  if (Math.abs(ratio - 1) < 0.001) return inset
  if (ratio > 1) {
    const width = r.width / ratio
    return { ...r, left: r.left + (r.width - width) / 2, width }
  }
  const height = r.height * ratio
  return { ...r, top: r.top + (r.height - height) / 2, height }
}
