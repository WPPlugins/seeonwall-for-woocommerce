import { BUTTON_TEXT_FIELDS, MAX_BUTTON_TEXT_LENGTH, MAX_FRAME_WIDTH_CM, MAX_TARGET_TERMS } from './buttonOptions'
import { isGalleryRule } from './galleryRule'
import type { ButtonSettings } from './types'

/** The catalogue key of the message, and of the field it names where it names one. */
export interface ValidationError {
  key: string
  fieldKey?: string
}

/** Client-side guardrails; the API remains the final authority. */
export function validateButtonSettings(settings: ButtonSettings): ValidationError | null {
  const radius = Number(settings.borderRadius)
  if (settings.borderRadius !== '' && (!Number.isFinite(radius) || radius < 0)) {
    return { key: 'errors.invalidRadius' }
  }

  const frame = Number(settings.frameDefaultCm)
  if (settings.frameDefaultCm !== '' && (!Number.isFinite(frame) || frame < 0 || frame > MAX_FRAME_WIDTH_CM)) {
    return { key: 'errors.invalidFrameWidth' }
  }

  // Hidden, and not read, when the preview uses only the image chosen per product.
  if (settings.imageSource !== 'custom_field' && !isGalleryRule(settings.galleryImage)) {
    return { key: 'errors.invalidGalleryPosition' }
  }

  const tooLong = BUTTON_TEXT_FIELDS.find(({ key }) => settings[key].length > MAX_BUTTON_TEXT_LENGTH)
  return tooLong ? { key: 'errors.invalidButtonText', fieldKey: tooLong.labelKey } : null
}

/**
 * The catalogue key of what is wrong with the categories and tags of the `targeted` mode, or
 * null. With none, the button shows on no product (ADR 361).
 */
export function validateTargets(categories: number[], tags: number[]): string | null {
  if (categories.length === 0 && tags.length === 0) return 'targeting.required'
  if (categories.length > MAX_TARGET_TERMS || tags.length > MAX_TARGET_TERMS) return 'targeting.tooMany'
  return null
}
