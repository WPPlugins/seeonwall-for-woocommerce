import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, applyProductSizes, errorText, getProducts, readProductSizes } from '../api'
import { formatLength, type DisplayUnit } from '../product/format'
import type { ProductRow } from '../types'
import { implausible, READ_BATCH, readRows, rowCm, rowEntry, type ReadRow } from './sizeReading'
import { Loading, Notice } from '../ui'
import '../product/product.css'

/** The largest request the apply route takes. */
const APPLY_CHUNK = 100
/** Products listed per request while the dialog collects the products without a size. */
const LIST_PAGE = 100
/** The backend reads at most 3000 products per account and day (ADR 281). */
const MAX_PRODUCTS = 3000

type Phase = 'loading' | 'confirm' | 'reading' | 'review' | 'applying' | 'done' | 'error'

const CODE_MESSAGE: Record<string, string> = {
  size_reading_daily_limit: 'products.readSizes.dailyLimit',
  size_reading_unavailable: 'products.readSizes.unavailable',
}

/** Whether a product with this size source is read. The plugin skips the others. */
function readable(source: ProductRow['size']['source'], withVariations: boolean) {
  return source === 'page' || (withVariations && source === 'variations')
}

/**
 * Reads the sizes of the products without a size from their text, and adds the sizes that the
 * merchant approves to the sizes list of each product (ADR 281). Nothing is stored on the
 * backend. A closed dialog loses the results.
 */
