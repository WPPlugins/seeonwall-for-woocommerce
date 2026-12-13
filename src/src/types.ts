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
  tab?: 'overview' | 'products' | 'button' | 'plan' | 'analytics' | 'settings' | 'setup'
  /** The view inside the tab, such as `rules` on the Products tab, or ''. */
  view?: string
  productsUrl?: string
  /** WooCommerce's store-wide dimension unit, for the Products tab's size column. */
  dimensionUnit?: string
  /** The shop's poster fit, for the Products tab's warnings (ADR 260). */
  posterFit?: PosterFit
  /** The store's button mode. Auto setup can turn on what it approves in opt-in mode. */
  attachmentMode?: AttachmentMode
  /** Added to a product URL for the admin preview of the setup wizard (ADR 320). */
  previewNonce?: string
  overviewUrl?: string
  /** The Products tab, Rules view: "Show the button on" and where the size and image come from. */
  rulesUrl?: string
  buttonUrl?: string
  planUrl?: string
  settingsUrl?: string
  setupUrl?: string
  /** Whether the setup wizard is finished (ADR 320). wp_localize_script sends false as ''. */
  setupDone?: boolean | ''
  /** A block theme places the button with a block (ADR 209). */
  blockTheme?: boolean
  siteEditorUrl?: string
}

// ── Setup wizard (ADR 320) — mirrors SeeOnWall_Setup in class-seeonwall-setup.php ──

/** The button settings that the wizard previews and publishes. */
export type SetupLook = Partial<Pick<ButtonSettings, 'position' | 'buttonStyle' | 'matchColors' | 'buttonVariant' | 'galleryImage' | 'imageSource' | 'autoSetup'>>

export interface SetupState {
  state: '' | 'done'
  step: number
  mode: AttachmentMode
  /** The categories and tags of the `targeted` mode (ADR 361). */
  targetCategories: number[]
  targetTags: number[]
  /** Every ready product. The server expands it when the draft is published. */
  allReady: boolean
  productIds: number[]
  /** Products that are switched on now and that the merchant unticked. */
  untickedIds: number[]
  look: SetupLook
  /** The answer of the Product photos step (ADR 335). Only the wizard reads it. */
  photos?: '' | 'clean' | 'gallery' | 'mockup'
}

export interface SetupProduct {
  id: number
  name: string
  url: string
  editUrl: string
}

export interface SetupReadiness {
  ready: number
  noImage: number
  /** The first five products with no image. */
  noImageProducts: SetupProduct[]
  /** Products whose size only their page can give. */
  pageSized: number
  pages: SetupProduct[]
  /** Products the merchant switched off. */
  excluded: number
  liveNow: number
  sample: (SetupProduct & { sizeKnown: boolean }) | null
}

export interface SetupDryRun {
  liveNow: number
  liveAfter: number
  gain: number
  lose: number
  loseSample: string[]
  /** A published product that shows the button after the publish, or ''. */
  viewUrl: string
}

// ── Products tab (ADR 208) — mirrors SeeOnWall_Products_Api in class-seeonwall-products-api.php ──

/** Mirrors SeeOnWall_Product_Status::REASON_*, in the order the storefront checks them. */
export type ProductBlockReason = 'not_connected' | 'disabled' | 'not_opted_in' | 'not_targeted' | 'no_image'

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
  /** The mat for this size, as typed in the store's unit: a width, or a size (ADR 310). Presets only. */
  mat?: string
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
export type BulkAction = DimensionBulkOperation | 'preview_on' | 'preview_off' | 'preview_follow' | 'prepare' | 'frames' | 'print' | 'read_sizes'

/** The frames that the shopper can pick on one product (ADR 282). '' options follow the shop. */
export interface FrameBulkState {
  options: string
  fit: '' | 'yes'
}

export interface FrameBulkResponse {
  changed: number
  unchanged: number
  skipped: number
  results: { id: number; name: string; current: FrameBulkState; result: FrameBulkState; outcome: 'changed' | 'unchanged' | 'skipped' }[]
}

/** The depth and the sides of the print of one product (ADR 341 section 14). '' is unset. */
export interface PrintBulkState {
  depth: string
  edge: string
}

