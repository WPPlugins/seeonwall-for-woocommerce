import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getProductPanel, saveProductPanel } from '../api'
import type { ProductRow } from '../types'
import type { Draft, SeeOnWallProductConfig } from '../product/types'
import { isDirty, serializeDraftSizes } from '../product/status'
import { ProductPanel } from '../product/ProductPanel'
import '../product/product.css'

export type QuickEditSection = 'image' | 'sizes' | 'frame'

/** The fields each section saves. The other fields of the product are not sent, so they are not changed. */
function sectionFields(section: QuickEditSection, draft: Draft) {
  if (section === 'image') {
    return {
      imageId: draft.image?.kind === 'library' ? String(draft.image.id) : '',
      imageUrl: draft.image?.kind === 'url' ? draft.image.url : '',
      inset: draft.inset,
    }
  }
  // The frame section only reads: it has no field.
  if (section === 'frame') return {}
  return {
    sizes: serializeDraftSizes(draft.sizes),
    mat: draft.mat,
    matColor: draft.mat ? draft.matColor : '',
  }
}

/**
 * One section of the product tab, edited from the Products list.
 *
 * Not a native <dialog>: showModal() puts the dialog in the top layer, above the wp.media
 * frame that the image section opens. The media frame then cannot get clicks.
 */
export function QuickEditDialog({ row, section, onClose, onSaved }: {
  row: ProductRow
  section: QuickEditSection
  onClose: () => void
  onSaved: (row: ProductRow) => void
}) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [config, setConfig] = useState<SeeOnWallProductConfig | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  const fetchConfig = useCallback(() => {
    getProductPanel(row.id).then(setConfig, () => setLoadFailed(true))
  }, [row.id])
  const retry = () => {
    setLoadFailed(false)
    fetchConfig()
  }

  useEffect(() => {
    fetchConfig()
    dialogRef.current?.focus()
  }, [fetchConfig])

  const dirty = config !== null && draft !== null && isDirty(config, draft)

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setSaveFailed(false)
    try {
      onSaved(await saveProductPanel(row.id, sectionFields(section, draft)))
      onClose()
    } catch {
      setSaveFailed(true)
      setSaving(false)
    }
  }

  const title = t(`products.quickEdit.${section}Title`, { name: row.name })

  return (
    <div
      className="seeonwall-quick-edit__backdrop"
      // A click outside closes only a dialog with nothing to lose.
      onMouseDown={(e) => { if (e.target === e.currentTarget && !dirty && !saving) onClose() }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="seeonwall-quick-edit"
        onKeyDown={(e) => { if (e.key === 'Escape' && !dirty && !saving) onClose() }}
      >
        <div className="seeonwall-try-it__header">
          <h2>{title}</h2>
        </div>
        <div className="seeonwall-quick-edit__body">
          {!config && !loadFailed && <p role="status"><span className="spinner is-active" aria-hidden="true" />{t('common.loading')}</p>}
          {loadFailed && (
            <div className="notice notice-error inline">
              <p role="alert">
                {t('products.quickEdit.loadFailed')}{' '}
                <button type="button" className="button-link" onClick={retry}>{t('common.retry')}</button>
              </p>
            </div>
          )}
          {/* product.css styles the panel under this id. The product screen is the only other page with it. */}
          {config && (
            <div id="seeonwall_product_data">
              <ProductPanel config={config} testMount={null} only={section} onDraft={setDraft} />
            </div>
          )}
        </div>
        {saveFailed && (
          <div className="notice notice-error inline">
            <p role="alert">{t('products.saveFailed', { name: row.name })}</p>
          </div>
        )}
        <div className="seeonwall-quick-edit__footer">
          <button type="button" className="button" onClick={onClose} disabled={saving}>{t('common.cancel')}</button>
          <button type="button" className="button button-primary" onClick={save} disabled={!dirty || saving}>
            {saving ? t('common.saving') : t('products.quickEdit.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
