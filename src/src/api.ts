import type {
  AdminSsoResponse,
  ButtonSettings,
  CataloguePrepItem,
  CataloguePrepJob,
  CataloguePrepQuota,
  CheckoutSessionResponse,
  DimensionBulkOperation,
  DimensionBulkResponse,
  FrameBulkResponse,
  PreviewBulkResponse,
  PrintBulkResponse,
  PreviewBulkState,
  DimensionFilter,
  DimensionPreset,
  DimensionPresetsResponse,
  DimensionSize,
  PortalSessionResponse,
  ProductPreviewState,
  ProductRow,
  ProductsPageResponse,
  ProductsSummaryResponse,
  ProductTermsResponse,
  ProductVerdictKey,
  RateLimitsResponse,
  SetupDryRun,
  SetupReadiness,
  SetupState,
  SizeReadingResult,
  WooCommerceSubscriptionResponse,
} from './types'
import type { FramePreset, SeeOnWallProductConfig } from './product/types'

// Every call here is same-origin (wp-admin -> this site's own /wp-json/seeonwall/v1/**).
// The real seeonwall.com backend is only ever called server-side by the PHP plugin
// (class-seeonwall-api.php) — the store token never reaches this bundle.
// See woocommerce-plugin/seeonwall-for-woocommerce/includes/class-seeonwall-account-api.php for
// the named backend routes.

class ApiError extends Error {
  /** `code` is the ADR 197 error code of the backend, or ''. */
  constructor(public status: number, message: string, public code = '') {
    super(message)
  }
}

/** The settings page localizes `seeonwallSettings`, the product tab `seeonwallProduct`. */
function restConfig(): { restUrl: string; nonce: string } {
  return window.seeonwallSettings ?? window.seeonwallProduct!
}

/**
 * The URL of one route under the plugin's REST namespace, whatever permalink shape the site
 * has. `rest_url()` is `/wp-json/seeonwall/v1/` on pretty permalinks and
 * `/?rest_route=/seeonwall/v1/` on plain ones; appending `products?page=2` to the second
 * form produces two `?`s and a 404. The route goes onto the path or onto `rest_route`,
 * whichever the site uses, and the query goes on the query string in both.
 */
export function restRouteUrl(path: string, params?: Record<string, string>): string {
  const url = new URL(restConfig().restUrl, window.location.href)
  const [route, inlineQuery] = path.split('?')
  const restRoute = url.searchParams.get('rest_route')
  if (restRoute !== null) {
    url.searchParams.set('rest_route', restRoute + route)
  } else {
    url.pathname = url.pathname.replace(/\/?$/, '/') + route
  }
  const extra = new URLSearchParams(inlineQuery ?? '')
  for (const [key, value] of Object.entries(params ?? {})) extra.set(key, value)
  extra.forEach((value, key) => url.searchParams.set(key, value))
  return url.toString()
}

async function wpFetch<T>(path: string, init?: RequestInit & { params?: Record<string, string> }): Promise<T> {
  const { nonce } = restConfig()
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-WP-Nonce': nonce,
  })
  new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
  const { params, ...request } = init ?? {}
  const response = await fetch(restRouteUrl(path, params), {
    ...request,
    headers,
  })

  const body = await response.json().catch(() => null)
  if (!response.ok) {
    // No invented message. The plugin's REST routes carry one only where the cause is something
    // the merchant can act on; everything else — a 500, a transport failure — answers with an
    // empty body, and a fabricated `Request to … failed (500)` would be shown to them verbatim,
    // in English, in place of the translated wording each caller already has. An empty message
    // is how a caller tells the two apart.
    throw new ApiError(response.status, typeof body?.message === 'string' ? body.message : '', typeof body?.code === 'string' ? body.code : '')
  }
  return body as T
}

export { ApiError }

/**
 * What to show a merchant when a request fails: the plugin's own message where there is one,
 * and our translated wording where there is not. `ApiError.message` is empty unless the REST
 * route said something.
 */
export function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.message ? err.message : fallback
}

export function connect() {
  return wpFetch<{ connected: boolean; shopId: string }>('connect', { method: 'POST' })
}

export function disconnect() {
  return wpFetch<{ connected: boolean }>('disconnect', { method: 'POST' })
}

