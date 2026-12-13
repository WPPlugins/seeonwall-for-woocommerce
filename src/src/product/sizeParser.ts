/**
 * Poster dimensions that carry their own unit (ADR 094).
 *
 * COPY. The canonical version is integration-snippet/src/sizeParser.ts; edit
 * that one first and mirror the change here. The copies are:
 *   - frontend-admin/src/utils/sizeParser.ts
 *   - frontend-visualizer/src/utils/sizeParser.ts
 *   - frontend-woocommerce/src/product/sizeParser.ts  (this file)
 * This copy exists rather than an import because the plugin ships this app's
 * `src/` alone for wordpress.org guideline 4, so a file reached outside it would
 * be absent from the source a reviewer rebuilds. `sizeParser-sync.test.mjs`
 * fails when it drifts from the canonical file.
 *
 * A value states its own unit — `"24cm"`, `"10in"`, `"a4"`. The unit the store
 * is configured in is only the fallback for a value that carries none.
 */

export type SizeUnit = 'cm' | 'in'

/**
 * ISO 216 A- and B-series and US Letter and Tabloid, in portrait orientation,
 * centimetres.
 *
 * Portrait because that is how prints are sold and how the codes are quoted. A
 * shop selling A4 landscape writes `29.7cm` × `21cm` — naming a format is a
 * shorthand, not a way to express rotation.
 *
 * A new format must also go into the other tables that name formats:
 *   - the ISO table in seeonwall-variant-size.js (run `npm run sync-parser` in shopify/)
 *   - NAMED_SIZES in class-seeonwall-size-parser.php
 *   - SIZE_NAMED in SessionController.kt
 *   - one entry vector in shared/sizeParser.vectors.json
 * Then rebuild the WooCommerce bundles (`make woocommerce-plugin-assets`).
 */
export const NAMED_SIZES: Record<string, { widthCm: number; heightCm: number; label: string }> = {
  a0: { widthCm: 84.1, heightCm: 118.9, label: 'A0' },
  a1: { widthCm: 59.4, heightCm: 84.1, label: 'A1' },
  a2: { widthCm: 42, heightCm: 59.4, label: 'A2' },
  a3: { widthCm: 29.7, heightCm: 42, label: 'A3' },
  a4: { widthCm: 21, heightCm: 29.7, label: 'A4' },
  a5: { widthCm: 14.8, heightCm: 21, label: 'A5' },
  a6: { widthCm: 10.5, heightCm: 14.8, label: 'A6' },
  b0: { widthCm: 100, heightCm: 141.4, label: 'B0' },
  b1: { widthCm: 70.7, heightCm: 100, label: 'B1' },
  b2: { widthCm: 50, heightCm: 70.7, label: 'B2' },
  b3: { widthCm: 35.3, heightCm: 50, label: 'B3' },
  b4: { widthCm: 25, heightCm: 35.3, label: 'B4' },
  b5: { widthCm: 17.6, heightCm: 25, label: 'B5' },
  b6: { widthCm: 12.5, heightCm: 17.6, label: 'B6' },
  letter: { widthCm: 21.59, heightCm: 27.94, label: 'Letter' },
  tabloid: { widthCm: 27.94, heightCm: 43.18, label: 'Tabloid' },
}

/** Every unit accepted on a value, and what one of it is in centimetres. */
const TO_CM: Record<string, number> = { mm: 0.1, cm: 1, m: 100, in: 2.54, ft: 30.48 }

/**
 * The unit a value is *displayed* in, once parsed. Millimetres and metres are
 * accepted on the way in but collapse to centimetres: they are metric spellings
 * of the same thing, and a size selector offering "500mm" beside "70cm" would
 * read as two different systems. Feet display as inches for the same reason.
 */
const DISPLAY_UNIT: Record<string, SizeUnit> = { mm: 'cm', cm: 'cm', m: 'cm', in: 'in', ft: 'in' }

/**
 * A unit as it can be *written*, which is wider than the two units anything is
 * displayed in: millimetres and metres are accepted spellings that collapse to
 * centimetres for display. The two must stay distinct — reading a value back in
 * its display unit gives a 10x error on "mm" and a 100x error on "m".
 */
export type WrittenUnit = SizeUnit | 'mm' | 'm' | 'ft'

/** The sizes that the backend accepts, in centimetres (PosterVariantService). */
export const MIN_SIZE_CM = 1
export const MAX_SIZE_CM = 1000

/** True when the backend accepts both sides of [size]. */
export function sizeInLimits(size: { widthCm: number; heightCm: number }): boolean {
  return [size.widthCm, size.heightCm].every((cm) => cm >= MIN_SIZE_CM && cm <= MAX_SIZE_CM)
}

/** The units that the parser reads, as a regular expression source. One list for every pattern. */
export const UNIT_PATTERN = String.raw`millimet(?:er|re)s?|centimet(?:er|re)s?|inch(?:es)?|mm|cm|m|in|''|["”″'′]`

