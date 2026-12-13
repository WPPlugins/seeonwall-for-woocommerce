// GENERATED FILE — DO NOT EDIT.
// Copied from frontend-visualizer/src/utils/loupePlacement.ts
// by shopify/scripts/sync-poster-inset.mjs. Edit the source and re-run
// `npm run sync-inset` in shopify/.
export const LOUPE_PX = 120
export const INSET = 8
// The space kept free around the dragged point, for the finger on it.
const FINGER_PX = 32

export type Place = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

/** Whether the loupe at [place] covers the point (x, y) in px, or the finger on it. */
export function coversPoint(place: Place, x: number, y: number, width: number, height: number): boolean {
  const left = place.endsWith('left') ? INSET : width - INSET - LOUPE_PX
  const top = place.startsWith('top') ? INSET : height - INSET - LOUPE_PX
  return x > left - FINGER_PX && x < left + LOUPE_PX + FINGER_PX
    && y > top - FINGER_PX && y < top + LOUPE_PX + FINGER_PX
}

/**
 * Where the loupe goes. It stays at [current] until the point comes near it, so it does not
 * jump while the shopper drags. A new place is a top one if possible, because the finger comes
 * from below, and on the side away from the point.
 */
export function placeLoupe(current: Place | null, x: number, y: number, width: number, height: number): Place {
  if (current && !coversPoint(current, x, y, width, height)) return current
  const far: Place[] = x < width / 2
    ? ['top-right', 'top-left', 'bottom-right', 'bottom-left']
    : ['top-left', 'top-right', 'bottom-left', 'bottom-right']
  return far.find(p => !coversPoint(p, x, y, width, height)) ?? far[0]
}