/**
 * Starts "I already have a SeeOnWall account" (ADR 183). The link code stays server-side in the
 * plugin; the browser only ever receives the URL the merchant approves at.
 */
export function linkStart() {
  return wpFetch<{ approvalUrl: string; storeUrl: string }>('link-start', { method: 'POST' })
}

/**
 * Whether the merchant has approved yet. `pending: false` means the request is gone — expired,
 * already used, or never started — and `connected` says whether the store is connected then.
 * `approvalUrl` comes back with a pending request so a reloaded settings page can pick it back up.
 */
export function linkStatus(signal?: AbortSignal) {
  return wpFetch<{ pending: boolean; approved: boolean; approvalUrl?: string; connected?: boolean }>('link-status', { signal })
}

/** Finishes an approved link. Answers 425 while the approval has not happened yet. */
export function linkComplete(signal?: AbortSignal) {
  return wpFetch<{ connected: boolean; shopId: string }>('link-complete', { method: 'POST', signal })
}

export function linkCancel() {
  return wpFetch<{ pending: boolean }>('link-cancel', { method: 'POST' })
}

export function rebind() {
  return wpFetch<{ connected: boolean }>('rebind', { method: 'POST' })
}

export function getSubscription() {
  return wpFetch<WooCommerceSubscriptionResponse>('account/subscription')
}

/** Whether the Overview tab asks for a review, and the count it names (ADR 325). */
export function getReviewPrompt() {
  return wpFetch<{ dismissed: boolean; posterViews: number }>('account/review-prompt')
}

export function dismissReviewPrompt() {
  return wpFetch<{ dismissed: boolean }>('account/review-prompt/dismiss', { method: 'POST' })
}

export function getRateLimits() {
  return wpFetch<RateLimitsResponse>('account/rate-limits')
}

// Order analytics (ADR 274). The plugin forwards to the backend and keeps a copy of the answer.
export function getOrderAnalytics() {
  return wpFetch<{ enabled: boolean }>('order-analytics')
}

export function saveOrderAnalytics(enabled: boolean) {
  return wpFetch<{ enabled: boolean }>('order-analytics', {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })
}

// Gallery walls (ADR 294) and the More artworks tab (ADR 360). The backend enforces them, so the plugin keeps no copy.
export interface GalleryWallsState {
  enabled: boolean
  maxPostersPerWall: number
  /** Absent from a backend older than ADR 360. */
  catalogue?: boolean
}

/** A field that is not given keeps its setting. */
export interface GalleryWallsChange {
  enabled?: boolean
  catalogue?: boolean
}

/**
 * A backend older than ADR 360 sends no `catalogue`: the rail then follows gallery walls, and the
 * backend cannot take a change of it. The More artworks switch and the question do not show.
 */
export function catalogueKnown(value: GalleryWallsState): value is GalleryWallsState & { catalogue: boolean } {
  return value.catalogue !== undefined
}

export function getGalleryWalls() {
  return wpFetch<GalleryWallsState>('gallery-walls')
}

export function saveGalleryWalls(change: GalleryWallsChange) {
  return wpFetch<GalleryWallsState>('gallery-walls', {
    method: 'POST',
    body: JSON.stringify(change),
  })
}

// The fields that the More artworks search reads besides the title. The plugin searches, so the plugin keeps them.
export type CatalogueSearchField = 'categories' | 'tags' | 'attributes'

export function getCatalogueSearch() {
  return wpFetch<{ fields: CatalogueSearchField[] }>('catalogue-search')
}

export function saveCatalogueSearch(fields: CatalogueSearchField[]) {
  return wpFetch<{ fields: CatalogueSearchField[] }>('catalogue-search', {
    method: 'POST',
    body: JSON.stringify({ fields }),
  })
}

// 3D and AR (ADR 341 section 4). The backend enforces the mode and the plan, so the plugin keeps no copy.
/** `chosen`: `auto` on the products that have AR on (ADR 341 section 15). */
export type ArMode = '2d' | 'auto' | 'ar' | 'chosen'

export interface ArModeState {
  mode: ArMode
  /** Null when the shop never turned AR on (ADR 341 section 3). */
  trialEndsAt: string | null
  /** PREMIUM or ULTRA, paid: no trial text. */
  includedInPlan: boolean
}

