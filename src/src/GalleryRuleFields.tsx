import { useTranslation } from 'react-i18next'
import { GALLERY_LABELS, GALLERY_NAMED, isGalleryRule } from './galleryRule'

/**
 * The rule picker. A position is the value itself, so a position being typed can be invalid;
 * the caller checks it with {@link isGalleryRule} before it saves.
 */
export function GalleryRuleFields({ id, value, includeFirst = true, onChange }: {
  id: string
  value: string
  /** False where the question is already "not the first image". */
  includeFirst?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const rule = GALLERY_NAMED.includes(value) ? value : 'nth'
  const invalid = rule === 'nth' && !isGalleryRule(value)
  return (
    <>
      <select id={id} value={rule} onChange={(e) => onChange(e.target.value === 'nth' ? '2' : e.target.value)}>
        {includeFirst && <option value="first">{t(GALLERY_LABELS.first)}</option>}
        <option value="nth">{t('image.galleryNth')}</option>
        <option value="last">{t(GALLERY_LABELS.last)}</option>
        <option value="aspect">{t(GALLERY_LABELS.aspect)}</option>
      </select>
      {rule === 'nth' && (
        <>
          {' '}
          <label htmlFor={`${id}-position`}>{t('image.galleryPositionLabel')}</label>{' '}
          <input
            id={`${id}-position`}
            type="number"
            className="small-text"
            min={1}
            max={999}
            value={value}
            aria-invalid={invalid}
            aria-describedby={`${id}-position-help`}
            onChange={(e) => onChange(e.target.value.trim())}
          />
        </>
      )}
      <p id={`${id}-position-help`} className="description">
        {t(rule === 'nth' ? 'image.galleryPositionHelp' : rule === 'aspect' ? 'image.galleryAspectHelp' : 'image.galleryHelp')}
      </p>
      {invalid && <p className="description seeonwall-setup__error" role="alert">{t('errors.invalidGalleryPosition')}</p>}
    </>
  )
}
