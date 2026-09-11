import { describe, expect, it } from 'vitest'
import { declaredSizeCm, deriveStatus, draftSizeCm, effectiveSize, initialDraft, isDirty, isValidDraftSize, serializeDraftSizes } from './status'
import type { SeeOnWallProductConfig, ServerStatus } from './types'

/**
 * The client-side port of SeeOnWall_Product_Status::resolve() (ADR 208). The PHP is the
 * truth; these pin the two things the port adds on top of it — re-deriving the verdict for
 * an unsaved draft, and reading a print size out of several variation sizes.
 */

const status: ServerStatus = {
  verdict: 'live',
  reason: '',
  connected: true,
  enabled: '',
  attachmentMode: 'all_with_dimensions',
  imageSource: 'first_image',
  image: { source: 'gallery', url: 'https://store.test/a.jpg', id: 1, declared: false },
  size: { source: 'dimensions', widthCm: 30, heightCm: 40, sizes: [], sizesFrom: '', ignored: '', unit: 'cm', dimensions: { widthCm: 30, heightCm: 40 }, declared: [] },
  frame: { source: 'none', name: '', names: [], catalogue: [] },
  inset: '',
  insetApplies: false,
}

const config: SeeOnWallProductConfig = {
  productId: 1,
  productType: 'simple',
  status,
  offers: { offers: [], verdicts: [], reason: '' },
  meta: { enabled: '', imageId: 0, imageMissing: false, imageUrl: '', inset: '', sizes: [] },
  library: null,
  gallery: { id: 1, url: 'https://store.test/a.jpg', thumb: 'https://store.test/a-300.jpg', width: 900, height: 1200, title: 'A' },
  store: { attachmentMode: 'all_with_dimensions', imageSource: 'first_image', sizeSource: 'dimensions', dimensionUnit: 'cm' },
  fields: { present: 'p', enabled: 'e', imageId: 'i', imageUrl: 'u', inset: 'n', sizes: 's' },
  testMountId: 't',
  settingsUrl: '#',
  preferredLanguage: 'en',
}

describe('deriveStatus', () => {
  it('reports the first failing check, in the storefront’s order', () => {
    const disconnected = { ...config, status: { ...status, connected: false } }
    expect(deriveStatus(disconnected, { enabled: 'no', image: null, inset: '', sizes: [] }).reason).toBe('not_connected')
    expect(deriveStatus(config, { enabled: 'no', image: null, inset: '', sizes: [] }).reason).toBe('disabled')

    const optIn = { ...config, store: { ...config.store, attachmentMode: 'custom_field' as const } }
    expect(deriveStatus(optIn, { enabled: '', image: null, inset: '', sizes: [] }).reason).toBe('not_opted_in')
    expect(deriveStatus(optIn, { enabled: 'yes', image: null, inset: '', sizes: [] }).verdict).toBe('live')
  })

  it('previews only a chosen image when the store says so', () => {
    const chosenOnly = { ...config, store: { ...config.store, imageSource: 'custom_field' as const } }
    expect(deriveStatus(chosenOnly, initialDraft(chosenOnly)).reason).toBe('no_image')
    expect(deriveStatus(chosenOnly, { enabled: '', image: { kind: 'url', url: 'https://x/y.png' }, inset: '', sizes: [] }).verdict).toBe('live')
  })
})

