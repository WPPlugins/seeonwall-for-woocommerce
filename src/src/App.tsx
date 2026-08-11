import { useEffect, useState } from 'react'
import {
  ApiError,
  connect,
  disconnect,
  getAdminDashboardUrl,
  getButtonSettings,
  getRateLimits,
  getSubscription,
  rebind,
  saveButtonSettings,
  startCheckout,
  startPortal,
} from './api'
import type {
  AttachmentMode,
  ButtonPosition,
  ButtonSettings,
  ImageSource,
  RateLimitsResponse,
  WooCommerceSubscriptionResponse,
} from './types'

const POSITION_OPTIONS: { value: ButtonPosition; label: string }[] = [
  { value: 'before_add_to_cart', label: 'Before the Add to cart button' },
  { value: 'after_add_to_cart', label: 'After the Add to cart button' },
  { value: 'after_summary', label: 'After the product summary' },
]

const ATTACHMENT_MODE_OPTIONS: { value: AttachmentMode; label: string }[] = [
  { value: 'all_with_dimensions', label: 'All products with dimensions set' },
  { value: 'custom_field', label: 'Only products with the preview enabled' },
]

const IMAGE_SOURCE_OPTIONS: { value: ImageSource; label: string }[] = [
  { value: 'first_image', label: "Use the product's first image" },
  { value: 'custom_field', label: 'Use image from custom field' },
]

// Representative solid swatches for the integration snippet's actual CSS defaults (a gradient
// for the background, a semi-transparent border) — shown so the picker never opens on black,
// not sent anywhere unless the merchant actually changes them.
const DEFAULT_BG_SWATCH = '#c05a33'
const DEFAULT_TEXT_SWATCH = '#fffaf2'
const DEFAULT_BORDER_SWATCH = '#6c2d14'
const DEFAULT_RADIUS_PLACEHOLDER = '6'
/** Black, the frame colour the visualizer falls back to when none is set. */
const DEFAULT_FRAME_SWATCH = '#000000'
/** Mirrors MAX_FRAME_WIDTH_CM in the visualizer and the plugin's PHP sanitiser. */
const MAX_FRAME_WIDTH_CM = 25