/**
 * Trailing unit token. Anchored to the end so it cannot match inside a number,
 * and quote marks are included because catalogues write 11″ and 11" for inches.
 * The single marks ' and ′ are feet, as in 2'x3'.
 * Two single marks are inches, as in 16x20''.
 */
const UNIT_SUFFIX = new RegExp(String.raw`^(.*?)\s*(${UNIT_PATTERN})\s*$`, 'i')

/** Canonical unit key for whatever the suffix regex matched. */
function unitKey(raw: string): WrittenUnit {
  const t = raw.toLowerCase()
  if (t.startsWith('millimet') || t === 'mm') return 'mm'
  if (t.startsWith('centimet') || t === 'cm') return 'cm'
  if (t === 'm') return 'm'
  if (t === "'" || t === '′') return 'ft'
  return 'in' // inch, inches, in, and the double quote marks
}

/**
 * A decimal written with either separator, or NaN.
 *
 * Deliberately not `parseFloat`, which stops at the first character it cannot
 * read and returns whatever it got: `parseFloat("24x")` is 24. That silently
 * turned "24xm" — the unit suffix matching the trailing "m" — into 24 metres,
 * a 100x error reported as a valid dimension. Rejecting anything that is not
 * wholly numeric is the point of parsing values here at all (ADR 094).
 */
function toNumber(raw: string): number {
  const t = raw.trim().replace(',', '.')
  return /^\d*\.?\d+$/.test(t) ? parseFloat(t) : NaN
}

export interface ParsedLength {
  /** The value in centimetres — what everything downstream stores and renders. */
  cm: number
  /** The unit it was written in, for labelling it back the way it was declared. */
  unit: SizeUnit
  /** Set when the value named a format, e.g. "A4". */
  label?: string
}

/**
 * Parses one dimension: `"24cm"`, `"10in"`, `"29,7 cm"`, `"11″"`, a bare `"24"`
 * (read in {@link defaultUnit}), or a named format like `"a4"`.
 *
 * A named format resolves to the {@link axis} dimension of that format, so a
 * poster is declared by writing it in both fields — `width="a4" height="a4"`
 * is 21 × 29.7 cm. Each field stays independently parseable that way; no field
 * has to look at another to know what it means.
 *
 * Returns null for anything unparseable, leaving the caller to decide whether
 * that is a warning or a rejection.
 */
export function parseLength(
  raw: string | number | null | undefined,
  axis: 'width' | 'height',
  defaultUnit: WrittenUnit = 'cm',
): ParsedLength | null {
  if (raw == null) return null
  if (typeof raw === 'number') {
    return isFinite(raw) && raw > 0
      ? { cm: raw * TO_CM[defaultUnit], unit: DISPLAY_UNIT[defaultUnit] }
      : null
  }

  const text = raw.trim()
  if (text === '') return null

  const named = NAMED_SIZES[text.toLowerCase()]
  if (named) {
    return {
      cm: axis === 'width' ? named.widthCm : named.heightCm,
      unit: 'cm',
      label: named.label,
    }
  }

  const m = UNIT_SUFFIX.exec(text)
  const value = toNumber(m ? m[1] : text)
  if (!isFinite(value) || value <= 0) return null

  const key = m ? unitKey(m[2]) : defaultUnit
  return { cm: value * TO_CM[key], unit: DISPLAY_UNIT[key] }
}

/**
 * A trailing axis letter, "h" or "w", as in 36"H. The letter must not follow
 * another letter, so the "h" of "inch" is not an axis.
 */
const AXIS_SUFFIX = /^(|.*[^a-z])\s*([hw])$/i

/** One half of a pair without its axis letter, and the letter in lowercase or null. */
function splitAxis(half: string): [string, string | null] {
  const m = AXIS_SUFFIX.exec(half.trim())
  return m ? [m[1], m[2].toLowerCase()] : [half, null]
}

export interface ParsedSize {
  widthCm: number
  heightCm: number
  /** Unit this entry was written in — a list may mix them. */
  unit: SizeUnit
  /** The name of a format, e.g. "A4". Written back into a list, it reads as the same size. */
  label?: string
  /**
   * The label of the merchant, e.g. "Large" from "Large=50x70" (ADR 284). It is for display. Code
   * that writes a size back into a list writes it in front: `${name}=${size}`.
   */
  name?: string
}

/** A longer label of the merchant is cut to this length, so that it fits on a size pill (ADR 284). */
export const MAX_SIZE_LABEL_LENGTH = 32

/**
 * Parses one entry of a sizes list: `"30x40"`, `"18x24in"`, `"50 × 70 cm"`,
 * `"11″x14″"`, or a bare named format like `"a4"`.
 *
 * A unit written once applies to both numbers — `"18x24in"` and `"30cm x 40"`
 * are each two measurements in one unit. Where an entry is a whole
 * size, a named format means that whole size, so `"a4"` here is 21 × 29.7 cm.
 *
 * The text before the first `=` is a label of the merchant: `"Large (3P)=192.9x91.4cm"`
 * (ADR 284). It goes in `name`, and `label` keeps the name of a format. An empty label is no
 * label.
 */