describe('effectiveSize', () => {
  it('falls back to the page whenever the store reads sizes from it, not only when the saved size did', () => {
    // A declared list was saved; the merchant clears it in the tab. The PHP would re-ask
    // sizes_from() and land on the page, so the mirror must too — not on "no size".
    const pageStore = {
      ...config,
      store: { ...config.store, sizeSource: 'page_field' as const },
      status: { ...status, size: { ...status.size, source: 'declared' as const, widthCm: null, heightCm: null, sizes: [{ w: 30, h: 40 }], dimensions: null, declared: [{ w: 30, h: 40 }] } },
    }
    expect(effectiveSize(pageStore, [{ entry: '30x40' }]).source).toBe('declared')
    expect(effectiveSize(pageStore, []).source).toBe('page')
    expect(deriveStatus(pageStore, { enabled: '', image: null, inset: '', sizes: [] }).verdict).toBe('live')

    const dimensionStore = { ...pageStore, store: { ...config.store, sizeSource: 'dimensions' as const } }
    expect(effectiveSize(dimensionStore, []).source).toBe('none')
    expect(deriveStatus(dimensionStore, { enabled: '', image: null, inset: '', sizes: [] }).reason).toBe('no_size')
  })

  it('lets the product answer for itself before either page mode', () => {
    // What the product states — its variations, or the list on the tab — is set per product and
    // by hand, so it answers whatever the store is configured to read (ADR 231). The strict mode
    // is the exception for the variations, and the PHP settles that before the status is built:
    // it reports 'page' there, never 'variations' (ADR 239).
    const withVariations = { ...status, size: { ...status.size, source: 'variations' as const, widthCm: null, heightCm: null, sizes: [{ w: 30, h: 40 }, { w: 50, h: 70 }], dimensions: null } }
    const fallbackStore = { ...config.store, sizeSource: 'page_field' as const }
    expect(effectiveSize({ ...config, store: fallbackStore, status: withVariations }, []).source).toBe('variations')

    // The list on the tab answers under either mode, because the merchant wrote it here.
    for (const sizeSource of ['page_field', 'page_field_only'] as const) {
      const store = { ...config.store, sizeSource }
      expect(effectiveSize({ ...config, store }, [{ entry: '21x29.7' }]).source).toBe('declared')
    }

    // And clearing it under the strict mode leaves the control, not the variations behind it.
    const strict = { ...config, store: { ...config.store, sizeSource: 'page_field_only' as const }, status: { ...status, size: { ...status.size, source: 'page' as const, widthCm: null, heightCm: null, sizes: [], sizesFrom: 'auto', dimensions: null } } }
    expect(effectiveSize(strict, []).source).toBe('page')
  })

  it('keeps the Dimensions behind the control in one page mode and not the other', () => {
    // The difference between the two page modes, and the whole reason there are two: a shop
    // whose Dimensions measure the postal tube cannot be allowed to fall back to them.
    const fallback = { ...config, store: { ...config.store, sizeSource: 'page_field' as const } }
    expect(effectiveSize(fallback, []).source).toBe('dimensions')

    const only = { ...config, store: { ...config.store, sizeSource: 'page_field_only' as const } }
    expect(effectiveSize(only, []).source).toBe('page')

    // With nothing to fall back to, the two modes agree.
    const noDimensions = { ...status, size: { ...status.size, source: 'none' as const, widthCm: null, heightCm: null, dimensions: null } }
    expect(effectiveSize({ ...fallback, status: noDimensions }, []).source).toBe('page')
  })
})

describe('isDirty', () => {
  it('is false for the draft the tab opens with, and true once anything moves', () => {
    expect(isDirty(config, initialDraft(config))).toBe(false)
    expect(isDirty(config, { ...initialDraft(config), enabled: 'yes' })).toBe(true)
    expect(isDirty(config, { ...initialDraft(config), inset: '0,0,50,50' })).toBe(true)
    expect(isDirty(config, { ...initialDraft(config), image: { kind: 'url', url: 'https://x/y.png' } })).toBe(true)
  })
})

describe('declaredSizeCm', () => {
  it('takes one size outright', () => {
    expect(declaredSizeCm(status)).toEqual({ widthCm: 30, heightCm: 40 })
  })

  it('takes the shape of several sizes when they agree, and nothing when they do not', () => {
    const agree = { ...status, size: { ...status.size, widthCm: null, heightCm: null, sizes: [{ w: 30, h: 40 }, { w: 60, h: 80 }] } }
    expect(declaredSizeCm(agree)).toEqual({ widthCm: 30, heightCm: 40 })

    const disagree = { ...status, size: { ...status.size, widthCm: null, heightCm: null, sizes: [{ w: 30, h: 40 }, { w: 50, h: 50 }] } }
    expect(declaredSizeCm(disagree)).toBeNull()
  })
})

/**
 * A decimal comma is how six of the plugin's seven merchant languages write 29.7, and the
 * parser reads `29,7x42` as a valid size. The stored list is comma-joined, so letting one
 * through made the PHP sanitiser refuse the *whole* list and delete every size on the product.
 */
describe('a row that would break the list it is stored in', () => {
  it('refuses an entry containing a comma, and keeps it out of the submitted field', () => {
    expect(isValidDraftSize({ entry: '29,7x42' })).toBe(false)
    expect(draftSizeCm({ entry: '29,7x42' }, 'cm')).toBeNull()
    expect(serializeDraftSizes([{ entry: '29,7x42' }, { entry: '50x70' }])).toBe('50x70')
  })

  it('still takes the same size written with a period', () => {
    expect(isValidDraftSize({ entry: '29.7x42' })).toBe(true)
    expect(serializeDraftSizes([{ entry: '29.7x42' }])).toBe('29.7x42')
  })
})
