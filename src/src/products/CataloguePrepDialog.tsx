import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ApiError,
  analyseProduct,
  applyPreparedProducts,
  bulkProductPreview,
  cancelCataloguePrepJob,
  createCataloguePrepJob,
  decideCataloguePrepItems,
  getCataloguePrepItems,
  getCataloguePrepJob,
  getCataloguePrepQuota,
  getLatestCataloguePrepJob,
  getOpenCataloguePrepResults,
} from '../api'
import type { CataloguePrepItem, CataloguePrepJob, CataloguePrepQuota } from '../types'
import { parsePosterInset, serializePosterInset, type PosterInset } from '../product/shared/posterInset'
import type { DisplayUnit } from '../product/format'
import { InsetEditor } from '../product/InsetEditor'
import { ErrorNotice, Loading, Notice, PaginationLinks } from '../ui'
import '../product/product.css'
import { CroppedImage } from './CroppedImage'

/** The largest request the apply route and the bulk preview route take. */
const CHUNK = 100
const POLL_MS = 3000
/** The review page sizes the merchant can choose, and the one the review starts with. */
const PAGE_SIZES = [25, 50, 100, 250]
const DEFAULT_PAGE_SIZE = PAGE_SIZES[1]
/** The plugin sends at most this many products in one job (SeeOnWall_Catalogue_Prep_Api::MAX_JOB_PRODUCTS). */
const MAX_JOB_PRODUCTS = 2500
const FULL: PosterInset = { left: 0, top: 0, width: 100, height: 100 }

/** `item` opens the review of one result that has no decision. */
export type CataloguePrepTarget = { productIds: number[] } | { all: true } | { productId: number } | { item: CataloguePrepItem }

type Phase = 'loading' | 'confirm' | 'running' | 'review' | 'applying' | 'done' | 'error'
type Choice = 'approved' | 'rejected'

/** The keys of the 409 codes (ADR 197). */
const CODE_MESSAGE: Record<string, string> = {
  catalogue_prep_quota_exceeded: 'products.prepare.quotaExceeded',
  catalogue_prep_job_active: 'products.prepare.jobActive',
  catalogue_prep_daily_limit: 'products.prepare.dailyLimit',
  catalogue_prep_hourly_limit: 'products.prepare.hourlyLimit',
}

/** The next 00:00 UTC, when the daily limit of the analyses starts again. */
function nextUtcDay(): Date {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
}

const usable = (item: CataloguePrepItem) => item.kind === 'clean' || item.kind === 'croppable'

const REASONS = new Set(['angled_only', 'details_only', 'several_artworks', 'other_product', 'partly_hidden', 'rectangle_check', 'image_host', 'image_format'])

const isOpen = (item: CataloguePrepItem) => item.status === 'analysed' && item.decision === null

async function loadPages(load: (page: number) => Promise<{ items: CataloguePrepItem[]; pages: number }>): Promise<CataloguePrepItem[]> {
  const all: CataloguePrepItem[] = []
  for (let page = 0, pages = 1; page < pages; page++) {
    const response = await load(page)
    pages = response.pages
    all.push(...response.items)
  }
  return all
}

/**
 * Analyses product images on the backend, and declares the image and the inset of each result
 * that the merchant approves (ADR 271).
 *
 * The merchant can close the dialog while a job runs. The next opening loads the last job.
 */
