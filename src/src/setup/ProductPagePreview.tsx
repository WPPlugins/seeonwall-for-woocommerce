import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ButtonPosition, ButtonSettings, SetupProduct } from '../types'
import { Notice } from '../ui'
import { PreviewFrame } from './PreviewFrame'
import { previewUrl, readableHere, type MountLook, type PreviewResult } from './preview'

type Look = Pick<ButtonSettings, 'position' | 'buttonStyle' | 'matchColors' | 'buttonVariant' | 'buttonWidth' | 'bgColor' | 'textColor' | 'borderColor' | 'borderRadius'>

type Frame = { position: ButtonPosition; url: string }

/**
 * A product page of the store with the button in the look being edited (ADR 320), for the setup
 * wizard and the Button tab.
 *
 * The style, the shape and the colours change on the page that is shown (PreviewFrame `look`).
 * Only a new position needs a new page: it loads in the background and replaces the shown one as
 * soon as its button is drawn, so the preview never goes blank.
 */
export function ProductPagePreview({ sample, look, texts, className }: {
  sample: SetupProduct
  look: Look
  /** The button text per language code. Without it, the page keeps the saved text. */
  texts?: Record<string, string>
  className?: string
}) {
  const { t } = useTranslation()
  const config = window.seeonwallSettings
  const nonce = config.previewNonce ?? ''
  const urlFor = (position: ButtonPosition) => previewUrl(sample.url, nonce, {
    position,
    buttonStyle: look.buttonStyle,
    matchColors: look.matchColors,
    buttonVariant: look.buttonVariant,
  })
  const [shown, setShown] = useState<Frame>(() => ({ position: look.position, url: urlFor(look.position) }))
  const [pending, setPending] = useState<Frame | null>(null)
  const [results, setResults] = useState<Partial<Record<ButtonPosition, PreviewResult>>>({})
  const result = results[shown.position] ?? null

  // A new position asks for a new page; going back to the shown one cancels it. Adjusted during
  // render, as React advises for state that follows a prop.
  if (look.position !== shown.position && pending?.position !== look.position) {
    setPending({ position: look.position, url: urlFor(look.position) })
  } else if (look.position === shown.position && pending) {
    setPending(null)
  }

  const mountLook: MountLook = {
    buttonStyle: look.buttonStyle,
    matchColors: look.matchColors,
    buttonVariant: look.buttonVariant,
    buttonWidth: look.buttonWidth,
    bgColor: look.bgColor,
    textColor: look.textColor,
    borderColor: look.borderColor,
    borderRadius: look.borderRadius,
    texts,
  }

  function promote(frame: Frame) {
    setShown((now) => (now.position === frame.position ? now : frame))
    setPending((now) => (now && now.position === frame.position ? null : now))
  }

  if (!readableHere(sample.url)) {
    return <p><a className="button" href={urlFor(look.position)} target="_blank" rel="noopener noreferrer">{t('setup.look.openInTab')}</a></p>
  }

  return (
    <div className={`seeonwall-setup__preview ${className ?? ''}`}>
      {/* One keyed list: the frame that loaded in the background is the frame that is then
          shown, so a change never loads the page twice. */}
      {[shown, ...(pending ? [pending] : [])].map((frame) => (
        <PreviewFrame
          key={frame.position}
          url={frame.url}
          productUrl={sample.url}
          title={t('setup.look.frameTitle', { name: sample.name })}
          hidden={frame.position !== shown.position}
          look={mountLook}
          onDrawn={() => promote(frame)}
          onResult={(r) => {
            promote(frame)
            setResults((now) => ({ ...now, [frame.position]: r }))
          }}
        />
      ))}
      {pending && (
        <div className="seeonwall-setup__updating">
          <p role="status" className="seeonwall-setup__updating-label">
            <span className="spinner is-active" aria-hidden="true" />
            {t('setup.look.updating')}
          </p>
        </div>
      )}
      {result?.kind === 'absent' && look.position !== 'manual' && (
        <Notice kind="warning">
          <p>{t('setup.look.notInSpot')}</p>
          <p>{config.blockTheme && config.siteEditorUrl
            ? <>{t('setup.look.blockTheme')} <a href={config.siteEditorUrl}>{t('setup.look.openSiteEditor')}</a></>
            : t('setup.look.tryAnother')}</p>
        </Notice>
      )}
    </div>
  )
}
