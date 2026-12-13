import type { FramePreset } from './types'

/** The stored list, or an empty list. PHP stores only a valid list, so this does not check it. */
export function parseFrameOptions(value: string): (string | null)[] {
  if (value === '') return []
  try {
    const list: unknown = JSON.parse(value)
    return Array.isArray(list) ? list.filter((n): n is string | null => n === null || typeof n === 'string') : []
  } catch {
    return []
  }
}

/** The name to show for a key. Keys compare without case, as in the visualizer. */
export function frameLabel(catalogue: FramePreset[], key: string): string {
  return catalogue.find((preset) => preset.key.toLowerCase() === key.toLowerCase())?.name ?? key
}