export interface PrintBulkResponse {
  changed: number
  unchanged: number
  skipped: number
  results: { id: number; name: string; current: PrintBulkState; result: PrintBulkState; outcome: 'changed' | 'unchanged' | 'skipped' }[]
}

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
  /** The mat list of the product before and after (ADR 310). Absent on an older plugin. */
  currentMat?: string
  resultMat?: string
  outcome: 'changed' | 'unchanged' | 'skipped'
  /**
   * Why the mats were not written: `mat_too_long`, the list would be too long to store;
   * `mat_unusable`, the preview does not use the stored list (two widths without a size);
   * `mat_invalid`, the stored list has a character that a mat list cannot have.
   */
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
    source: 'variations' | 'declared' | 'page'
    /** The control the sizes are read from, or '' when the product states its own sizes. */
    sizesFrom: string
    widthCm: number | null
    heightCm: number | null
    sizes: DimensionSize[]
    unit: string
  }
  frame: {
    source: 'fixed' | 'varies' | 'none'
    name: string
    names: string[]
    /** The frames ticked on the SeeOnWall tab, as stored JSON, or ''. Absent on an older plugin. */
    options?: string
  }
  /** The mat list in centimetres, as the storefront button carries it, or ''. Absent on an older plugin. */
  mat?: string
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
  /** The keepMat choice of the latest job of the shop (ADR 309). */
  keepMat: boolean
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
  /** The artwork area includes the passe-partout (ADR 309). */
  keepMat: boolean
}

export interface DimensionPresetsResponse {
  items: DimensionPreset[]
}

export interface WooCommerceSubscriptionResponse {
  tier: string
  status: string
  source: string
  currentPeriodEnd: string | null
  /** The backend decides who can send support requests (plan, first 14 days of the account). */
  supportEligible?: boolean
}

// Mirrors RateLimitsResponse in SubscriptionController.kt. Null limits mean "unlimited".
export interface RateLimitsResponse {
  limits: {
    sessionsPerHour: number
    photosPerHour: number
    /** Calendar-month photo-upload ceiling, tracked alongside photosPerHour (ADR 353). */
    photosPerMonth: number
    viewsPerHour: number | null
    /** Calendar-month poster-view ceiling, tracked alongside viewsPerHour. Null means unlimited (ULTRA tier, ADR 133). */
    viewsPerMonth: number | null
    downloadsPerHour: number | null
  }
  usage: {
    sessionsThisHour: number
    photosThisHour: number
    photosThisMonth: number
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

export type AttachmentMode = 'all_with_dimensions' | 'custom_field' | 'targeted'

/** A product category or tag, for the `targeted` mode (ADR 361). Mirrors SeeOnWall_Button_Settings::handle_terms(). */
export interface ProductTerm {
  id: number
  name: string
  /** The parent category, or 0. Always 0 for a tag. */
  parent: number
  count: number
}

export interface ProductTermsResponse {
  categories: ProductTerm[]
  tags: ProductTerm[]
}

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

/** The width of the button under the default style: of its label, or of its column. */
export type ButtonWidth = 'auto' | 'full'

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
  /** Under `targeted`: category term IDs. A product in one of them or in a subcategory shows the button (ADR 361). */
  targetCategories: number[]
  /** Under `targeted`: tag term IDs. */
  targetTags: number[]
  imageSource: ImageSource
  /** Which product image the preview uses under `first_image` (ADR 335): `first`, `last`, `aspect` or a position. */
  galleryImage: string
  /**
   * CSS selector naming the size control, or '' to search the page for it. Read for
   * every product that states no sizes of its own (ADR 303).
   */
  sizeSelector: string
  /** How the preview fits the image to the size (ADR 260): crop it, or distort it. */
  posterFit: PosterFit
  buttonStyle: ButtonStyle
  buttonVariant: ButtonVariant
  buttonWidth: ButtonWidth
  /**
   * Under 'match', also copy the theme button's colours. Off by default: two
   * identically-coloured buttons side by side leave the shopper unable to tell
   * which one adds to the cart.
   */
  matchColors: boolean
  /** Off: the offers carry no purchase URL, so the preview shows View product (ADR 326). */
  previewCart: boolean
  /** On: a daily Auto setup of new products, applied without review (ADR 352). */
  autoSetup: boolean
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
  textUk: string
  textRu: string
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

/** One product of a size reading (ADR 281). `productRef` is the product id. */
export interface SizeReadingResult {
  productRef: string
  status: 'found' | 'none' | 'failed'
  sizes: Array<{
    optionValue: string | null
    widthCm: number
    heightCm: number
    /** The unit that the text states. Null: read in the store unit, and the merchant must confirm it. */
    unit: 'mm' | 'cm' | 'in' | 'ft' | null
    evidence: string
  }>
  reason: 'no_size_stated' | 'not_a_print' | 'unverified' | null
}
