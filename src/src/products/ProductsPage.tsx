import { useCallback, useEffect, useState } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, getProducts, getProductsSummary, setProductPreview } from '../api'
import type { ProductPreviewState, ProductRow, ProductsSummaryResponse, ProductVerdictKey } from '../types'
import { displayUnit, formatSize } from '../product/format'

/**
 * The Products tab of the settings screen (ADR 208): every product with its storefront
 * verdict, the counts per verdict, and the one per-product switch that makes sense from a
 * list. The WooCommerce counterpart of the Shopify app's Products page (ADR 083).
 *
 * Built from wp-admin's own list parts (ADR 207): the `.subsubsub` status links every post
 * list has, `.search-box`, `.wp-list-table.widefat.striped`, and `.tablenav-pages`.
 */

const PER_PAGE = 20

/** How long to wait between summary polls while the server is still resolving chunks. */
const POLL_DELAY_MS = 300

/** The verdicts, in the order the storefront checks them — the order the status links show. */
const VERDICTS: ProductVerdictKey[] = ['live', 'disabled', 'not_opted_in', 'no_image', 'no_size', 'not_connected']

interface Props {
  dimensionUnit: string
}

export function ProductsPage({ dimensionUnit }: Props) {
  const { t } = useTranslation()
  const unit = displayUnit(dimensionUnit)

  const [summary, setSummary] = useState<ProductsSummaryResponse | null>(null)
  const [summaryError, setSummaryError] = useState(false)
  const [summaryRun, setSummaryRun] = useState(0)

  const [status, setStatus] = useState<ProductVerdictKey | ''>('')
  const [search, setSearch] = useState('')
  const [searchDraft, setSearchDraft] = useState('')
  const [page, setPage] = useState(1)

  // The list is keyed by what was asked for, and "loading" is the key not matching yet — no
  // flag to set in the effect body, and a stale answer can never land on a newer question.
  const [listRun, setListRun] = useState(0)
  const listKey = `${page}|${search}|${status}|${listRun}`
  const [list, setList] = useState<{ key: string; rows: ProductRow[]; total: number; pages: number; error: string | null } | null>(null)
  const listLoading = list?.key !== listKey
  const rows = list?.rows ?? null
  const total = list?.total ?? 0
  const pages = list?.pages ?? 1
  const listError = list?.key === listKey ? list.error : null

  const [savingId, setSavingId] = useState<number | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Poll the summary until the server has resolved every product. One chunk per request, so
  // a large catalogue shows its counts filling in rather than a spinner for a minute.
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const step = () => {
      getProductsSummary()
        .then((next) => {
          if (cancelled) return
          setSummary(next)
          if (!next.complete) timer = setTimeout(step, POLL_DELAY_MS)
        })
        .catch(() => !cancelled && setSummaryError(true))
    }
    step()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [summaryRun])

  useEffect(() => {
    let cancelled = false
    getProducts({ page, perPage: PER_PAGE, search, status })
      .then((result) => {
        if (cancelled) return
        setList({ key: listKey, rows: result.items, total: result.total, pages: Math.max(1, result.pages), error: null })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // A verdict filter needs the whole catalogue resolved; the server says so with 409
        // while it is still working, and the summary poll above is what finishes the work.
        const message = err instanceof ApiError && err.status === 409 ? t('products.indexingFilter') : t('products.loadFailed')
        setList((current) => ({ key: listKey, rows: current?.rows ?? [], total: current?.total ?? 0, pages: current?.pages ?? 1, error: message }))
      })
    return () => {
      cancelled = true
    }
  }, [page, search, status, listRun, listKey, t])

  const changeStatus = (next: ProductVerdictKey | '') => {
    setStatus(next)
    setPage(1)
  }

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault()
    setSearch(searchDraft.trim())
    setPage(1)
  }

  const changePreview = useCallback(async (row: ProductRow, enabled: ProductPreviewState) => {
    setSavingId(row.id)
    setSaveError(null)
    try {
      const updated = await setProductPreview(row.id, enabled)
      setList((current) => current && { ...current, rows: current.rows.map((r) => (r.id === updated.id ? updated : r)) })
      // The counts moved with it; the server has already forgotten this product's verdict.
      setSummaryRun((n) => n + 1)
    } catch {
      setSaveError(t('products.saveFailed', { name: row.name }))
    } finally {
      setSavingId(null)
    }
  }, [t])

  const complete = summary?.complete ?? false
  const all = summary?.total ?? 0

  return (
    <div className="seeonwall-products">
      <h2>{t('products.heading')}</h2>
      <p className="description">{t('products.intro')}</p>

      {summaryError && (
        <div className="notice notice-warning inline">
          <p>
            {t('products.summaryFailed')}{' '}
            <button type="button" className="button-link" onClick={() => { setSummaryError(false); setSummaryRun((n) => n + 1) }}>
              {t('common.retry')}
            </button>
          </p>
        </div>
      )}

      {summary && !complete && (
        <p role="status" className="seeonwall-products__progress">
          <span className="spinner is-active" aria-hidden="true" />
          {t('products.checking', { scanned: summary.scanned, total: summary.total })}
        </p>
      )}

      {summary && (
        <ul className="subsubsub" aria-label={t('products.filterLabel')}>
          <li>
            <StatusLink active={status === ''} disabled={false} count={all} label={t('products.filterAll')} onClick={() => changeStatus('')} />
            {' |'}
          </li>
          {VERDICTS.filter((key) => key !== 'not_connected' || summary.counts.not_connected > 0).map((key, index, list) => (
            <li key={key}>
              <StatusLink
                active={status === key}
                disabled={!complete}
                count={summary.counts[key]}
                label={t(`products.verdict.${key}`)}
                onClick={() => changeStatus(key)}
              />
              {index < list.length - 1 ? ' |' : ''}
            </li>
          ))}
        </ul>
      )}

      <form className="search-box seeonwall-products__search" onSubmit={submitSearch} role="search">
        <label className="screen-reader-text" htmlFor="seeonwall-products-search">{t('products.searchLabel')}</label>
        <input
          id="seeonwall-products-search"
          type="search"
          value={searchDraft}
          placeholder={t('products.searchPlaceholder')}
          onChange={(e) => setSearchDraft(e.target.value)}
        />
        <button type="submit" className="button">{t('products.searchButton')}</button>
      </form>

      {saveError && (
        <div className="notice notice-error inline">
          <p role="alert">{saveError}</p>
        </div>
      )}

      {listError && (
        <div className="notice notice-warning inline">
          <p role="alert">
            {listError}{' '}
            <button type="button" className="button-link" onClick={() => setListRun((n) => n + 1)}>
              {t('common.retry')}
            </button>
          </p>
        </div>
      )}

      <table className="wp-list-table widefat fixed striped seeonwall-products__table">
        <thead>
          <tr>
            <th scope="col" className="column-primary seeonwall-products__col-product">{t('products.colProduct')}</th>
            <th scope="col" className="seeonwall-products__col-status">{t('products.colStatus')}</th>
            <th scope="col" className="seeonwall-products__col-size">{t('products.colSize')}</th>
            <th scope="col" className="seeonwall-products__col-image">{t('products.colImage')}</th>
            <th scope="col" className="seeonwall-products__col-frame">{t('products.colFrame')}</th>
            <th scope="col" className="seeonwall-products__col-button">{t('products.colButton')}</th>
          </tr>
        </thead>
        <tbody aria-busy={listLoading}>
          {rows === null && listLoading && (
            <tr><td colSpan={6}>{t('common.loading')}</td></tr>
          )}
          {rows !== null && rows.length === 0 && !listLoading && (
            <tr><td colSpan={6}>{search || status ? t('products.emptyFiltered') : t('products.empty')}</td></tr>
          )}
          {rows?.map((row) => (
            <ProductRowView
              key={row.id}
              row={row}
              unit={unit}
              saving={savingId === row.id}
              onPreview={(enabled) => changePreview(row, enabled)}
            />
          ))}
        </tbody>
      </table>

      <div className="tablenav bottom">
        <div className="tablenav-pages">
          <span className="displaying-num">{t('products.count', { count: total })}</span>
          {pages > 1 && (
            <span className="pagination-links">
              <button type="button" className="button" disabled={page <= 1 || listLoading} onClick={() => setPage((p) => p - 1)} aria-label={t('products.prevPage')}>
                ‹
              </button>
              <span className="paging-input"> {t('products.pageOf', { page, pages })} </span>
              <button type="button" className="button" disabled={page >= pages || listLoading} onClick={() => setPage((p) => p + 1)} aria-label={t('products.nextPage')}>
                ›
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

function StatusLink({
  active,
  disabled,
  count,
  label,
  onClick,
}: {
  active: boolean
  disabled: boolean
  count: number
  label: string
  onClick: () => void
}) {
  const text = (
    <>
      {label} <span className="count">({count})</span>
    </>
  )
  if (disabled) return <span className="seeonwall-products__pending">{text}</span>
  return (
    <button type="button" className={`button-link${active ? ' current' : ''}`} aria-current={active ? 'true' : undefined} onClick={onClick}>
      {text}
    </button>
  )
}

function ProductRowView({
  row,
  unit,
  saving,
  onPreview,
}: {
  row: ProductRow
  unit: ReturnType<typeof displayUnit>
  saving: boolean
  onPreview: (enabled: ProductPreviewState) => void
}) {
  const { t } = useTranslation()
  const selectId = `seeonwall-preview-${row.id}`
  const tone = row.verdict === 'live' ? 'live' : row.reason

  let size: string
  if ((row.size.source === 'variations' || row.size.source === 'declared') && row.size.sizes.length > 1) {
    size = t('products.sizes', { count: row.size.sizes.length, first: formatSize(row.size.sizes[0].w, row.size.sizes[0].h, unit) })
  } else if (row.size.widthCm && row.size.heightCm) {
    size = formatSize(row.size.widthCm, row.size.heightCm, unit)
  } else if (row.size.source === 'page') {
    // A row that also carries a Shipping measurement says so: without it the merchant reads
    // "from the product page" as a description of a product with no size of its own, and never
    // learns that the numbers they entered are read by nobody (ADR 231).
    size = row.size.ignored ? t('products.sizeFromPageIgnored') : t('products.sizeFromPage')
  } else {
    size = '—'
  }

  // The other page mode: the measurement above is real, but the control is read first.
  if (row.size.source === 'dimensions' && row.size.sizesFrom) {
    size = t('products.sizeFromPageFallback', { size })
  }

  const frame =
    row.frame.source === 'fixed' ? row.frame.name : row.frame.source === 'varies' ? row.frame.names.join(', ') : '—'

  return (
    <tr>
      <td className="column-primary seeonwall-products__col-product">
        <span className="seeonwall-products__thumb" aria-hidden="true">
          {row.thumb ? <img src={row.thumb} alt="" /> : <span className="seeonwall-products__thumb-empty" />}
        </span>
        <strong>
          <a href={row.editUrl}>{row.name}</a>
        </strong>
        {row.postStatus !== 'publish' && <span className="seeonwall-products__post-status"> — {t(`products.postStatus.${row.postStatus}`, { defaultValue: row.postStatus })}</span>}
        <div className="row-actions">
          <span className="edit"><a href={row.editUrl}>{t('products.rowEdit')}</a> | </span>
          <span className="view"><a href={row.permalink} target="_blank" rel="noreferrer">{t('products.rowView')}</a></span>
        </div>
      </td>
      <td>
        <span className={`seeonwall-status seeonwall-status--${tone}`}>{row.label}</span>
        {row.reason && <div className="description">{t(`products.reason.${row.reason}`)}</div>}
      </td>
      <td>{size}</td>
      <td>{t(`products.image.${row.image}`)}</td>
      <td>{frame}</td>
      <td className="seeonwall-products__col-button">
        <label className="screen-reader-text" htmlFor={selectId}>{t('products.colButton')}</label>
        <select
          id={selectId}
          value={row.enabled}
          disabled={saving}
          onChange={(e) => onPreview(e.target.value as ProductPreviewState)}
        >
          <option value="">{t('products.preview.follow')}</option>
          <option value="yes">{t('products.preview.always')}</option>
          <option value="no">{t('products.preview.never')}</option>
        </select>
      </td>
    </tr>
  )
}
