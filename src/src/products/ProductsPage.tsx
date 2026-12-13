import { useCallback, useEffect, useState } from 'react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import { getCataloguePrepResults, setProductPreview } from '../api'
import type { CataloguePrepItem, ProductBlockReason, ProductPreviewState, ProductRow, ProductVerdictKey } from '../types'
import { displayUnit, formatSize, formatSizeName, unbroken } from '../product/format'
import { sizeWarnings } from '../product/shared/insetGeometry'
import { parsePosterMat, resolvePosterMat } from '../product/posterMat'
import { parseFrameOptions } from '../product/frameOptions'
import { PosterThumb } from './PosterThumb'
import { BulkDimensionsPage } from './BulkDimensionsPage'
import { TryItDialog } from './TryItDialog'
import { QuickEditDialog, type QuickEditSection } from './QuickEditDialog'
import { MockupMatchDialog } from './MockupMatchDialog'
import { CataloguePrepDialog, type CataloguePrepTarget } from './CataloguePrepDialog'
import { ReadSizesDialog } from './ReadSizesDialog'
import { useProductList, useProductsSummary, VERDICTS } from './useProducts'
import { ErrorNotice, Notice, PaginationLinks } from '../ui'
import { parsePosterInset } from '../product/shared/posterInset'

/**
 * The Products tab of the settings screen (ADR 208): every product with its storefront
 * verdict, the counts per verdict, and the one per-product switch that makes sense from a
 * list. The WooCommerce counterpart of the Shopify app's Products page (ADR 083).
 *
 * Built from wp-admin's own list parts (ADR 207): the `.subsubsub` status links every post
 * list has, `.search-box`, `.wp-list-table.widefat.striped`, and `.tablenav-pages`.
 */

const PER_PAGE = 20

/**
 * The fix for a blocked row: the name of the fix, and the panel section it opens (ADR 208).
 *
 * `editUrl` opens the product on the SeeOnWall tab. `seeonwall=<target>` names the section,
 * and the panel puts the cursor there on arrival. A reason with no entry here, such as a
 * store that is not connected, is not fixed on the product. That row names no fix.
 */
const FIX: Partial<Record<ProductBlockReason, { label: string; target: string }>> = {
  no_image: { label: 'fix.image', target: 'image' },
}

/** The sizes the row previews at, in cm. */
function rowSizes(row: ProductRow) {
  return row.size.sizes.length > 0
    ? row.size.sizes
    : row.size.widthCm && row.size.heightCm ? [{ w: row.size.widthCm, h: row.size.heightCm }] : []
}

/**
 * The area the artwork fills in each size: the mat opening when a mat sits inside the size, else
 * the size. A mat around the print leaves the print the declared size.
 */
function artworkSizes(row: ProductRow) {
  const spec = parsePosterMat(row.mat, 'cm')
  return rowSizes(row).map((s) => {
    const mat = resolvePosterMat(spec, { widthCm: s.w, heightCm: s.h }, null)
    return mat && !mat.outside ? { w: s.w - 2 * mat.sideCm, h: s.h - 2 * mat.topCm } : s
  })
}

/**
 * The warnings of a row. Only for a live product whose size the server knows. A size read from
 * the product page is not known here, and a product that is not live has no preview to distort.
 */
function rowWarnings(row: ProductRow): string[] {
  if (row.verdict !== 'live' || row.size.sizesFrom) return []
  const warnings: string[] = sizeWarnings(artworkSizes(row), row.imageAspect, window.seeonwallSettings.posterFit)
  if (row.missingSizes) warnings.push('missing')
  return warnings
}

/**
 * The issues of a row that a quick edit can fix: the text that names each one, and the section
 * that fixes it. A product that is switched off is not an issue: the merchant chose that.
 */
function rowIssues(row: ProductRow, showWarnings: boolean): { textKey: string; section: QuickEditSection }[] {
  const issues: { textKey: string; section: QuickEditSection }[] = []
  if (row.reason === 'no_image') issues.push({ textKey: 'products.reason.no_image', section: 'image' })
  if (showWarnings) {
    // An image out of proportion is fixed with the image or its artwork area; the others with the sizes.
    for (const key of rowWarnings(row)) issues.push({ textKey: `products.ratio.${key}`, section: key === 'image' ? 'image' : 'sizes' })
  }
  return issues
}

