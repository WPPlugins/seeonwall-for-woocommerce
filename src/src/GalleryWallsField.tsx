import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogueKnown, type GalleryWallsChange, type GalleryWallsState } from './api'
import { Notice } from './ui'

interface Props {
  value: GalleryWallsState
  disabled: boolean
  onChange: (change: GalleryWallsChange) => void
}

/**
 * The gallery walls switch (ADR 294). The Settings tab and the setup wizard show it. When gallery
 * walls go on with More artworks off, it asks to turn More artworks on (ADR 360).
 */
export function GalleryWallsField({ value, disabled, onChange }: Props) {
  const { t } = useTranslation()
  const [askCatalogue, setAskCatalogue] = useState(false)

  return (
    <>
      <p>
        <label>
          <input
            type="checkbox"
            checked={value.enabled}
            disabled={disabled}
            onChange={(e) => {
              setAskCatalogue(e.target.checked && catalogueKnown(value) && !value.catalogue)
              onChange({ enabled: e.target.checked })
            }}
          />{' '}
          {t('gallery.toggle')}
        </label>
      </p>
      <p className="description">{t('gallery.help', { count: value.maxPostersPerWall })}</p>
      {value.enabled && <p className="description">{t('gallery.offNote')}</p>}
      {/* Shows after the save: a failed save leaves gallery walls off. */}
      {askCatalogue && value.enabled && value.catalogue === false && (
        <Notice kind="info">
          <p><strong>{t('gallery.askCatalogue')}</strong> {t('gallery.askCatalogueBody')}</p>
          <p>
            <button
              type="button"
              className="button button-primary"
              disabled={disabled}
              onClick={() => { setAskCatalogue(false); onChange({ catalogue: true }) }}
            >
              {t('gallery.askCatalogueYes')}
            </button>{' '}
            <button type="button" className="button" onClick={() => setAskCatalogue(false)}>{t('gallery.askCatalogueNo')}</button>
          </p>
        </Notice>
      )}
    </>
  )
}

/** The More artworks switch (ADR 360). The caller shows it only when [catalogueKnown]. */
export function CatalogueField({ value, disabled, onChange }: Props) {
  const { t } = useTranslation()
  return (
    <>
      <p>
        <label>
          <input type="checkbox" checked={value.catalogue ?? false} disabled={disabled} onChange={(e) => onChange({ catalogue: e.target.checked })} />{' '}
          {t('gallery.catalogueToggle')}
        </label>
      </p>
      <p className="description">{t('gallery.catalogueHelp')}</p>
    </>
  )
}
