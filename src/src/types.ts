// Mirrors the DTOs returned by WooCommerceAccountController / WooCommerceConnectController
// in the seeonwall backend (backend/src/main/kotlin/com/seeonwall/controller/).

import type { PosterFit } from './product/shared/insetGeometry'

export interface SeeOnWallSettingsConfig {
  restUrl: string
  nonce: string
  connected: boolean
  needsRebind: boolean
  shopId: string | null
  siteUrl: string
  preferredLanguage: string
  /** Which tab of the page is open (ADR 208). Absent on bundles served by an older plugin. */
  tab?: 'settings' | 'button' | 'products'
  productsUrl?: string
  /** WooCommerce's store-wide dimension unit, for the Products tab's size column. */
  dimensionUnit?: string
  /** The shop's poster fit, for the Products tab's warnings (ADR 260). */
  posterFit?: PosterFit
}

// ── Products tab (ADR 208) — mirrors SeeOnWall_Products_Api in class-seeonwall-products-api.php ──

/** Mirrors SeeOnWall_Product_Status::REASON_*, in the order the storefront checks them. */
export type ProductBlockReason = 'not_connected' | 'disabled' | 'not_opted_in' | 'no_image' | 'no_size'

export type ProductVerdictKey = 'live' | ProductBlockReason

export type ProductPreviewState = '' | 'yes' | 'no'

export interface DimensionSize {
  w: number
  h: number
  /**
   * The entry as the merchant wrote it — `a4`, `12x16in`, `30x40` (ADR 094). Carried so a
   * preset that says A4 applies A4, not the centimetres it works out to. Absent on sizes
   * measured off variations, which nobody typed.
   */
  written?: string
  /** The format name, e.g. `A4`, when the entry named one. */
  label?: string
}

export interface DimensionPreset {
  id: string
  name: string
  sizes: DimensionSize[]
}

export type DimensionFilter = 'all' | 'has' | 'missing'
export type DimensionBulkOperation = 'add' | 'replace' | 'remove'

/**
 * One choice in the bulk Action menu. The three dimension operations, and the three states of
 * the per-product wall-preview switch — distinct ids, because the "follow the store setting"
 * state is the empty string and an option cannot be selected by one.
 */
export type BulkAction = DimensionBulkOperation | 'preview_on' | 'preview_off' | 'preview_follow' | 'prepare'

export type PreviewBulkState = '' | 'yes' | 'no'

export interface PreviewBulkResponse {
  changed: number
  unchanged: number
  skipped: number
  results: { id: number; name: string; current: PreviewBulkState; result: PreviewBulkState; outcome: 'changed' | 'unchanged' | 'skipped' }[]
}

export interface DimensionBulkResult {
  id: number
  name: string
  current: DimensionSize[]
  result: DimensionSize[]
  outcome: 'changed' | 'unchanged' | 'skipped'
  reason: string
}

export interface DimensionBulkResponse {
  changed: number
  unchanged: number
  skipped: number
  results: DimensionBulkResult[]
}

export interface ProductRow {
  id: number
  name: string
  type: string
  postStatus: string
  editUrl: string
  permalink: string
  thumb: string
  verdict: 'live' | 'blocked'
  reason: ProductBlockReason | ''
  label: string
  enabled: ProductPreviewState
  image: 'library' | 'url' | 'gallery' | 'none'
  /** Width / height of the part of the image the preview shows. Null for an image URL. */
  imageAspect: number | null
  /** Whether the sizes come from the variations and one or more of them has no size. */
  missingSizes: boolean
  size: {
    source: 'variations' | 'declared' | 'dimensions' | 'page' | 'none'
    /** The control the sizes are read from, or '' when the setting was never reached. */
    sizesFrom: string
    /** 'dimensions' when the page mode refuses the fallback this product would otherwise have. */
    ignored: string
    widthCm: number | null
    heightCm: number | null
    sizes: DimensionSize[]
    unit: string
  }
  frame: {
    source: 'fixed' | 'varies' | 'none'
    name: string
    names: string[]
  }
  /** Whether a product card opens this one in the fast wall preview (ADR 239). */
  fastPreview: boolean
  /** The saved SeeOnWall list, in the store's dimension unit (`size.sizes` is centimetres). */
  declaredSizes?: DimensionSize[]
  /** Sizes a preset can be seeded from, in the store's unit, or null when there are none. */
  presetCandidate?: { source: string; sizes: DimensionSize[] } | null
  /** The image the preview shows. `inset` is '' when no inset is used for it. */
  poster?: { id: number; scanUrl: string; inset: string }
}