/** `editUrl` with the panel section this fix opens in place of its plain `seeonwall=1`. */
function fixUrl(editUrl: string, target: string): string {
  const url = new URL(editUrl, window.location.href)
  url.searchParams.set('seeonwall', target)
  return url.href
}

interface Props {
  dimensionUnit: string
}

const HIDE_WARNINGS_KEY = 'sow:woocommerce:warnings:hidden'

/** One view of the Products tab. The tab's sub-navigation, and the Rules view, are in App. */
export function ProductsPage({ dimensionUnit, view = 'overview' }: Props & { view?: 'overview' | 'bulk' }) {
  return (
    <div className="seeonwall-products">
      {view === 'bulk' ? <BulkDimensionsPage dimensionUnit={dimensionUnit} /> : <ProductsOverview dimensionUnit={dimensionUnit} />}
    </div>
  )
}

function ProductsOverview({ dimensionUnit }: Props) {
  const { t } = useTranslation()
  const unit = displayUnit(dimensionUnit)

  const { summary, error: summaryError, complete, refresh: refreshSummary } = useProductsSummary()

  // A link can open the tab on one verdict, such as the setup wizard's "Show these products".
  const [status, setStatus] = useState<ProductVerdictKey | ''>(() => {
    const asked = new URLSearchParams(window.location.search).get('status')
    return VERDICTS.find((key) => key === asked) ?? ''
  })
  const [search, setSearch] = useState('')
  const [searchDraft, setSearchDraft] = useState('')
  const [page, setPage] = useState(1)

  const { rows, total, pages, fastPreviewOn, loading: listLoading, error: listError, reload, patchRow } = useProductList({
    page,
    perPage: PER_PAGE,
    search,
    status,
    failedKey: 'products.loadFailed',
  })

  const [savingId, setSavingId] = useState<number | null>(null)
  const [tryIt, setTryIt] = useState<ProductRow | null>(null)
  const [quickEdit, setQuickEdit] = useState<{ row: ProductRow; section: QuickEditSection } | null>(null)
  const [mockup, setMockup] = useState<ProductRow & { poster: NonNullable<ProductRow['poster']> } | null>(null)
  const [prepare, setPrepare] = useState<CataloguePrepTarget | null>(null)
  const [readingSizes, setReadingSizes] = useState(false)
  /** Per product id, a clean or croppable result without a decision. */
  const [openResults, setOpenResults] = useState<Record<number, CataloguePrepItem>>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  /** Kept in this browser only. */
  const [showWarnings, setShowWarnings] = useState(() => {
    try {
      return localStorage.getItem(HIDE_WARNINGS_KEY) === null
    } catch {
      return true
    }
  })

  const changeShowWarnings = (show: boolean) => {
    try {
      if (show) localStorage.removeItem(HIDE_WARNINGS_KEY)
      else localStorage.setItem(HIDE_WARNINGS_KEY, '1')
    } catch {
      // The choice still applies until the page is loaded again.
    }
    setShowWarnings(show)
  }

  const changePreview = useCallback(async (row: ProductRow, enabled: ProductPreviewState) => {
    setSavingId(row.id)
    setSaveError(null)
    try {
      patchRow(await setProductPreview(row.id, enabled))
      // The counts moved with it; the server has already forgotten this product's verdict.
      refreshSummary()
    } catch {
      setSaveError(t('products.saveFailed', { name: row.name }))
    } finally {
      setSavingId(null)
    }
  }, [patchRow, refreshSummary, t])

  // Read again when the dialog closes, because the merchant can decide results in it.
  useEffect(() => {
    if (!rows?.length || prepare) return
    let cancelled = false
    getCataloguePrepResults(rows.map((r) => r.id))
      .then(({ items }) => {
        if (cancelled) return
        const open = items.filter((item) => item.decision === null && (item.kind === 'clean' || item.kind === 'croppable'))
        setOpenResults(Object.fromEntries(open.map((item) => [Number(item.productRef), item])))
      })
      // A store that is not connected has no results. The rows show no marker then.
      .catch(() => { if (!cancelled) setOpenResults({}) })
    return () => { cancelled = true }
  }, [rows, prepare])

  const changeStatus = (next: ProductVerdictKey | '') => {
    setStatus(next)
    setPage(1)
  }

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault()
    setSearch(searchDraft.trim())
    setPage(1)
  }

  const all = summary?.total ?? 0

  // The next row on this page with an issue, after the row in the dialog. The frame section
  // only reads, so it has no next. Taken before a save, so a fixed row that leaves the filter
  // does not change it.
  // ponytail: this page only; go on to the next page if merchants ask for it.
  let next: { row: ProductRow; section: QuickEditSection } | null = null
  const at = quickEdit && rows ? rows.findIndex((r) => r.id === quickEdit.row.id) : -1
  // A row that is not on this page has no place to go on from.
  if (quickEdit && quickEdit.section !== 'frame' && rows && at >= 0) {
    for (const candidate of rows.slice(at + 1)) {
      const issue = rowIssues(candidate, showWarnings)[0]
      if (issue) {
        next = { row: candidate, section: issue.section }
        break
      }
    }
  }

  return (
    <div className="seeonwall-products">
      <h2>{t('products.heading')}</h2>
      <p className="description">{t('products.intro')}</p>
      <p>
        <button type="button" className="button" onClick={() => setPrepare({ all: true })}>{t('products.prepare.action')}</button>
        {' '}
        <button type="button" className="button" onClick={() => setReadingSizes(true)}>{t('products.readSizes.action')}</button>
      </p>

      {summaryError && (
        <Notice kind="warning">
          <p>
            {t('products.summaryFailed')}{' '}
            <button type="button" className="button-link" onClick={refreshSummary}>
              {t('common.retry')}
            </button>
          </p>
        </Notice>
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
          {/* Two statuses only one store state gives: they show when a product has them. */}
          {VERDICTS.filter((key) => (key !== 'not_connected' && key !== 'not_targeted') || summary.counts[key] > 0).map((key, index, list) => (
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

      <p>
        <label>
          <input type="checkbox" checked={showWarnings} onChange={(e) => changeShowWarnings(e.target.checked)} />
          {t('products.showWarnings')}
        </label>
      </p>

      {saveError && <ErrorNotice>{saveError}</ErrorNotice>}

      {listError && (
        <Notice kind="warning">
          <p role="alert">
            {listError}{' '}
            <button type="button" className="button-link" onClick={reload}>
              {t('common.retry')}
            </button>
          </p>
        </Notice>
      )}

      <table className={`wp-list-table widefat fixed striped seeonwall-products__table${fastPreviewOn ? ' seeonwall-products__table--fast' : ''}`}>
        <thead>
          <tr>
            <th scope="col" className="column-primary seeonwall-products__col-product">{t('products.colProduct')}</th>
            <th scope="col" className="seeonwall-products__col-status">{t('products.colStatus')}</th>
            <th scope="col" className="seeonwall-products__col-size">{t('products.colSize')}</th>
            <th scope="col" className="seeonwall-products__col-image">{t('products.colImage')}</th>
            <th scope="col" className="seeonwall-products__col-frame">{t('products.colFrame')}</th>
            {/* Only for a store that shows the icon somewhere: a column of dashes would
                otherwise report a feature the merchant has not switched on (ADR 176). */}
            {fastPreviewOn && <th scope="col" className="seeonwall-products__col-fast">{t('products.colFastPreview')}</th>}
            <th scope="col" className="seeonwall-products__col-button">{t('products.colButton')}</th>
          </tr>
        </thead>
        <tbody aria-busy={listLoading}>
          {rows === null && listLoading && (
            <tr className="no-items"><td colSpan={fastPreviewOn ? 7 : 6}>{t('common.loading')}</td></tr>
          )}
          {rows !== null && rows.length === 0 && !listLoading && (
            <tr className="no-items"><td colSpan={fastPreviewOn ? 7 : 6}>{search || status ? t('products.emptyFiltered') : t('products.empty')}</td></tr>
          )}
          {rows?.map((row) => (
            <ProductRowView
              key={row.id}
              row={row}
              unit={unit}
              fastPreviewOn={fastPreviewOn}
              showWarnings={showWarnings}
              saving={savingId === row.id}
              onPreview={(enabled) => changePreview(row, enabled)}
              onTryIt={() => setTryIt(row)}
              onQuickEdit={(section) => setQuickEdit({ row, section })}
              onMockup={parsePosterInset(row.poster?.inset) ? () => setMockup({ ...row, poster: row.poster! }) : undefined}
              onReviewResult={openResults[row.id] ? () => setPrepare({ item: openResults[row.id] }) : undefined}
              onPrepare={row.thumb ? () => setPrepare({ productId: row.id }) : undefined}
            />
          ))}
        </tbody>
      </table>

      {tryIt && <TryItDialog row={tryIt} onClose={() => setTryIt(null)} />}
      {mockup && (
        <MockupMatchDialog
          row={mockup}
          onClose={() => setMockup(null)}
          onApplied={() => {
            reload()
            refreshSummary()
          }}
        />
      )}
      {readingSizes && (
        <ReadSizesDialog
          unit={unit}
          onClose={() => setReadingSizes(false)}
          onApplied={() => {
            reload()
            refreshSummary()
          }}
        />
      )}
      {prepare && (
        <CataloguePrepDialog
          target={prepare}
          unit={unit}
          onClose={() => setPrepare(null)}
          onApplied={() => {
            reload()
            refreshSummary()
          }}
        />
      )}
      {quickEdit && (
        <QuickEditDialog
          key={`${quickEdit.row.id}-${quickEdit.section}`}
          row={quickEdit.row}
          section={quickEdit.section}
          onClose={() => setQuickEdit(null)}
          issues={rowIssues(quickEdit.row, showWarnings).map((issue) => t(issue.textKey))}
          onNext={next ? () => setQuickEdit(next) : undefined}
          onSaved={(saved) => {
            patchRow(saved)
            refreshSummary()
          }}
        />
      )}

      <div className="tablenav bottom">
        <div className="tablenav-pages">
          <span className="displaying-num">{t('products.count', { count: total })}</span>
          <PaginationLinks page={page} pages={pages} busy={listLoading} onPage={setPage} />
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
  fastPreviewOn,
  showWarnings,
  saving,
  onPreview,
  onTryIt,
  onQuickEdit,
  onMockup,
  onPrepare,
  onReviewResult,
}: {
  row: ProductRow
  unit: ReturnType<typeof displayUnit>
  fastPreviewOn: boolean
  showWarnings: boolean
  saving: boolean
  onPreview: (enabled: ProductPreviewState) => void
  onTryIt: () => void
  onQuickEdit: (section: QuickEditSection) => void
  /** Opens the mockup match. Only given for a product whose image has an inset. */
  onMockup?: () => void
  /** Analyses the images of this product (ADR 271). Only given for a product with an attachment image. */
  onPrepare?: () => void
  /** Opens the review of an automatic result that has no decision. */
  onReviewResult?: () => void
}) {
  const { t } = useTranslation()
  const selectId = `seeonwall-preview-${row.id}`
  const tone = row.verdict === 'live' ? 'live' : row.reason
  const fix = row.reason ? FIX[row.reason] : undefined

  // A size the merchant named is shown by its name, the way the shopper's size pill shows it.
  const own = row.size.source === 'variations' || row.size.source === 'declared' ? row.size.sizes : []

  let size: string
  if (own.length > 1) {
    size = t('products.sizes', { count: own.length, first: formatSizeName(own[0], unit) })
  } else if (own.length === 1) {
    size = formatSizeName(own[0], unit)
  } else if (row.size.widthCm && row.size.heightCm) {
    size = formatSize(row.size.widthCm, row.size.heightCm, unit)
  } else if (row.size.source === 'page') {
    size = t('products.sizeFromPage')
  } else {
    size = '—'
  }

  size = unbroken(size)
  const sizes = rowSizes(row)
  const warnings = showWarnings ? rowWarnings(row) : []

  // A frame an attribute names comes first, as on the storefront; else the frames ticked on the tab.
  const options = parseFrameOptions(row.frame.options ?? '').map((n) => n ?? t('product.frame.optionsNone'))
  const frame =
    row.frame.source === 'fixed' ? row.frame.name
      : row.frame.source === 'varies' ? row.frame.names.join(', ')
        : options.length > 0 ? options.join(', ') : '—'

  return (
    <tr>
      <td className="column-primary seeonwall-products__col-product">
        <PosterThumb row={row} label={t('products.quickEdit.editImage', { name: row.name })} onClick={() => onQuickEdit('image')} />
        <strong>
          <a href={row.editUrl}>{row.name}</a>
        </strong>
        {row.postStatus !== 'publish' && <span className="seeonwall-products__post-status"> — {t(`products.postStatus.${row.postStatus}`, { defaultValue: row.postStatus })}</span>}
        {onReviewResult && (
          <div>
            <button type="button" className="button-link seeonwall-prepare__marker" onClick={onReviewResult}>{t('products.prepare.marker')}</button>
          </div>
        )}
        <div className="row-actions">
          {fix && <span className="edit"><a href={fixUrl(row.editUrl, fix.target)}>{t(fix.label)}</a> | </span>}
          {/* The switch is in the Button column. A row blocked by it is one click from live,
              so the row carries the fix too. */}
          {(row.reason === 'disabled' || row.reason === 'not_opted_in' || row.reason === 'not_targeted') && (
            <span className="edit">
              <button type="button" className="button-link" disabled={saving} onClick={() => onPreview('yes')}>
                {t('fix.turnOn')}
              </button>
              {' | '}
            </span>
          )}
          <span className="edit"><a href={row.editUrl}>{t(row.verdict === 'blocked' ? 'fix.product' : 'products.rowEdit')}</a> | </span>
          <span className="view"><a href={row.permalink} target="_blank" rel="noreferrer">{t('products.rowView')}</a></span>
          {/* Any product with an image and a known size, live or not: the merchant can look
              before the button goes on. */}
          {row.image !== 'none' && sizes.length > 0 && (
            <span className="view">
              {' | '}
              <button type="button" className="button-link" onClick={onTryIt}>
                <span className="dashicons dashicons-visibility" aria-hidden="true" /> {t('products.tryIt')}
              </button>
            </span>
          )}
          {onMockup && (
            <span className="edit">
              {' | '}
              <button type="button" className="button-link" onClick={onMockup}>{t('products.mockup.action')}</button>
            </span>
          )}
          {onPrepare && (
            <span className="edit">
              {' | '}
              <button type="button" className="button-link" onClick={onPrepare}>{t('products.prepare.action')}</button>
            </span>
          )}
        </div>
        {/* wp-admin list tables stack a row under 782px with `column-primary`, `data-colname`
            and this button. Without them, every column but the first is hidden and cannot open. */}
        <button type="button" className="toggle-row"><span className="screen-reader-text">{t('products.bulk.showDetails')}</span></button>
      </td>
      <td className="seeonwall-products__col-status" data-colname={t('products.colStatus')}>
        <span className={`seeonwall-status seeonwall-status--${tone}`}>{row.label}</span>
        {row.reason && <div className="description">{t(`products.reason.${row.reason}`)}</div>}
        {warnings.map((key) => (
          // Not a title attribute: a tap or the keyboard must open the full text too (ADR 135).
          <details key={key} className="description">
            <summary className="seeonwall-products__warning">{t(`products.ratioShort.${key}`)}</summary>
            {t(`products.ratio.${key}`)}
          </details>
        ))}
      </td>
      <td className="seeonwall-products__col-size" data-colname={t('products.colSize')}>
        <button type="button" className="button-link" onClick={() => onQuickEdit('sizes')} aria-label={t('products.quickEdit.editSizes', { name: row.name, size })}>{size}</button>
      </td>
      <td className="seeonwall-products__col-image" data-colname={t('products.colImage')}>
        <button type="button" className={`button-link${row.image === 'gallery' ? ' seeonwall-products__default' : ''}`} onClick={() => onQuickEdit('image')} aria-label={row.image === 'none' ? t('products.quickEdit.editImage', { name: row.name }) : undefined}>{t(`products.image.${row.image}`)}</button>
        {row.poster?.inset && <div className="description">{t('products.image.insetSet')}</div>}
      </td>
      <td className="seeonwall-products__col-frame" data-colname={t('products.colFrame')}>
        <button type="button" className={`button-link${frame !== '—' ? '' : ' seeonwall-products__default'}`} onClick={() => onQuickEdit('frame')} aria-label={t('products.quickEdit.editFrame', { name: row.name, frame })}>{frame}</button>
      </td>
      {fastPreviewOn && (
        <td className="seeonwall-products__col-fast" data-colname={t('products.colFastPreview')}>
          <span aria-hidden="true">{row.fastPreview ? '✓' : '—'}</span>
          <span className="screen-reader-text">{t(row.fastPreview ? 'products.fastPreview.yes' : 'products.fastPreview.no')}</span>
          {/* A live product is refused a card for one reason only: its size is on the product
              page, and a card has no product page on it (ADR 239). A blocked one is refused for
              the reason the status column already gives, so this column stays quiet there. */}
          {!row.fastPreview && row.verdict === 'live' && (
            <div className="description">{t('products.fastPreview.fromPage')}</div>
          )}
        </td>
      )}
      <td className="seeonwall-products__col-button" data-colname={t('products.colButton')}>
        <label className="screen-reader-text" htmlFor={selectId}>{t('products.colButton')}</label>
        <select
          id={selectId}
          className={row.enabled ? undefined : 'seeonwall-products__default'}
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
