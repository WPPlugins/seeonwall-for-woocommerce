import { useEffect, useRef } from 'react'
import { applyLook, frameDrawn, readFrame, readFrameWithoutState, type MountLook, type PreviewResult } from './preview'

interface SnippetApi {
  init?: () => unknown
  destroy?: () => void
}

/** Longer than the time the snippet looks for a size control (about 4 s, ADR 185). */
const SETTLE_MS = 8000
/** The page itself must load in this time. */
const LOAD_MS = 20000
const POLL_MS = 200

/**
 * A product page in a frame. It reports one result, then stays as it is.
 *
 * The frame is read after `load` and again on a clock, because the snippet decides after the
 * page loads: it waits for the shop settings and for a size control.
 */
export function PreviewFrame({ url, productUrl, title, hidden, className, look, onResult, onDrawn }: {
  url: string
  /** The product the frame shows. Mounts of other products on the page do not count. */
  productUrl?: string
  title: string
  hidden?: boolean
  className?: string
  /** A look to show without a new page. The mount takes it and the snippet starts again. */
  look?: MountLook
  onResult: (result: PreviewResult) => void
  /** Called once, when the button is on the page, which is before the snippet has a result. */
  onDrawn?: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const report = useRef(onResult)
  const drawnReport = useRef(onDrawn)
  const lookRef = useRef(look)
  useEffect(() => {
    report.current = onResult
    drawnReport.current = onDrawn
    lookRef.current = look
  })

  // A new look goes onto the page that is there. Only a change of position needs a new page.
  const lookKey = JSON.stringify(look ?? null)
  useEffect(() => {
    restyle(frame.current, lookRef.current)
  }, [lookKey])

  useEffect(() => {
    let done = false
    let drawn = false
    let poll = 0
    let settleTimer = 0
    const finish = (result: PreviewResult) => {
      if (done) return
      done = true
      window.clearInterval(poll)
      window.clearTimeout(loadTimer)
      window.clearTimeout(settleTimer)
      // The merchant looks for the button, and the product page puts it below the fold.
      // The frame's own window scrolls, not scrollIntoView(): that scrolls the admin page too.
      try {
        const win = frame.current?.contentWindow
        const mount = frame.current?.contentDocument?.querySelector('.seeonwall-button')
        if (win && mount) win.scrollTo({ top: mount.getBoundingClientRect().top + win.scrollY - win.innerHeight / 2 })
      } catch {
        // A frame of another origin cannot be scrolled from here.
      }
      report.current(result)
    }
    const loadTimer = window.setTimeout(() => finish({ kind: 'failed' }), LOAD_MS)
    const onLoad = () => {
      // A link or a redirect in the frame loads again. Only the last page is read.
      window.clearTimeout(loadTimer)
      window.clearInterval(poll)
      window.clearTimeout(settleTimer)
      if (done) return
      let doc: Document | null = null
      try {
        doc = frame.current?.contentDocument ?? null
      } catch {
        doc = null
      }
      if (!doc) {
        finish({ kind: 'failed' })
        return
      }
      // A snippet that reports no state is read from its button once its wait is over. One
      // that reports state and has not decided by then is a timeout.
      settleTimer = window.setTimeout(() => {
        finish(doc && !doc.documentElement.hasAttribute('data-seeonwall-ready') && !doc.querySelector('[data-seeonwall-state]')
          ? readFrameWithoutState(doc, productUrl)
          : { kind: 'timeout' })
      }, SETTLE_MS)
      poll = window.setInterval(() => {
        if (!doc) return
        if (!drawn && frameDrawn(doc, productUrl)) {
          drawn = true
          restyle(frame.current, lookRef.current)
          drawnReport.current?.()
        }
        const result = readFrame(doc, productUrl)
        if (result) finish(result)
      }, POLL_MS)
    }
    const el = frame.current
    el?.addEventListener('load', onLoad)
    return () => {
      done = true
      el?.removeEventListener('load', onLoad)
      window.clearInterval(poll)
      window.clearTimeout(loadTimer)
      window.clearTimeout(settleTimer)
    }
  }, [url, productUrl])

  // A hidden frame is moved off the screen, not `display: none`: the snippet looks for a size
  // control that has a box, and a frame with no layout gives none.
  return (
    <iframe
      ref={frame}
      src={url}
      title={title}
      className={hidden ? 'seeonwall-setup__frame seeonwall-setup__frame--offscreen' : className ?? 'seeonwall-setup__frame'}
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
    />
  )
}

/** Put the look on every mount of the frame, and start the snippet again when one changed. */
function restyle(el: HTMLIFrameElement | null, look: MountLook | undefined): void {
  if (!el || !look) return
  try {
    const doc = el.contentDocument
    const api = (el.contentWindow as (Window & { SeeOnWall?: SnippetApi }) | null)?.SeeOnWall
    if (!doc || !api?.destroy || !api.init) return
    let changed = false
    doc.querySelectorAll<HTMLElement>('.seeonwall-button').forEach((mount) => {
      if (applyLook(mount, look)) changed = true
    })
    if (!changed) return
    api.destroy()
    void api.init()
  } catch {
    // A frame of another origin cannot be changed from here.
  }
}
