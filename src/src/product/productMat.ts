import { sameSize } from './posterMat'
import { draftSizeCm, isValidDraftSize, matProblem, matSizeCm, sizeOnlyKey, toCm } from './status'
import type { DraftSize, ProductSize } from './types'

/**
 * The mat list of the tab, split for editing (ADR 250): one default width, and a mat for each
 * size. A size of the sizes list carries its mat on its row, so the mat stays with the row while
 * the merchant retypes it. The stored form does not change: the list as typed, in the store's unit.
 */

/** One entry of the list: a size and its mat, each as typed. A width without a size has size ''. */
export interface MatRow {
  size: string
  /** A width, or a size: larger for a mat around the print, smaller for the window. */
  value: string
}

export interface MatEditing {
  /** The width for every size that has no mat of its own, or empty. */
  allSizes: string
  /** The entries that are not on a row of the sizes list. */
  rows: MatRow[]
}

export const NO_MAT: MatEditing = { allSizes: '', rows: [] }

const cm = (s: ProductSize) => ({ widthCm: s.w, heightCm: s.h })

/** A size in the store's unit, as a row of the sizes list is typed. Four decimals, for m and yd. */
export function storeSizeText(size: ProductSize, unit: string): string {
  const n = (value: number) => String(Number((value / toCm(1, unit)).toFixed(4)))
  return `${n(size.w)}x${n(size.h)}`
}

/**
 * The stored list, split. A second width without a size is kept as an entry without a size, so
 * the list still refuses it and the merchant sees it.
 */
export function splitMat(raw: string): MatEditing {
  const editing: MatEditing = { allSizes: '', rows: [] }
  let hasAllSizes = false
  for (const piece of raw.split(',')) {
    const entry = piece.trim()
    if (entry === '') continue
    const colon = entry.lastIndexOf(':')
    if (colon >= 0) editing.rows.push({ size: entry.slice(0, colon).trim(), value: entry.slice(colon + 1).trim() })
    else if (!hasAllSizes) {
      hasAllSizes = true
      editing.allSizes = entry
    } else editing.rows.push({ size: '', value: entry })
  }
  return editing
}

/** A mat value for the size turned: a size value is turned too, a width is the same. */
function turnValue(value: string, unit: string): string {
  const size = matSizeCm(value, unit)
  return size ? storeSizeText({ w: size.h, h: size.w }, unit) : value
}

/**
 * The index of the entry of a size: the entry of that size, else the entry of the size turned
 * (ADR 213). The same order as `resolvePosterMat`, so a field shows the mat that the preview uses.
 */
export function matRowIndex(rows: MatRow[], size: ProductSize, unit: string): { index: number; turned: boolean } | null {
  const sizes = rows.map((r) => (r.size === '' ? null : matSizeCm(r.size, unit)))
  const exact = sizes.findIndex((s) => s !== null && sameSize(cm(s), cm(size), false))
  if (exact >= 0) return { index: exact, turned: false }
  const turned = sizes.findIndex((s) => s !== null && sameSize(cm(s), cm(size), true))
  return turned >= 0 ? { index: turned, turned: true } : null
}

/**
 * Puts each stored entry on the row of the sizes list of its size: first the entries of a row's
 * own size, then the entries of a row's size turned. What is left stays in {@link MatEditing.rows}.
 */
export function attachMats(sizes: DraftSize[], editing: MatEditing, unit: string): { sizes: DraftSize[]; editing: MatEditing } {
  const rows = [...editing.rows]
  const out = sizes.map((row) => ({ ...row }))
  for (const turned of [false, true]) {
    for (const row of out) {
      const size = row.mat === undefined ? draftSizeCm(row, unit) : null
      if (!size) continue
      const match = matRowIndex(rows, size, unit)
      if (!match || match.turned !== turned) continue
      row.mat = turned ? turnValue(rows[match.index].value, unit) : rows[match.index].value
      rows.splice(match.index, 1)
    }
  }
  return { sizes: out, editing: { ...editing, rows } }
}