export function getArMode() {
  return wpFetch<ArModeState>('ar-mode')
}

export function saveArMode(mode: ArMode) {
  return wpFetch<ArModeState>('ar-mode', {
    method: 'POST',
    body: JSON.stringify({ mode }),
  })
}

// 3D rooms (ADR 344 section 4). The backend enforces the setting and the plan, so the plugin keeps no copy.
export interface Rooms3dState {
  enabled: boolean
  /** Null when the shop never turned 3D rooms on (ADR 344 section 3). */
  trialEndsAt: string | null
  /** ULTRA, paid: no trial text. */
  includedInPlan: boolean
}

export function getRooms3d() {
  return wpFetch<Rooms3dState>('rooms-3d')
}

export function saveRooms3d(enabled: boolean) {
  return wpFetch<Rooms3dState>('rooms-3d', {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })
}

// The first screen of the preview (ADR 397). An option of the plugin: the storefront writes it
// on the button as `data-start="room"`. The backend does not keep it.
export interface StartInRoomState {
  /** False: the shopper chooses a wall first. True: the preview opens in a sample room. */
  enabled: boolean
  /** The room that the merchant chose (ADR 422). Null: the best room for each artwork. */
  roomId: string | null
}

export function getStartInRoom() {
  return wpFetch<StartInRoomState>('start-in-room')
}

export function setStartInRoom(value: StartInRoomState) {
  return wpFetch<StartInRoomState>('start-in-room', {
    method: 'POST',
    body: JSON.stringify(value),
  })
}

/** A photo room that the merchant can choose for the first screen (ADR 422). */
export interface StartRoom {
  id: string
  /** The name of a room of the shop. Null for a shared room. */
  name: string | null
  type: string
  thumbnailUrl: string
  /** The shopper can change the colour of the wall (ADR 413). */
  wallColour: boolean
}

export function getStartRooms() {
  return wpFetch<{ rooms: StartRoom[] }>('start-rooms').then(({ rooms }) => rooms)
}

// The message before Add to cart (ADR 417). The backend keeps it, so the plugin keeps no copy.
export interface CartNoteState {
  note: string | null
}

export function getCartNote() {
  return wpFetch<CartNoteState>('cart-note')
}

/** Null or blank removes the message. */
export function saveCartNote(note: string | null) {
  return wpFetch<CartNoteState>('cart-note', {
    method: 'POST',
    body: JSON.stringify({ note }),
  })
}

// The default sides of a canvas (ADR 341 section 14). The backend keeps it, so the plugin keeps no copy.
export interface PrintEdgeState {
  /** `wrap`, `mirror` or a colour `#rrggbb`. Null is white. */
  edge: string | null
}

export function getPrintEdge() {
  return wpFetch<PrintEdgeState>('print-edge')
}

export function savePrintEdge(edge: string | null) {
  return wpFetch<PrintEdgeState>('print-edge', {
    method: 'POST',
    body: JSON.stringify({ edge }),
  })
}

// Test of the Shop rail (ADR 321 section 7): the backend reads the catalogue route of this store
// as the rail reads it. The answer is the answer of the dashboard's Test endpoint.
export interface CatalogueTestResult {
  durationMs: number | null
  failure: string | null
  httpStatus: number | null
  itemCount: number
  usableCount: number
  dropped: { position: number; productPageUrl: string | null; cause: string }[]
  hasNextPage: boolean
}

export function testCatalogue() {
  return wpFetch<CatalogueTestResult>('catalogue-test', { method: 'POST' })
}

// Test of the offers of one product (ADR 322 section 6): the backend reads the offers route of
// this store as it reads it for an artwork from More artworks.
export interface OffersTestResult {
  durationMs: number | null
  failure: string | null
  httpStatus: number | null
  offerCount: number
  usableCount: number
  /** `position` is null for a cause that drops the whole list. */
  dropped: { position: number | null; cause: string }[]
}

export function testOffers(productId: string) {
  return wpFetch<OffersTestResult>('offers-test', { method: 'POST', body: JSON.stringify({ productId }) })
}

// button-settings is a plugin-local route (class-seeonwall-button-settings.php) — unlike
// the account/* routes, it never reaches the seeonwall backend.
export function getButtonSettings() {
  return wpFetch<ButtonSettings>('button-settings')
}

