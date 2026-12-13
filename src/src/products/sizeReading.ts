import type { SizeReadingResult } from '../types'
import type { DisplayUnit } from '../product/format'

/** Products in one read request. The plugin refuses more. */
export const READ_BATCH = 8

/** One size that the model read, as the review shows it. */
export interface ReadRow {
  id: string
  productId: number
  optionValue: string | null
  /** In the store unit when [unitStated] is false. */
  widthCm: number
  heightCm: number
  unitStated: boolean
  /** The unit that the text states, else null. */
  unit: SizeReadingResult['sizes'][number]['unit']
  evidence: string
}

export function readRows(result: SizeReadingResult): ReadRow[] {
  return result.sizes.map((size, i) => ({
    id: `${result.productRef}#${i}`,
    productId: Number(result.productRef),
    optionValue: size.optionValue,
    widthCm: size.widthCm,
    heightCm: size.heightCm,
    unitStated: size.unit !== null,
    unit: size.unit,
    evidence: size.evidence,
  }))
}

const CM: Record<DisplayUnit, number> = { cm: 1, in: 2.54 }
const number = (n: number) => String(Math.round(n * 100) / 100)

/**
 * The sizes-list entry of a row, with its unit, so the store unit does not change it (ADR 237).
 * A size in cm or in keeps its unit. A size in mm or ft is written in cm. A size without a
 * stated unit has the numbers of the text, in the unit that the merchant picked.
 */
export function rowEntry(row: ReadRow, storeUnit: DisplayUnit, picked: DisplayUnit): string {
  const unit: DisplayUnit = row.unitStated ? (row.unit === 'in' ? 'in' : 'cm') : picked
  const factor = row.unitStated ? CM[unit] : CM[storeUnit]
  return `${number(row.widthCm / factor)}x${number(row.heightCm / factor)}${unit}`
}

/** The size of a row in cm, after the unit that the merchant picked. */
export function rowCm(row: ReadRow, storeUnit: DisplayUnit, picked: DisplayUnit): { widthCm: number; heightCm: number } {
  if (row.unitStated || picked === storeUnit) return { widthCm: row.widthCm, heightCm: row.heightCm }
  const f = CM[picked] / CM[storeUnit]
  return { widthCm: row.widthCm * f, heightCm: row.heightCm * f }
}

/** A size that is implausible for a wall poster, as the Shopify scan flags it (5 to 300 cm). */
export function implausible(size: { widthCm: number; heightCm: number }): boolean {
  return [size.widthCm, size.heightCm].some((n) => n < 5 || n > 300)
}
