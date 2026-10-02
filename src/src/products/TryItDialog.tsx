import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createTryItSession, getProductTryIt } from '../api'
import type { ProductRow } from '../types'

type Session = Awaited<ReturnType<typeof createTryItSession>>

/** A session closer to its end than this is not used again: the dialog can stay open a while. */
const SESSION_REUSE_MARGIN_MS = 60 * 60 * 1000

/**
 * One session for all previews of this page visit, as in the Shopify app. The wall photo
 * belongs to the session, so the merchant keeps the wall from one product to the next.
 */
let previewSession: Promise<Session> | null = null

async function sessionFor(widthCm: number, heightCm: number): Promise<Session> {
  if (previewSession) {
    try {
      const session = await previewSession
      if (Date.parse(session.expiresAt) - Date.now() > SESSION_REUSE_MARGIN_MS) return session
    } catch {
      // The request failed. Make a new one below.
    }
  }
  previewSession = createTryItSession(widthCm, heightCm)
  return previewSession
}

/** The product on a wall, in the real visualizer, with a session the merchant owns. */
export function TryItDialog({ row, onClose }: { row: ProductRow; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    try {
      const { embedUrl, query } = await getProductTryIt(row.id)
      const session = await sessionFor(Number(query.posterWidthCm), Number(query.posterHeightCm))
      const next = new URL(embedUrl)
      for (const [key, value] of Object.entries(query)) next.searchParams.set(key, value)
      next.searchParams.set('lang', i18n.language.split('-')[0])
      next.searchParams.set('sessionId', session.sessionId)
      next.searchParams.set('resumeCreated', '1')
      // In the fragment, never the query (ADR 198).
      if (session.capability) next.hash = `owner=${encodeURIComponent(session.capability)}`
      setUrl(next.toString())
    } catch {
      setFailed(true)
    }
  }, [row.id, i18n.language])

  // Through a ref, as in the Shopify drawer: the lint rule reads any call of `load` here as a
  // state change in the effect.
  const loadRef = useRef(load)
  useEffect(() => { loadRef.current = load })
  useEffect(() => {
    dialogRef.current?.showModal?.()
    void loadRef.current()
  }, [])

  // The embed tells when its session is gone (expired, cleaned up). Make a new one.
  useEffect(() => {
    if (!url) return
    const embedOrigin = new URL(url).origin
    function onMessage(event: MessageEvent) {
      if (event.origin !== embedOrigin) return
      if ((event.data as { type?: string } | null)?.type !== 'seeonwall:session-invalidated') return
      previewSession = null
      setUrl(null)
      void load()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [url, load])

  return (
    <dialog ref={dialogRef} className="seeonwall-try-it" aria-label={row.name} onClose={onClose}>
      <div className="seeonwall-try-it__header">
        <h2>{row.name}</h2>
        <button type="button" className="button-link" onClick={() => dialogRef.current?.close()} aria-label={t('common.close')}>
          <span className="dashicons dashicons-no-alt" aria-hidden="true" />
        </button>
      </div>
      {url && <iframe src={url} title={t('products.tryIt')} allow="camera" className="seeonwall-try-it__frame" />}
      {!url && !failed && <p role="status"><span className="spinner is-active" aria-hidden="true" />{t('common.loading')}</p>}
      {failed && (
        <div className="notice notice-error inline">
          <p role="alert">
            {t('products.tryItFailed')}{' '}
            <button type="button" className="button-link" onClick={() => { setFailed(false); void load() }}>{t('common.retry')}</button>
          </p>
        </div>
      )}
    </dialog>
  )
}
