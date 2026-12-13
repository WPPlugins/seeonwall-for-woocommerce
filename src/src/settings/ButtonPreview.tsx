import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { buttonTexts, colorReach, fullWidth } from '../buttonOptions'
import { ProductPagePreview } from '../setup/ProductPagePreview'
import { readableHere } from '../setup/preview'
import { usePreviewSample } from '../setup/usePreviewSample'
import type { ButtonSettings } from '../types'
import { Loading, Row } from '../ui'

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
function ButtonPreview({ settings }: { settings: ButtonSettings }) {
  const { t } = useTranslation()
  const config = window.seeonwallSettings
  const reach = colorReach(settings.buttonVariant)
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
  // Only the colours the chosen shape paints, from the same table as the fields.
  if (settings.bgColor && reach.background) attrs['data-bg-color'] = settings.bgColor
  if (settings.textColor) attrs['data-text-color'] = settings.textColor
  if (settings.borderColor && reach.border) attrs['data-border-color'] = settings.borderColor
  // The field holds a number. The storefront writes the unit, and the snippet copies the value
  // into a CSS custom property as it is.
  if (settings.borderRadius && reach.radius) attrs['data-border-radius'] = `${settings.borderRadius}px`
  if (settings.buttonVariant !== 'solid') attrs['data-button-variant'] = settings.buttonVariant
  if (fullWidth(settings)) attrs['data-button-width'] = 'full'
  for (const [lang, text] of Object.entries(buttonTexts(settings))) {
    if (text) attrs[`data-button-text-${lang}`] = text
  }
  // `data-match-button` is left out. Its selector ladder would copy a wp-admin button, not the theme's.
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
    <Row hidden={!painted}>
      <div className="seeonwall-preview">
        <div className="seeonwall-preview__stage" ref={stage}>
          <div key={key} className="seeonwall-button" {...attrs} />
        </div>
      </div>
    </Row>
  )
}

/** The merchant's choice of the product page preview on the Button tab. It is kept in this browser only. */
const ON_PAGE_KEY = 'seeonwall.buttonPreviewOnPage'

function readOnPage(): boolean {
  try {
    return localStorage.getItem(ON_PAGE_KEY) === '1'
  } catch {
    return false
  }
}

function writeOnPage(onPage: boolean) {
  try {
    if (onPage) localStorage.setItem(ON_PAGE_KEY, '1')
    else localStorage.removeItem(ON_PAGE_KEY)
  } catch {
    // Without storage, the choice applies until the page reloads.
  }
}

/**
 * The Button tab's preview: the button by itself, or a product page of the store with the button
 * as it is being edited. The product is looked up only for the page, because the lookup can build
 * the product index. A store with no product to show, or whose pages are on another address,
 * keeps the small preview.
 */
export function ButtonPagePreview({ settings }: { settings: ButtonSettings }) {
  const { t } = useTranslation()
  const [onPage, setOnPage] = useState(readOnPage)
  const sample = usePreviewSample(onPage)

  function choose(next: boolean) {
    setOnPage(next)
    writeOnPage(next)
  }

  const simple = (
    <table className="form-table" role="presentation">
      <tbody>
        <ButtonPreview settings={settings} />
      </tbody>
    </table>
  )

  function page() {
    if (sample === undefined) {
      return <Loading className="seeonwall-button-page-preview__loading" />
    }
    if (sample === null) return <>{simple}<p className="description">{t('setup.look.noProduct')}</p></>
    const frame = <ProductPagePreview sample={sample} look={settings} texts={buttonTexts(settings)} className="seeonwall-button-page-preview" />
    // A page on another address cannot be shown here. It opens in a tab, under the small preview.
    return readableHere(sample.url) ? frame : <>{simple}{frame}</>
  }

  return (
    <>
      <div className="seeonwall-button-page-preview__switch">
        <span id="seeonwall-preview-switch">{t('button.previewSwitch')}</span>
        <span className="button-group" role="group" aria-labelledby="seeonwall-preview-switch">
          <button type="button" className={`button${onPage ? '' : ' active'}`} aria-pressed={!onPage} onClick={() => choose(false)}>
            {t('button.previewButtonOnly')}
          </button>
          <button type="button" className={`button${onPage ? ' active' : ''}`} aria-pressed={onPage} onClick={() => choose(true)}>
            {t('button.previewOnPage')}
          </button>
        </span>
      </div>
      {onPage
        ? sample && <p className="description">{t('button.previewOnPageHelp', { name: sample.name })}</p>
        : <p className="description">{t(settings.buttonStyle === 'match' ? 'button.previewButtonOnlyMatchHelp' : 'button.previewButtonOnlyHelp')}</p>}
      {onPage ? page() : simple}
    </>
  )
}
