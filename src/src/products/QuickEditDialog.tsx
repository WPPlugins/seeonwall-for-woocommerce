import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { getProductPanel, saveProductPanel } from '../api'
import type { ProductRow } from '../types'
import type { Draft, SeeOnWallProductConfig } from '../product/types'
import { initialDraft, isDirty, serializeDraftSizes } from '../product/status'
import { ProductPanel } from '../product/ProductPanel'
import '../product/product.css'

export type QuickEditSection = 'image' | 'sizes' | 'frame'

/**
 * The fields of the sections that changed. The fields of a section that did not change are not
 * sent, so they are not changed: the merchant can switch between the sections and save once.
 */
function changedFields(config: SeeOnWallProductConfig, draft: Draft) {
  const saved = initialDraft(config)
  const image = isDirty(config, { ...saved, image: draft.image, inset: draft.inset })
  const sizes = isDirty(config, { ...saved, sizes: draft.sizes, mat: draft.mat, matColor: draft.matColor })
  return {
    ...(image && {
      imageId: draft.image?.kind === 'library' ? String(draft.image.id) : '',
      imageUrl: draft.image?.kind === 'url' ? draft.image.url : '',
      inset: draft.inset,
    }),
    ...(sizes && {
      sizes: serializeDraftSizes(draft.sizes),
      mat: draft.mat,
      matColor: draft.mat ? draft.matColor : '',
    }),
  }
}

/** The sections a merchant can switch between in one dialog. The frame section stands alone. */
const EDIT_SECTIONS = [
  { section: 'image', labelKey: 'product.image.title' },
  { section: 'sizes', labelKey: 'product.sizes.title' },
] as const

/**
 * One section of the product tab, edited from the Products list. The frame section only shows
 * the frame: it has no field, so it has Close and no Save.
 *
 * Not a native <dialog>: showModal() puts the dialog in the top layer, above the wp.media
 * frame that the image section opens. The media frame then cannot get clicks.
 */
export function QuickEditDialog({ row, section, issues = [], onClose, onNext, onSaved }: {
  row: ProductRow
  section: QuickEditSection
  /** What the Status column says is wrong with the product, as it was when the dialog opened. */
  issues?: string[]
  onClose: () => void
  /** Opens the next product with an issue. Not given when there is none. */
  onNext?: () => void
  onSaved: (row: ProductRow) => void
}) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [config, setConfig] = useState<SeeOnWallProductConfig | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  // The panel stays mounted when this changes, so the draft keeps the edits of both sections.
  const [current, setCurrent] = useState(section)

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

  const save = async (then: () => void) => {
    if (!draft || !config) return
    setSaving(true)
    setSaveFailed(false)
    try {
      onSaved(await saveProductPanel(row.id, changedFields(config, draft)))
      then()
    } catch {
      setSaveFailed(true)
      setSaving(false)
    }
  }

  const title = t(`products.quickEdit.${current}Title`, { name: row.name })

  /** The arrow keys, Home and End move to a tab and open it, as the WAI-ARIA tabs pattern says. */
  const moveTab = (e: React.KeyboardEvent) => {
    const at = EDIT_SECTIONS.findIndex((tab) => tab.section === current)
    const last = EDIT_SECTIONS.length - 1
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = EDIT_SECTIONS[to].section
    setCurrent(next)
    document.getElementById(`seeonwall-quick-edit-tab-${next}`)?.focus()
  }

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
          {issues.length > 0 && section !== 'frame' && (
            <div className="notice notice-warning inline">
              <ul>{issues.map((text) => <li key={text}>{text}</li>)}</ul>
            </div>
          )}
          {!config && !loadFailed && <p role="status"><span className="spinner is-active" aria-hidden="true" />{t('common.loading')}</p>}
          {loadFailed && (
            <div className="notice notice-error inline">
              <p role="alert">
                {t('products.quickEdit.loadFailed')}{' '}
                <button type="button" className="button-link" onClick={retry}>{t('common.retry')}</button>
              </p>
            </div>
          )}
          {config && section !== 'frame' && (
            <nav className="nav-tab-wrapper seeonwall-quick-edit__tabs" role="tablist" aria-label={row.name} onKeyDown={moveTab}>
              {EDIT_SECTIONS.map((tab) => (
                <button
                  key={tab.section}
                  id={`seeonwall-quick-edit-tab-${tab.section}`}
                  type="button"
                  role="tab"
                  aria-selected={current === tab.section}
                  aria-controls="seeonwall-quick-edit-panel"
                  // One Tab stop for the list; the arrow keys move between the tabs.
                  tabIndex={current === tab.section ? 0 : -1}
                  className={`nav-tab${current === tab.section ? ' nav-tab-active' : ''}`}
                  onClick={() => setCurrent(tab.section)}
                >
                  {t(tab.labelKey)}
                </button>
              ))}
            </nav>
          )}
          {/* product.css styles the panel under this id. The product screen is the only other page with it. */}
          {config && (
            <div id="seeonwall_product_data">
              <div
                id="seeonwall-quick-edit-panel"
                role={section === 'frame' ? undefined : 'tabpanel'}
                aria-labelledby={section === 'frame' ? undefined : `seeonwall-quick-edit-tab-${current}`}
              >
                <ProductPanel config={config} testMount={null} only={current} onDraft={setDraft} />
              </div>
            </div>
          )}
        </div>
        {saveFailed && (
          <div className="notice notice-error inline">
            <p role="alert">{t('products.saveFailed', { name: row.name })}</p>
          </div>
        )}
        <div className="seeonwall-quick-edit__footer">
          {section === 'frame' ? (
            <button type="button" className="button button-primary" onClick={onClose}>{t('common.close')}</button>
          ) : (
            <>
              <button type="button" className="button" onClick={onClose} disabled={saving}>{t('common.cancel')}</button>
              {/* With nothing changed, this skips to the next product without a save. */}
              {onNext && (
                <button type="button" className="button" onClick={() => (dirty ? save(onNext) : onNext())} disabled={saving}>
                  {t(dirty ? 'products.quickEdit.saveAndNext' : 'products.quickEdit.next')}
                </button>
              )}
              <button type="button" className="button button-primary" onClick={() => save(onClose)} disabled={!dirty || saving}>
                {saving ? t('common.saving') : t('products.quickEdit.save')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
