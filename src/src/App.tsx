import { useEffect, useRef, useState } from 'react'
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
  CatalogueIconPosition,
  CataloguePlacement,
  ImageSource,
  RateLimitsResponse,
  SizeSource,
  WooCommerceSubscriptionResponse,
} from './types'
import type { PosterFit } from './product/shared/insetGeometry'
import { navigatePopup, openExternalPopup } from './navigation.mjs'
import { ProductsPage } from './products/ProductsPage'
import { useProductsSummary, VERDICTS } from './products/useProducts'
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
  { value: 'all_with_dimensions', labelKey: 'visibility.optionAllWithSize' },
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
  { value: 'page_field_only', labelKey: 'size.optionPageFieldOnly' },
]

/** Both page modes read a control; they differ in what stands behind it (ADR 231). */
const READS_PAGE: SizeSource[] = ['page_field', 'page_field_only']

/**
 * The listings that can carry the fast wall preview icon (ADR 176), in the order a shopper
 * meets them: the rails under the product they are on, then the shop, then a search, then
 * whatever else lists products.
 */
const CATALOGUE_PLACEMENT_OPTIONS: { value: CataloguePlacement; labelKey: string }[] = [
  { value: 'recommendations', labelKey: 'cataloguePreview.recommendations' },
  { value: 'archives', labelKey: 'cataloguePreview.archives' },
  { value: 'search', labelKey: 'cataloguePreview.search' },
  { value: 'pages', labelKey: 'cataloguePreview.pages' },
]

/** The corners of a product card, plus the two centres for a card whose corners are taken (ADR 186). */
const CATALOGUE_ICON_POSITION_OPTIONS: { value: CatalogueIconPosition; labelKey: string }[] = [
  { value: 'top_right', labelKey: 'cataloguePreview.positionTopRight' },
  { value: 'top_left', labelKey: 'cataloguePreview.positionTopLeft' },
  { value: 'bottom_right', labelKey: 'cataloguePreview.positionBottomRight' },
  { value: 'bottom_left', labelKey: 'cataloguePreview.positionBottomLeft' },
  { value: 'top_center', labelKey: 'cataloguePreview.positionTopCenter' },
  { value: 'bottom_center', labelKey: 'cataloguePreview.positionBottomCenter' },
]

const IMAGE_SOURCE_OPTIONS: { value: ImageSource; labelKey: string }[] = [
  { value: 'first_image', labelKey: 'image.optionFirstImage' },
  { value: 'custom_field', labelKey: 'image.optionCustomField' },
]

const POSTER_FIT_OPTIONS: { value: PosterFit; labelKey: string }[] = [
  { value: 'auto', labelKey: 'image.fitAuto' },
  { value: 'cover', labelKey: 'image.fitCover' },
  { value: 'stretch', labelKey: 'image.fitStretch' },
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
 *
 * The placeholder is what the button actually says in that language while the field is empty,
 * so an untouched row shows the default instead of an empty box. Mirrors TRANSLATIONS in
 * integration-snippet/src/i18n.ts, which is the code that paints the label.
 */
const BUTTON_TEXT_FIELDS = [
  { key: 'textEn', labelKey: 'button.textEn', placeholder: 'See on wall' },
  { key: 'textPl', labelKey: 'button.textPl', placeholder: 'Zobacz na ścianie' },
  { key: 'textDe', labelKey: 'button.textDe', placeholder: 'An der Wand sehen' },
  { key: 'textEs', labelKey: 'button.textEs', placeholder: 'Ver en la pared' },
  { key: 'textFr', labelKey: 'button.textFr', placeholder: 'Voir sur le mur' },
  { key: 'textIt', labelKey: 'button.textIt', placeholder: 'Vedi sulla parete' },
  { key: 'textPt', labelKey: 'button.textPt', placeholder: 'Ver na parede' },
  { key: 'textNl', labelKey: 'button.textNl', placeholder: 'Bekijk aan de muur' },
  { key: 'textSv', labelKey: 'button.textSv', placeholder: 'Se på väggen' },
  { key: 'textNb', labelKey: 'button.textNb', placeholder: 'Se på veggen' },
  { key: 'textDa', labelKey: 'button.textDa', placeholder: 'Se på væggen' },
  { key: 'textFi', labelKey: 'button.textFi', placeholder: 'Katso seinällä' },
  { key: 'textCs', labelKey: 'button.textCs', placeholder: 'Zobrazit na zdi' },
  { key: 'textSk', labelKey: 'button.textSk', placeholder: 'Zobraziť na stene' },
] as const

/**
 * One row of a WordPress settings table: the label in the header cell, the control and its
 * description in the body cell. wp-admin styles `.form-table`, so no CSS of ours is involved.
 */
function Row({ label, htmlFor, hidden, children }: { label?: string; htmlFor?: string; hidden?: boolean; children: React.ReactNode }) {
  return (
    <tr hidden={hidden}>
      <th scope="row">{label && (htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label)}</th>
      <td>{children}</td>
    </tr>
  )
}

/** A settings section: the `<h2>` + `.form-table` pair every WordPress settings screen uses. */
function Section({
  title,
  description,
  children,
}: {
  title: string
  description?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <>
      <h2>{title}</h2>
      {description && <p className="description">{description}</p>}
      <table className="form-table" role="presentation">
        <tbody>{children}</tbody>
      </table>
    </>
  )
}

/** A wp-admin notice. `inline` keeps it where it is written instead of at the top of the page. */
function Notice({ kind, children }: { kind: 'error' | 'warning' | 'success' | 'info'; children: React.ReactNode }) {
  return <div className={`notice notice-${kind} inline`}>{children}</div>
}

/** A colour picker with the Reset that clears it back to the snippet's own default. */
function ColorField({
  id,
  value,
  fallback,
  disabled,
  onChange,
}: {
  id: string
  value: string
  fallback: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <input
        id={id}
        type="color"
        value={value || fallback}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button type="button" className="button-link" onClick={() => onChange('')}>
          {t('common.reset')}
        </button>
      )}
    </>
  )
}

