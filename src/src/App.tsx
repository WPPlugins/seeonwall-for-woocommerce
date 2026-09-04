import { useEffect, useId, useState } from 'react'
import type React from 'react'
import { Trans, useTranslation } from 'react-i18next'
import {
  ApiError,
  connect,
  disconnect,
  linkCancel,
  linkComplete,
  linkStart,
  linkStatus,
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
  ButtonStyle,
  ButtonVariant,
  ImageSource,
  RateLimitsResponse,
  SizeSource,
  WooCommerceSubscriptionResponse,
} from './types'
import { navigatePopup, openExternalPopup } from './navigation.mjs'
import { validateButtonSettings } from './validation.mjs'

/**
 * Where the button goes on the product page (ADR 199). Listed in the order the places
 * appear down the page, so the list reads as one route through the template rather than
 * nine unrelated names. 'manual' is last because it leaves the page and hands the choice
 * to the shortcode.
 */
const POSITION_OPTIONS: { value: ButtonPosition; labelKey: string }[] = [
  { value: 'after_title', labelKey: 'button.optionAfterTitle' },
  { value: 'after_price', labelKey: 'button.optionAfterPrice' },
  { value: 'after_excerpt', labelKey: 'button.optionAfterExcerpt' },
  { value: 'before_add_to_cart', labelKey: 'button.optionBeforeAddToCart' },
  { value: 'after_add_to_cart', labelKey: 'button.optionAfterAddToCart' },
  { value: 'after_summary', labelKey: 'button.optionAfterSummary' },
  { value: 'after_meta', labelKey: 'button.optionAfterMeta' },
  { value: 'before_tabs', labelKey: 'button.optionBeforeTabs' },
  { value: 'after_tabs', labelKey: 'button.optionAfterTabs' },
  { value: 'manual', labelKey: 'button.optionManual' },
]

const ATTACHMENT_MODE_OPTIONS: { value: AttachmentMode; labelKey: string }[] = [
  { value: 'all_with_dimensions', labelKey: 'visibility.optionAllWithDimensions' },
  { value: 'custom_field', labelKey: 'visibility.optionCustomField' },
]

/**
 * The shapes the storefront button can take (ADR 184). Ordered from the most painted
 * to the least, so the list reads as one scale rather than four unrelated choices.
 */
const BUTTON_VARIANT_OPTIONS: { value: ButtonVariant; labelKey: string }[] = [
  { value: 'solid', labelKey: 'button.shapeSolid' },
  { value: 'outline', labelKey: 'button.shapeOutline' },
  { value: 'glyph', labelKey: 'button.shapeGlyph' },
  { value: 'icon', labelKey: 'button.shapeIcon' },
]

/**
 * Which of the colour settings each shape can actually use (ADR 184).
 *
 * A shape says which parts of the button are painted, so it also decides which colours have
 * somewhere to land. The three chrome-free shapes paint no fill, so the background colour
 * reaches nothing in any of them; `glyph` draws no box at all, so its border and its corners
 * are not there to be coloured or rounded either.
 *
 * Stated once and read four times below, so the fields on screen cannot drift apart from each
 * other. A picker a merchant can move while nothing on the button changes is worse than a
 * picker they cannot find. The plugin's PHP drops the same attributes, and the admin portal's
 * markup builder emits from the same table.
 *
 * The text colour is in every row. It is the one that always has work to do — it paints the
 * label, the mark, and (where no border colour is set) the outline's border via currentColor.
 */
const COLOR_REACH: Record<ButtonVariant, { background: boolean; text: boolean; border: boolean; radius: boolean }> = {
  solid: { background: true, text: true, border: true, radius: true },
  outline: { background: false, text: true, border: true, radius: true },
  glyph: { background: false, text: true, border: false, radius: false },
  icon: { background: false, text: true, border: true, radius: true },
}

const SIZE_SOURCE_OPTIONS: { value: SizeSource; labelKey: string }[] = [
  { value: 'dimensions', labelKey: 'size.optionDimensions' },
  { value: 'page_field', labelKey: 'size.optionPageField' },
]

