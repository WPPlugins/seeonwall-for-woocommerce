import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { errorText, getButtonSettings, saveButtonSettings } from '../api'
import {
  ATTACHMENT_MODE_OPTIONS,
  BUTTON_STYLE_OPTIONS,
  BUTTON_TEXT_FIELDS,
  BUTTON_VARIANT_OPTIONS,
  CATALOGUE_ICON_POSITION_OPTIONS,
  CATALOGUE_PLACEMENT_OPTIONS,
  colorReach,
  IMAGE_SOURCE_OPTIONS,
  MAX_BUTTON_TEXT_LENGTH,
  MAX_FRAME_WIDTH_CM,
  POSITION_OPTIONS,
  POSTER_FIT_OPTIONS,
} from '../buttonOptions'
import { GalleryRuleFields } from '../GalleryRuleFields'
import { TargetingFields } from '../TargetingFields'
import type { ButtonSettings, CatalogueIconPosition, CataloguePlacement } from '../types'
import { ErrorNotice, Hint, Loading, LoadFailed, Notice, OptionSelect, Row, Section } from '../ui'
import { useAsync } from '../useAsync'
import { useExternalLink } from '../useExternalLink'
import { validateButtonSettings, validateTargets } from '../validation'
import { ButtonPagePreview } from './ButtonPreview'
import { CartNoteRow } from './CartNoteRow'

// Representative solid swatches for the integration snippet's actual CSS defaults (a gradient
// for the background, a semi-transparent border) — shown so the picker never opens on black,
// not sent anywhere unless the merchant actually changes them.
const DEFAULT_BG_SWATCH = '#c05a33'
const DEFAULT_TEXT_SWATCH = '#fffaf2'
const DEFAULT_BORDER_SWATCH = '#6c2d14'
const DEFAULT_RADIUS_PLACEHOLDER = '6'
/** Black, the frame colour the visualizer falls back to when none is set. */
const DEFAULT_FRAME_SWATCH = '#000000'

/** The six groups of button settings. Products › Rules and the Button tab show some each (ADR 323). */
type CustomizerSection = 'visibility' | 'size' | 'image' | 'button' | 'framing' | 'catalogue'

/** What each group of the form gets: the settings being edited, and how to change them. */
interface SectionProps {
  settings: ButtonSettings
  patch: (change: Partial<ButtonSettings>) => void
}

