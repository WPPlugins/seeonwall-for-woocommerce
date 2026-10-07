import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bulkProductInset, getProducts } from '../api'
import type { ProductRow } from '../types'
import { FINGERPRINT_PX, canMatchMockupTemplate, matchesMockupTemplate, mockupTemplate } from '../product/shared/artworkDetect'
import { parsePosterInset } from '../product/shared/posterInset'
import { loadBitmap } from '../product/imagePixels'

/** The largest page the products route gives, and the largest bulk request it takes. */
const PAGE = 100
/** Images read at the same time. */
const CONCURRENCY = 6

type Phase = 'scanning' | 'notReadable' | 'notTemplate' | 'scanFailed' | 'review' | 'applying' | 'done' | 'error'

interface Match {
  row: ProductRow
  /** The product has its own inset. It is not selected at the start. */
  alreadySet: boolean
}

async function eachWithLimit<T>(items: T[], limit: number, stop: () => boolean, fn: (item: T) => Promise<void>) {
  let next = 0
  const worker = async () => {
    while (next < items.length && !stop()) await fn(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/**
 * Finds the products whose image comes from the same mockup template as the image of `row`,
 * and sets the inset of `row` on the products that the merchant selects (ADR 267).
 *
 * The match compares the image around the artwork area of `row`, not the artwork
 * (`matchesMockupTemplate`), so a room scene is a template too. Each image is read in the
 * browser, so an image that the browser cannot read is counted and not matched.
 */
export function MockupMatchDialog({ row, onClose, onApplied }: {
  row: ProductRow & { poster: NonNullable<ProductRow['poster']> }
  onClose: () => void
  onApplied: () => void
}) {
  const { t } = useTranslation()
  const [phase, setPhase] = useState<Phase>('scanning')
  const [checked, setChecked] = useState(0)
  const [total, setTotal] = useState(0)
  const [unreadable, setUnreadable] = useState(0)
  const [matches, setMatches] = useState<Match[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [result, setResult] = useState({ changed: 0, skipped: 0 })
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => { dialogRef.current?.focus() }, [])

  useEffect(() => {
    // StrictMode runs this twice. The first run is cancelled before any image loads.
    let cancelled = false
    const scan = async () => {
      const bitmap = await loadBitmap(row.poster.scanUrl, FINGERPRINT_PX)
      if (cancelled) return
      if (!bitmap) {
        setPhase('notReadable')
        return
      }
      // The row action is only given for a row with an inset, thus a box is there.
      const box = parsePosterInset(row.poster.inset)
      const reference = box && mockupTemplate(bitmap, box)
      if (!reference || !canMatchMockupTemplate(reference)) {
        setPhase('notTemplate')
        return
      }
      const found: Match[] = []
      for (let page = 1, pages = 1; page <= pages; page++) {
        const response = await getProducts({ page, perPage: PAGE, search: '', status: '' })
        if (cancelled) return
        pages = response.pages
        setTotal(response.total)
        const candidates = response.items.filter((item) => item.id !== row.id && item.poster?.scanUrl)
        setChecked((n) => n + response.items.length - candidates.length)
        await eachWithLimit(candidates, CONCURRENCY, () => cancelled, async (item) => {
          const image = await loadBitmap(item.poster!.scanUrl, FINGERPRINT_PX)
          if (cancelled) return
          if (!image) setUnreadable((n) => n + 1)
          else if (matchesMockupTemplate(reference, image)) found.push({ row: item, alreadySet: item.poster!.inset !== '' })
          setChecked((n) => n + 1)
        })
        if (cancelled) return
      }
      setMatches(found)
      setSelected(new Set(found.filter((m) => !m.alreadySet).map((m) => m.row.id)))
      setPhase('review')
    }
    scan().catch(() => { if (!cancelled) setPhase('scanFailed') })
    return () => { cancelled = true }
  }, [row])

  async function apply() {
    setPhase('applying')
    const items = matches.filter((m) => selected.has(m.row.id)).map((m) => ({ id: m.row.id, imageId: m.row.poster!.id, scanUrl: m.row.poster!.scanUrl }))
    const sum = { changed: 0, skipped: 0 }
    try {
      for (let i = 0; i < items.length; i += PAGE) {
        const response = await bulkProductInset(items.slice(i, i + PAGE), row.poster.inset)
        sum.changed += response.changed
        sum.skipped += response.skipped
      }
      setResult(sum)
      setPhase('done')
    } catch {
      setResult(sum)
      setPhase('error')
    }
    if (sum.changed > 0) onApplied()
  }

  const toggle = (id: number) => setSelected((s) => {
    const next = new Set(s)
    if (!next.delete(id)) next.add(id)
    return next
  })

  // The scan can be stopped at any time. A finished review closes only with the Close button,
  // so a stray click or Escape does not lose it.
  const closesByAccident = phase !== 'review' && phase !== 'applying'
  const title = t('products.mockup.title', { name: row.name })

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
          <h2>{title}</h2>
        </div>
        <div className="seeonwall-quick-edit__body">
          <p>{t('products.mockup.intro')}</p>
          {phase === 'scanning' && (
            <p role="status"><span className="spinner is-active" aria-hidden="true" />{t('products.mockup.scanning', { checked, total })}</p>
          )}
          {phase === 'scanFailed' && <div className="notice notice-error inline"><p role="alert">{t('products.mockup.scanFailed')}</p></div>}
          {phase === 'notReadable' && <div className="notice notice-warning inline"><p>{t('products.mockup.notReadable')}</p></div>}
          {phase === 'notTemplate' && <div className="notice notice-warning inline"><p>{t('products.mockup.notTemplate')}</p></div>}
          {phase === 'review' && (
            <>
              <p>{t('products.mockup.found', { n: matches.length })}</p>
              {matches.length > 0 && (
                <ul className="seeonwall-mockup__list">
                  {matches.map(({ row: match, alreadySet }) => (
                    <li key={match.id}>
                      <label>
                        <input type="checkbox" checked={selected.has(match.id)} onChange={() => toggle(match.id)} />
                        <img src={match.poster!.scanUrl} alt="" width={32} height={32} />
                        {match.name}
                        {alreadySet && <span className="description"> — {t('products.mockup.alreadySet')}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {(phase === 'review' || phase === 'done') && unreadable > 0 && (
            <p className="description">{t('products.mockup.unreadable', { n: unreadable })}</p>
          )}
          {phase === 'applying' && <p role="status"><span className="spinner is-active" aria-hidden="true" />{t('common.saving')}</p>}
          {phase === 'done' && (
            <div className="notice notice-success inline">
              <p role="status">
                {t('products.mockup.changed', { n: result.changed })}
                {result.skipped > 0 && <> {t('products.mockup.skipped', { n: result.skipped })}</>}
              </p>
            </div>
          )}
          {phase === 'error' && (
            <div className="notice notice-error inline">
              <p role="alert">{t('products.mockup.failed', { n: result.changed })}</p>
            </div>
          )}
        </div>
        <div className="seeonwall-quick-edit__footer">
          <button type="button" className="button" disabled={phase === 'applying'} onClick={onClose}>{t('common.close')}</button>
          {phase === 'review' && (
            <button type="button" className="button button-primary" disabled={selected.size === 0} onClick={() => void apply()}>
              {t('products.mockup.apply', { n: selected.size })}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