/** The product categories and tags, for the `targeted` mode (ADR 361). */
export function getProductTerms() {
  return wpFetch<ProductTermsResponse>('product-terms')
}

export function saveButtonSettings(settings: ButtonSettings) {
  return wpFetch<ButtonSettings>('button-settings', {
    method: 'POST',
    body: JSON.stringify(settings),
  })
}

// No embedOrigin is sent: the returned URL is opened in a new tab, never iframed. Polar
// allowlists embed origins per organization, and a merchant's own store domain could never
// be on that list — naming one here would risk the checkout being refused.
export function startCheckout(successUrl: string) {
  return wpFetch<CheckoutSessionResponse>('account/checkout', { params: { successUrl } })
}

// Opens the Polar customer portal for a paying merchant to manage an existing subscription
// (change plan, update card, cancel). Only valid once the subscription source is POLAR.
export function startPortal() {
  return wpFetch<PortalSessionResponse>('account/portal', { method: 'POST' })
}

/**
 * Mints a one-time link into the full seeonwall admin dashboard (analytics, support requests,
 * shop/domain settings) — see docs/adr/070-woocommerce-admin-sso-bridge.md. Keeps this plugin's
 * own settings page minimal instead of duplicating that UI.
 */
export async function getAdminDashboardUrl(redirect?: string) {
  const { ssoUrl } = await wpFetch<AdminSsoResponse>('account/admin-sso')
  // Deep-link the merchant to a specific dashboard section after the single-use token is
  // exchanged. The redirect target is validated as a same-app relative path in SsoLoginPage.
  if (redirect) {
    const separator = ssoUrl.includes('?') ? '&' : '?'
    return `${ssoUrl}${separator}redirect=${encodeURIComponent(redirect)}`
  }
  return ssoUrl
}

// ── Products tab (ADR 208) ──

export function getProducts(params: { page: number; perPage: number; search: string; status: ProductVerdictKey | ''; dimensionFilter?: DimensionFilter; dimension?: string }) {
  return wpFetch<ProductsPageResponse>('products', {
    params: {
      page: String(params.page),
      per_page: String(params.perPage),
      search: params.search,
      status: params.status,
      dimension_filter: params.dimensionFilter ?? 'all',
      dimension: params.dimension ?? '',
    },
  })
}

export function getDimensionPresets() {
  return wpFetch<DimensionPresetsResponse>('products/dimension-presets')
}

export function saveDimensionPresets(presets: DimensionPreset[]) {
  return wpFetch<DimensionPresetsResponse>('products/dimension-presets', {
    method: 'PUT',
    body: JSON.stringify({ presets }),
  })
}

/** `dryRun` returns the same per-product outcomes and writes nothing — the review preview. */
export function bulkProductDimensions(productIds: number[], operation: DimensionBulkOperation, sizes: DimensionSize[] = [], dryRun = false) {
  return wpFetch<DimensionBulkResponse>('products/dimensions/bulk', {
    method: 'POST',
    body: JSON.stringify({ productIds, operation, sizes, dryRun }),
  })
}

/**
 * Switch the per-product wall preview across selected products — SeeOnWall_Products_Api::handle_bulk_preview().
 * `dryRun` writes nothing. `onlyUnset` skips the products that have a decision of their own
 * (ADR 311).
 */
export function bulkProductPreview(productIds: number[], state: PreviewBulkState, { dryRun = false, onlyUnset = false } = {}) {
  return wpFetch<PreviewBulkResponse>('products/preview/bulk', {
    method: 'POST',
    body: JSON.stringify({ productIds, state, dryRun, onlyUnset }),
  })
}

/** Set the frames that the shopper can pick on many products — SeeOnWall_Products_Api::handle_bulk_frames(). */
export function bulkProductFrames(productIds: number[], frameOptions: string, sizeIncluded: '' | 'yes', dryRun = false) {
  return wpFetch<FrameBulkResponse>('products/frames/bulk', {
    method: 'POST',
    body: JSON.stringify({ productIds, frameOptions, sizeIncluded, dryRun }),
  })
}

