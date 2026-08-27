import type {
  AdminSsoResponse,
  ButtonSettings,
  CheckoutSessionResponse,
  PortalSessionResponse,
  RateLimitsResponse,
  WooCommerceSubscriptionResponse,
} from './types'

// Every call here is same-origin (wp-admin -> this site's own /wp-json/seeonwall/v1/**).
// The real seeonwall.com backend is only ever called server-side by the PHP plugin
// (class-seeonwall-api.php) — the store token never reaches this bundle.
// See woocommerce-plugin/seeonwall/includes/class-seeonwall-settings.php for the proxy route.

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function wpFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const { restUrl, nonce } = window.seeonwallSettings
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-WP-Nonce': nonce,
  })
  new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
  const response = await fetch(`${restUrl}${path}`, {
    ...init,
    headers,
  })

  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(response.status, body?.message ?? `Request to ${path} failed (${response.status})`)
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

export function rebind() {
  return wpFetch<{ connected: boolean }>('rebind', { method: 'POST' })
}

export function getSubscription() {
  return wpFetch<WooCommerceSubscriptionResponse>('proxy/subscription')
}

export function getRateLimits() {
  return wpFetch<RateLimitsResponse>('proxy/rate-limits')
}

// button-settings is a plugin-local route (class-seeonwall-button-settings.php) — unlike
// the proxy/** routes above, it never reaches the seeonwall backend.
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
  const query = new URLSearchParams({ successUrl }).toString()
  return wpFetch<CheckoutSessionResponse>(`proxy/checkout?${query}`)
}

// Opens the Polar customer portal for a paying merchant to manage an existing subscription
// (change plan, update card, cancel). Only valid once the subscription source is POLAR.
export function startPortal() {
  return wpFetch<PortalSessionResponse>('proxy/portal', { method: 'POST' })
}

/**
 * Mints a one-time link into the full seeonwall admin dashboard (analytics, support requests,
 * shop/domain settings) — see docs/adr/070-woocommerce-admin-sso-bridge.md. Keeps this plugin's
 * own settings page minimal instead of duplicating that UI.
 */
export async function getAdminDashboardUrl(redirect?: string) {
  const { ssoUrl } = await wpFetch<AdminSsoResponse>('proxy/admin-sso')
  // Deep-link the merchant to a specific dashboard section after the single-use token is
  // exchanged. The redirect target is validated as a same-app relative path in SsoLoginPage.
  if (redirect) {
    const separator = ssoUrl.includes('?') ? '&' : '?'
    return `${ssoUrl}${separator}redirect=${encodeURIComponent(redirect)}`
  }
  return ssoUrl
}