/** The mats on the rows of the sizes list, as entries. A row that does not read is no entry. */
export function listMatRows(sizes: DraftSize[]): MatRow[] {
  return sizes
    .filter((row) => isValidDraftSize(row) && (row.mat ?? '').trim() !== '')
    .map((row) => ({ size: sizeOnlyKey(row.entry), value: row.mat! }))
}

/**
 * The list as the form submits it. A comma separates entries, so a decimal comma in a field
 * becomes a point: "2,5" is 2.5, not two entries. An entry with no mat is no entry.
 */
export function joinMat({ allSizes, rows }: MatEditing, sizes: DraftSize[]): string {
  const cell = (value: string) => value.trim().replace(/,/g, '.')
  const entries = [...listMatRows(sizes), ...rows]
    .filter((r) => r.value.trim() !== '')
    .map((r) => (r.size.trim() === '' ? cell(r.value) : `${cell(r.size)}:${cell(r.value)}`))
  if (allSizes.trim() !== '') entries.unshift(cell(allSizes))
  return entries.join(', ')
}

/** The mat that applies to a size from {@link rows}, else the default width. For a placeholder. */
export function inheritedMat(rows: MatRow[], size: ProductSize, unit: string, allSizes: string): string {
  const match = matRowIndex(rows, size, unit)
  if (!match) return allSizes.trim()
  const value = rows[match.index].value
  return match.turned ? turnValue(value, unit) : value
}

/**
 * The entry that the field of a size (not a row of the sizes list) edits: the entry of that size,
 * or the entry of the size turned when no other size in {@link fieldSizes} has that entry as its
 * own. An entry of another size stays with that size; the field shows it as its placeholder.
 */
export function fieldMat(rows: MatRow[], size: ProductSize, unit: string, fieldSizes: ProductSize[]): { index: number; turned: boolean } | null {
  const match = matRowIndex(rows, size, unit)
  if (!match || !match.turned) return match
  const owner = matSizeCm(rows[match.index].size, unit)!
  return fieldSizes.some((s) => sameSize(cm(s), cm(owner), false)) ? null : match
}

/** The value that the field of a size (not a row of the sizes list) shows. */
export function fieldMatValue(rows: MatRow[], size: ProductSize, unit: string, fieldSizes: ProductSize[]): string {
  const match = fieldMat(rows, size, unit, fieldSizes)
  if (!match) return ''
  const value = rows[match.index].value
  return match.turned ? turnValue(value, unit) : value
}

/**
 * The entries with the mat of one size set from its field. A turned entry becomes an entry of
 * this size, since the value was typed for this size. An empty value removes the entry.
 */
export function setFieldMat(rows: MatRow[], size: ProductSize, value: string, unit: string, fieldSizes: ProductSize[]): MatRow[] {
  const match = fieldMat(rows, size, unit, fieldSizes)
  if (!match) return value.trim() === '' ? rows : [...rows, { size: storeSizeText(size, unit), value }]
  if (value.trim() === '') return rows.filter((_, i) => i !== match.index)
  const row = { size: match.turned ? storeSizeText(size, unit) : rows[match.index].size, value }
  return rows.map((r, i) => (i === match.index ? row : r))
}

/** The entries that no field edits: the ones the merchant cannot see without this list. */
export function unshownMatRows(rows: MatRow[], unit: string, fieldSizes: ProductSize[]): MatRow[] {
  const shown = new Set(fieldSizes.map((s) => fieldMat(rows, s, unit, fieldSizes)?.index))
  return rows.filter((_, i) => !shown.has(i))
}

/** Whether a mat typed in the field of a size cannot be used for that size. */
export function matValueInvalid(size: ProductSize, value: string, unit: string): boolean {
  if (value.trim() === '') return false
  return matProblem(`${storeSizeText(size, unit)}:${value.trim().replace(/,/g, '.')}`, unit, [size]) !== null
}