/** Set the depth and the sides of the print on many products — SeeOnWall_Products_Api::handle_bulk_print(). */
export function bulkProductPrint(productIds: number[], depth: string, edge: string, dryRun = false) {
  return wpFetch<PrintBulkResponse>('products/print/bulk', {
    method: 'POST',
    body: JSON.stringify({ productIds, depth, edge, dryRun }),
  })
}

/** The published frames, from the plugin cache. `known` is false before the first read. */
export function getFrameNames() {
  return wpFetch<{ presets: FramePreset[]; known: boolean }>('frame-presets/names')
}

/** Set one artwork inset on many products. A product whose image is not `imageId` and `scanUrl` any more is skipped. */
export function bulkProductInset(items: { id: number; imageId: number; scanUrl: string }[], inset: string) {
  return wpFetch<{ changed: number; skipped: number }>('products/inset/bulk', {
    method: 'POST',
    body: JSON.stringify({ items, inset }),
  })
}

/**
 * The counts per verdict. Each call resolves one more chunk of the catalogue server-side, so a
 * caller keeps calling until `complete` — see SeeOnWall_Products_Api::handle_summary().
 */
export function getProductsSummary() {
  return wpFetch<ProductsSummaryResponse>('products/summary')
}

export function setProductPreview(id: number, enabled: ProductPreviewState) {
  return wpFetch<ProductRow>(`products/${id}/preview`, {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })
}

/** The visualizer URL parameters of one product — SeeOnWall_Products_Api::handle_try_it(). */
export function getProductTryIt(id: number) {
  return wpFetch<{ embedUrl: string; query: Record<string, string> }>(`products/${id}/try-it`)
}

/** A preview session the merchant owns — SeeOnWall_Products_Api::handle_try_it_session(). */
export function createTryItSession(posterWidthCm: number, posterHeightCm: number) {
  return wpFetch<{ sessionId: string; expiresAt: string; capability?: string }>('try-it/session', {
    method: 'POST',
    body: JSON.stringify({ posterWidthCm, posterHeightCm }),
  })
}

/** What the product tab is drawn from — SeeOnWall_Products_Api::handle_panel(). */
export function getProductPanel(id: number) {
  return wpFetch<SeeOnWallProductConfig>(`products/${id}/panel`)
}

/** Saves the given fields only — SeeOnWall_Product_Panel::apply(). */
export function saveProductPanel(id: number, fields: Partial<Record<keyof SeeOnWallProductConfig['fields'], string>>) {
  return wpFetch<ProductRow>(`products/${id}/panel`, {
    method: 'POST',
    body: JSON.stringify(fields),
  })
}

// ── Catalogue preparation (ADR 271) — SeeOnWall_Catalogue_Prep_Api ──

export function getCataloguePrepQuota() {
  return wpFetch<CataloguePrepQuota>('catalogue-prep/quota')
}

/**
 * `all` takes the products without a declared image, at most the remaining quota. `keepMat`
 * keeps the passe-partout in the artwork area (ADR 309).
 */
export function createCataloguePrepJob(target: { productIds: number[] } | { all: true }, keepMat = false) {
  return wpFetch<{ jobId: string }>('catalogue-prep/jobs', { method: 'POST', body: JSON.stringify({ ...target, keepMat }) })
}

/** Null when the shop has no job (204). */
export function getLatestCataloguePrepJob() {
  return wpFetch<CataloguePrepJob | null>('catalogue-prep/jobs/latest')
}

export function getCataloguePrepJob(id: string) {
  return wpFetch<CataloguePrepJob>(`catalogue-prep/jobs/${id}`)
}

/** One page of items, from 0, 200 per page. */
export function getCataloguePrepItems(id: string, page: number) {
  return wpFetch<{ items: CataloguePrepItem[]; page: number; pages: number }>(`catalogue-prep/jobs/${id}/items`, { params: { page: String(page) } })
}

export function cancelCataloguePrepJob(id: string) {
  return wpFetch<null>(`catalogue-prep/jobs/${id}/cancel`, { method: 'POST' })
}

/** The last result of each product, at most 100 products. */
export function getCataloguePrepResults(productIds: number[]) {
  return wpFetch<{ items: CataloguePrepItem[] }>('catalogue-prep/results', { method: 'POST', body: JSON.stringify({ productIds }) })
}

