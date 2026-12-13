// Mirrors SeeOnWall_Product_Panel::script_data() in
// woocommerce-plugin/seeonwall-for-woocommerce/includes/class-seeonwall-product-panel.php,
// which is what `window.seeonwallProduct` is localized from (ADR 208).

import type { AttachmentMode } from '../types'
import type { PosterFit } from './shared/insetGeometry'

/** '' follows the store setting; 'yes' and 'no' override it either way. */
export type PreviewState = '' | 'yes' | 'no'

/** Mirrors SeeOnWall_Product_Status::REASON_* — in the order the storefront checks them. */
export type BlockReason = 'not_connected' | 'disabled' | 'not_opted_in' | 'not_targeted' | 'no_image'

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
  attachmentMode: AttachmentMode
  /** Whether the saved product is in a chosen category or has a chosen tag of the `targeted` mode (ADR 361). */
  targeted: boolean
  imageSource: 'first_image' | 'custom_field'
  image: {
    source: 'library' | 'url' | 'gallery' | 'none'
    url: string
    id: number
    declared: boolean
  }
  size: {
    source: 'variations' | 'declared' | 'page'
    widthCm: number | null
    heightCm: number | null
    /** The sizes in force — the variations' or the declared list — in cm. */
    sizes: ProductSize[]
    sizesFrom: string
    unit: string
    /** The declared list, in cm, whichever source wins. */
    declared: ProductSize[]
    /** The sizes the variations name, in cm, whichever source wins. */
    variations: ProductSize[]
  }
  frame: {
    source: 'fixed' | 'varies' | 'none'
    name: string
    names: string[]
    /** The frames of the shop. Store `key`, show `name`. */
    catalogue: FramePreset[]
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
    /** The frames that the shopper can pick, as JSON text, or '' (ADR 282). */
    frameOptions: string
    /** 'yes' when the size includes the frame (ADR 282). */
    frameFit: '' | 'yes'
    /** 'off' when the product always hangs alone on a wall (ADR 294). */
    galleryWall: '' | 'off'
    /** 'off': no 3D and no AR. 'on': AR on, for a shop in `chosen` (ADR 341 sections 7 and 15). */
    ar: '' | 'on' | 'off'
    /** The depth of the print in the store's unit, or '' for a paper print (ADR 341 section 14). */
    printDepth: string
    /** The sides of the print: `wrap`, `mirror`, `#rrggbb`, or '' for the default of the shop. */
    printEdge: string
  }
  /** The picked media-library image, when there is one. */
  library: AttachmentSummary | null
  /** The product's own featured image, when there is one. */
  gallery: AttachmentSummary | null
  store: {
    attachmentMode: AttachmentMode
    imageSource: 'first_image' | 'custom_field'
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
    frameOptions: string
    frameFit: string
    galleryWall: string
    ar: string
    printDepth: string
    printEdge: string
  }
  testMountId: string
  /** The plugin's REST base and nonce, for the calls the tab makes itself. */
  restUrl: string
  nonce: string
  settingsUrl: string
  /** The Products tab, Rules view, where "Show the button on" is. Absent from an older plugin. */
  rulesUrl?: string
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
  /** The frames that the shopper can pick, as JSON text. '' for no limit (ADR 282). */
  frameOptions: string
  /** 'yes' when the size includes the frame. Kept only with a list that names a frame. */
  frameFit: '' | 'yes'
  galleryWall: '' | 'off'
  ar: '' | 'on' | 'off'
  /** The depth of the print as typed, in the store's unit (ADR 341 section 14). */
  printDepth: string
  printEdge: string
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

/** A frame of the catalogue: `key` is the reference to store, `name` the text to show. */
export interface FramePreset {
  key: string
  name: string
}
