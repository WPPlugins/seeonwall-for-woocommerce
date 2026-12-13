/*
 * COPY. The canonical version is frontend-visualizer/src/utils/posterMat.ts; edit that one
 * first and mirror the change here. This copy exists rather than an import because the plugin
 * ships this app's `src/` alone (wordpress.org guideline 4). `posterMat-sync.test.mjs` fails
 * when it drifts. The tab checks a mat list with the rules the preview reads it with.
 */
import { parseLength, parseSizeWithoutName, type SizeUnit } from './sizeParser'

/**
 * A mat that is part of the product, resolved for one size (ADR 250).
 *
 * The mat is {@link sideCm} wide on the left and right and {@link topCm} wide at the top and
 * bottom. When {@link outside} is false, the declared size is the outer size of the mat and
 * the artwork fills the opening. When it is true, the declared size is the artwork and the mat
 * is added around it.
 */
export interface PosterMat {
  sideCm: number
  topCm: number
  outside: boolean
  /** Upper-case "#RRGGBB". */
  color: string
}

type Size = { widthCm: number; heightCm: number }

/** One entry of the list: a width for each side, or the outer or window size of the mat. */
type MatValue = { cm: number } | { size: Size }

export interface MatSpec {
  defaultCm: number | null
  bySize: (Size & { value: MatValue })[]
}

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/
/** The mat colour when nobody states one (`FrameBounds.DEFAULT_PASSE_PARTOUT_COLOR`). */
export const DEFAULT_MAT_COLOR = '#FFFFFF'
/** Two sizes within this distance are the same size. */
const SAME_SIZE_CM = 0.05
/**
 * The largest matted print. The backend refuses a larger one (`PosterMat.MAX_OUTER_CM`), so the
 * canvas must too, or the download would show no mat where the canvas does.
 */
const MAX_OUTER_CM = 500

/** The mat colours offered to merchants and shoppers alike; each app gives them its own names. */
export const MAT_COLORS = ['#FFFFFF', '#F5F0E8', '#FFF8DC', '#E0E0E0', '#000000'] as const

/**
 * The longest list the backend keeps (`PosterMat.MAX_SPEC_LENGTH`), counted in the centimetre
 * form. The backend drops a longer one without an error, so the editors refuse it.
 */
export const MAX_MAT_LENGTH = 1024

/**
 * Parses the merchant's mat list:
 *
 * - `"3"` — a 3 cm mat inside every size.
 * - `"50x70:5"` — a 5 cm mat inside the 50x70.
 * - `"21x30:30x40"` — the 21x30 print in a 30x40 mat: the mat goes around the print.
 * - `"30x40:21x30"` — a 30x40 with a 21x30 window: the mat goes inside the size.
 *
 * A size value larger than its key is the outer size of the mat, and a smaller one is the
 * window. Either gives each axis its own width. An entry without a colon is the width for each
 * size that no other entry names. A number without a unit is in {@link unit}, the size unit of
 * the shop, on both sides of the colon: `18x24in:2` in a centimetre shop is a 2 cm mat, and
 * `2in` says inches. One rule, the same as the backend and the WooCommerce plugin apply. Invalid
 * entries are skipped. Two entries without a colon refuse the list, because
 * `"3,5"` is a decimal comma and no guess about it is safe.
 */
export function parsePosterMat(raw: string | null | undefined, unit: SizeUnit = 'cm'): MatSpec | null {
  if (!raw) return null
  const spec: MatSpec = { defaultCm: null, bySize: [] }
  for (const entry of raw.split(',')) {
    const colon = entry.lastIndexOf(':')
    if (colon < 0) {
      if (entry.trim() === '') continue
      if (spec.defaultCm !== null) return null
      spec.defaultCm = parseLength(entry, 'width', unit)?.cm ?? null
      continue
    }
    const key = parseSizeWithoutName(entry.slice(0, colon), unit)
    if (!key) continue
    const rawValue = entry.slice(colon + 1)
    const size = parseSizeWithoutName(rawValue, unit)
    const length = size ? null : parseLength(rawValue, 'width', unit)
    const value: MatValue | null = size
      ? { size: { widthCm: size.widthCm, heightCm: size.heightCm } }
      : length ? { cm: length.cm } : null
    if (value) spec.bySize.push({ widthCm: key.widthCm, heightCm: key.heightCm, value })
  }
  return spec.defaultCm !== null || spec.bySize.length > 0 ? spec : null
}

const cm = (value: number) => `${Number(value.toFixed(4))}cm`
const sizeText = (s: Size) => `${cm(s.widthCm)}x${cm(s.heightCm)}`

/**
 * The spec in centimetres with the unit written out, e.g. `"3cm,21cmx30cm:30cmx40cm"`. This is
 * the form that bookmarks, history and the link to the phone carry: it reads the same whatever
 * the size unit of the reader is, so none of them has to carry the unit too.
 */
export function formatPosterMat(spec: MatSpec | null): string | null {
  if (!spec) return null
  const entries = spec.bySize.map((s) =>
    `${sizeText(s)}:${'cm' in s.value ? cm(s.value.cm) : sizeText(s.value.size)}`)
  if (spec.defaultCm !== null) entries.unshift(cm(spec.defaultCm))
  return entries.join(',')
}

/**
 * The spec with only the entries for {@link sizes}, and the default. For a carrier that shows no
 * other size and has little room: the link to the phone is drawn as a QR code.
 */
export function matForSizes(spec: MatSpec | null, sizes: Size[]): MatSpec | null {
  if (!spec) return null
  const bySize = spec.bySize.filter((e) => sizes.some((s) => sameSize(e, s)))
  return spec.defaultCm !== null || bySize.length > 0 ? { defaultCm: spec.defaultCm, bySize } : null
}