export interface ProductsPageResponse {
  items: ProductRow[]
  total: number
  pages: number
  page: number
  /** Whether the store shows the fast wall preview on any listing at all (ADR 176). */
  fastPreviewOn: boolean
}

export interface ProductsSummaryResponse {
  complete: boolean
  scanned: number
  total: number
  counts: Record<ProductVerdictKey, number>
}

// ── Catalogue preparation (ADR 271) — mirrors SeeOnWall_Catalogue_Prep_Api ──

/**
 * The backend quota, and `unprepared`: products with a featured image, no declared image, no
 * analysed result and the button not turned off on the product.
 */
export interface CataloguePrepQuota {
  limit: number
  used: number
  remaining: number
  trial: boolean
  resetsAt: string
  /** The next 00:00 UTC, when the daily limit of all shops starts again. */
  dailyResetsAt: string
  unprepared: number
}

export interface CataloguePrepJob {
  id: string
  state: 'running' | 'finished' | 'cancelled'
  total: number
  analysed: number
  failed: number
  cancelled: number
  /** Products that no analysis was left for (ADR 272). */
  skipped: number
  pending: number
  insertedAt: string
  /** Set while the daily limit of all shops stops the analyses: the time the job continues. */
  waitsUntil: string | null
}

export type CataloguePrepKind = 'clean' | 'croppable' | 'none' | 'angled'

/** Why a result is `none` or `angled`. */
export type CataloguePrepReason = 'angled_only' | 'details_only' | 'several_artworks' | 'other_product' | 'partly_hidden' | 'rectangle_check' | 'image_host' | 'image_format'

/** `productRef` is the product id and `imageRef` the attachment id, as strings. */
export interface CataloguePrepItem {
  id: string
  jobId: string | null
  productRef: string
  title: string
  status: 'pending' | 'running' | 'analysed' | 'failed' | 'cancelled' | 'skipped'
  kind: CataloguePrepKind | null
  imageRef: string | null
  imageUrl: string | null
  inset: string | null
  reason: CataloguePrepReason | null
  decision: 'approved' | 'rejected' | null
  analysedAt: string | null
  /** The result came from the same mockup as another product of the job, without an analysis (ADR 272). */
  matched: boolean
}

export interface DimensionPresetsResponse {
  items: DimensionPreset[]
}

export interface WooCommerceSubscriptionResponse {
  tier: string
  status: string
  source: string
  currentPeriodEnd: string | null
}

// Mirrors RateLimitsResponse in SubscriptionController.kt. Null limits mean "unlimited".
export interface RateLimitsResponse {
  limits: {
    sessionsPerHour: number
    photosPerHour: number
    viewsPerHour: number | null
    /** Calendar-month poster-view ceiling, tracked alongside viewsPerHour. Null means unlimited (ULTRA tier, ADR 133). */
    viewsPerMonth: number | null
    downloadsPerHour: number | null
  }
  usage: {
    sessionsThisHour: number
    photosThisHour: number
    viewsThisHour: number
    viewsThisMonth: number
    downloadsThisHour: number
  }
}

export interface CheckoutSessionResponse {
  checkoutUrl: string
  checkoutId: string
  clientSecret: string | null
}

export interface AdminSsoResponse {
  ssoUrl: string
}

// Mirrors PortalSessionResponse in SubscriptionController.kt.
export interface PortalSessionResponse {
  portalUrl: string
}

/**
 * Where the storefront button goes on the product page (ADR 199).
 *
 * Each value except 'manual' names a place on the standard WooCommerce
 * product template, and POSITION_HOOKS in class-seeonwall-button-settings.php
 * turns it into an action and a priority.
 *
 * 'manual' adds no button by itself. The merchant writes the
 * `[seeonwall_button]` shortcode where the button must go, which reaches the
 * places a template hook cannot: a page builder, a landing page, or a spot
 * inside the product description.
 */
export type ButtonPosition =
  | 'after_title'
  | 'after_price'
  | 'after_excerpt'
  | 'before_add_to_cart'
  | 'after_add_to_cart'
  | 'after_summary'
  | 'after_meta'
  | 'before_tabs'
  | 'after_tabs'
  | 'manual'

export type AttachmentMode = 'all_with_dimensions' | 'custom_field'

export type ImageSource = 'first_image' | 'custom_field'

