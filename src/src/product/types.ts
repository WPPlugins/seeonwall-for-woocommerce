// Mirrors SeeOnWall_Product_Panel::script_data() in
// woocommerce-plugin/seeonwall-for-woocommerce/includes/class-seeonwall-product-panel.php,
// which is what `window.seeonwallProduct` is localized from (ADR 208).

import type { PosterFit } from './shared/insetGeometry'

/** '' follows the store setting; 'yes' and 'no' override it either way. */
export type PreviewState = '' | 'yes' | 'no'

/** Mirrors SeeOnWall_Product_Status::REASON_* — in the order the storefront checks them. */
export type BlockReason = 'not_connected' | 'disabled' | 'not_opted_in' | 'no_image' | 'no_size'

export interface ProductSize {
  w: number
  h: number
  /**
   * The entry as the merchant wrote it — `a4`, `12x16in`, `30x40` (ADR 094). Present on the
   * declared list, absent on sizes measured off variations, which nobody typed.
   */
  written?: string
  /** The format name, e.g. `A4`, when the entry named one. */
  label?: string
}

export interface ServerStatus {
  verdict: 'live' | 'blocked'
  reason: BlockReason | ''
  connected: boolean
  enabled: PreviewState
  attachmentMode: 'all_with_dimensions' | 'custom_field'
  imageSource: 'first_image' | 'custom_field'
  image: {
    source: 'library' | 'url' | 'gallery' | 'none'
    url: string
    id: number
    declared: boolean
  }
  size: {
    source: 'variations' | 'declared' | 'dimensions' | 'page' | 'none'
    widthCm: number | null
    heightCm: number | null
    /** The sizes in force — the variations' or the declared list — in cm. */
    sizes: ProductSize[]
    sizesFrom: string
    /** 'dimensions' when the page mode refuses the fallback this product would otherwise have. */
    ignored: string
    unit: string
    /** The product's own Shipping → Dimensions, in cm, whichever source wins. */
    dimensions: { widthCm: number; heightCm: number } | null
    /** The declared list, in cm, whichever source wins. */
    declared: ProductSize[]
  }
  frame: {
    source: 'fixed' | 'varies' | 'none'
    name: string
    names: string[]
    catalogue: string[]
  }
  inset: string
  insetApplies: boolean
}

export interface AttachmentSummary {
  id: number
  url: string
  thumb: string
  width: number
  height: number
  title: string
}

/** Why one product or variation is, or is not, in the offer list (ADR 235). */
export type OfferVerdict =
  | 'offer' | 'unavailable' | 'no_size' | 'page_sized' | 'unknown_frame' | 'custom_frame'
  | 'any_attribute' | 'ambiguous' | 'too_many'

/** What the store sells of this poster, as the mount will carry it, and the verdict behind each row. */
export interface ServerOffers {
  offers: { key: string; width: string; height: string; framePreset: string | null; productUrl: string; purchaseUrl: string }[]
  verdicts: { id: number; label: string; verdict: OfferVerdict }[]
  /** Set when the product as a whole produces nothing, and names why. */
  reason: 'page_sized' | 'too_many' | ''
}

export interface SeeOnWallProductConfig {
  productId: number
  productType: string
  status: ServerStatus
  /** The offers of the finished preview's "Add to cart" (ADR 235). */
  offers: ServerOffers
  meta: {
    enabled: PreviewState
    imageId: number
    /** An attachment ID is stored but the attachment is gone. */
    imageMissing: boolean
    imageUrl: string
    inset: string
    /** The declared sizes, in the store's dimension unit, as saved. */
    sizes: ProductSize[]
    /** The mat list as the merchant typed it, in the store's unit, and its colour (ADR 250). */
    mat: string
    matColor: string
  }
  /** The picked media-library image, when there is one. */
  library: AttachmentSummary | null
  /** The product's own featured image, when there is one. */
  gallery: AttachmentSummary | null
  store: {
    attachmentMode: 'all_with_dimensions' | 'custom_field'
    imageSource: 'first_image' | 'custom_field'
    sizeSource: 'dimensions' | 'page_field' | 'page_field_only'
    posterFit: PosterFit
    dimensionUnit: string
  }
  fields: {
    present: string
    enabled: string
    imageId: string
    imageUrl: string
    inset: string
    sizes: string
    mat: string
    matColor: string
  }
  testMountId: string
  /** The plugin's REST base and nonce, for the calls the tab makes itself. */
  restUrl: string
  nonce: string
  settingsUrl: string
  preferredLanguage: string
}

/** The poster image the merchant has chosen for this product, as the tab edits it. */
export type DraftImage =
  | { kind: 'library'; id: number; url: string; thumb: string; width: number; height: number; title: string }
  | { kind: 'url'; url: string }

/**
 * One row of the sizes editor, as typed (ADR 094).
 *
 * A whole entry rather than a width and a height, because a size may name itself: `a4` is one
 * token and cannot be split across two boxes. A bare `30x40` is read in the store's unit; an
 * entry that states its own — `12x16in`, `430x510mm` — means that, wherever the store is set.
 */
export interface DraftSize {
  entry: string
  /** The mat of this size as typed, when the product is sold with a mat (ADR 250). */
  mat?: string
}

export interface Draft {
  enabled: PreviewState
  image: DraftImage | null
  inset: string
  sizes: DraftSize[]
  /** The mat list and its colour, as typed. '' for no mat (ADR 250). */
  mat: string
  matColor: string
}

declare global {
  interface Window {
    seeonwallProduct?: SeeOnWallProductConfig
    /** wp-admin's jQuery, as far as main.tsx uses it: one WooCommerce event on the body. */
    jQuery?: (target: Element) => { one(event: string, handler: () => void): void }
    /** wp.media, loaded by wp_enqueue_media(). Typed to the sliver the picker uses. */
    wp?: {
      media?: WpMediaFactory
    }
  }
}

export interface WpMediaAttachment {
  id: number
  url: string
  width?: number
  height?: number
  title?: string
  sizes?: Record<string, { url: string; width: number; height: number }>
}

export interface WpMediaFrame {
  on: (event: 'select' | 'close', handler: () => void) => void
  open: () => void
  state: () => {
    get: (key: 'selection') => {
      first: () => { toJSON: () => WpMediaAttachment }
    }
  }
}

export type WpMediaFactory = (options: {
  title: string
  button: { text: string }
  library: { type: string }
  multiple: boolean
}) => WpMediaFrame
