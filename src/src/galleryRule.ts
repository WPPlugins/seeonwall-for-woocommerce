import type { TFunction } from 'i18next'

// The gallery rule (ADR 335): `first`, `last`, `aspect` or a 1-based position, as in the
// Shopify app (ADR 257). SeeOnWall_Product_Status::pick_gallery_image() applies it.
export const GALLERY_NAMED = ['first', 'last', 'aspect']

/** True for a value the server keeps. Anything else it saves as `first`. */
export function isGalleryRule(value: string): boolean {
  return GALLERY_NAMED.includes(value) || /^[1-9]\d{0,2}$/.test(value)
}

/** The label of each named rule, spelled out so the keys can be found. */
export const GALLERY_LABELS: Record<string, string> = {
  first: 'image.galleryFirst',
  last: 'image.galleryLast',
  aspect: 'image.galleryAspect',
}

/** The rule in words, for a summary. */
export function galleryRuleLabel(t: TFunction, value: string): string {
  if (GALLERY_LABELS[value]) return t(GALLERY_LABELS[value])
  return t('image.galleryAtPosition', { position: value })
}
