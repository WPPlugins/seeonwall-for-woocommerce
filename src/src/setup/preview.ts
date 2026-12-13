import { fullWidth } from '../buttonOptions'
import type { SetupLook } from '../types'

/**
 * What the snippet decided on a product page in admin preview mode (ADR 320).
 *
 * `absent` is a page with no mount: the theme does not print the hook of the position.
 * `timeout` and `failed` say nothing about the product, so the wizard never reads them as a
 * missing size.
 */
export type PreviewResult =
  | { kind: 'resolved' }
  | { kind: 'missing'; reason: 'size' | 'image' }
  | { kind: 'refused' }
  | { kind: 'absent' }
  | { kind: 'timeout' }
  | { kind: 'failed' }

export function previewUrl(productUrl: string, nonce: string, look?: SetupLook): string {
  const url = new URL(productUrl, window.location.href)
  url.searchParams.set('seeonwall_preview', nonce)
  if (look && Object.keys(look).length > 0) url.searchParams.set('seeonwall_look', JSON.stringify(look))
  return url.toString()
}

/** The wizard can read only a frame of its own origin. Another origin needs a new tab. */
export function readableHere(productUrl: string): boolean {
  try {
    return new URL(productUrl, window.location.href).origin === window.location.origin
  } catch {
    return false
  }
}

/** A URL without its query and fragment, and without a trailing slash, to compare two links to one page. */
function pagePath(url: string): string {
  try {
    const u = new URL(url, window.location.href)
    // A plain permalink names the product in the query, so that part is kept.
    const keep = ['p', 'product', 'post_type'].map((k) => `${k}=${u.searchParams.get(k) ?? ''}`).join('&')
    return `${u.origin}${u.pathname.replace(/\/$/, '')}?${keep}`
  } catch {
    return url
  }
}

/**
 * The result in a frame document, or null while the snippet has not decided.
 *
 * Only the mount of the product the frame shows counts. A product page can carry mounts of other
 * products (a shortcode with an id, a product collection), and their result says nothing about
 * this product. A mount names its product page in `data-product-page-url`.
 */
export function readFrame(doc: Document, productUrl?: string): PreviewResult | null {
  if (!doc.documentElement.hasAttribute('data-seeonwall-ready')) return null
  const mounts = ownMounts(doc, productUrl)
  if (mounts.length === 0) return { kind: 'absent' }
  const states = mounts.map((m) => m.getAttribute('data-seeonwall-state'))
  if (states.some((s) => s === null || s === 'pending')) return null
  if (states.includes('resolved')) return { kind: 'resolved' }
  const missing = mounts.find((m) => m.getAttribute('data-seeonwall-state') === 'missing')
  if (missing) return { kind: 'missing', reason: missing.getAttribute('data-poster-url') ? 'size' : 'image' }
  return { kind: 'refused' }
}

function ownMounts(doc: Document, productUrl?: string): HTMLElement[] {
  const all = Array.from(doc.querySelectorAll<HTMLElement>('.seeonwall-button'))
  const own = productUrl ? all.filter((m) => pagePath(m.getAttribute('data-product-page-url') ?? '') === pagePath(productUrl)) : all
  return own.length > 0 ? own : all.filter((m) => !m.hasAttribute('data-product-page-url'))
}

/**
 * The result read the old way, from the button itself, for a snippet that reports no state.
 *
 * The plugin loads the snippet from seeonwall.com, so a store can run a snippet older than the
 * state protocol. Read only after the snippet's wait for a size control is over: then a mount
 * with no button has no button for a reason, and the reason is read from the mount.
 */
export function readFrameWithoutState(doc: Document, productUrl?: string): PreviewResult {
  const mounts = ownMounts(doc, productUrl)
  if (mounts.length === 0) return { kind: 'absent' }
  if (mounts.some((m) => m.querySelector('.seeonwall-btn'))) return { kind: 'resolved' }
  return { kind: 'missing', reason: mounts[0].getAttribute('data-poster-url') ? 'size' : 'image' }
}

/** The settings that decide how the button looks on the mount. */
export interface MountLook {
  buttonStyle: 'brand' | 'match'
  matchColors: boolean
  buttonVariant: 'solid' | 'outline' | 'glyph' | 'icon'
  buttonWidth: 'auto' | 'full'
  bgColor: string
  textColor: string
  borderColor: string
  borderRadius: string
  /** The button text per language code, from the Button tab. Empty uses the snippet's own text. */
  texts?: Record<string, string>
}

/**
 * Write the look onto a mount, as SeeOnWall_Storefront::button_html() writes it, so the preview
 * changes without a new page. Keep the two in step. Returns whether an attribute changed.
 */
export function applyLook(mount: HTMLElement, look: MountLook): boolean {
  const fill = look.buttonVariant === 'solid'
  const box = look.buttonVariant !== 'glyph'
  const match = look.buttonStyle === 'match'
  const wanted: Record<string, string> = {
    'data-bg-color': fill ? look.bgColor : '',
    'data-text-color': look.textColor,
    'data-border-color': box ? look.borderColor : '',
    // The form keeps bare digits; the page gets "17px", as the server stores it.
    'data-border-radius': box ? radiusPx(look.borderRadius) : '',
    'data-match-button': match ? 'auto' : '',
    'data-match-colors': match && look.matchColors ? 'true' : '',
    'data-button-variant': look.buttonVariant !== 'solid' ? look.buttonVariant : '',
    'data-button-width': fullWidth(look) ? 'full' : '',
  }
  for (const [lang, text] of Object.entries(look.texts ?? {})) wanted[`data-button-text-${lang}`] = text
  let changed = false
  for (const [name, value] of Object.entries(wanted)) {
    if ((mount.getAttribute(name) ?? '') === value) continue
    changed = true
    if (value) mount.setAttribute(name, value)
    else mount.removeAttribute(name)
  }
  return changed
}

/** A radius as SeeOnWall_Button_Settings::sanitize_radius() stores it: "{n}px", or empty for 0. */
function radiusPx(value: string): string {
  const n = Number.parseInt(value, 10)
  return n > 0 ? `${n}px` : ''
}

/** Whether the snippet has drawn the button of the product the frame shows. */
export function frameDrawn(doc: Document, productUrl?: string): boolean {
  return ownMounts(doc, productUrl).some((m) => m.querySelector('.seeonwall-btn') !== null)
}