function ButtonCustomizer({
  initial,
  onSaved,
}: {
  initial: ButtonSettings
  onSaved: (settings: ButtonSettings) => void
}) {
  // The server always returns/expects a bare digit string for borderRadius on the wire
  // (it appends "px" only in its own stored representation) — normalize once on load so
  // state never holds the "20px" form, which the number input can't display and which
  // the backend's is_numeric() check rejects on the next save if the field goes untouched.
  const normalize = (s: ButtonSettings): ButtonSettings => ({
    ...s,
    borderRadius: s.borderRadius.replace(/px$/, ''),
  })

  const [settings, setSettings] = useState(() => normalize(initial))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // Re-sync local state when the parent hands us a new `initial` (mount, or after a
  // successful save elsewhere) — adjusted during render per React's guidance, rather than
  // in an effect, to avoid an extra commit/paint on every change.
  const [prevInitial, setPrevInitial] = useState(initial)
  if (initial !== prevInitial) {
    setPrevInitial(initial)
    setSettings(normalize(initial))
  }

  function update<K extends keyof ButtonSettings>(key: K, value: ButtonSettings[K]) {
    setSettings((s) => ({ ...s, [key]: value }))
    setSaved(false)
  }

  async function handleSave() {
    setBusy(true)
    setError(null)
    try {
      const result = await saveButtonSettings(settings)
      setSettings(normalize(result))
      onSaved(result)
      setSaved(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save button settings.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="seeonwall-card">
        <p className="seeonwall-eyebrow">Product visibility</p>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-attachment-mode">Show the button on</label>
          <select
            id="seeonwall-attachment-mode"
            value={settings.attachmentMode}
            onChange={(e) => update('attachmentMode', e.target.value as AttachmentMode)}
          >
            {ATTACHMENT_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {settings.attachmentMode === 'custom_field' ? (
          <p className="seeonwall-field-hint">
            The button only appears on products that have a custom field named{' '}
            <code>seeonwall_preview_enabled</code> set to a truthy value (<code>yes</code>,{' '}
            <code>true</code>, <code>1</code>, or <code>on</code>). Add it per-product under
            Product data → Custom fields in the editor, or set it programmatically with{' '}
            <code>update_post_meta( $product_id, 'seeonwall_preview_enabled', 'yes' )</code>.
            The product still needs a width and height filled in under Product data → Shipping →
            Dimensions — the custom field only decides which products opt in, it doesn't supply
            the poster's physical size for the preview.
          </p>
        ) : (
          <p className="seeonwall-field-hint">
            The button appears automatically on every product that has both a width and a height
            filled in under Product data → Shipping → Dimensions — no per-product setup needed.
            Products missing either dimension never show the button, regardless of this setting.
            Need a different size than the shipping dimensions (e.g. the print size differs from
            the shipping box)?
            Override it per-product with the <code>seeonwall_poster_width_cm</code> /{' '}
            <code>seeonwall_poster_height_cm</code> filters.
          </p>
        )}
      </div>

      <div className="seeonwall-card">
        <p className="seeonwall-eyebrow">Storefront button</p>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-position">Position on the product page</label>
          <select
            id="seeonwall-position"
            value={settings.position}
            onChange={(e) => update('position', e.target.value as ButtonPosition)}
          >
            {POSITION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="seeonwall-field-row">
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-bg-color">Background color</label>
            <div className="seeonwall-color-field">
              <input
                id="seeonwall-bg-color"
                type="color"
                value={settings.bgColor || DEFAULT_BG_SWATCH}
                onChange={(e) => update('bgColor', e.target.value)}
              />
              {settings.bgColor && (
                <button type="button" className="seeonwall-btn-text" onClick={() => update('bgColor', '')}>
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="seeonwall-field">
            <label htmlFor="seeonwall-text-color">Text color</label>
            <div className="seeonwall-color-field">
              <input
                id="seeonwall-text-color"
                type="color"
                value={settings.textColor || DEFAULT_TEXT_SWATCH}
                onChange={(e) => update('textColor', e.target.value)}
              />
              {settings.textColor && (
                <button type="button" className="seeonwall-btn-text" onClick={() => update('textColor', '')}>
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="seeonwall-field">
            <label htmlFor="seeonwall-border-color">Border color</label>
            <div className="seeonwall-color-field">
              <input
                id="seeonwall-border-color"
                type="color"
                value={settings.borderColor || DEFAULT_BORDER_SWATCH}
                onChange={(e) => update('borderColor', e.target.value)}
              />
              {settings.borderColor && (
                <button type="button" className="seeonwall-btn-text" onClick={() => update('borderColor', '')}>
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="seeonwall-field">
            <label htmlFor="seeonwall-border-radius">Corner radius (px)</label>
            <input
              id="seeonwall-border-radius"
              type="number"
              min={0}
              max={50}
              placeholder={DEFAULT_RADIUS_PLACEHOLDER}
              value={settings.borderRadius}
              onChange={(e) => update('borderRadius', e.target.value)}
            />
          </div>
        </div>

        <p className="seeonwall-field-hint">Leave a field blank to keep the default look.</p>

        <h3 className="seeonwall-subheading">Framing</h3>
        <p className="seeonwall-field-hint">
          Previews show the bare print. Set a width only if your price includes a frame —
          shoppers can add or remove one themselves either way.
        </p>

        <div className="seeonwall-field-row">
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-frame-cm">Default frame width (cm)</label>
            <input
              id="seeonwall-frame-cm"
              type="number"
              min={0}
              max={MAX_FRAME_WIDTH_CM}
              step={0.5}
              placeholder="No frame"
              value={settings.frameDefaultCm}
              onChange={(e) => update('frameDefaultCm', e.target.value)}
            />
          </div>

          <div className="seeonwall-field">
            <label htmlFor="seeonwall-frame-color">Default frame color</label>
            <div className="seeonwall-color-field">
              <input
                id="seeonwall-frame-color"
                type="color"
                value={settings.frameDefaultColor || DEFAULT_FRAME_SWATCH}
                onChange={(e) => update('frameDefaultColor', e.target.value)}
                /* Parsed, not truthiness: "0" is a non-empty string but means no frame. */
                disabled={!(parseFloat(settings.frameDefaultCm) > 0)}
              />
              {settings.frameDefaultColor && (
                <button type="button" className="seeonwall-btn-text" onClick={() => update('frameDefaultColor', '')}>
                  Reset
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="seeonwall-field-row">
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-text-en">Button text — English</label>
            <input
              id="seeonwall-text-en"
              type="text"
              placeholder="See on wall"
              value={settings.textEn}
              onChange={(e) => update('textEn', e.target.value)}
            />
          </div>
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-text-pl">Button text — Polski</label>
            <input
              id="seeonwall-text-pl"
              type="text"
              value={settings.textPl}
              onChange={(e) => update('textPl', e.target.value)}
            />
          </div>
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-text-de">Button text — Deutsch</label>
            <input
              id="seeonwall-text-de"
              type="text"
              value={settings.textDe}
              onChange={(e) => update('textDe', e.target.value)}
            />
          </div>
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-text-es">Button text — Español</label>
            <input
              id="seeonwall-text-es"
              type="text"
              value={settings.textEs}
              onChange={(e) => update('textEs', e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="seeonwall-card">
        <p className="seeonwall-eyebrow">Poster image</p>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-image-source">Use for the poster preview</label>
          <select
            id="seeonwall-image-source"
            value={settings.imageSource}
            onChange={(e) => update('imageSource', e.target.value as ImageSource)}
          >
            {IMAGE_SOURCE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {settings.imageSource === 'custom_field' ? (
          <p className="seeonwall-field-hint">
            Only the URL in a custom field named <code>seeonwall_image_url</code> is used for the
            preview — the product's image gallery is ignored entirely. Add it per-product under
            Product data → Custom fields in the editor, or set it programmatically with{' '}
            <code>update_post_meta( $product_id, 'seeonwall_image_url', 'https://...' )</code>. If
            the field is empty or missing, the button doesn't appear on that product.
          </p>
        ) : (
          <p className="seeonwall-field-hint">
            By default, the first image in the product's gallery is used for the wall preview.
            If a custom field named <code>seeonwall_image_url</code> is set on a product, it
            overrides the first image for that product — useful when the gallery's first photo
            isn't a clean flat shot of the poster (e.g. a framed mockup or a room scene).
          </p>
        )}
      </div>

      <div className="seeonwall-save-bar">
        {error && <p className="seeonwall-error">{error}</p>}
        <div className="seeonwall-btn-row">
          <button className="seeonwall-btn seeonwall-btn-primary" disabled={busy} onClick={handleSave}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
          {saved && !busy && <span className="seeonwall-saved-hint">Saved</span>}
        </div>
      </div>
    </>
  )
}

/** The SeeOnWall mark (terracotta on transparent), scaled from frontend-landing/public/logo.svg. */
function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      role="img"
      aria-label="SeeOnWall"
      className="seeonwall-logo"
    >
      <rect x="56" y="56" width="400" height="400" fill="none" stroke="currentColor" strokeWidth="20" />
      <g fill="currentColor">
        <path d="M110 110 h70 v70 h-70 z M122 122 v46 h46 v-46 z M134 134 h22 v22 h-22 z" />
        <path d="M332 110 h70 v70 h-70 z M344 122 v46 h46 v-46 z M356 134 h22 v22 h-22 z" />
        <path d="M110 332 h70 v70 h-70 z M122 344 v46 h46 v-46 z M134 356 h22 v22 h-22 z" />
        <rect x="210" y="110" width="30" height="30" />
        <rect x="270" y="110" width="30" height="30" />
        <rect x="210" y="155" width="85" height="25" />
        <rect x="110" y="210" width="25" height="90" />
        <rect x="155" y="210" width="25" height="25" />
        <rect x="220" y="220" width="70" height="70" opacity="0.8" />
        <rect x="332" y="210" width="70" height="25" />
        <rect x="332" y="255" width="25" height="50" />
        <rect x="377" y="255" width="25" height="25" />
        <rect x="210" y="332" width="90" height="25" />
        <rect x="210" y="377" width="165" height="25" />
      </g>
    </svg>
  )
}

/** Four L-brackets framing the hero — echoes a picture frame and the app's wall-corner calibration. */
function CornerBrackets() {
  return (
    <>
      <span className="seeonwall-corner seeonwall-corner-tl" aria-hidden="true" />
      <span className="seeonwall-corner seeonwall-corner-tr" aria-hidden="true" />
      <span className="seeonwall-corner seeonwall-corner-bl" aria-hidden="true" />
      <span className="seeonwall-corner seeonwall-corner-br" aria-hidden="true" />
    </>
  )
}

function tierLabel(tier: string): string {
  return tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase()
}

function formatRenewDate(iso: string): string | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const unlimited = limit === null
  const pct = unlimited || limit === 0 ? 0 : Math.min(100, Math.round((used / limit) * 100))
  const near = pct >= 80
  return (
    <div className="seeonwall-meter">
      <div className="seeonwall-meter-head">
        <span className="seeonwall-meter-label">{label}</span>
        <span className="seeonwall-meter-value">
          {used} <span className="seeonwall-meter-limit">/ {unlimited ? 'Unlimited' : limit}</span>
        </span>
      </div>
      <div className="seeonwall-meter-track">
        <div
          className={`seeonwall-meter-fill${near ? ' seeonwall-meter-fill-near' : ''}`}
          style={{ width: `${unlimited ? 2 : pct}%` }}
        />
      </div>
    </div>
  )
}

export function App() {
  const config = window.seeonwallSettings
  const [connected, setConnected] = useState(config.connected)
  const [needsRebind, setNeedsRebind] = useState(config.needsRebind)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [subscription, setSubscription] = useState<WooCommerceSubscriptionResponse | null>(null)
  const [rateLimits, setRateLimits] = useState<RateLimitsResponse | null>(null)
  const [buttonSettings, setButtonSettings] = useState<ButtonSettings | null>(null)

  useEffect(() => {
    if (!connected) return
    let cancelled = false
    getButtonSettings().then((s) => !cancelled && setButtonSettings(s)).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connected])

  useEffect(() => {
    if (!connected) return
    let cancelled = false

    getSubscription()
      .then((s) => !cancelled && setSubscription(s))
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Failed to load SeeOnWall account data.')
      })
    // Usage is secondary; a failure just hides that section rather than alarming the merchant.
    getRateLimits().then((r) => !cancelled && setRateLimits(r)).catch(() => {})

    return () => {
      cancelled = true
    }
  }, [connected])

  async function handleConnect() {
    setBusy(true)
    setError(null)
    try {
      await connect()
      setConnected(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not connect to SeeOnWall.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDisconnect() {
    if (!window.confirm('Disconnect this store from SeeOnWall? The storefront button will stop appearing.')) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await disconnect()
      setConnected(false)
      setSubscription(null)
      setRateLimits(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not disconnect.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRebind() {
    setBusy(true)
    setError(null)
    try {
      await rebind()
      setNeedsRebind(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reconnect this domain.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUpgrade() {
    setBusy(true)
    setError(null)
    try {
      const session = await startCheckout(window.location.href, config.siteUrl)
      window.open(session.checkoutUrl, '_blank', 'noopener')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start checkout.')
    } finally {
      setBusy(false)
    }
  }

  async function handleManage() {
    setBusy(true)
    setError(null)
    try {
      const session = await startPortal()
      window.open(session.portalUrl, '_blank', 'noopener')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not open the subscription portal.')
    } finally {
      setBusy(false)
    }
  }

  async function openDashboard(redirect?: string) {
    setBusy(true)
    setError(null)
    try {
      const ssoUrl = await getAdminDashboardUrl(redirect)
      window.open(ssoUrl, '_blank', 'noopener')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not open the dashboard.')
    } finally {
      setBusy(false)
    }
  }

  if (!connected) {
    return (
      <div className="seeonwall-panels">
        <div className="seeonwall-hero">
          <CornerBrackets />
          <div className="seeonwall-hero-brand">
            <LogoMark size={28} />
            <span>SeeOnWall</span>
          </div>
          <h1 className="seeonwall-hero-title">See every poster on the wall — before they buy.</h1>
          <p className="seeonwall-hero-sub">
            Shoppers preview any poster at true-to-scale on their own wall, right on your product
            pages. Less hesitation, fewer returns.
          </p>
          {error && <p className="seeonwall-error">{error}</p>}
          <button className="seeonwall-btn seeonwall-btn-primary" disabled={busy} onClick={handleConnect}>
            {busy ? 'Connecting…' : 'Connect to SeeOnWall'}
          </button>
          <p className="seeonwall-hero-fineprint">Free to start · no signup · no API keys to copy</p>
        </div>

        <ol className="seeonwall-steps">
          <li>
            <span className="seeonwall-step-num">1</span>
            <div>
              <strong>Connect this store</strong>
              <p>One click proves you own the domain and provisions a free account.</p>
            </div>
          </li>
          <li>
            <span className="seeonwall-step-num">2</span>
            <div>
              <strong>The button goes live</strong>
              <p>A “See on your wall” button appears on product pages, sized from each product’s dimensions.</p>
            </div>
          </li>
          <li>
            <span className="seeonwall-step-num">3</span>
            <div>
              <strong>Buyers commit with confidence</strong>
              <p>Seeing the real scale on their wall turns browsers into confident buyers.</p>
            </div>
          </li>
        </ol>

        <p className="seeonwall-privacy">
          On connect, your store URL and the connecting admin’s email are shared to provision the
          account — the email is used only for account notifications and billing, never shown to
          shoppers. Product images and sizes are sent to render previews — never customer data.{' '}
          <a href="https://seeonwall.com/privacy" target="_blank" rel="noopener noreferrer">
            Privacy policy ↗
          </a>
        </p>
      </div>
    )
  }

  const tier = subscription?.tier ?? 'FREE'
  // A free Woo account (source WOOCOMMERCE) upgrades via Polar self-checkout; once paying, the
  // Polar webhook takes ownership and source flips to POLAR, at which point plan changes/cancel
  // happen in the Polar customer portal instead — so the two are mutually exclusive.
  const canUpgrade = subscription?.source === 'WOOCOMMERCE'
  const canManage = subscription?.source === 'POLAR'
  const renewDate = subscription?.currentPeriodEnd ? formatRenewDate(subscription.currentPeriodEnd) : null

  return (
    <div className="seeonwall-panels">
      <div className="seeonwall-topbar">
        <div className="seeonwall-hero-brand">
          <LogoMark size={26} />
          <span>SeeOnWall</span>
        </div>
        <span className="seeonwall-status">
          <span className="seeonwall-status-dot" aria-hidden="true" />
          Connected
        </span>
      </div>

      {needsRebind && (
        <div className="seeonwall-banner seeonwall-banner-warning">
          <div>
            <strong>Reconnect this store</strong>
            <p>
              This site’s URL no longer matches the domain SeeOnWall connected to ({config.siteUrl}).
              Reconnect to keep the preview button working.
            </p>
          </div>
          <button className="seeonwall-btn seeonwall-btn-secondary" disabled={busy} onClick={handleRebind}>
            {busy ? 'Reconnecting…' : 'Reconnect'}
          </button>
        </div>
      )}

      {error && (
        <div className="seeonwall-banner seeonwall-banner-error">
          <p className="seeonwall-error">{error}</p>
        </div>
      )}

      <div className="seeonwall-card">
        <div className="seeonwall-plan">
          <div>
            <p className="seeonwall-eyebrow">Your plan</p>
            <p className="seeonwall-plan-tier">
              {tierLabel(tier)}
              {subscription?.status && subscription.status !== 'ACTIVE' && (
                <span className="seeonwall-plan-status"> · {tierLabel(subscription.status)}</span>
              )}
            </p>
            {renewDate && <p className="seeonwall-plan-renew">Renews {renewDate}</p>}
          </div>
          <div className="seeonwall-btn-row">
            <button className="seeonwall-btn seeonwall-btn-primary" disabled={busy} onClick={() => openDashboard()}>
              {busy ? 'Opening…' : 'Open dashboard ↗'}
            </button>
            {canUpgrade && (
              <button className="seeonwall-btn seeonwall-btn-secondary" disabled={busy} onClick={handleUpgrade}>
                Upgrade plan
              </button>
            )}
            {canManage && (
              <button className="seeonwall-btn seeonwall-btn-secondary" disabled={busy} onClick={handleManage}>
                {busy ? 'Opening…' : 'Manage subscription'}
              </button>
            )}
          </div>
        </div>
      </div>

      {rateLimits && (
        <div className="seeonwall-card">
          <p className="seeonwall-eyebrow">Usage this hour</p>
          <div className="seeonwall-meters">
            <UsageMeter label="Preview sessions" used={rateLimits.usage.sessionsThisHour} limit={rateLimits.limits.sessionsPerHour} />
            <UsageMeter label="Photo uploads" used={rateLimits.usage.photosThisHour} limit={rateLimits.limits.photosPerHour} />
            <UsageMeter label="Poster views" used={rateLimits.usage.viewsThisHour} limit={rateLimits.limits.viewsPerHour} />
            <UsageMeter label="Downloads & shares" used={rateLimits.usage.downloadsThisHour} limit={rateLimits.limits.downloadsPerHour} />
          </div>
          {canUpgrade && (
            <p className="seeonwall-meters-hint">Need higher limits? Upgrade your plan for more headroom.</p>
          )}
        </div>
      )}

      {buttonSettings && <ButtonCustomizer initial={buttonSettings} onSaved={setButtonSettings} />}

      <p className="seeonwall-privacy">
        Product images and sizes are sent to seeonwall.com to render previews — never customer
        data. Your admin email is used only for account notifications and billing.{' '}
        <a href="https://seeonwall.com/privacy" target="_blank" rel="noopener noreferrer">
          Privacy policy ↗
        </a>
      </p>

      <div className="seeonwall-footer">
        <button className="seeonwall-btn-text" disabled={busy} onClick={handleDisconnect}>
          Disconnect this store
        </button>
      </div>
    </div>
  )
}
