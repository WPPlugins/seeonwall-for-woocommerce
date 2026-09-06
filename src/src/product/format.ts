/**
 * Sizes as the merchant reads them (ADR 094, ADR 112).
 *
 * The resolver hands over centimetres, since that is what the storefront speaks. A store
 * configured in inches reads its own numbers back in inches; every other WooCommerce unit
 * is metric or vanishingly rare for posters, and lands on centimetres — the same call the
 * storefront makes in SeeOnWall_Storefront::display_size_unit().
 */

export type DisplayUnit = 'cm' | 'in'

export function displayUnit(dimensionUnit: string): DisplayUnit {
  return dimensionUnit === 'in' ? 'in' : 'cm'
}

export function formatLength(cm: number, unit: DisplayUnit): string {
  const value = unit === 'in' ? cm / 2.54 : cm
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function formatSize(widthCm: number, heightCm: number, unit: DisplayUnit): string {
  return `${formatLength(widthCm, unit)} × ${formatLength(heightCm, unit)} ${unit}`
}