/**
 * How the storefront button is styled (ADR 114).
 *
 * 'match' copies the shape and typography of the theme's own Add to cart button
 * at runtime, which spares the merchant looking up a font, a size and a spacing
 * in their theme's CSS. 'brand' is our own look, and the default.
 */
export type ButtonStyle = 'brand' | 'match'

/**
 * Which parts of the storefront button are painted (ADR 184).
 *
 * 'solid' is the filled button, and the only shape any install had before.
 * 'outline' keeps the box without the fill, 'glyph' drops the box, and 'icon'
 * drops the label from the page as well.
 *
 * A separate axis from ButtonStyle: the shape says which parts are painted, the
 * style says what colour they are.
 */
export type ButtonVariant = 'solid' | 'outline' | 'glyph' | 'icon'

/**
 * Where the button gets the physical size of the print (ADR 185), for a product
 * that does not state its own — a product's variation sizes, and the size list
 * on its SeeOnWall tab, are read before this setting is consulted (ADR 231).
 *
 * 'dimensions' reads the product record: the width and the height of the
 * product, or of the variation the shopper selected. It is the only source the
 * plugin had before, and it stays the default.
 *
 * 'page_field' reads the size control on the product page instead — the
 * dropdown or the option group the shopper picks a size from — and keeps those
 * dimensions for when no control answers.
 *
 * 'page_field_only' reads the control and nothing else, for the shop whose
 * dimensions measure what the print is posted in. A product whose control
 * cannot be read shows no button, which is the point: at those dimensions the
 * preview would draw the postal tube at true scale.
 */
export type SizeSource = 'dimensions' | 'page_field' | 'page_field_only'

/**
 * Where the fast wall preview icon goes (ADR 176). Mirrors
 * SeeOnWall_Button_Settings::CATALOGUE_PLACEMENTS.
 *
 * 'recommendations' is the related and upsell rails of a product page,
 * 'archives' the shop page and every product category, tag and attribute
 * archive, 'search' a product search, and 'pages' any other page that lists
 * products — the homepage, a landing page, a post with a products block.
 */
export type CataloguePlacement = 'recommendations' | 'archives' | 'search' | 'pages'

/**
 * Which corner of the product card the icon covers (ADR 186). Mirrors
 * SeeOnWall_Button_Settings::CATALOGUE_ICON_POSITIONS.
 */
export type CatalogueIconPosition =
  | 'top_right'
  | 'top_left'
  | 'bottom_right'
  | 'bottom_left'
  | 'top_center'
  | 'bottom_center'

// Mirrors SeeOnWall_Button_Settings::defaults() in class-seeonwall-button-settings.php.
// Empty string color/text fields mean "use the integration snippet's built-in default".
export interface ButtonSettings {
  position: ButtonPosition
  attachmentMode: AttachmentMode
  imageSource: ImageSource
  sizeSource: SizeSource
  /**
   * CSS selector naming the size control, or '' to search the page for it.
   * Read under either page mode, and ignored under 'dimensions'.
   */
  sizeSelector: string
  /** How the preview fits the image to the size (ADR 260): crop it, or distort it. */
  posterFit: PosterFit
  buttonStyle: ButtonStyle
  buttonVariant: ButtonVariant
  /**
   * Under 'match', also copy the theme button's colours. Off by default: two
   * identically-coloured buttons side by side leave the shopper unable to tell
   * which one adds to the cart.
   */
  matchColors: boolean
  bgColor: string
  textColor: string
  borderColor: string
  borderRadius: string
  textEn: string
  textPl: string
  textDe: string
  textEs: string
  textFr: string
  textIt: string
  textPt: string
  textNl: string
  textSv: string
  textNb: string
  textDa: string
  textFi: string
  textCs: string
  textSk: string
  /**
   * Frame the wall preview opens with, in centimetres (ADR 087). Empty string —
   * the default — previews the bare print, which is what most shops sell.
   */
  frameDefaultCm: string
  /** Colour of that frame. Ignored unless frameDefaultCm is set. */
  frameDefaultColor: string
  /**
   * The listings whose product cards get the fast wall preview icon (ADR 176).
   * Empty — the default — shows the icon nowhere.
   */
  cataloguePlacements: CataloguePlacement[]
  /** The corner of the card the icon covers (ADR 186). */
  catalogueIconPosition: CatalogueIconPosition
}

declare global {
  interface Window {
    seeonwallSettings: SeeOnWallSettingsConfig
  }
}