/** Per product, the last result without a decision, newest first. 200 per page, from 0. */
export function getOpenCataloguePrepResults(page: number) {
  return wpFetch<{ items: CataloguePrepItem[]; page: number; pages: number }>('catalogue-prep/results/open', { params: { page: String(page) } })
}

/** One product, analysed at once, with the keepMat choice of the latest job of the shop (ADR 309). */
export function analyseProduct(productId: number) {
  return wpFetch<CataloguePrepItem>('catalogue-prep/analyse', { method: 'POST', body: JSON.stringify({ productId }) })
}

export function decideCataloguePrepItems(itemIds: string[], decision: 'approved' | 'rejected') {
  return wpFetch<null>('catalogue-prep/items/decision', { method: 'POST', body: JSON.stringify({ itemIds, decision }) })
}

/** Declare the image and the inset. `inset` '' removes the inset. A product whose gallery no longer has `imageId` is skipped. */
export function applyPreparedProducts(items: { id: number; imageId: number; inset: string }[]) {
  return wpFetch<{ changed: number; skipped: number; skippedIds: number[] }>('products/prepare/apply', { method: 'POST', body: JSON.stringify({ items }) })
}

// ---- Preview fixes (ADR 333) ----

/** A product that the previews show wrongly. `apply` says whether Apply can write the suggested area. */
export interface InsetCheck {
  id: string
  posterUrl: string
  posterTitle: string | null
  productPageUrl: string | null
  result: 'needs_inset' | 'not_artwork'
  suggestedInset: string | null
  reason: string | null
  productId: number
  editUrl: string
  apply: 'ok' | 'not_found' | 'image_changed'
}

export function listInsetChecks() {
  return wpFetch<{ items: InsetCheck[] }>('inset-checks')
}

/** Writes the suggested area to the product. A 409 has the code `not_found` or `image_changed`. */
export function applyInsetCheck(id: string) {
  return wpFetch<{ productId: number }>(`inset-checks/${id}/apply`, { method: 'POST' })
}

/** A 404 means the flag is closed already, so the product is off the list: that counts as done. */
export async function ignoreInsetCheck(id: string): Promise<void> {
  try {
    await wpFetch<null>(`inset-checks/${id}/ignore`, { method: 'POST' })
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err
  }
}

// ---- Size reading (ADR 281) ----

/**
 * Reads the sizes of 1 to 8 products from their text. A product that has a size is in `skippedIds`,
 * except, with `includeVariations`, a product sized by the Dimensions of its variations.
 */
export function readProductSizes(productIds: number[], includeVariations = false) {
  return wpFetch<{ items: SizeReadingResult[]; skippedIds: number[]; unit: 'cm' | 'in' }>('products/sizes/read', {
    method: 'POST',
    body: JSON.stringify({ productIds, includeVariations }),
  })
}

/** Adds the sizes to the sizes list of each product, at most 100 products. Each entry states its unit. */
export function applyProductSizes(items: { id: number; sizes: string[] }[]) {
  return wpFetch<{ changed: number; skipped: number; skippedIds: number[] }>('products/sizes/apply', {
    method: 'POST',
    body: JSON.stringify({ items }),
  })
}

// ── Setup wizard (ADR 320) ──

export function getSetup(signal?: AbortSignal) {
  return wpFetch<SetupState>('setup', { signal })
}

export function saveSetup(state: Omit<SetupState, 'state'>) {
  return wpFetch<SetupState>('setup', { method: 'POST', body: JSON.stringify(state) })
}

/** While the product index is built, the answer is `indexing` with the progress. Call again. */
type Indexing = { code: 'indexing'; scanned: number; total: number }

export function getSetupReadiness() {
  return wpFetch<SetupReadiness | Indexing>('setup/readiness')
}

/** The dry run can answer `indexing` as the readiness does. The apply answers `done: false` until the last product is saved. */
export function finishSetup(dryRun: true): Promise<SetupDryRun | Indexing>
export function finishSetup(dryRun: false): Promise<{ done: boolean; left: number } | Indexing>
export function finishSetup(dryRun: boolean) {
  return wpFetch<SetupDryRun | Indexing | { done: boolean; left: number }>('setup/finish', { method: 'POST', body: JSON.stringify({ dryRun }) })
}
