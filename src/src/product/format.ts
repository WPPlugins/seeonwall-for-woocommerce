/**
 * Sizes as the merchant reads them (ADR 094, ADR 112).
 *
 * The resolver hands over centimetres, since that is what the storefront speaks. A store
 * configured in inches reads its own numbers back in inches; every other WooCommerce unit
 * is metric or vanishingly rare for posters, and lands on centimetres — the same call the
 * storefront makes in SeeOnWall_Storefront::display_size_unit().
 */

import { parseSizeEntry } from './sizeParser'

export type DisplayUnit = 'cm' | 'in'

export function displayUnit(dimensionUnit: string): DisplayUnit {
  return dimensionUnit === 'in' ? 'in' : 'cm'
}

export function formatLength(cm: number, unit: DisplayUnit): string {
  const value = unit === 'in' ? cm / 2.54 : cm
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

/**
 * Centimetres as the store writes them. Presets and saved sizes hold numbers in the
 * store's own unit, so a size parsed from `a4` or `12in` — which the parser reports in
 * centimetres — has to come back to that unit before it is stored beside the rest.
 */
export function toStoreLength(cm: number, unit: DisplayUnit): number {
  return Math.round((unit === 'in' ? cm / 2.54 : cm) * 100) / 100
}

/**
 * Whether an entry states its own unit or names a format, rather than leaving its numbers to
 * be read in the store's unit — SeeOnWall_Size_Parser::declares_unit().
 *
 * Asked of the parser rather than of a regex of our own: a declared value ignores the default
 * unit by definition, so parsing it under two different defaults gives the same centimetres.
 * That keeps this honest against the one parser without repeating its grammar here.
 */
/**
 * A row that would break the list it is stored in.
 *
 * The saved list is comma-separated, so one entry can never hold a comma. The parser reads
 * `29,7x42` as 29.7 × 42 — a decimal comma is how six of the seven merchant languages write
 * one — but the PHP sanitiser refuses the whole joined list rather than guess which half of
 * `29,7x42,50x70` belongs where, and the merchant loses every size on the product.
 */
export function splitsTheList(entry: string): boolean {
  return entry.includes(',')
}

export function declaresUnit(entry: string): boolean {
  const asCm = parseSizeEntry(entry, 'cm')
  const asIn = parseSizeEntry(entry, 'in')
  return !!asCm && !!asIn && asCm.widthCm === asIn.widthCm && asCm.heightCm === asIn.heightCm
}

export function formatSize(widthCm: number, heightCm: number, unit: DisplayUnit): string {
  return `${formatLength(widthCm, unit)} × ${formatLength(heightCm, unit)} ${unit}`
}

/**
 * Sizes for a narrow table cell. The cell breaks the text between two sizes or inside a label,
 * never inside "30 × 40 cm".
 */
export function unbroken(text: string): string {
  return text.replace(/(\d) × (?=\d)/g, '$1\u00a0×\u00a0').replace(/(\d) (?=(?:cm|in|mm)\b)/g, '$1\u00a0')
}

/**
 * A size as the shopper will see it on the size pill: the label of the merchant or the format
 * name, with the measurements beside it, as the pill shows them (ADR 284).
 */
export function formatSizeName(size: { w: number; h: number; label?: string }, unit: DisplayUnit): string {
  const dims = formatSize(size.w, size.h, unit)
  return size.label ? `${size.label} · ${dims}` : dims
}

export function normalizeSizes<T extends { w: number; h: number }>(sizes: T[]): T[] {
  // Keyed on the numbers, so `a4` and the centimetres it works out to are one entry. The
  // whole size is kept rather than rebuilt, because a rebuilt pair loses the spelling the
  // merchant wrote and the stored list is what carries it (ADR 094).
  const unique = new Map<string, T>()
  sizes.forEach((size) => {
    if (Number.isFinite(size.w) && Number.isFinite(size.h) && size.w > 0 && size.h > 0) {
      const key = `${Number(size.w.toFixed(2))}x${Number(size.h.toFixed(2))}`
      if (!unique.has(key)) unique.set(key, size)
    }
  })
  return [...unique.values()].sort((a, b) => a.w * a.h - b.w * b.h).slice(0, 20)
}
