import type {
  AdminSsoResponse,
  ButtonSettings,
  CataloguePrepItem,
  CataloguePrepJob,
  CataloguePrepQuota,
  CheckoutSessionResponse,
  DimensionBulkOperation,
  DimensionBulkResponse,
  PreviewBulkResponse,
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
  ProductVerdictKey,
  RateLimitsResponse,
  WooCommerceSubscriptionResponse,
} from './types'
import type { SeeOnWallProductConfig } from './product/types'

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

/**
 * The URL of one route under the plugin's REST namespace, whatever permalink shape the site
 * has. `rest_url()` is `/wp-json/seeonwall/v1/` on pretty permalinks and
 * `/?rest_route=/seeonwall/v1/` on plain ones; appending `products?page=2` to the second
 * form produces two `?`s and a 404. The route goes onto the path or onto `rest_route`,
 * whichever the site uses, and the query goes on the query string in both.
 */
/** The settings page localizes `seeonwallSettings`, the product tab `seeonwallProduct`. */
function restConfig(): { restUrl: string; nonce: string } {
  return window.seeonwallSettings ?? window.seeonwallProduct!
}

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
 * already used, or never started. `approvalUrl` comes back with it so a reloaded settings page can
 * pick a waiting request back up.
 */
export function linkStatus() {
  return wpFetch<{ pending: boolean; approved: boolean; approvalUrl?: string }>('link-status')
}

/** Finishes an approved link. Answers 425 while the approval has not happened yet. */
export function linkComplete() {
  return wpFetch<{ connected: boolean; shopId: string }>('link-complete', { method: 'POST' })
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

export function getRateLimits() {
  return wpFetch<RateLimitsResponse>('account/rate-limits')
}

// button-settings is a plugin-local route (class-seeonwall-button-settings.php) — unlike
// the account/* routes, it never reaches the seeonwall backend.
export function getButtonSettings() {
  return wpFetch<ButtonSettings>('button-settings')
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

/** Switch the per-product wall preview across selected products — SeeOnWall_Products_Api::handle_bulk_preview(). */
export function bulkProductPreview(productIds: number[], state: PreviewBulkState, dryRun = false) {
  return wpFetch<PreviewBulkResponse>('products/preview/bulk', {
    method: 'POST',
    body: JSON.stringify({ productIds, state, dryRun }),
  })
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
/** `advance: false` reads the index without resolving a chunk, so the call starts no scan. */
export function getProductsSummary(advance = true) {
  return wpFetch<ProductsSummaryResponse>('products/summary', advance ? undefined : { params: { advance: '0' } })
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

/** `all` takes the products without a declared image, at most the remaining quota. */
export function createCataloguePrepJob(target: { productIds: number[] } | { all: true }) {
  return wpFetch<{ jobId: string }>('catalogue-prep/jobs', { method: 'POST', body: JSON.stringify(target) })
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

/** One product, analysed at once. */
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