/** One size and its resolved mat, in the form {@link formatPosterMat} writes. */
export function formatResolvedMat(size: Size, mat: PosterMat): string {
  const { widthCm, heightCm } = matOuterSize(size, mat)
  const value = mat.outside
    ? { widthCm, heightCm }
    : { widthCm: size.widthCm - 2 * mat.sideCm, heightCm: size.heightCm - 2 * mat.topCm }
  return `${sizeText(size)}:${sizeText(value)}`
}

/** The outer size of the matted print: the declared size, or more for a mat outside it. */
export function matOuterSize(size: Size, mat: PosterMat | null | undefined): Size {
  return mat?.outside
    ? { widthCm: size.widthCm + 2 * mat.sideCm, heightCm: size.heightCm + 2 * mat.topCm }
    : size
}

/**
 * Whether two sizes are the same size, within {@link SAME_SIZE_CM}. With `turned` the second is
 * compared lying the other way; omitted, either orientation matches. Shared with the preview-link
 * form, so the form and the preview agree on which size an entry names.
 */
export function sameSize(a: Size, b: Size, turned?: boolean): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= SAME_SIZE_CM
  const straight = near(a.widthCm, b.widthCm) && near(a.heightCm, b.heightCm)
  const across = near(a.widthCm, b.heightCm) && near(a.heightCm, b.widthCm)
  return turned === undefined ? straight || across : turned ? across : straight
}

/**
 * The mat for one size, or null for no mat. The size may be in either orientation, since
 * the visualizer turns sizes to match the artwork (ADR 213); a size value turns with it. A mat
 * that leaves no opening is no mat, the same rule as `PosterMat.of` on the backend.
 */
export function resolvePosterMat(
  spec: MatSpec | null,
  size: Size,
  color: string | null | undefined,
): PosterMat | null {
  if (!spec) return null
  // An exact entry first, and only then one that names the size turned: a list can name both
  // 30x40 and 40x30, and the entry written for the size shown must win whatever the order.
  const exact = spec.bySize.find((s) => sameSize(s, size, false))
  const across = exact ? undefined : spec.bySize.find((s) => sameSize(s, size, true))
  const match = exact ?? across
  const turned = across !== undefined
  const value: MatValue | null = match ? match.value : spec.defaultCm !== null ? { cm: spec.defaultCm } : null
  if (!value) return null

  let sideCm: number, topCm: number, outside: boolean
  if ('cm' in value) {
    sideCm = topCm = value.cm
    outside = false
  } else {
    const w = turned ? value.size.heightCm : value.size.widthCm
    const h = turned ? value.size.widthCm : value.size.heightCm
    outside = w * h > size.widthCm * size.heightCm
    sideCm = Math.abs(w - size.widthCm) / 2
    topCm = Math.abs(h - size.heightCm) / 2
    // A window must be inside the size on both axes, and an outer size around it on both.
    if (outside ? w < size.widthCm || h < size.heightCm : w > size.widthCm || h > size.heightCm) return null
  }
  if (!(sideCm >= 0 && topCm >= 0) || sideCm + topCm === 0) return null
  if (!outside && (2 * sideCm >= size.widthCm || 2 * topCm >= size.heightCm)) return null
  if (outside && (size.widthCm + 2 * sideCm > MAX_OUTER_CM || size.heightCm + 2 * topCm > MAX_OUTER_CM)) return null
  return {
    sideCm,
    topCm,
    outside,
    color: color && HEX_COLOR_RE.test(color) ? color.toUpperCase() : DEFAULT_MAT_COLOR,
  }
}

export interface MatCheck {
  /** The list in the form {@link formatPosterMat} writes, or null when it cannot be used. */
  canonical: string | null
  /**
   * Why the list cannot be used: an entry that does not read (or a decimal comma), a mat that
   * leaves a size no opening, or a list longer than the backend keeps. Null when it can be used.
   */
  problem: 'unreadable' | 'noOpening' | 'tooLong' | null
  /** Sizes the list names that {@link offered} does not have. Each editor decides what this means. */
  unknownSizes: Size[]
}

/**
 * Checks a list as a merchant typed it, for the editors (the preview-link form, the Shopify
 * drawer, the WooCommerce tab). Stricter than {@link parsePosterMat}, which skips what it cannot
 * read: an editor tells the merchant instead. Every size the list applies to must get a mat —
 * the sizes it names, and with a default width every offered size.
 */
export function checkMatList(raw: string, unit: SizeUnit, offered: Size[]): MatCheck {
  const refuse = (problem: MatCheck['problem']): MatCheck => ({ canonical: null, problem, unknownSizes: [] })
  const entries = raw.split(',').filter((e) => e.trim() !== '')
  const spec = parsePosterMat(raw, unit)
  if (!spec || entries.length !== spec.bySize.length + (spec.defaultCm === null ? 0 : 1)) return refuse('unreadable')
  const unknownSizes = spec.bySize
    .filter((e) => !offered.some((s) => sameSize(e, s)))
    .map((e) => ({ widthCm: e.widthCm, heightCm: e.heightCm }))
  const covered = [...spec.bySize, ...(spec.defaultCm === null ? [] : offered)]
  if (covered.some((s) => !resolvePosterMat(spec, s, null))) return refuse('noOpening')
  const canonical = formatPosterMat(spec)
  if (canonical !== null && canonical.length > MAX_MAT_LENGTH) return refuse('tooLong')
  return { canonical, problem: null, unknownSizes }
}