/** A colour picker with the Reset that clears it back to the snippet's own default. */
function ColorField({ id, value, fallback, disabled, onChange }: {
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

const VISIBILITY_HINTS: Record<ButtonSettings['attachmentMode'], string> = {
  all_with_dimensions: 'visibility.allWithSizeHint',
  custom_field: 'visibility.customFieldHint',
  targeted: 'visibility.targetedHint',
}

function VisibilitySection({ settings, patch }: SectionProps) {
  const { t } = useTranslation()
  return (
    <Section title={t('visibility.eyebrow')}>
      <Row label={t('visibility.label')} htmlFor="seeonwall-attachment-mode">
        <OptionSelect
          id="seeonwall-attachment-mode"
          value={settings.attachmentMode}
          options={ATTACHMENT_MODE_OPTIONS}
          onChange={(attachmentMode) => patch({ attachmentMode })}
        />
        <p className="description">
          <Trans
            i18nKey={VISIBILITY_HINTS[settings.attachmentMode]}
            components={{ code: <code /> }}
          />
        </p>
        {settings.attachmentMode === 'targeted' && (
          <TargetingFields categories={settings.targetCategories} tags={settings.targetTags} onChange={patch} />
        )}
      </Row>
      <Row>
        <label htmlFor="seeonwall-auto-setup">
          <input
            id="seeonwall-auto-setup"
            type="checkbox"
            checked={settings.autoSetup}
            onChange={(e) => patch({ autoSetup: e.target.checked })}
          />{' '}
          {t('visibility.autoSetup')}
        </label>
        <Hint text={t('visibility.autoSetupHint')} />
      </Row>
    </Section>
  )
}

function SizeSection({ settings, patch }: SectionProps) {
  const { t } = useTranslation()
  return (
    <Section title={t('size.eyebrow')}>
      <Row label={t('size.orderLabel')}>
        <div className="description">
          <p>{t('size.orderIntro')}</p>
          <ol className="seeonwall-size-order">
            <li>{t('size.orderList')}</li>
            <li>{t('size.orderVariations')}</li>
            <li>{t('size.orderPageField')}</li>
          </ol>
          <p>{t('size.orderNone')}</p>
          <p>
            <Trans i18nKey="size.pageFieldHint" components={{ code: <code /> }} />
          </p>
        </div>
      </Row>

      <Row label={t('size.selectorLabel')} htmlFor="seeonwall-size-selector">
        <input
          id="seeonwall-size-selector"
          type="text"
          className="regular-text"
          maxLength={200}
          placeholder={t('size.selectorPlaceholder')}
          value={settings.sizeSelector}
          onChange={(e) => patch({ sizeSelector: e.target.value })}
        />
        <p className="description">
          <Trans i18nKey="size.selectorHint" components={{ code: <code /> }} />
        </p>
      </Row>
    </Section>
  )
}

function ButtonLookSection({ settings, patch }: SectionProps) {
  const { t } = useTranslation()
  const reach = colorReach(settings.buttonVariant)
  // The hint covers the colour and radius fields, so it goes under the last one on screen.
  const lastField = reach.radius ? 'radius' : reach.border ? 'border' : 'text'
  const defaultsHint = <Hint text={t('button.defaultsHint')} />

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
  function changeMatchColors(matchColors: boolean) {
    patch({ matchColors, ...(matchColors ? { bgColor: '', textColor: '', borderColor: '' } : {}) })
  }

  return (
    <Section title={t('button.eyebrow')}>
      <Row label={t('button.position')} htmlFor="seeonwall-position">
        <OptionSelect id="seeonwall-position" value={settings.position} options={POSITION_OPTIONS} onChange={(position) => patch({ position })} />
        <p className="description">
          <Trans
            i18nKey={settings.position === 'manual' ? 'button.positionManualHint' : 'button.positionHint'}
            components={{ code: <code /> }}
          />
        </p>
      </Row>

      <Row label={t('button.style')} htmlFor="seeonwall-style">
        <OptionSelect id="seeonwall-style" value={settings.buttonStyle} options={BUTTON_STYLE_OPTIONS} onChange={(buttonStyle) => patch({ buttonStyle })} />
        <Hint text={t('button.styleHint')} />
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
              onChange={(e) => changeMatchColors(e.target.checked)}
            />{' '}
            {t('button.matchColors')}
          </label>
          <Hint text={t('button.matchColorsHint')} />
        </Row>
      )}

      <Row label={t('button.shape')} htmlFor="seeonwall-shape">
        <OptionSelect id="seeonwall-shape" value={settings.buttonVariant} options={BUTTON_VARIANT_OPTIONS} onChange={(buttonVariant) => patch({ buttonVariant })} />
        <Hint text={t('button.shapeHint')} />
      </Row>

      {/* The storefront writes it under the default style only: a matched button takes the width
          of the theme's button, and the icon stays square. */}
      {settings.buttonStyle === 'brand' && settings.buttonVariant !== 'icon' && (
        <Row>
          <label htmlFor="seeonwall-full-width">
            <input
              id="seeonwall-full-width"
              type="checkbox"
              checked={settings.buttonWidth === 'full'}
              onChange={(e) => patch({ buttonWidth: e.target.checked ? 'full' : 'auto' })}
            />{' '}
            {t('button.fullWidth')}
          </label>
          <Hint text={t('button.fullWidthHint')} />
        </Row>
      )}

      {/* Only the colour fields the chosen shape can use. The plugin's PHP drops the matching
          attributes, so a field kept on screen here would be a picker the merchant can move
          while the storefront button never changes. */}
      {reach.background && (
        <Row label={t('button.bgColor')} htmlFor="seeonwall-bg-color">
          <ColorField id="seeonwall-bg-color" value={settings.bgColor} fallback={DEFAULT_BG_SWATCH} onChange={(bgColor) => patch({ bgColor })} />
        </Row>
      )}

      {/* Never hidden: every shape uses the text colour. */}
      <Row label={t('button.textColor')} htmlFor="seeonwall-text-color">
        <ColorField id="seeonwall-text-color" value={settings.textColor} fallback={DEFAULT_TEXT_SWATCH} onChange={(textColor) => patch({ textColor })} />
        {lastField === 'text' && defaultsHint}
      </Row>

      {reach.border && (
        <Row label={t('button.borderColor')} htmlFor="seeonwall-border-color">
          <ColorField id="seeonwall-border-color" value={settings.borderColor} fallback={DEFAULT_BORDER_SWATCH} onChange={(borderColor) => patch({ borderColor })} />
          {lastField === 'border' && defaultsHint}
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
            onChange={(e) => patch({ borderRadius: e.target.value })}
          />
          {defaultsHint}
        </Row>
      )}
    </Section>
  )
}