const IMAGE_SOURCE_OPTIONS: { value: ImageSource; labelKey: string }[] = [
  { value: 'first_image', labelKey: 'image.optionFirstImage' },
  { value: 'custom_field', labelKey: 'image.optionCustomField' },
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
const MAX_FRAME_WIDTH_CM = 10

/**
 * The per-language button labels are the storefront button's own text, so each field is
 * labelled in the language it holds rather than in the admin's language — a Polish-speaking
 * merchant still needs to know which box is the German one.
 */
const BUTTON_TEXT_FIELDS = [
  { key: 'textEn', labelKey: 'button.textEn' },
  { key: 'textPl', labelKey: 'button.textPl' },
  { key: 'textDe', labelKey: 'button.textDe' },
  { key: 'textEs', labelKey: 'button.textEs' },
  { key: 'textFr', labelKey: 'button.textFr' },
  { key: 'textIt', labelKey: 'button.textIt' },
  { key: 'textPt', labelKey: 'button.textPt' },
  { key: 'textNl', labelKey: 'button.textNl' },
  { key: 'textSv', labelKey: 'button.textSv' },
] as const

function ButtonCustomizer({
  initial,
  onSaved,
  onManageFrames,
}: {
  initial: ButtonSettings
  onSaved: (settings: ButtonSettings) => void
  /** Opens the frame catalogue in the admin portal through the single sign-on bridge. */
  onManageFrames: () => void
}) {
  const { t } = useTranslation()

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

  // Which colour fields the chosen shape can use. Falls back to the filled shape, which is
  // what the snippet reads an unknown value as, so a settings row written by an older plugin
  // shows the pickers rather than crashing the screen.
  const reach = COLOR_REACH[settings.buttonVariant] ?? COLOR_REACH.solid

  function update<K extends keyof ButtonSettings>(key: K, value: ButtonSettings[K]) {
    setSettings((s) => ({ ...s, [key]: value }))
    setSaved(false)
  }

  /**
   * Turning colour matching on clears the three colour fields.
   *
   * An explicit colour beats a matched one — the snippet writes the matched values first and
   * the merchant's on top — so a leftover colour would make the checkbox look broken: ticked,
   * and the button keeps the old paint. Clearing states the intent once, and the fields stay
   * on screen so a merchant who wants the theme's colours *except* one can type it back.
   *
   * Only on the way on. Unticking restores nothing, because there is nothing to restore that
   * the merchant did not already see us clear.
   */
  function updateMatchColors(enabled: boolean) {
    setSettings((s) => ({
      ...s,
      matchColors: enabled,
      ...(enabled ? { bgColor: '', textColor: '', borderColor: '' } : {}),
    }))
    setSaved(false)
  }

  async function handleSave() {
    const validationError = validateButtonSettings(settings)
    if (validationError) {
      const invalidLabel = BUTTON_TEXT_FIELDS.find(({ key }) => settings[key].length > 120)
      setError(t(validationError, invalidLabel ? { field: t(invalidLabel.labelKey) } : undefined))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await saveButtonSettings(settings)
      setSettings(normalize(result))
      onSaved(result)
      setSaved(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('errors.saveButtonSettings'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="seeonwall-card">
        <p className="seeonwall-eyebrow">{t('visibility.eyebrow')}</p>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-attachment-mode">{t('visibility.label')}</label>
          <select
            id="seeonwall-attachment-mode"
            value={settings.attachmentMode}
            onChange={(e) => update('attachmentMode', e.target.value as AttachmentMode)}
          >
            {ATTACHMENT_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
        </div>

        <p className="seeonwall-field-hint">
          <Trans
            i18nKey={
              settings.attachmentMode === 'custom_field'
                ? 'visibility.customFieldHint'
                : 'visibility.allWithDimensionsHint'
            }
            components={{ code: <code /> }}
          />
        </p>
      </div>

      <div className="seeonwall-card">
        <p className="seeonwall-eyebrow">{t('size.eyebrow')}</p>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-size-source">{t('size.label')}</label>
          <select
            id="seeonwall-size-source"
            value={settings.sizeSource}
            onChange={(e) => update('sizeSource', e.target.value as SizeSource)}
          >
            {SIZE_SOURCE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
        </div>

        <p className="seeonwall-field-hint">
          <Trans
            i18nKey={
              settings.sizeSource === 'page_field' ? 'size.pageFieldHint' : 'size.dimensionsHint'
            }
            components={{ code: <code /> }}
          />
        </p>

        {settings.sizeSource === 'page_field' && (
          <>
            <div className="seeonwall-field">
              <label htmlFor="seeonwall-size-selector">{t('size.selectorLabel')}</label>
              <input
                id="seeonwall-size-selector"
                type="text"
                maxLength={200}
                placeholder={t('size.selectorPlaceholder')}
                value={settings.sizeSelector}
                onChange={(e) => update('sizeSelector', e.target.value)}
              />
            </div>

            <p className="seeonwall-field-hint">
              <Trans i18nKey="size.selectorHint" components={{ code: <code /> }} />
            </p>
          </>
        )}
      </div>

      <div className="seeonwall-card">
        <p className="seeonwall-eyebrow">{t('button.eyebrow')}</p>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-position">{t('button.position')}</label>
          <select
            id="seeonwall-position"
            value={settings.position}
            onChange={(e) => update('position', e.target.value as ButtonPosition)}
          >
            {POSITION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
          <p className="seeonwall-field-hint">
            <Trans
              i18nKey={
                settings.position === 'manual' ? 'button.positionManualHint' : 'button.positionHint'
              }
              components={{ code: <code /> }}
            />
          </p>
        </div>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-style">{t('button.style')}</label>
          <select
            id="seeonwall-style"
            value={settings.buttonStyle}
            onChange={(e) => update('buttonStyle', e.target.value as ButtonStyle)}
          >
            <option value="brand">{t('button.styleBrand')}</option>
            <option value="match">{t('button.styleMatch')}</option>
          </select>
          <p className="seeonwall-field-hint">{t('button.styleHint')}</p>
        </div>

        {/* Only meaningful under 'match', and shown only there — a colour checkbox
            that silently does nothing is worse than one that isn't offered. */}
        {settings.buttonStyle === 'match' && (
          <div className="seeonwall-field">
            <label className="seeonwall-checkbox">
              <input
                type="checkbox"
                checked={settings.matchColors}
                onChange={(e) => updateMatchColors(e.target.checked)}
              />
              <span>{t('button.matchColors')}</span>
            </label>
            <p className="seeonwall-field-hint">{t('button.matchColorsHint')}</p>
          </div>
        )}

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-shape">{t('button.shape')}</label>
          <select
            id="seeonwall-shape"
            value={settings.buttonVariant}
            onChange={(e) => update('buttonVariant', e.target.value as ButtonVariant)}
          >
            {BUTTON_VARIANT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
          <p className="seeonwall-field-hint">{t('button.shapeHint')}</p>
        </div>

        {/* Only the colour fields the chosen shape can use (COLOR_REACH). The plugin's PHP
            drops the matching attributes, so a field kept on screen here would be a picker
            the merchant can move while the storefront button never changes. */}
        <div className="seeonwall-field-row">
          {reach.background && (
            <div className="seeonwall-field">
              <label htmlFor="seeonwall-bg-color">{t('button.bgColor')}</label>
              <div className="seeonwall-color-field">
                <input
                  id="seeonwall-bg-color"
                  type="color"
                  value={settings.bgColor || DEFAULT_BG_SWATCH}
                  onChange={(e) => update('bgColor', e.target.value)}
                />
                {settings.bgColor && (
                  <button type="button" className="seeonwall-btn-text" onClick={() => update('bgColor', '')}>
                    {t('common.reset')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Never hidden: `text` is true in every COLOR_REACH row, so a condition here would
              be one that cannot fail. It is the colour every shape uses. */}
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-text-color">{t('button.textColor')}</label>
            <div className="seeonwall-color-field">
              <input
                id="seeonwall-text-color"
                type="color"
                value={settings.textColor || DEFAULT_TEXT_SWATCH}
                onChange={(e) => update('textColor', e.target.value)}
              />
              {settings.textColor && (
                <button type="button" className="seeonwall-btn-text" onClick={() => update('textColor', '')}>
                  {t('common.reset')}
                </button>
              )}
            </div>
          </div>

          {reach.border && (
            <div className="seeonwall-field">
              <label htmlFor="seeonwall-border-color">{t('button.borderColor')}</label>
              <div className="seeonwall-color-field">
                <input
                  id="seeonwall-border-color"
                  type="color"
                  value={settings.borderColor || DEFAULT_BORDER_SWATCH}
                  onChange={(e) => update('borderColor', e.target.value)}
                />
                {settings.borderColor && (
                  <button type="button" className="seeonwall-btn-text" onClick={() => update('borderColor', '')}>
                    {t('common.reset')}
                  </button>
                )}
              </div>
            </div>
          )}

          {reach.radius && (
            <div className="seeonwall-field">
              <label htmlFor="seeonwall-border-radius">{t('button.borderRadius')}</label>
              <input
                id="seeonwall-border-radius"
                type="number"
                min={0}
                placeholder={DEFAULT_RADIUS_PLACEHOLDER}
                value={settings.borderRadius}
                onChange={(e) => update('borderRadius', e.target.value)}
              />
            </div>
          )}
        </div>

        <p className="seeonwall-field-hint">{t('button.defaultsHint')}</p>

        <h2 className="seeonwall-subheading">{t('button.framingHeading')}</h2>
        <p className="seeonwall-field-hint">{t('button.framingHint')}</p>

        {/* The frame catalogue has no editor here. The plugin reaches the admin portal through
            the single sign-on bridge, and a second editor in PHP is a second set of rules to
            keep the same as the first (ADR 162). */}
        <p className="seeonwall-field-hint">
          {t('button.framePresetsHint')}{' '}
          <button type="button" className="seeonwall-btn-text" onClick={onManageFrames}>
            {t('button.framePresetsCta')}
          </button>
        </p>

        <div className="seeonwall-field-row">
          <div className="seeonwall-field">
            <label htmlFor="seeonwall-frame-cm">{t('button.frameCm')}</label>
            <input
              id="seeonwall-frame-cm"
              type="number"
              min={0}
              max={MAX_FRAME_WIDTH_CM}
              step={0.5}
              placeholder={t('button.frameCmPlaceholder')}
              value={settings.frameDefaultCm}
              onChange={(e) => update('frameDefaultCm', e.target.value)}
            />
          </div>

          <div className="seeonwall-field">
            <label htmlFor="seeonwall-frame-color">{t('button.frameColor')}</label>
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
                  {t('common.reset')}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="seeonwall-field-row">
          {BUTTON_TEXT_FIELDS.map(({ key, labelKey }) => (
            <div className="seeonwall-field" key={key}>
              <label htmlFor={`seeonwall-${key}`}>{t(labelKey)}</label>
              <input
                id={`seeonwall-${key}`}
                type="text"
                maxLength={120}
                placeholder={key === 'textEn' ? t('button.textEnPlaceholder') : undefined}
                value={settings[key]}
                onChange={(e) => update(key, e.target.value)}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="seeonwall-card">
        <p className="seeonwall-eyebrow">{t('image.eyebrow')}</p>

        <div className="seeonwall-field">
          <label htmlFor="seeonwall-image-source">{t('image.label')}</label>
          <select
            id="seeonwall-image-source"
            value={settings.imageSource}
            onChange={(e) => update('imageSource', e.target.value as ImageSource)}
          >
            {IMAGE_SOURCE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </select>
        </div>

        <p className="seeonwall-field-hint">
          <Trans
            i18nKey={
              settings.imageSource === 'custom_field' ? 'image.customFieldHint' : 'image.firstImageHint'
            }
            components={{ code: <code /> }}
          />
        </p>
      </div>

      <div className="seeonwall-save-bar">
        {error && (
          <p className="seeonwall-error" role="alert">
            {error}
          </p>
        )}
        <div className="seeonwall-btn-row">
          <button className="seeonwall-btn seeonwall-btn-primary" disabled={busy} onClick={handleSave}>
            {busy ? t('common.saving') : t('common.save')}
          </button>
          {saved && !busy && (
            <span className="seeonwall-saved-hint" role="status">
              {t('common.saved')}
            </span>
          )}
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
      aria-hidden="true"
      focusable="false"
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

/** Title-cases a raw backend enum, for tiers/statuses added after this catalog was written. */
function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replace(/_/g, ' ')
}

function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const { t } = useTranslation()
  const labelId = useId()
  const unlimited = limit === null
  const pct = unlimited || limit === 0 ? 0 : Math.min(100, Math.round((used / limit) * 100))
  const near = pct >= 80

  // A tier with no ceiling has no progress to report, and a progressbar with no maximum would
  // announce a percentage of nothing. The bar stays as the decoration it is, and the figures
  // beside it — which say "unlimited" in words — carry the meaning.
  const progress: React.HTMLAttributes<HTMLDivElement> = unlimited
    ? {}
    : {
        role: 'progressbar',
        'aria-labelledby': labelId,
        'aria-valuemin': 0,
        'aria-valuemax': limit,
        'aria-valuenow': used,
        // Without this the reading is the bare percentage. The counts are what the merchant
        // acts on, and they are what the meter shows in print.
        'aria-valuetext': `${used} / ${limit}`,
      }

  return (
    <div className="seeonwall-meter">
      <div className="seeonwall-meter-head">
        <span className="seeonwall-meter-label" id={labelId}>
          {label}
        </span>
        <span className="seeonwall-meter-value">
          {used} <span className="seeonwall-meter-limit">/ {unlimited ? t('usage.unlimited') : limit}</span>
        </span>
      </div>
      <div className="seeonwall-meter-track" {...progress}>
        <div
          className={`seeonwall-meter-fill${near ? ' seeonwall-meter-fill-near' : ''}`}
          style={{ width: `${unlimited ? 2 : pct}%` }}
        />
      </div>
    </div>
  )
}

/**
 * How often the settings screen asks whether the merchant has approved the link in the other tab
 * (ADR 183). Five seconds keeps the wait from feeling stalled while staying far inside the
 * backend's poll budget for the whole 15-minute life of a request.
 */
const LINK_POLL_INTERVAL_MS = 5000

export function App() {
  const { t, i18n } = useTranslation()
  const config = window.seeonwallSettings
  const [connected, setConnected] = useState(config.connected)
  const [needsRebind, setNeedsRebind] = useState(config.needsRebind)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [subscription, setSubscription] = useState<WooCommerceSubscriptionResponse | null>(null)
  const [rateLimits, setRateLimits] = useState<RateLimitsResponse | null>(null)
  const [buttonSettings, setButtonSettings] = useState<ButtonSettings | null>(null)
  const [buttonSettingsLoading, setButtonSettingsLoading] = useState(connected)
  const [buttonSettingsError, setButtonSettingsError] = useState(false)
  const [settingsRetry, setSettingsRetry] = useState(0)
  const [accountLoading, setAccountLoading] = useState(connected)
  const [accountError, setAccountError] = useState(false)
  // "I already have a SeeOnWall account" (ADR 183). Non-null while a link request is waiting for
  // the merchant to approve it in the tab we opened.
  const [linkPending, setLinkPending] = useState<{ approvalUrl: string } | null>(null)

  // Dates follow the admin language rather than the browser's, so the whole screen reads as one
  // locale even when a merchant's WordPress profile language differs from their browser's.
  function formatRenewDate(iso: string): string | null {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return null
    return date.toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })
  }

  useEffect(() => {
    if (!connected) return
    let cancelled = false
    getButtonSettings()
      .then((s) => !cancelled && setButtonSettings(s))
      .catch(() => !cancelled && setButtonSettingsError(true))
      .finally(() => !cancelled && setButtonSettingsLoading(false))
    return () => {
      cancelled = true
    }
  }, [connected, settingsRetry])

  useEffect(() => {
    if (!connected) return
    let cancelled = false

    getSubscription()
      .then((s) => !cancelled && setSubscription(s))
      .catch((err: unknown) => {
        if (!cancelled) {
          setAccountError(true)
          setError(err instanceof ApiError ? err.message : t('errors.loadAccount'))
        }
      })
      .finally(() => {
        if (!cancelled) setAccountLoading(false)
      })
    // Usage is secondary; a failure just hides that section rather than alarming the merchant.
    getRateLimits().then((r) => !cancelled && setRateLimits(r)).catch(() => {})

    return () => {
      cancelled = true
    }
  }, [connected, t])

  async function handleConnect() {
    setBusy(true)
    setError(null)
    try {
      await connect()
      setAccountLoading(true)
      setAccountError(false)
      setButtonSettingsLoading(true)
      setButtonSettingsError(false)
      setConnected(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('errors.connect'))
    } finally {
      setBusy(false)
    }
  }

  // Picks a link request back up after a reload. wp-admin is a full page load on every visit, so
  // without this a merchant who reloaded — or approved and then came back — would face the connect
  // screen again while their approval sat there unused.
  useEffect(() => {
    if (connected) return
    let cancelled = false
    linkStatus()
      .then((status) => {
        if (cancelled || !status.pending || !status.approvalUrl) return
        setLinkPending({ approvalUrl: status.approvalUrl })
      })
      .catch(() => {
        // Nothing to resume is the normal case; a failure here is indistinguishable from it.
      })
    return () => {
      cancelled = true
    }
  }, [connected])

  // Watches for the approval the merchant gives in the other tab, then finishes the handshake.
  // A failed poll is not a failed link — wp-admin sessions and networks blink, and the request
  // lives for 15 minutes — so only an expired request ends the wait.
  useEffect(() => {
    if (!linkPending) return
    let cancelled = false
    let timer = 0

    async function poll() {
      try {
        const status = await linkStatus()
        if (cancelled) return
        if (!status.pending) {
          setLinkPending(null)
          setError(t('errors.linkExpired'))
          return
        }
        if (status.approved) {
          await linkComplete()
          if (cancelled) return
          setLinkPending(null)
          setAccountLoading(true)
          setAccountError(false)
          setButtonSettingsLoading(true)
          setButtonSettingsError(false)
          setConnected(true)
          return
        }
      } catch (err) {
        // 409: the store still answers to another account, and no amount of waiting fixes that.
        if (err instanceof ApiError && err.status === 409) {
          if (cancelled) return
          setLinkPending(null)
          setError(err.message)
          return
        }
      }
      if (!cancelled) timer = window.setTimeout(poll, LINK_POLL_INTERVAL_MS)
    }

    timer = window.setTimeout(poll, LINK_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [linkPending, t])

  async function handleStartLink() {
    // Opened from the click itself, before the await, or the popup blocker eats it.
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { approvalUrl } = await linkStart()
      // Recorded before the navigation is attempted: the request is already live on the server
      // for 15 minutes, so losing the waiting screen because the merchant closed the popup would
      // strand a request they can still approve — the reopen button exists for exactly that.
      setLinkPending({ approvalUrl })
      try {
        navigatePopup(popup, approvalUrl)
      } catch {
        setError(t('errors.popupBlocked'))
      }
    } catch (err) {
      popup.close()
      setError(err instanceof ApiError ? err.message : t('errors.link'))
    } finally {
      setBusy(false)
    }
  }

  function handleReopenApproval() {
    if (!linkPending) return
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    navigatePopup(popup, linkPending.approvalUrl)
  }

  async function handleCancelLink() {
    setLinkPending(null)
    setError(null)
    try {
      await linkCancel()
    } catch {
      // The request expires on its own; what the merchant sees is the local state.
    }
  }

  async function handleDisconnect() {
    if (!window.confirm(t('footer.disconnectConfirm'))) {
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
      setError(err instanceof ApiError ? err.message : t('errors.disconnect'))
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
      setError(err instanceof ApiError ? err.message : t('errors.rebind'))
    } finally {
      setBusy(false)
    }
  }

  async function handleUpgrade() {
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const session = await startCheckout(window.location.href)
      navigatePopup(popup, session.checkoutUrl)
    } catch (err) {
      popup.close()
      setError(err instanceof ApiError ? err.message : t('errors.checkout'))
    } finally {
      setBusy(false)
    }
  }

  async function handleManage() {
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const session = await startPortal()
      navigatePopup(popup, session.portalUrl)
    } catch (err) {
      popup.close()
      setError(err instanceof ApiError ? err.message : t('errors.portal'))
    } finally {
      setBusy(false)
    }
  }

  async function openDashboard(redirect?: string) {
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const ssoUrl = await getAdminDashboardUrl(redirect)
      navigatePopup(popup, ssoUrl)
    } catch (err) {
      popup.close()
      setError(err instanceof ApiError ? err.message : t('errors.dashboard'))
    } finally {
      setBusy(false)
    }
  }

  function openStorefront() {
    const popup = openExternalPopup()
    if (!popup) {
      setError(t('errors.popupBlocked'))
      return
    }
    try {
      navigatePopup(popup, config.storefrontUrl || config.siteUrl)
    } catch {
      popup.close()
      setError(t('errors.storefront'))
    }
  }

  const privacyLink = (
    <a href="https://seeonwall.com/privacy" target="_blank" rel="noopener noreferrer">
      {/* Replaced by the catalog's link text; the href is what matters here. */}
    </a>
  )

  if (!connected) {
    return (
      <div className="seeonwall-panels">
        <div className="seeonwall-hero">
          <CornerBrackets />
          <h1 className="seeonwall-hero-brand">
            <LogoMark size={28} />
            <span>SeeOnWall</span>
          </h1>
          <h2 className="seeonwall-hero-title">{t('connect.heroTitle')}</h2>
          <p className="seeonwall-hero-sub">{t('connect.heroSub')}</p>
          {error && (
            <p className="seeonwall-error" role="alert">
              {error}
            </p>
          )}
          <button className="seeonwall-btn seeonwall-btn-primary" disabled={busy} onClick={handleConnect}>
            {busy ? t('connect.ctaBusy') : t('connect.cta')}
          </button>
          <p className="seeonwall-hero-fineprint">{t('connect.fineprint')}</p>

          {linkPending ? (
            <div className="seeonwall-link-waiting">
              <p className="seeonwall-link-waiting-title">{t('connect.linkWaitingTitle')}</p>
              <p className="seeonwall-link-waiting-body">{t('connect.linkWaitingBody')}</p>
              <div className="seeonwall-link-waiting-actions">
                <button className="seeonwall-btn-text" onClick={handleReopenApproval}>
                  {t('connect.linkReopen')}
                </button>
                <button className="seeonwall-btn-text" onClick={handleCancelLink}>
                  {t('connect.linkCancel')}
                </button>
              </div>
            </div>
          ) : (
            <button className="seeonwall-btn-text seeonwall-link-existing" disabled={busy} onClick={handleStartLink}>
              {t('connect.linkExisting')}
            </button>
          )}
        </div>

        <ol className="seeonwall-steps">
          <li>
            <span className="seeonwall-step-num">1</span>
            <div>
              <strong>{t('connect.step1Title')}</strong>
              <p>{t('connect.step1Body')}</p>
            </div>
          </li>
          <li>
            <span className="seeonwall-step-num">2</span>
            <div>
              <strong>{t('connect.step2Title')}</strong>
              <p>{t('connect.step2Body')}</p>
            </div>
          </li>
          <li>
            <span className="seeonwall-step-num">3</span>
            <div>
              <strong>{t('connect.step3Title')}</strong>
              <p>{t('connect.step3Body')}</p>
            </div>
          </li>
        </ol>

        <p className="seeonwall-privacy">
          <Trans i18nKey="connect.privacy" components={{ link: privacyLink }} />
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
        <h1 className="seeonwall-hero-brand">
          <LogoMark size={26} />
          <span>SeeOnWall</span>
        </h1>
        <span className="seeonwall-status">
          <span className="seeonwall-status-dot" aria-hidden="true" />
          {t('status.connected')}
        </span>
      </div>

      {needsRebind && (
        <div className="seeonwall-banner seeonwall-banner-warning">
          <div>
            <strong>{t('rebind.title')}</strong>
            <p>{t('rebind.body', { siteUrl: config.siteUrl })}</p>
          </div>
          <button className="seeonwall-btn seeonwall-btn-secondary" disabled={busy} onClick={handleRebind}>
            {busy ? t('rebind.ctaBusy') : t('rebind.cta')}
          </button>
        </div>
      )}

      {error && (
        <div className="seeonwall-banner seeonwall-banner-error">
          <p className="seeonwall-error" role="alert">
            {error}
          </p>
        </div>
      )}

      <div className="seeonwall-card">
        <div className="seeonwall-plan">
          <div>
            <p className="seeonwall-eyebrow">{t('plan.eyebrow')}</p>
            <p className="seeonwall-plan-tier">
              {accountLoading
                ? t('common.loading')
                : accountError
                  ? t('errors.loadAccount')
                  : t(`tiers.${tier}`, { defaultValue: titleCase(tier) })}
              {subscription?.status && subscription.status !== 'ACTIVE' && (
                <span className="seeonwall-plan-status">
                  {' · '}
                  {t(`statuses.${subscription.status}`, { defaultValue: titleCase(subscription.status) })}
                </span>
              )}
            </p>
            {renewDate && <p className="seeonwall-plan-renew">{t('plan.renews', { date: renewDate })}</p>}
          </div>
          <div className="seeonwall-btn-row">
            <button className="seeonwall-btn seeonwall-btn-primary" disabled={busy} onClick={() => openDashboard()}>
              {busy ? t('common.opening') : t('plan.openDashboard')}
            </button>
            {canUpgrade && (
              <button className="seeonwall-btn seeonwall-btn-secondary" disabled={busy} onClick={handleUpgrade}>
                {t('plan.upgrade')}
              </button>
            )}
            {canManage && (
              <button className="seeonwall-btn seeonwall-btn-secondary" disabled={busy} onClick={handleManage}>
                {busy ? t('common.opening') : t('plan.manage')}
              </button>
            )}
          </div>
        </div>
      </div>

      {rateLimits && (
        <div className="seeonwall-card">
          <p className="seeonwall-eyebrow">{t('usage.eyebrow')}</p>
          <div className="seeonwall-meters">
            <UsageMeter label={t('usage.sessions')} used={rateLimits.usage.sessionsThisHour} limit={rateLimits.limits.sessionsPerHour} />
            <UsageMeter label={t('usage.photos')} used={rateLimits.usage.photosThisHour} limit={rateLimits.limits.photosPerHour} />
            <UsageMeter label={t('usage.views')} used={rateLimits.usage.viewsThisHour} limit={rateLimits.limits.viewsPerHour} />
            {/* The one meter windowed by month rather than hour (ADR 133) — the note below the
                meters is what tells the two apart. */}
            <UsageMeter label={t('usage.viewsMonthly')} used={rateLimits.usage.viewsThisMonth} limit={rateLimits.limits.viewsPerMonth} />
            <UsageMeter label={t('usage.downloads')} used={rateLimits.usage.downloadsThisHour} limit={rateLimits.limits.downloadsPerHour} />
          </div>
          <p className="seeonwall-meters-hint">{t('usage.windowNote')}</p>
          {canUpgrade && <p className="seeonwall-meters-hint">{t('usage.upgradeHint')}</p>}
        </div>
      )}

      {buttonSettingsLoading && <div className="seeonwall-card"><p className="seeonwall-loading" role="status">{t('common.loading')}</p></div>}
      {buttonSettingsError && (
        <div className="seeonwall-card">
          <p className="seeonwall-error" role="alert">{t('errors.loadButtonSettings')}</p>
          <button className="seeonwall-btn seeonwall-btn-secondary" onClick={() => { setButtonSettingsLoading(true); setButtonSettingsError(false); setSettingsRetry((n) => n + 1) }}>{t('common.retry')}</button>
        </div>
      )}
      {buttonSettings && !buttonSettingsLoading && (
        <ButtonCustomizer
          initial={buttonSettings}
          onSaved={setButtonSettings}
          onManageFrames={() => openDashboard('/frames')}
        />
      )}

      <div className="seeonwall-card seeonwall-storefront-card">
        <div>
          <p className="seeonwall-eyebrow">{t('storefront.eyebrow')}</p>
          <p className="seeonwall-storefront-title">{t('storefront.title')}</p>
          <p className="seeonwall-field-hint">{t('storefront.body')}</p>
        </div>
        <button className="seeonwall-btn seeonwall-btn-secondary" disabled={busy} onClick={openStorefront}>
          {t('storefront.cta')}
        </button>
      </div>

      <p className="seeonwall-privacy">
        <Trans i18nKey="footer.privacy" components={{ link: privacyLink }} />
      </p>

      <div className="seeonwall-footer">
        <button className="seeonwall-btn-text" disabled={busy} onClick={handleDisconnect}>
          {t('footer.disconnect')}
        </button>
      </div>
    </div>
  )
}