export function ReadSizesDialog({ unit, products: given, onClose, onApplied }: {
  unit: DisplayUnit
  /**
   * The products to read. Without it, the dialog collects every product without a size. A
   * product with a `source` is read only when the dialog would collect it.
   */
  products?: Array<{ id: number; name: string; source?: ProductRow['size']['source'] }>
  onClose: () => void
  onApplied: () => void
}) {
  const { t } = useTranslation()
  const [phase, setPhase] = useState<Phase>(given ? 'confirm' : 'loading')
  const [listed, setListed] = useState<Array<{ id: number; name: string }>>([])
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [rows, setRows] = useState<ReadRow[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [picked, setPicked] = useState<Record<string, DisplayUnit>>({})
  const [failed, setFailed] = useState<number[]>([])
  const [storeUnit, setStoreUnit] = useState<DisplayUnit>(unit)
  const [message, setMessage] = useState<string | null>(null)
  const [withVariations, setWithVariations] = useState(false)
  const [changed, setChanged] = useState(0)
  const products = given
    ? given.filter((p) => !p.source || readable(p.source, withVariations)).slice(0, MAX_PRODUCTS)
    : listed
  const dialogRef = useRef<HTMLDivElement>(null)
  const closed = useRef(false)

  useEffect(() => { dialogRef.current?.focus() }, [])
  useEffect(() => {
    closed.current = false
    return () => { closed.current = true }
  }, [])

  useEffect(() => {
    if (given) return
    let cancelled = false
    void (async () => {
      try {
        setPhase('loading')
        const found: Array<{ id: number; name: string }> = []
        // The verdict index knows no size source, so the products come from the whole list. Not
        // only live ones: a merchant reads the sizes before switching the button on. A product
        // sized only by its page has no size the server knows (ADR 303).
        for (let page = 1, pages = 1; page <= pages && found.length < MAX_PRODUCTS; page++) {
          const response = await getProducts({ page, perPage: LIST_PAGE, search: '', status: '' })
          pages = response.pages
          const rows = response.items.filter((row) => readable(row.size.source, withVariations))
          found.push(...rows.map((row) => ({ id: row.id, name: row.name })))
        }
        if (cancelled) return
        setListed(found.slice(0, MAX_PRODUCTS))
        setPhase('confirm')
      } catch (err) {
        if (cancelled) return
        setMessage(errorText(err, t('products.readSizes.loadFailed')))
        setPhase('error')
      }
    })()
    return () => { cancelled = true }
  }, [t, withVariations, given])

  async function read(ids: number[]) {
    setPhase('reading')
    setProgress({ done: 0, total: ids.length })
    setMessage(null)
    const failedNow: number[] = []
    for (let i = 0; i < ids.length; i += READ_BATCH) {
      const batch = ids.slice(i, i + READ_BATCH)
      try {
        const response = await readProductSizes(batch, withVariations)
        if (closed.current) return
        setStoreUnit(response.unit)
        const newRows = response.items.flatMap((item) => (item.status === 'failed' ? [] : readRows(item)))
        failedNow.push(...response.items.filter((item) => item.status === 'failed').map((item) => Number(item.productRef)))
        setRows((prev) => [...prev.filter((r) => !batch.includes(r.productId)), ...newRows])
        // A size without a stated unit, or one that looks wrong, waits for the merchant.
        const safe = newRows.filter((r) => r.unitStated && !implausible(r)).map((r) => r.id)
        setSelected((prev) => new Set([...prev, ...safe]))
      } catch (err) {
        if (closed.current) return
        const code = err instanceof ApiError ? CODE_MESSAGE[err.code] : undefined
        failedNow.push(...(code ? ids.slice(i) : batch))
        if (code) {
          setMessage(t(code))
          break
        }
      }
      setProgress({ done: Math.min(i + READ_BATCH, ids.length), total: ids.length })
    }
    setFailed(failedNow)
    setPhase('review')
  }

  async function apply() {
    setPhase('applying')
    const byProduct = new Map<number, string[]>()
    for (const row of rows.filter((r) => selected.has(r.id))) {
      const entry = rowEntry(row, storeUnit, picked[row.id] ?? storeUnit)
      byProduct.set(row.productId, [...(byProduct.get(row.productId) ?? []), entry])
    }
    const items = [...byProduct].map(([id, sizes]) => ({ id, sizes }))
    let count = 0
    try {
      for (let i = 0; i < items.length; i += APPLY_CHUNK) {
        count += (await applyProductSizes(items.slice(i, i + APPLY_CHUNK))).changed
      }
      setChanged(count)
      setPhase('done')
    } catch {
      setChanged(count)
      setMessage(t('products.readSizes.applyFailed'))
      setPhase('review')
    }
    if (count > 0) onApplied()
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const names = new Map(products.map((p) => [p.id, p.name]))
  const groups = [...new Set(rows.map((r) => r.productId))].map((id) => rows.filter((r) => r.productId === id))
  const foundCount = groups.length
  const chosen = rows.filter((r) => selected.has(r.id)).length
  const closesByAccident = phase !== 'review' && phase !== 'applying' && phase !== 'reading'
  const title = t('products.readSizes.title')

  return (
    <div className="seeonwall-quick-edit__backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && closesByAccident) onClose() }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="seeonwall-quick-edit"
        onKeyDown={(e) => { if (e.key === 'Escape' && closesByAccident) onClose() }}
      >
        <div className="seeonwall-try-it__header">
          <div>
            <h2>{title}</h2>
            <p className="description">{t(withVariations ? 'products.readSizes.subtitleWithVariations' : 'products.readSizes.subtitle')}</p>
          </div>
        </div>
        <div className="seeonwall-quick-edit__body">
          {phase === 'loading' && <Loading />}
          {(phase === 'confirm' || phase === 'loading') && (
            <p>
              <label>
                <input type="checkbox" checked={withVariations} disabled={phase === 'loading'} onChange={(e) => setWithVariations(e.target.checked)} />{' '}
                {t('products.readSizes.withVariations')}
              </label>
              <br /><span className="description">{t('products.readSizes.withVariationsHelp')}</span>
            </p>
          )}
          {phase === 'confirm' && (
            products.length === 0
              ? <Notice kind="info"><p>{t(given ? 'products.readSizes.nothingGiven' : 'products.readSizes.nothing')}</p></Notice>
              : <p>{t(withVariations ? 'products.readSizes.countWithVariations' : 'products.readSizes.count', { count: products.length })}</p>
          )}
          {phase === 'reading' && (
            <p role="status">
              <span className="spinner is-active" aria-hidden="true" />
              {t('products.readSizes.reading', { done: progress.done, total: progress.total })}
            </p>
          )}
          {message && <Notice kind="warning"><p role="alert">{message}</p></Notice>}
          {phase === 'done' && <Notice kind="success"><p>{t('products.readSizes.done', { count: changed })}</p></Notice>}
          {(phase === 'review' || phase === 'applying') && (
            <>
              <p>{t('products.readSizes.summary', { found: foundCount, total: products.length })}</p>
              {failed.length > 0 && (
                <p>
                  {t('products.readSizes.failed', { count: failed.length })}{' '}
                  <button type="button" className="button-link" disabled={phase === 'applying'} onClick={() => void read(failed)}>{t('common.retry')}</button>
                </p>
              )}
              <ul>
                {groups.map((group) => (
                  <li key={group[0].productId}>
                    <strong>{names.get(group[0].productId) ?? `#${group[0].productId}`}</strong>
                    <ul>
                      {group.map((row) => {
                        const rowUnit = picked[row.id] ?? storeUnit
                        const cm = rowCm(row, storeUnit, rowUnit)
                        const shown = row.unitStated && row.unit === 'in' ? 'in' : row.unitStated ? 'cm' : rowUnit
                        return (
                          <li key={row.id}>
                            <label>
                              <input type="checkbox" checked={selected.has(row.id)} disabled={phase === 'applying'} onChange={() => toggle(row.id)} />{' '}
                              {row.optionValue && <>{row.optionValue} — </>}
                              {formatLength(cm.widthCm, shown)} × {formatLength(cm.heightCm, shown)} {shown}
                            </label>
                            {implausible(cm) && <> <em>({t('products.readSizes.suspicious')})</em></>}
                            {!row.unitStated && (
                              <>
                                {' '}<em>({t('products.readSizes.unitNotStated')})</em>{' '}
                                <label>
                                  <span className="screen-reader-text">{t('products.readSizes.unitLabel')}</span>
                                  <select value={rowUnit} onChange={(e) => setPicked((prev) => ({ ...prev, [row.id]: e.target.value as DisplayUnit }))}>
                                    <option value="cm">cm</option>
                                    <option value="in">in</option>
                                  </select>
                                </label>
                              </>
                            )}
                            <div className="description">{t('products.readSizes.evidence', { evidence: row.evidence })}</div>
                          </li>
                        )
                      })}
                    </ul>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="seeonwall-quick-edit__footer">
          <button type="button" className="button" disabled={phase === 'applying'} onClick={onClose}>{t('common.close')}</button>
          {phase === 'confirm' && products.length > 0 && (
            <button type="button" className="button button-primary" onClick={() => void read(products.map((p) => p.id))}>
              {t('products.readSizes.start')}
            </button>
          )}
          {(phase === 'review' || phase === 'applying') && (
            <button type="button" className="button button-primary" disabled={chosen === 0 || phase === 'applying'} onClick={() => void apply()}>
              {t('products.readSizes.apply', { count: chosen })}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