/**
 * Fields most shops never touch, so they start folded. Open when this shop already overrides a
 * label, so the values are not behind a fold nobody was told to open. Read once, at mount:
 * otherwise the section closes on a merchant who just cleared the last field.
 */
function ButtonTextFields({ settings, patch }: SectionProps) {
  const { t } = useTranslation()
  const [open] = useState(() => BUTTON_TEXT_FIELDS.some(({ key }) => settings[key]))
  return (
    <details open={open} className="seeonwall-fold">
      <summary>{t('button.textHeading')}</summary>
      <Hint text={t('button.textHint')} />
      <table className="form-table" role="presentation">
        <tbody>
          {BUTTON_TEXT_FIELDS.map(({ key, labelKey, placeholder }) => (
            <Row key={key} label={t(labelKey)} htmlFor={`seeonwall-${key}`}>
              <input
                id={`seeonwall-${key}`}
                type="text"
                className="regular-text"
                maxLength={MAX_BUTTON_TEXT_LENGTH}
                placeholder={placeholder}
                value={settings[key]}
                onChange={(e) => patch({ [key]: e.target.value })}
              />
            </Row>
          ))}
        </tbody>
      </table>
    </details>
  )
}

function PreviewCartSection({ settings, patch }: SectionProps) {
  const { t } = useTranslation()
  return (
    <Section title={t('button.previewCartHeading')}>
      <Row>
        <label htmlFor="seeonwall-preview-cart">
          <input
            id="seeonwall-preview-cart"
            type="checkbox"
            checked={settings.previewCart}
            onChange={(e) => patch({ previewCart: e.target.checked })}
          />{' '}
          {t('button.previewCart')}
        </label>
        <Hint text={t('button.previewCartHint')} />
      </Row>
      {settings.previewCart && <CartNoteRow />}
    </Section>
  )
}

function ImageSection({ settings, patch }: SectionProps) {
  const { t } = useTranslation()
  return (
    <Section title={t('image.eyebrow')}>
      <Row label={t('image.label')} htmlFor="seeonwall-image-source">
        <OptionSelect id="seeonwall-image-source" value={settings.imageSource} options={IMAGE_SOURCE_OPTIONS} onChange={(imageSource) => patch({ imageSource })} />
        <p className="description">
          <Trans
            i18nKey={settings.imageSource === 'custom_field' ? 'image.customFieldHint' : 'image.firstImageHint'}
            components={{ code: <code /> }}
          />
        </p>
      </Row>
      <Row label={t('image.galleryLabel')} htmlFor="seeonwall-gallery-image" hidden={settings.imageSource === 'custom_field'}>
        <GalleryRuleFields id="seeonwall-gallery-image" value={settings.galleryImage} onChange={(galleryImage) => patch({ galleryImage })} />
      </Row>
      <Row label={t('image.fitLabel')} htmlFor="seeonwall-poster-fit">
        <OptionSelect id="seeonwall-poster-fit" value={settings.posterFit} options={POSTER_FIT_OPTIONS} onChange={(posterFit) => patch({ posterFit })} />
        <p className="description">
          {t({ auto: 'image.fitAutoHint', cover: 'image.fitCoverHint', stretch: 'image.fitStretchHint' }[settings.posterFit])}
        </p>
      </Row>
    </Section>
  )
}