export function CataloguePrepDialog({ target, unit, onClose, onApplied }: {
  target: CataloguePrepTarget
  unit: DisplayUnit
  onClose: () => void
  onApplied: () => void
}) {
  const { t, i18n } = useTranslation()
  // The daily limit starts again at 00:00 UTC. The merchant reads it in local time.
  const localTime = (date: Date) => date.toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const [phase, setPhase] = useState<Phase>('loading')
  const [message, setMessage] = useState('')
  const [quota, setQuota] = useState<CataloguePrepQuota | null>(null)
  // Starts from the choice of the latest job of the shop. A single analysis uses that choice on the backend.
  const [keepMat, setKeepMat] = useState(false)
  // Opt-in and targeted modes show no button on some products, so the review can turn on what it
  // approves. The server skips a product that has the button from its categories or tags.
  const mode = window.seeonwallSettings?.attachmentMode
  const optIn = mode === 'custom_field' || mode === 'targeted'
  const [turnOnApproved, setTurnOnApproved] = useState(false)
  const [job, setJob] = useState<CataloguePrepJob | null>(null)
  const [items, setItems] = useState<CataloguePrepItem[]>([])
  const [notAnalysed, setNotAnalysed] = useState(0)
  const [quotaSkipped, setQuotaSkipped] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  /** The top of the review list, so a new page starts at its first row. */
  const listTop = useRef<HTMLDivElement>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [insets, setInsets] = useState<Record<string, PosterInset>>({})
  const [adjusting, setAdjusting] = useState<string | null>(null)
  const [result, setResult] = useState<{ changed: number; switched: number; stale: CataloguePrepItem[]; turnOnFailed: boolean }>({ changed: 0, switched: 0, stale: [], turnOnFailed: false })
  const dialogRef = useRef<HTMLDivElement>(null)
  const closed = useRef(false)

  useEffect(() => { dialogRef.current?.focus() }, [])
  // Set on mount too: StrictMode unmounts and mounts again, and the flag must be false after that.
  useEffect(() => {
    closed.current = false
    return () => { closed.current = true }
  }, [])

  const fail = useCallback((error: unknown) => {
    if (closed.current) return
    const key = error instanceof ApiError ? CODE_MESSAGE[error.code] : undefined
    setMessage(t(key ?? 'products.prepare.loadFailed', { time: localTime(nextUtcDay()) }))
    setPhase('error')
    // The reset time comes from the server. The browser clock above is only the fallback.
    if (error instanceof ApiError && error.code === 'catalogue_prep_daily_limit') {
      void getCataloguePrepQuota().then((q) => {
        if (!closed.current) setMessage(t('products.prepare.dailyLimit', { time: localTime(new Date(q.dailyResetsAt)) }))
      }).catch(() => undefined)
    }
  // localTime changes with the language only, as t does.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])

  const showItems = useCallback((all: CataloguePrepItem[]) => {
    setItems(all.filter(isOpen))
    setNotAnalysed(all.filter((item) => item.status === 'failed' || item.status === 'cancelled').length)
    setQuotaSkipped(all.filter((item) => item.status === 'skipped').length)
    setPage(1)
    setPhase('review')
  }, [])

  const review = useCallback(async (jobId: string) => {
    const all = await loadPages((page) => getCataloguePrepItems(jobId, page))
    if (closed.current) return
    showItems(all)
  }, [showItems])

  useEffect(() => {
    // StrictMode runs this twice. Only the last run changes the state.
    let cancelled = false
    const start = async () => {
      if ('item' in target) {
        showItems([target.item])
        return
      }
      if ('productId' in target) {
        setPhase('running')
        const item = await analyseProduct(target.productId)
        if (cancelled) return
        setItems(item.status === 'analysed' ? [item] : [])
        setNotAnalysed(item.status === 'analysed' ? 0 : 1)
        setPhase('review')
        return
      }
      const [nextQuota, nextLatest] = await Promise.all([getCataloguePrepQuota(), getLatestCataloguePrepJob()])
      if (cancelled) return
      setQuota(nextQuota)
      setKeepMat(nextQuota.keepMat)
      if (nextLatest?.state === 'running') {
        setJob(nextLatest)
        setPhase('running')
        return
      }
      // Results without a decision open first, from jobs and from single analyses (ADR 271).
      const all = await loadPages(getOpenCataloguePrepResults)
      if (cancelled) return
      if (all.some(isOpen)) showItems(all)
      else setPhase('confirm')
    }
    start().catch((error) => { if (!cancelled) fail(error) })
    return () => { cancelled = true }
  }, [target, fail, showItems])

  // Poll the job until it is not running.
  useEffect(() => {
    if (phase !== 'running' || !job) return
    if (job.state !== 'running') {
      review(job.id).catch(fail)
      return
    }
    const timer = window.setTimeout(() => {
      // A failed poll tries again at the next interval. The job runs on the backend anyway.
      getCataloguePrepJob(job.id).catch(() => ({ ...job })).then((next) => { if (!closed.current) setJob(next) })
    }, POLL_MS)
    return () => window.clearTimeout(timer)
  }, [phase, job, review, fail])

  // The quota does not limit a job (ADR 272). The backend analyses until it ends.
  const count = 'productIds' in target ? target.productIds.length : quota ? Math.min(quota.unprepared, MAX_JOB_PRODUCTS) : 0
  const noQuota = quota !== null && quota.remaining <= 0

  async function startJob() {
    setPhase('loading')
    try {
      const { jobId } = await createCataloguePrepJob('productIds' in target ? { productIds: target.productIds } : { all: true }, keepMat)
      setJob(await getCataloguePrepJob(jobId))
      setPhase('running')
    } catch (error) {
      // One job per shop: show the job that runs.
      if (error instanceof ApiError && error.code === 'catalogue_prep_job_active') {
        const running = await getLatestCataloguePrepJob().catch(() => null)
        if (running) {
          setJob(running)
          setPhase('running')
          return
        }
      }
      fail(error)
    }
  }

  async function cancelJob() {
    if (!job) return
    try {
      await cancelCataloguePrepJob(job.id)
      // Items that already run finish on the backend (ADR 271). Their results open later.
      await review(job.id)
    } catch (error) {
      fail(error)
    }
  }

  async function save() {
    setPhase('applying')
    const approved = items.filter((item) => choices[item.id] === 'approved' && item.imageRef)
    const rejected = items.filter((item) => choices[item.id] === 'rejected')
    const writes = approved.map((item) => ({
      id: Number(item.productRef),
      imageId: Number(item.imageRef),
      inset: insets[item.id] ? serializePosterInset(insets[item.id]) : item.kind === 'croppable' && item.inset ? item.inset : '',
    }))
    const sum = { changed: 0, switched: 0, stale: [] as CataloguePrepItem[], turnOnFailed: false }
    const skippedIds = new Set<string>()
    try {
      for (let i = 0; i < writes.length; i += CHUNK) {
        const response = await applyPreparedProducts(writes.slice(i, i + CHUNK))
        sum.changed += response.changed
        for (const id of response.skippedIds) skippedIds.add(String(id))
      }
      // A skipped product was not written, so it stays without a decision.
      sum.stale = approved.filter((item) => skippedIds.has(item.productRef))
      const written = approved.filter((item) => !skippedIds.has(item.productRef))
      for (const [list, decision] of [[written, 'approved'], [rejected, 'rejected']] as const) {
        for (let i = 0; i < list.length; i += CHUNK) {
          await decideCataloguePrepItems(list.slice(i, i + CHUNK).map((item) => item.id), decision)
        }
      }
      // After the decisions, so a failure here does not open the results again. Only products
      // that follow the store setting: a product the merchant switched off stays off (ADR 311).
      if (optIn && turnOnApproved) {
        try {
          const ids = written.map((item) => Number(item.productRef))
          for (let i = 0; i < ids.length; i += CHUNK) {
            sum.switched += (await bulkProductPreview(ids.slice(i, i + CHUNK), 'yes', { onlyUnset: true })).changed
          }
        } catch {
          sum.turnOnFailed = true
        }
      }
      setResult(sum)
      setPhase('done')
    } catch {
      setResult(sum)
      setMessage(t('products.prepare.saveFailed', { n: sum.changed }))
      setPhase('error')
    }
    // A product switched on changes the list too, also when its image was set before.
    if (sum.changed > 0 || sum.switched > 0) onApplied()
  }

  const choose = (id: string, choice: Choice | undefined) => setChoices((current) => {
    const next = { ...current }
    if (choice) next[id] = choice
    else delete next[id]
    return next
  })
  const pages = Math.max(1, Math.ceil(items.length / pageSize))
  const shown = items.slice((page - 1) * pageSize, page * pageSize)
  // The page in view only: the merchant has not seen the results on the other pages.
  const approveAll = () => setChoices((current) => {
    const next = { ...current }
    for (const item of shown) if (usable(item)) next[item.id] = 'approved'
    return next
  })

  /** An open inset editor closes, because it would be out of sight on another page. */
  function goToPage(next: number) {
    setPage(next)
    setAdjusting(null)
    listTop.current?.scrollIntoView?.({ block: 'start' })
  }
  const decided = Object.keys(choices).length

  // A review closes only with the Close button, so a stray click or Escape does not lose it.
  const closesByAccident = phase !== 'review' && phase !== 'applying'
  const title = t('products.prepare.title')

  return (
    <div className="seeonwall-quick-edit__backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && closesByAccident) onClose() }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="seeonwall-quick-edit"
        onKeyDown={(e) => { if (e.key === 'Escape' && closesByAccident && !adjusting) onClose() }}
      >
        <div className="seeonwall-try-it__header">
          <div>
            <h2>{title}</h2>
            <p className="description">{t('products.prepare.subtitle')}</p>
          </div>
        </div>
        <div className="seeonwall-quick-edit__body">
          <p>{t('products.prepare.intro')}</p>
          {phase === 'loading' && <Loading />}
          {phase === 'confirm' && quota && (
            <>
              <p>{t('products.prepare.count', { n: count })}</p>
              <p>{t(quota.trial ? 'products.prepare.quotaTrial' : 'products.prepare.quotaMonth', { remaining: quota.remaining, limit: quota.limit })}</p>
              <p className="description">{t('products.prepare.templateHelp')}</p>
              <p>
                <label>
                  <input
                    type="checkbox"
                    checked={keepMat}
                    onChange={(e) => setKeepMat(e.target.checked)}
                  />{' '}
                  {t('products.prepare.keepMat')}
                </label>
              </p>
              <p className="description">{t('products.prepare.keepMatHelp')}</p>
              {count === 0 && !noQuota && <Notice kind="info"><p>{t('products.prepare.nothing')}</p></Notice>}
              {noQuota && <Notice kind="warning"><p>{t('products.prepare.quotaExceeded')}</p></Notice>}
            </>
          )}
          {phase === 'running' && (
            <>
              <p role="status">
                <span className="spinner is-active" aria-hidden="true" />
                {job ? t('products.prepare.running', { done: job.total - job.pending, total: job.total }) : t('products.prepare.analysing')}
              </p>
              {job?.waitsUntil && <Notice kind="info"><p>{t('products.prepare.dailyLimitWaiting', { time: localTime(new Date(job.waitsUntil)) })}</p></Notice>}
              {job && <p className="description">{t('products.prepare.runningHint')}</p>}
            </>
          )}
          {phase === 'review' && (
            <>
              {notAnalysed > 0 && <p className="description">{t('products.prepare.notAnalysed', { n: notAnalysed })}</p>}
              {quotaSkipped > 0 && <p className="description">{t('products.prepare.quotaSkipped', { n: quotaSkipped })}</p>}
              {items.length === 0 && <p>{t('products.prepare.nothingToReview')}</p>}
              {optIn && items.some(usable) && (
                <>
                  <p>
                    <label>
                      <input
                        type="checkbox"
                        checked={turnOnApproved}
                        onChange={(e) => setTurnOnApproved(e.target.checked)}
                      />{' '}
                      {t('products.prepare.turnOnApproved')}
                    </label>
                  </p>
                  <p className="description">{t(mode === 'targeted' ? 'products.prepare.turnOnApprovedTargetedHelp' : 'products.prepare.turnOnApprovedHelp')}</p>
                </>
              )}
              <div ref={listTop} />
              {items.length > 0 && (
                <ul className="seeonwall-prepare__list">
                  {shown.map((item) => (
                    <ReviewRow
                      key={item.id}
                      item={item}
                      unit={unit}
                      choice={choices[item.id]}
                      inset={insets[item.id]}
                      adjusting={adjusting === item.id}
                      onChoose={(choice) => choose(item.id, choice)}
                      onAdjust={() => setAdjusting((current) => (current === item.id ? null : item.id))}
                      onInset={(next) => setInsets((current) => ({ ...current, [item.id]: next }))}
                    />
                  ))}
                </ul>
              )}
              {items.length > PAGE_SIZES[0] && (
                <div className="tablenav bottom">
                  <div className="tablenav-pages">
                    <label>
                      {t('products.prepare.pageSize')}{' '}
                      <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); goToPage(1) }}>
                        {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                      </select>
                    </label>{' '}
                    <PaginationLinks page={page} pages={pages} onPage={goToPage} />
                  </div>
                </div>
              )}
            </>
          )}
          {phase === 'applying' && <p role="status"><span className="spinner is-active" aria-hidden="true" />{t('common.saving')}</p>}
          {phase === 'done' && (
            <Notice kind="success">
              <p role="status">
                {t('products.prepare.changed', { n: result.changed })}
                {result.stale.length > 0 && <> {t('products.prepare.skipped', { n: result.stale.length })}</>}
              </p>
              {result.stale.length > 0 && (
                <ul className="seeonwall-prepare__stale">
                  {result.stale.map((item) => <li key={item.id}>{item.title}</li>)}
                </ul>
              )}
              {result.turnOnFailed && <p role="alert">{t('products.prepare.turnOnFailed')}</p>}
            </Notice>
          )}
          {phase === 'error' && <ErrorNotice>{message}</ErrorNotice>}
        </div>
        <div className="seeonwall-quick-edit__footer">
          <button type="button" className="button" disabled={phase === 'applying'} onClick={onClose}>{t('common.close')}</button>
          {phase === 'review' && quota && (
            <button type="button" className="button" onClick={() => setPhase('confirm')}>{t('products.prepare.action')}</button>
          )}
          {phase === 'confirm' && (
            <button type="button" className="button button-primary" disabled={count === 0 || noQuota} onClick={() => void startJob()}>
              {t('products.prepare.start')}
            </button>
          )}
          {phase === 'running' && job && (
            <button type="button" className="button" onClick={() => void cancelJob()}>{t('products.prepare.cancel')}</button>
          )}
          {phase === 'review' && items.some(usable) && (
            <button type="button" className="button" onClick={approveAll}>{t('products.prepare.approveAll')}</button>
          )}
          {phase === 'review' && items.length > 0 && (
            <button type="button" className="button button-primary" disabled={decided === 0} onClick={() => void save()}>
              {t('products.prepare.save', { n: decided })}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function ReviewRow({ item, unit, choice, inset, adjusting, onChoose, onAdjust, onInset }: {
  item: CataloguePrepItem
  unit: DisplayUnit
  choice: Choice | undefined
  inset: PosterInset | undefined
  adjusting: boolean
  onChoose: (choice: Choice | undefined) => void
  onAdjust: () => void
  onInset: (next: PosterInset) => void
}) {
  const { t } = useTranslation()
  const box = inset ?? parsePosterInset(item.inset)
  const name = `seeonwall-prepare-${item.id}`
  const [resultBroken, setResultBroken] = useState(false)
  return (
    <li>
      <div className="seeonwall-prepare__row">
        {item.imageUrl && (
          <span className="seeonwall-prepare__image">
            <img src={item.imageUrl} alt="" loading="lazy" />
            {box && <span className="seeonwall-prepare__box" style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }} />}
          </span>
        )}
        {/* The artwork as the preview cuts it, so the merchant does not have to read the box. */}
        {item.imageUrl && box && !resultBroken && (
          <span className="seeonwall-prepare__result">
            <span aria-hidden="true">→</span>
            <CroppedImage src={item.imageUrl} inset={box} maxPx={120} onError={() => setResultBroken(true)} />
          </span>
        )}
        <div>
          <strong>{item.title}</strong>
          <div className="description">
            {t(`products.prepare.kind.${item.kind}`)}
            {item.matched && <> · {t('products.prepare.matched')}</>}
            {item.keepMat && usable(item) && <> · {t('products.prepare.keptMat')}</>}
          </div>
          {usable(item) ? (
            <fieldset>
              <legend className="screen-reader-text">{item.title}</legend>
              <label><input type="radio" name={name} checked={choice === 'approved'} onChange={() => onChoose('approved')} /> {t('products.prepare.approve')}</label>{' '}
              <label><input type="radio" name={name} checked={choice === 'rejected'} onChange={() => onChoose('rejected')} /> {t('products.prepare.reject')}</label>{' '}
              <button type="button" className="button-link" aria-expanded={adjusting} onClick={onAdjust}>{t('products.prepare.adjust')}</button>
            </fieldset>
          ) : (
            <>
              <p className="description">{t(`products.prepare.reason.${item.reason && REASONS.has(item.reason) ? item.reason : 'unknown'}`)}</p>
              <a href={`post.php?post=${encodeURIComponent(item.productRef)}&action=edit&seeonwall=image`}>{t('products.prepare.edit')}</a>{' '}
              <label><input type="checkbox" checked={choice === 'rejected'} onChange={(e) => onChoose(e.target.checked ? 'rejected' : undefined)} /> {t('products.prepare.dismiss')}</label>
            </>
          )}
        </div>
      </div>
      {adjusting && item.imageUrl && (
        // product.css styles the editor under this id only (see QuickEditDialog).
        <div id="seeonwall_product_data">
          <InsetEditor
            imageUrl={item.imageUrl}
            imageWidth={0}
            imageHeight={0}
            value={box ?? FULL}
            onChange={onInset}
            posterWidthCm={null}
            posterHeightCm={null}
            unit={unit}
          />
        </div>
      )}
    </li>
  )
}