/**
 * The storefront button, painted from the settings as the merchant edits them.
 *
 * A real `.seeonwall-button` mount with the appearance half of the `data-*` contract that
 * SeeOnWall_Storefront::button_html() writes. The snippet paints the real button, so the
 * snippet paints this one. A second drawing in admin CSS would have to match the snippet's
 * stylesheet at all times.
 *
 * The snippet injects into mounts it has not seen and does not re-read one. So each change
 * makes a new element through `key`. The box opens nothing: the poster is a stand-in, the
 * mount takes no pointer, and `inert` keeps it out of the tab order and the accessibility tree.
 */
function ButtonPreview({
  settings,
  reach,
}: {
  settings: ButtonSettings
  reach: (typeof COLOR_REACH)[ButtonVariant]
}) {
  const { t } = useTranslation()
  const config = window.seeonwallSettings
  const stage = useRef<HTMLDivElement>(null)
  // The snippet is fetched from the API domain. A merchant whose network blocks it gets no
  // button. The row stays hidden then: an empty frame reads as a fault in their settings.
  const [painted, setPainted] = useState(false)

  const attrs: Record<string, string> = {
    // Not fetched. The snippet reads the poster only when a shopper opens a preview, and this
    // mount cannot open one. The URL is on the store's own domain, which the shop's buttons
    // are allowed on.
    'data-poster-url': config.siteUrl,
    'data-poster-title': t('button.previewPoster'),
    'data-poster-width': '30cm',
    'data-poster-height': '40cm',
    // The label the merchant can read: the admin's language, not the shopper's.
    'data-lang': config.preferredLanguage,
  }
  // Only the colours the chosen shape paints, from the same table as the fields above.
  if (settings.bgColor && reach.background) attrs['data-bg-color'] = settings.bgColor
  if (settings.textColor) attrs['data-text-color'] = settings.textColor
  if (settings.borderColor && reach.border) attrs['data-border-color'] = settings.borderColor
  // The field holds a number. The storefront writes the unit, and the snippet copies the value
  // into a CSS custom property as it is.
  if (settings.borderRadius && reach.radius) attrs['data-border-radius'] = `${settings.borderRadius}px`
  if (settings.buttonVariant !== 'solid') attrs['data-button-variant'] = settings.buttonVariant
  for (const { key } of BUTTON_TEXT_FIELDS) {
    if (settings[key]) attrs[`data-button-text-${key.slice(4).toLowerCase()}`] = settings[key]
  }
  // `data-match-button` is left out. Its selector ladder would copy a wp-admin button, not the
  // theme's. The note below says so.
  const key = JSON.stringify(attrs)

  // The stage element does not change. The observer sees each new mount and the button the
  // snippet paints into it.
  useEffect(() => {
    const el = stage.current
    if (!el) return
    el.setAttribute('inert', '')
    const look = () => setPainted(el.querySelector('.seeonwall-btn') !== null)
    look()
    const observer = new MutationObserver(look)
    observer.observe(el, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  return (
    <Row label={t('button.previewLabel')} hidden={!painted}>
      <div className="seeonwall-preview">
        <div className="seeonwall-preview__stage" ref={stage}>
          <div key={key} className="seeonwall-button" {...attrs} />
        </div>
      </div>
      <p className="description">
        {t(settings.buttonStyle === 'match' ? 'button.previewMatchNote' : 'button.previewNote')}
      </p>
    </Row>
  )
}

/**
 * Where the fast wall preview icon sits on a product card (ADR 186).
 *
 * A diagram, not a preview. The real icon is positioned on the image the theme's card shows,
 * and no admin screen has that image. The merchant needs the corner, so the diagram draws
 * the corner.
 */
function CardDiagram({ position }: { position: CatalogueIconPosition }) {
  const { t } = useTranslation()
  return (
    <div className={`seeonwall-card seeonwall-card--${position}`} role="img" aria-label={t('cataloguePreview.diagramAlt')}>
      <span className="seeonwall-card__image">
        <span className="seeonwall-card__icon">
          {/* The one mark of the product (ADR 184), as the storefront control draws it.
              shopify/test/glyph-sync.test.mjs checks every copy. */}
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <rect x="3" y="3" width="18" height="14" rx="1.5" />
            <path d="m6.5 14 3.2-3.8 2.3 2.4 2.4-3.2L18 14" />
            <circle cx="15.6" cy="7" r="1.1" />
            <path d="M2.5 21h19" />
          </svg>
        </span>
      </span>
      <span className="seeonwall-card__title" />
      <span className="seeonwall-card__price" />
    </div>
  )
}

/** The six groups of button settings, split across two tabs (ADR 208). */
type CustomizerSection = 'visibility' | 'size' | 'image' | 'button' | 'framing' | 'catalogue'

function ButtonCustomizer({
  initial,
  onSaved,
  onManageFrames,
  sections,
  subscriptionTier = null,
}: {
  initial: ButtonSettings
  onSaved: (settings: ButtonSettings) => void
  /** Opens the frame catalogue in the admin portal through the single sign-on bridge. */
  onManageFrames: () => void
  /**
   * Which groups this instance shows. The settings are one option and one save, whichever
   * tab the merchant is on: an instance posts every field, edited or not, so a save from the
   * Button tab never clears what the Settings tab holds.
   */
  sections: CustomizerSection[]
  /**
   * The plan the store is on, for the fast wall preview gate (ADR 175). `null` while the
   * account loads or when it could not be — unknown, which is not Free: the placements stay
   * editable and no plan notice appears until the tier is known.
   */
  subscriptionTier?: string | null
}) {
  const { t } = useTranslation()
  const show = (section: CustomizerSection) => sections.includes(section)

  // The server always returns/expects a bare digit string for borderRadius on the wire
  // (it appends "px" only in its own stored representation) — normalize once on load so
  // state never holds the "20px" form, which the number input can't display and which
  // the backend's is_numeric() check rejects on the next save if the field goes untouched.
  const normalize = (s: ButtonSettings): ButtonSettings => ({
    ...s,
    borderRadius: s.borderRadius.replace(/px$/, ''),
  })

  const [settings, setSettings] = useState(() => normalize(initial))
  // Folded unless this shop already overrides a label — then the values are shown rather
  // than hidden behind a fold nobody was told to open.
  const [textFieldsOpen] = useState(() => BUTTON_TEXT_FIELDS.some(({ key }) => initial[key]))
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

  /** Turn one listing on or off, keeping the table's order so the saved list reads the same every time. */
  function togglePlacement(placement: CataloguePlacement, enabled: boolean) {
    setSettings((s) => {
      const current = s.cataloguePlacements ?? []
      const next = CATALOGUE_PLACEMENT_OPTIONS.map((opt) => opt.value).filter((value) =>
        value === placement ? enabled : current.includes(value),
      )
      return { ...s, cataloguePlacements: next }
    })
    setSaved(false)
  }

  // The backend gives the fast wall preview to Basic and above only (ADR 175). A merchant on
  // Free who turned a placement on would get nothing on the storefront and no reason for it,
  // so the placements wait behind the plan notice, exactly as the Shopify app does.
  const tierKnown = subscriptionTier !== null
  const planIncludes = tierKnown && subscriptionTier !== 'FREE'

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
      setError(errorText(err, t('errors.saveButtonSettings')))
    } finally {
      setBusy(false)
    }
  }

  return (
    // Wraps the whole form so the sticky Save below unpins at the end of it, rather than
    // riding over the sections that follow.
    <div className="seeonwall-form">
      {show('visibility') && (
        <Section title={t('visibility.eyebrow')}>
          <Row label={t('visibility.label')} htmlFor="seeonwall-attachment-mode">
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
            <p className="description">
              <Trans
                i18nKey={
                  settings.attachmentMode === 'custom_field'
                    ? 'visibility.customFieldHint'
                    : 'visibility.allWithSizeHint'
                }
                components={{ code: <code /> }}
              />
            </p>
          </Row>
        </Section>
      )}

      {show('size') && (
        <Section title={t('size.eyebrow')}>
          <Row label={t('size.label')} htmlFor="seeonwall-size-source">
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
            {/* The order was buried in a paragraph that named only some of the sources, so a
                merchant could not tell what would win for a given product. It is a ranked list
                in the resolver, so it is a ranked list here. */}
            <div className="description">
              <p>{t('size.orderIntro')}</p>
              <ol className="seeonwall-size-order">
                <li>{t('size.orderList')}</li>
                {/* The strict mode reads no variation size either (ADR 239), so the line that
                    promises one has to go with the Dimensions line below it. */}
                {settings.sizeSource !== 'page_field_only' && <li>{t('size.orderVariations')}</li>}
                {READS_PAGE.includes(settings.sizeSource) && <li>{t('size.orderPageField')}</li>}
                {settings.sizeSource !== 'page_field_only' && (
                  <li>{t(READS_PAGE.includes(settings.sizeSource) ? 'size.orderDimensionsFallback' : 'size.orderDimensions')}</li>
                )}
              </ol>
              <p>{t('size.orderNone')}</p>
              {settings.sizeSource !== 'dimensions' && (
                <p>
                  <Trans
                    i18nKey={settings.sizeSource === 'page_field_only' ? 'size.pageFieldOnlyHint' : 'size.pageFieldHint'}
                    components={{ code: <code /> }}
                  />
                </p>
              )}
            </div>
          </Row>

          {READS_PAGE.includes(settings.sizeSource) && (
            <Row label={t('size.selectorLabel')} htmlFor="seeonwall-size-selector">
              <input
                id="seeonwall-size-selector"
                type="text"
                className="regular-text"
                maxLength={200}
                placeholder={t('size.selectorPlaceholder')}
                value={settings.sizeSelector}
                onChange={(e) => update('sizeSelector', e.target.value)}
              />
              <p className="description">
                <Trans i18nKey="size.selectorHint" components={{ code: <code /> }} />
              </p>
            </Row>
          )}
        </Section>
      )}

      {show('button') && (
        <Section title={t('button.eyebrow')}>
          <ButtonPreview settings={settings} reach={reach} />

          <Row label={t('button.position')} htmlFor="seeonwall-position">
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
            <p className="description">
              <Trans
                i18nKey={
                  settings.position === 'manual' ? 'button.positionManualHint' : 'button.positionHint'
                }
                components={{ code: <code /> }}
              />
            </p>
          </Row>

          <Row label={t('button.style')} htmlFor="seeonwall-style">
            <select
              id="seeonwall-style"
              value={settings.buttonStyle}
              onChange={(e) => update('buttonStyle', e.target.value as ButtonStyle)}
            >
              <option value="brand">{t('button.styleBrand')}</option>
              <option value="match">{t('button.styleMatch')}</option>
            </select>
            <p className="description">{t('button.styleHint')}</p>
          </Row>

          {/* Only meaningful under 'match', and shown only there — a colour checkbox
              that silently does nothing is worse than one that isn't offered. */}
          {settings.buttonStyle === 'match' && (
            <Row>
              <label htmlFor="seeonwall-match-colors">
                <input
                  id="seeonwall-match-colors"
                  type="checkbox"
                  checked={settings.matchColors}
                  onChange={(e) => updateMatchColors(e.target.checked)}
                />{' '}
                {t('button.matchColors')}
              </label>
              <p className="description">{t('button.matchColorsHint')}</p>
            </Row>
          )}

          <Row label={t('button.shape')} htmlFor="seeonwall-shape">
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
            <p className="description">{t('button.shapeHint')}</p>
          </Row>

          {/* Only the colour fields the chosen shape can use (COLOR_REACH). The plugin's PHP
              drops the matching attributes, so a field kept on screen here would be a picker
              the merchant can move while the storefront button never changes. */}
          {reach.background && (
            <Row label={t('button.bgColor')} htmlFor="seeonwall-bg-color">
              <ColorField
                id="seeonwall-bg-color"
                value={settings.bgColor}
                fallback={DEFAULT_BG_SWATCH}
                onChange={(v) => update('bgColor', v)}
              />
            </Row>
          )}

          {/* Never hidden: `text` is true in every COLOR_REACH row, so a condition here would
              be one that cannot fail. It is the colour every shape uses. */}
          <Row label={t('button.textColor')} htmlFor="seeonwall-text-color">
            <ColorField
              id="seeonwall-text-color"
              value={settings.textColor}
              fallback={DEFAULT_TEXT_SWATCH}
              onChange={(v) => update('textColor', v)}
            />
          </Row>

          {reach.border && (
            <Row label={t('button.borderColor')} htmlFor="seeonwall-border-color">
              <ColorField
                id="seeonwall-border-color"
                value={settings.borderColor}
                fallback={DEFAULT_BORDER_SWATCH}
                onChange={(v) => update('borderColor', v)}
              />
            </Row>
          )}

          {reach.radius && (
            <Row label={t('button.borderRadius')} htmlFor="seeonwall-border-radius">
              <input
                id="seeonwall-border-radius"
                type="number"
                className="small-text"
                min={0}
                placeholder={DEFAULT_RADIUS_PLACEHOLDER}
                value={settings.borderRadius}
                onChange={(e) => update('borderRadius', e.target.value)}
              />
            </Row>
          )}

          <Row>
            <p className="description">{t('button.defaultsHint')}</p>
          </Row>

        </Section>
      )}

      {/* Nine fields most shops never touch, so they start folded away — `<details>` is the
          browser's own disclosure, which needs no script and no state of ours. Read once, at
          mount: re-deriving it on every keystroke would slam the section shut on a merchant
          who just cleared the last field. */}
      {show('button') && (
        <details open={textFieldsOpen}>
          <summary>{t('button.textHeading')}</summary>
          <p className="description">{t('button.textHint')}</p>
          <table className="form-table" role="presentation">
            <tbody>
              {BUTTON_TEXT_FIELDS.map(({ key, labelKey, placeholder }) => (
                <Row key={key} label={t(labelKey)} htmlFor={`seeonwall-${key}`}>
                  <input
                    id={`seeonwall-${key}`}
                    type="text"
                    className="regular-text"
                    maxLength={120}
                    placeholder={placeholder}
                    value={settings[key]}
                    onChange={(e) => update(key, e.target.value)}
                  />
                </Row>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {show('framing') && (
        <Section title={t('button.framingHeading')} description={t('button.framingHint')}>
          <Row label={t('button.frameCm')} htmlFor="seeonwall-frame-cm">
            <input
              id="seeonwall-frame-cm"
              type="number"
              className="small-text"
              min={0}
              max={MAX_FRAME_WIDTH_CM}
              step={0.5}
              placeholder={t('button.frameCmPlaceholder')}
              value={settings.frameDefaultCm}
              onChange={(e) => update('frameDefaultCm', e.target.value)}
            />
          </Row>

          <Row label={t('button.frameColor')} htmlFor="seeonwall-frame-color">
            <ColorField
              id="seeonwall-frame-color"
              value={settings.frameDefaultColor}
              fallback={DEFAULT_FRAME_SWATCH}
              /* Parsed, not truthiness: "0" is a non-empty string but means no frame. */
              disabled={!(parseFloat(settings.frameDefaultCm) > 0)}
              onChange={(v) => update('frameDefaultColor', v)}
            />
          </Row>

          {/* The frame catalogue has no editor here. The plugin reaches the admin portal through
              the single sign-on bridge, and a second editor in PHP is a second set of rules to
              keep the same as the first (ADR 162). */}
          <Row>
            <p className="description">
              {t('button.framePresetsHint')}{' '}
              <button type="button" className="button-link" onClick={onManageFrames}>
                {t('button.framePresetsCta')}
              </button>
            </p>
          </Row>
        </Section>
      )}

      {show('catalogue') && (
        <Section title={t('cataloguePreview.heading')} description={t('cataloguePreview.help')}>
          {tierKnown && !planIncludes && (
            <Row>
              <Notice kind="warning">
                <p>{t('cataloguePreview.planRequired')}</p>
              </Notice>
            </Row>
          )}
          <Row label={t('cataloguePreview.placement')}>
            <fieldset>
              <legend className="screen-reader-text">{t('cataloguePreview.placement')}</legend>
              {CATALOGUE_PLACEMENT_OPTIONS.map((opt) => (
                <label key={opt.value} htmlFor={`seeonwall-catalogue-${opt.value}`} className="seeonwall-checkbox">
                  <input
                    id={`seeonwall-catalogue-${opt.value}`}
                    type="checkbox"
                    checked={(settings.cataloguePlacements ?? []).includes(opt.value)}
                    disabled={tierKnown && !planIncludes}
                    onChange={(e) => togglePlacement(opt.value, e.target.checked)}
                  />{' '}
                  {t(opt.labelKey)}
                </label>
              ))}
            </fieldset>
            <p className="description">{t('cataloguePreview.placementHint')}</p>
            {/* What a preview costs, in one line beside the switch that spends it (ADR 175).
                The meters themselves are on the Settings tab; repeating them here read as
                noise. Free cannot turn a placement on, so it gets the plan notice instead. */}
            {planIncludes && <p className="description">{t('cataloguePreview.quotaShared')}</p>}
          </Row>

          <Row label={t('cataloguePreview.iconPosition')} htmlFor="seeonwall-catalogue-position">
            <select
              id="seeonwall-catalogue-position"
              value={settings.catalogueIconPosition ?? 'top_right'}
              disabled={tierKnown && !planIncludes}
              onChange={(e) => update('catalogueIconPosition', e.target.value as CatalogueIconPosition)}
            >
              {CATALOGUE_ICON_POSITION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
            <p className="description">{t('cataloguePreview.iconPositionHint')}</p>
            <CardDiagram position={settings.catalogueIconPosition ?? 'top_right'} />
          </Row>
        </Section>
      )}

      {show('image') && (
        <Section title={t('image.eyebrow')}>
          <Row label={t('image.label')} htmlFor="seeonwall-image-source">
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
            <p className="description">
              <Trans
                i18nKey={
                  settings.imageSource === 'custom_field' ? 'image.customFieldHint' : 'image.firstImageHint'
                }
                components={{ code: <code /> }}
              />
            </p>
          </Row>
          <Row label={t('image.fitLabel')} htmlFor="seeonwall-poster-fit">
            <select
              id="seeonwall-poster-fit"
              value={settings.posterFit}
              onChange={(e) => update('posterFit', e.target.value as PosterFit)}
            >
              {POSTER_FIT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
            <p className="description">
              {t({ auto: 'image.fitAutoHint', cover: 'image.fitCoverHint', stretch: 'image.fitStretchHint' }[settings.posterFit])}
            </p>
          </Row>
        </Section>
      )}

      {error && (
        <Notice kind="error">
          <p role="alert">{error}</p>
        </Notice>
      )}

      <p className="submit">
        <button type="button" className="button button-primary" disabled={busy} onClick={handleSave}>
          {busy ? t('common.saving') : t('common.save')}
        </button>
        {saved && !busy && (
          <span className="seeonwall-saved" role="status">
            {t('common.saved')}
          </span>
        )}
      </p>
    </div>
  )
}

/**
 * What to show a merchant when a request fails: the plugin's own message where there is one,
 * and our translated wording where there is not.
 *
 * `ApiError.message` is empty unless the REST route said something — see wpFetch in api.ts.
 */
/**
 * Whether the catalogue is ready, above everything else on the screen.
 *
 * A merchant opens this tab to learn whether shoppers will see the button. Only the
 * per-product verdicts answer that: a connected store with no sizes shows no button. The
 * counts are the Products tab's own (ADR 208), read without a scan. An index that is not
 * complete is not scanned here; the Products tab does that.
 */
function Readiness({ productsUrl, summary, error, refresh }: { productsUrl?: string } & Pick<ReturnType<typeof useProductsSummary>, 'summary' | 'error' | 'refresh'>) {
  const { t } = useTranslation()
  const counted = summary ? VERDICTS.filter((key) => summary.counts[key] > 0) : []

  return (
    <>
      <h2>{t('readiness.eyebrow')}</h2>
      {error ? (
        <p>
          {t('products.summaryFailed')}{' '}
          <button type="button" className="button-link" onClick={refresh}>
            {t('common.retry')}
          </button>
        </p>
      ) : !summary ? (
        <p role="status">{t('common.loading')}</p>
      ) : !summary.complete ? (
        <p>{t('readiness.pending')}</p>
      ) : (
        <p>
          <strong>
            {counted.length > 0
              ? counted.map((key) => `${t(`products.verdict.${key}`)} (${summary.counts[key]})`).join(' · ')
              : t('readiness.none')}
          </strong>
        </p>
      )}
      {productsUrl && (
        <p>
          <a href={productsUrl}>{t('readiness.manage')}</a>
        </p>
      )}
    </>
  )
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.message ? err.message : fallback
}

/** Title-cases a raw backend enum, for tiers/statuses added after this catalog was written. */
function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replace(/_/g, ' ')
}

/** One usage row. `<progress>` carries its own progressbar semantics, so no ARIA is needed. */
function UsageMeter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const { t } = useTranslation()
  const unlimited = limit === null
  const near = !unlimited && limit > 0 && used / limit >= 0.8

  return (
    <tr>
      <td>{label}</td>
      <td className={near ? 'seeonwall-near' : undefined}>
        {used} / {unlimited ? t('usage.unlimited') : limit}
      </td>
      <td>{!unlimited && limit > 0 && <progress max={limit} value={used} />}</td>
    </tr>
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
  // The Products tab's verdict counts, read without a scan. Shown first.
  const readiness = useProductsSummary({ advance: false, enabled: connected })

  // Dates follow the admin language rather than the browser's, so the whole screen reads as one
  // locale even when a merchant's WordPress profile language differs from their browser's.
  function formatRenewDate(iso: string): string | null {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return null
    return date.toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })
  }

  // The tab strip (ADR 208) is printed by PHP under the page title, hidden until the store is
  // connected. Connecting and disconnecting happen here without a reload, so the strip follows
  // the connection state rather than the state the page was printed with.
  useEffect(() => {
    const tabs = document.getElementById('seeonwall-tabs')
    if (tabs) tabs.hidden = !connected
  }, [connected])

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
          setError(errorText(err, t('errors.loadAccount')))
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
      setError(errorText(err, t('errors.connect')))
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
          setError(errorText(err, t('errors.link')))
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
      setError(errorText(err, t('errors.link')))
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
      setError(errorText(err, t('errors.disconnect')))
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
      setError(errorText(err, t('errors.rebind')))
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
      setError(errorText(err, t('errors.checkout')))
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
      setError(errorText(err, t('errors.portal')))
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
      setError(errorText(err, t('errors.dashboard')))
    } finally {
      setBusy(false)
    }
  }

  /**
   * The privacy-policy link the two `<Trans>` blocks below thread the catalog's own wording
   * through.
   *
   * The catalogs name it `<a>` rather than something descriptive like `<link>`, and that is not
   * a style choice: `<Trans>` parses the translated string as HTML, and `link` is one of HTML's
   * void elements. `<link>Privacy policy</link>` therefore parses as an empty `<link/>` followed
   * by bare text — which rendered an anchor with no content beside an unclickable label, and no
   * accessible name for a screen reader to announce.
   *
   * The child is required too. `<Trans>` substitutes into an element that has children of its
   * own; a self-closing one is left empty.
   */
  const privacyLink = (
    <a href="https://seeonwall.com/privacy" target="_blank" rel="noopener noreferrer">
      Privacy policy
    </a>
  )

  if (!connected) {
    return (
      <>
        <h2>{t('connect.heroTitle')}</h2>
        <p>{t('connect.heroSub')}</p>
        {error && (
          <Notice kind="error">
            <p role="alert">{error}</p>
          </Notice>
        )}
        <p className="submit">
          <button type="button" className="button button-primary" disabled={busy} onClick={handleConnect}>
            {busy ? t('connect.ctaBusy') : t('connect.cta')}
          </button>
        </p>
        <p className="description">{t('connect.fineprint')}</p>

        {linkPending ? (
          <Notice kind="info">
            <p>
              <strong>{t('connect.linkWaitingTitle')}</strong>
              <br />
              {t('connect.linkWaitingBody')}
            </p>
            <p>
              <button type="button" className="button-link" onClick={handleReopenApproval}>
                {t('connect.linkReopen')}
              </button>
              {' | '}
              <button type="button" className="button-link" onClick={handleCancelLink}>
                {t('connect.linkCancel')}
              </button>
            </p>
          </Notice>
        ) : (
          <p>
            <button type="button" className="button-link" disabled={busy} onClick={handleStartLink}>
              {t('connect.linkExisting')}
            </button>
          </p>
        )}

        <ol>
          <li>
            <strong>{t('connect.step1Title')}</strong>
            <br />
            {t('connect.step1Body')}
          </li>
          <li>
            <strong>{t('connect.step2Title')}</strong>
            <br />
            {t('connect.step2Body')}
          </li>
          <li>
            <strong>{t('connect.step3Title')}</strong>
            <br />
            {t('connect.step3Body')}
          </li>
        </ol>

        <p className="description">
          <Trans i18nKey="connect.privacy" components={{ a: privacyLink }} />
        </p>
      </>
    )
  }

  // Which tab this page is: Products is its own screen; Button carries the storefront button's
  // appearance; Settings keeps the account, the usage, and the catalogue rules.
  const tab = config.tab ?? 'settings'

  if (tab === 'products') {
    return <ProductsPage dimensionUnit={config.dimensionUnit ?? 'cm'} />
  }

  const customizerStatus = (
    <>
      {buttonSettingsLoading && <p role="status">{t('common.loading')}</p>}
      {buttonSettingsError && (
        <Notice kind="error">
          <p role="alert">{t('errors.loadButtonSettings')}</p>
          <p>
            <button
              type="button"
              className="button"
              onClick={() => {
                setButtonSettingsLoading(true)
                setButtonSettingsError(false)
                setSettingsRetry((n) => n + 1)
              }}
            >
              {t('common.retry')}
            </button>
          </p>
        </Notice>
      )}
    </>
  )

  if (tab === 'button') {
    return (
      <>
        {error && (
          <Notice kind="error">
            <p role="alert">{error}</p>
          </Notice>
        )}
        {customizerStatus}
        {buttonSettings && !buttonSettingsLoading && (
          <ButtonCustomizer
            initial={buttonSettings}
            onSaved={setButtonSettings}
            onManageFrames={() => openDashboard('/frames')}
            sections={['button', 'framing', 'catalogue']}
            subscriptionTier={subscription?.tier ?? null}
          />
        )}
      </>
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
    <>
      <Notice kind="success">
        <p>{t('status.connected')}</p>
      </Notice>

      {needsRebind && (
        <Notice kind="warning">
          <p>
            <strong>{t('rebind.title')}</strong>
            <br />
            {t('rebind.body', { siteUrl: config.siteUrl })}
          </p>
          <p>
            <button type="button" className="button" disabled={busy} onClick={handleRebind}>
              {busy ? t('rebind.ctaBusy') : t('rebind.cta')}
            </button>
          </p>
        </Notice>
      )}

      {error && (
        <Notice kind="error">
          <p role="alert">{error}</p>
        </Notice>
      )}

      <Readiness productsUrl={config.productsUrl} {...readiness} />

      {customizerStatus}
      {buttonSettings && !buttonSettingsLoading && (
        <ButtonCustomizer
          initial={buttonSettings}
          onSaved={setButtonSettings}
          onManageFrames={() => openDashboard('/frames')}
          sections={['visibility', 'size', 'image']}
        />
      )}

      <h2>{t('plan.eyebrow')}</h2>
      <p>
        <strong>
          {accountLoading
            ? t('common.loading')
            : accountError
              ? t('errors.loadAccount')
              : t(`tiers.${tier}`, { defaultValue: titleCase(tier) })}
        </strong>
        {subscription?.status && subscription.status !== 'ACTIVE' && (
          <>
            {' · '}
            {t(`statuses.${subscription.status}`, { defaultValue: titleCase(subscription.status) })}
          </>
        )}
        {renewDate && (
          <>
            <br />
            <span className="description">{t('plan.renews', { date: renewDate })}</span>
          </>
        )}
      </p>
      <p className="submit">
        <button type="button" className="button" disabled={busy} onClick={() => openDashboard()}>
          {busy ? t('common.opening') : t('plan.openDashboard')}
        </button>{' '}
        {canUpgrade && (
          <button type="button" className="button" disabled={busy} onClick={handleUpgrade}>
            {t('plan.upgrade')}
          </button>
        )}
        {canManage && (
          <button type="button" className="button" disabled={busy} onClick={handleManage}>
            {busy ? t('common.opening') : t('plan.manage')}
          </button>
        )}
      </p>

      {rateLimits && (
        <>
          <h2>{t('usage.eyebrow')}</h2>
          <table className="widefat striped seeonwall-usage">
            <tbody>
              <UsageMeter label={t('usage.sessions')} used={rateLimits.usage.sessionsThisHour} limit={rateLimits.limits.sessionsPerHour} />
              <UsageMeter label={t('usage.photos')} used={rateLimits.usage.photosThisHour} limit={rateLimits.limits.photosPerHour} />
              <UsageMeter label={t('usage.views')} used={rateLimits.usage.viewsThisHour} limit={rateLimits.limits.viewsPerHour} />
              {/* The one meter windowed by month rather than hour (ADR 133) — the note below the
                  table is what tells the two apart. */}
              <UsageMeter label={t('usage.viewsMonthly')} used={rateLimits.usage.viewsThisMonth} limit={rateLimits.limits.viewsPerMonth} />
              <UsageMeter label={t('usage.downloads')} used={rateLimits.usage.downloadsThisHour} limit={rateLimits.limits.downloadsPerHour} />
            </tbody>
          </table>
          <p className="description">{t('usage.windowNote')}</p>
          {canUpgrade && <p className="description">{t('usage.upgradeHint')}</p>}
        </>
      )}

      <hr />

      <p className="description">
        <Trans i18nKey="footer.privacy" components={{ a: privacyLink }} />
      </p>

      <p>
        <button type="button" className="button-link button-link-delete" disabled={busy} onClick={handleDisconnect}>
          {t('footer.disconnect')}
        </button>
      </p>
    </>
  )
}