function FramingSection({ settings, patch }: SectionProps) {
  const { t } = useTranslation()
  const link = useExternalLink()
  return (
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
          onChange={(e) => patch({ frameDefaultCm: e.target.value })}
        />
      </Row>

      <Row label={t('button.frameColor')} htmlFor="seeonwall-frame-color">
        <ColorField
          id="seeonwall-frame-color"
          value={settings.frameDefaultColor}
          fallback={DEFAULT_FRAME_SWATCH}
          /* Parsed, not truthiness: "0" is a non-empty string but means no frame. */
          disabled={!(parseFloat(settings.frameDefaultCm) > 0)}
          onChange={(frameDefaultColor) => patch({ frameDefaultColor })}
        />
        {/* The frame catalogue has no editor here. The plugin reaches the admin portal through
            the single sign-on bridge, and a second editor in PHP is a second set of rules to
            keep the same as the first (ADR 162). */}
        <p className="description">
          {t('button.framePresetsHint')}{' '}
          <button type="button" className="button-link" disabled={link.opening !== null} onClick={() => link.openDashboard('/frames')}>
            {t('button.framePresetsCta')}
          </button>
        </p>
        {link.error && <ErrorNotice>{link.error}</ErrorNotice>}
      </Row>
    </Section>
  )
}

function CatalogueSection({ settings, patch, subscriptionTier }: SectionProps & { subscriptionTier: string | null }) {
  const { t } = useTranslation()
  // The backend gives the fast wall preview to Basic and above only (ADR 175). A merchant on
  // Free who turned a placement on would get nothing on the storefront and no reason for it,
  // so the placements wait behind the plan notice, exactly as the Shopify app does.
  const tierKnown = subscriptionTier !== null
  const planIncludes = tierKnown && subscriptionTier !== 'FREE'
  const placements = settings.cataloguePlacements ?? []
  const position = settings.catalogueIconPosition ?? 'top_right'

  /** Turn one listing on or off, keeping the table's order so the saved list reads the same every time. */
  function togglePlacement(placement: CataloguePlacement, enabled: boolean) {
    patch({
      cataloguePlacements: CATALOGUE_PLACEMENT_OPTIONS.map((opt) => opt.value).filter((value) =>
        value === placement ? enabled : placements.includes(value),
      ),
    })
  }

  return (
    <Section title={t('cataloguePreview.heading')} description={t('cataloguePreview.help')}>
      <Row label={t('cataloguePreview.placement')}>
        {tierKnown && !planIncludes && (
          <Notice kind="warning">
            <p>{t('cataloguePreview.planRequired')}</p>
          </Notice>
        )}
        <fieldset>
          <legend className="screen-reader-text">{t('cataloguePreview.placement')}</legend>
          {CATALOGUE_PLACEMENT_OPTIONS.map((opt) => (
            <label key={opt.value} htmlFor={`seeonwall-catalogue-${opt.value}`} className="seeonwall-checkbox">
              <input
                id={`seeonwall-catalogue-${opt.value}`}
                type="checkbox"
                checked={placements.includes(opt.value)}
                disabled={tierKnown && !planIncludes}
                onChange={(e) => togglePlacement(opt.value, e.target.checked)}
              />{' '}
              {t(opt.labelKey)}
            </label>
          ))}
        </fieldset>
        <Hint text={t('cataloguePreview.placementHint')} />
        {/* What a preview costs, beside the switch that spends it (ADR 175). The meters are on
            the Plan & usage tab. Free cannot turn a placement on, so it gets the plan notice. */}
        {planIncludes && <Hint text={t('cataloguePreview.quotaShared')} />}
      </Row>

      <Row label={t('cataloguePreview.iconPosition')} htmlFor="seeonwall-catalogue-position">
        <OptionSelect
          id="seeonwall-catalogue-position"
          value={position}
          options={CATALOGUE_ICON_POSITION_OPTIONS}
          disabled={tierKnown && !planIncludes}
          onChange={(catalogueIconPosition) => patch({ catalogueIconPosition })}
        />
        <Hint text={t('cataloguePreview.iconPositionHint')} />
        <CardDiagram position={position} />
      </Row>
    </Section>
  )
}