export function parseSizeEntry(
  raw: string | null | undefined,
  defaultUnit: SizeUnit = 'cm',
): ParsedSize | null {
  if (!raw) return null
  let text = raw.trim()
  let name: string | undefined
  const eq = text.indexOf('=')
  if (eq !== -1) {
    // Cut by code points, as PHP mb_substr cuts, so an emoji is never split in two.
    name = Array.from(text.slice(0, eq).trim()).slice(0, MAX_SIZE_LABEL_LENGTH).join('').trim() || undefined
    text = text.slice(eq + 1).trim()
  }
  const size = parseUnlabelledEntry(text, defaultUnit)
  return size && name ? { ...size, name } : size
}

/**
 * {@link parseSizeEntry} for a place that takes no label, such as a mat list (ADR 250). An entry
 * with `=` is refused, as the PHP parser of the WooCommerce plugin refuses it.
 */
export function parseSizeWithoutName(
  raw: string | null | undefined,
  defaultUnit: SizeUnit = 'cm',
): ParsedSize | null {
  if (!raw || raw.includes('=')) return null
  return parseUnlabelledEntry(raw.trim(), defaultUnit)
}

function parseUnlabelledEntry(text: string, defaultUnit: SizeUnit): ParsedSize | null {
  if (text === '') return null

  const named = NAMED_SIZES[text.toLowerCase()]
  if (named) {
    return { widthCm: named.widthCm, heightCm: named.heightCm, unit: 'cm', label: named.label }
  }

  // Split on "x" or "×" between two numbers, tolerating a unit token wedged in
  // between as catalogues write it: 11″x14″.
  const halves = text.split(/\s*[x×]\s*/i)
  if (halves.length !== 2) return null

  // Width comes first, unless an axis letter says that the first half is the
  // height: 36"H x 24"W.
  const [first, firstAxis] = splitAxis(halves[0])
  const [second, secondAxis] = splitAxis(halves[1])
  const heightFirst = firstAxis ? firstAxis === 'h' : secondAxis === 'w'
  const parts = heightFirst ? [second, first] : [first, second]

  // A half that states a unit keeps it. A half without one takes the unit of
  // the other half ("18x24in", "30cm x 40"), and else the default. The height
  // unit wins when both halves state one, for the reported display unit.
  //
  // Use the written unit, not the parsed display unit: "430x510mm" would hand
  // the width "cm" and read 430 as 430 cm instead of 43 cm.
  const widthSuffix = UNIT_SUFFIX.exec(parts[0].trim())
  const heightSuffix = UNIT_SUFFIX.exec(parts[1].trim())
  const pairUnit = heightSuffix ? unitKey(heightSuffix[2])
    : widthSuffix ? unitKey(widthSuffix[2])
    : defaultUnit

  const height = parseLength(parts[1], 'height', pairUnit)
  if (!height) return null
  const width = parseLength(parts[0], 'width', pairUnit)
  if (!width) return null

  return { widthCm: width.cm, heightCm: height.cm, unit: height.unit }
}

/**
 * A fragment that is a lone number, with or without a unit — never a valid entry
 * on its own, since an entry is a WxH pair or a format name.
 */
const BARE_NUMBER = new RegExp(String.raw`^\s*\d+(?:[.,]\d+)?\s*(?:${UNIT_PATTERN})?\s*$`, 'i')

/**
 * True when a list looks like it was split through a decimal comma.
 *
 * Exported so callers can say *why* a list was refused — the difference between
 * "your sizes are unreadable" and "use a period, not a comma" is the difference
 * between a merchant fixing it and a merchant filing a bug.
 */
export function looksLikeSplitDecimal(raw: string | null | undefined): boolean {
  if (!raw) return false
  const fragments = raw.split(',')
  return fragments.length > 1 && fragments.some((f) => BARE_NUMBER.test(f))
}

/**
 * Parses a comma-separated sizes list, sorted by real area, smallest first.
 * Unparseable entries are skipped rather than failing the list — one typo in a
 * theme setting should cost the shop that size, not the whole size selector.
 *
 * Inside a list the comma is the delimiter and cannot also be a decimal
 * separator: write "21x29.7cm", not "21x29,7cm". A lone-number fragment is the
 * signature of that mistake — "21x29,7cm" splits into "21x29" and "7cm" — and
 * the half left behind is the dangerous part, because "21x29" is a perfectly
 * valid-looking size that is simply not the A4 the merchant meant. Which
 * neighbour the fragment belonged to cannot be recovered from the string
 * ("29,7x42cm" splits the other way), so the list is refused rather than
 * guessed at: no size selector is a visible failure, a subtly wrong one is not.
 */
export function parseSizeList(
  raw: string | null | undefined,
  defaultUnit: SizeUnit = 'cm',
): ParsedSize[] {
  if (!raw) return []
  if (looksLikeSplitDecimal(raw)) return []
  return raw
    .split(',')
    .map((entry) => parseSizeEntry(entry, defaultUnit))
    .filter((s): s is ParsedSize => s !== null)
    .sort((a, b) => a.widthCm * a.heightCm - b.widthCm * b.heightCm)
}
