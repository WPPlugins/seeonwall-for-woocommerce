import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, applyInsetCheck, ignoreInsetCheck, listInsetChecks, type InsetCheck } from '../api'
import { parsePosterInset } from '../product/shared/posterInset'
import { ErrorNotice, Notice } from '../ui'
import { CroppedImage } from './CroppedImage'

/** The reason codes of ADR 271 that have their own text. Another code gets the general text. */
const REASONS = ['angled_only', 'details_only', 'several_artworks', 'other_product', 'partly_hidden', 'rectangle_check']

type Action = 'apply' | 'ignore'

/** True when the product has an Apply button. */
function canApply(item: InsetCheck) {
  return item.result === 'needs_inset' && parsePosterInset(item.suggestedInset) !== null && item.apply === 'ok'
}

/** The longest side of each image of the before and after hover, in px. */
const COMPARE_PX = 240

/**
 * The products that the previews show wrongly, because the image is a mockup with no artwork
 * area or shows no straight artwork (ADR 333). Apply writes the suggested area to the product.
 * Ignore removes a product from the list for good. `onCount` gets the length of the list.
 */
export function PreviewFixesPage({ onCount }: { onCount: (count: number) => void }) {
  const { t } = useTranslation()
  const [items, setItems] = useState<InsetCheck[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState<{ id: string; action: Action } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  // Apply all and Ignore all run one product after the other.
  const [bulk, setBulk] = useState<Action | null>(null)
  const locked = busy !== null || bulk !== null

  useEffect(() => {
    let cancelled = false
    listInsetChecks()
      .then(({ items: list }) => { if (!cancelled) setItems(list) })
      .catch(() => { if (!cancelled) setLoadFailed(true) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (items) onCount(items.length)
  }, [items, onCount])

  /**
   * Applies or ignores one product. Returns null when it is done, else the error text. The text
   * is empty when the row itself now says why the product cannot apply.
   */
  async function act(item: InsetCheck, action: Action): Promise<string | null> {
    try {
      if (action === 'apply') await applyInsetCheck(item.id)
      else await ignoreInsetCheck(item.id)
      setItems((current) => current?.filter((i) => i.id !== item.id) ?? null)
      return null
    } catch (err) {
      if (action === 'ignore') return t('previewFixes.ignoreFailed')
      if (err instanceof ApiError && err.status === 409 && (err.code === 'not_found' || err.code === 'image_changed')) {
        // The product changed since the list loaded.
        setItems((current) => current?.map((i) => (i.id === item.id ? { ...i, apply: err.code as InsetCheck['apply'] } : i)) ?? null)
        return ''
      }
      return t('previewFixes.applyFailed')
    }
  }

  async function run(item: InsetCheck, action: Action) {
    setBusy({ id: item.id, action })
    setError(null)
    setSuccess(null)
    try {
      const failed = await act(item, action)
      if (failed) setError(failed)
      else if (failed === null && action === 'apply') setSuccess(t('previewFixes.applied'))
    } finally {
      setBusy(null)
    }
  }

  async function runAll(action: Action) {
    if (!items) return
    if (!window.confirm(t(action === 'apply' ? 'previewFixes.applyAllConfirm' : 'previewFixes.ignoreAllConfirm'))) return
    const targets = action === 'apply' ? items.filter(canApply) : items
    setBulk(action)
    setError(null)
    setSuccess(null)
    let changed = 0
    let failed = 0
    try {
      for (const item of targets) {
        const result = await act(item, action)
        if (result === null) changed++
        // An empty text: the row now says why the product cannot apply, and it has no Apply button.
        else if (result) failed++
      }
    } finally {
      setBulk(null)
    }
    if (changed > 0) setSuccess(t(action === 'apply' ? 'previewFixes.bulkApplied' : 'previewFixes.bulkIgnored', { count: changed }))
    if (failed > 0) setError(t('previewFixes.bulkFailed', { count: failed }))
  }

  return (
    <div className="seeonwall-fixes">
      <h2>{t('previewFixes.title')}</h2>
      <p>{t('previewFixes.intro')}</p>
      {loadFailed && <ErrorNotice>{t('previewFixes.error')}</ErrorNotice>}
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {success && <Notice kind="success"><p role="status">{success}</p></Notice>}
      {items && items.length > 1 && (
        <p className="seeonwall-fixes__actions">
          {items.some(canApply) && (
            <button type="button" className="button button-primary" disabled={locked} onClick={() => void runAll('apply')}>
              {bulk === 'apply' ? t('previewFixes.applying') : t('previewFixes.applyAll')}
            </button>
          )}
          <button type="button" className="button" disabled={locked} onClick={() => void runAll('ignore')}>
            {bulk === 'ignore' ? t('previewFixes.ignoring') : t('previewFixes.ignoreAll')}
          </button>
        </p>
      )}

      <table className="wp-list-table widefat fixed striped seeonwall-fixes__table">
        <thead>
          <tr>
            <th scope="col" className="seeonwall-fixes__col-image">{t('products.colImage')}</th>
            <th scope="col" className="column-primary">{t('products.colProduct')}</th>
          </tr>
        </thead>
        <tbody>
          {items === null && !loadFailed && <tr className="no-items"><td colSpan={2}>{t('common.loading')}</td></tr>}
          {items?.length === 0 && <tr className="no-items"><td colSpan={2}>{t('previewFixes.empty')}</td></tr>}
          {items?.map((item) => {
            const inset = item.result === 'needs_inset' ? parsePosterInset(item.suggestedInset) : null
            const reason = REASONS.includes(item.reason ?? '') ? item.reason : 'other'
            const working = (action: Action) => busy?.id === item.id && busy.action === action
            return (
              <tr key={item.id}>
                <td className="seeonwall-fixes__col-image">
                  {/* The suggested area is drawn on the image, so the merchant sees what it keeps.
                      A hover shows the image before and after the cut. */}
                  <div className="seeonwall-fixes__thumb-wrap">
                    <div className="seeonwall-fixes__thumb">
                      <img src={item.posterUrl} alt="" loading="lazy" />
                      {inset && (
                        <span
                          className="seeonwall-fixes__area"
                          aria-hidden="true"
                          style={{ left: `${inset.left}%`, top: `${inset.top}%`, width: `${inset.width}%`, height: `${inset.height}%` }}
                        />
                      )}
                    </div>
                    {inset && (
                      <div className="seeonwall-fixes__compare" aria-hidden="true">
                        <div>
                          <strong>{t('previewFixes.beforeAfter.before')}</strong>
                          <img src={item.posterUrl} alt="" loading="lazy" />
                        </div>
                        <div>
                          <strong>{t('previewFixes.beforeAfter.after')}</strong>
                          <CroppedImage src={item.posterUrl} inset={inset} maxPx={COMPARE_PX} />
                        </div>
                      </div>
                    )}
                  </div>
                </td>
                <td className="column-primary">
                  <strong>{item.posterTitle ?? item.productPageUrl ?? item.posterUrl}</strong>
                  {item.result === 'needs_inset'
                    ? <p>{t('previewFixes.needsInset')}</p>
                    : <p>{t(`previewFixes.notArtwork.${reason}`)}</p>}
                  {inset && item.apply !== 'ok' && <p className="description">{t(`previewFixes.applyBlocked.${item.apply}`)}</p>}
                  <p className="seeonwall-fixes__actions">
                    {canApply(item) && (
                      <button type="button" className="button button-primary" disabled={locked} onClick={() => void run(item, 'apply')}>
                        {working('apply') ? t('previewFixes.applying') : t('previewFixes.apply')}
                      </button>
                    )}
                    {item.editUrl && <a className="button" href={item.editUrl}>{t('previewFixes.openProduct')}</a>}
                    <button type="button" className="button-link" disabled={locked} onClick={() => void run(item, 'ignore')}>
                      {t('previewFixes.ignore')}
                    </button>
                  </p>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