// The server expects a bare digit string for borderRadius, but stores it with "px". So the form
// never holds the "20px" form, which the number input cannot show and is_numeric() rejects.
function normalize(settings: ButtonSettings): ButtonSettings {
  return { ...settings, borderRadius: settings.borderRadius.replace(/px$/, '') }
}

interface FormOptions {
  /**
   * Which groups this form shows. The settings are one option and one save, whichever tab the
   * merchant is on: a form posts every field, edited or not, so a save from the Button tab never
   * clears what Products › Rules holds.
   */
  sections: CustomizerSection[]
  /**
   * The plan the store is on, for the fast wall preview gate (ADR 175). `null` while the account
   * loads or when it could not: unknown is not Free, so the placements stay editable and no plan
   * notice appears until the tier is known.
   */
  subscriptionTier?: string | null
}

function ButtonCustomizer({ initial, sections, subscriptionTier = null }: FormOptions & { initial: ButtonSettings }) {
  const { t } = useTranslation()
  const [settings, setSettings] = useState(() => normalize(initial))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const show = (section: CustomizerSection) => sections.includes(section)

  function patch(change: Partial<ButtonSettings>) {
    setSettings((current) => ({ ...current, ...change }))
    setSaved(false)
  }

  async function handleSave() {
    // The category and tag lists are only on the form with the visibility section. Another form
    // must not refuse to save for an error that it does not show (ADR 361).
    const targets = show('visibility') && settings.attachmentMode === 'targeted' ? validateTargets(settings.targetCategories, settings.targetTags) : null
    const invalid = targets ? { key: targets } : validateButtonSettings(settings)
    if (invalid) {
      setError(t(invalid.key, invalid.fieldKey ? { field: t(invalid.fieldKey) } : undefined))
      return
    }
    setBusy(true)
    setError(null)
    try {
      setSettings(normalize(await saveButtonSettings(settings)))
      setSaved(true)
    } catch (err) {
      setError(errorText(err, t('errors.saveButtonSettings')))
    } finally {
      setBusy(false)
    }
  }

  const fields = { settings, patch }
  return (
    // Wraps the whole form so the sticky Save below unpins at the end of it, rather than
    // riding over the sections that follow.
    <div className="seeonwall-form">
      {show('visibility') && <VisibilitySection {...fields} />}
      {show('size') && <SizeSection {...fields} />}
      {show('button') && (
        <>
          <ButtonPagePreview settings={settings} />
          <ButtonLookSection {...fields} />
          <ButtonTextFields {...fields} />
          <PreviewCartSection {...fields} />
        </>
      )}
      {show('image') && <ImageSection {...fields} />}
      {show('framing') && <FramingSection {...fields} />}
      {show('catalogue') && <CatalogueSection {...fields} subscriptionTier={subscriptionTier} />}

      {error && <ErrorNotice>{error}</ErrorNotice>}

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

/** Loads the button settings, then shows the groups of the form that this view edits. */
export function ButtonSettingsForm(options: FormOptions) {
  const { t } = useTranslation()
  const { state, retry } = useAsync(getButtonSettings)

  if (state.status === 'loading') return <Loading />
  if (state.status === 'failed') return <LoadFailed message={t('errors.loadButtonSettings')} onRetry={retry} />
  return <ButtonCustomizer initial={state.data} {...options} />
}
