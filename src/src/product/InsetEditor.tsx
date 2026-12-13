import { useCallback, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { PosterInset } from './shared/posterInset'
import { applyDrag, aspectCheck, snapToDeclared, type DragMode } from './shared/insetGeometry'
import { coversPoint, INSET, LOUPE_PX, placeLoupe, type Place } from './shared/loupePlacement'
import { formatLength, type DisplayUnit } from './format'
import { Notice } from '../ui'

interface InsetEditorProps {
  imageUrl: string
  /** Pixel size of the image when the server knows it; 0 lets the editor read it on load. */
  imageWidth: number
  imageHeight: number
  /** The rectangle, in percentages of the source image. */
  value: PosterInset
  onChange: (next: PosterInset) => void
  /** Declared print size, for the proportions check. Null when the product has none. */
  posterWidthCm: number | null
  posterHeightCm: number | null
  unit: DisplayUnit
  disabled?: boolean
}

/** Corner and edge handles, in the order they are rendered. */
const HANDLES: Array<{ mode: DragMode; x: number; y: number; cursor: string }> = [
  { mode: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { mode: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
  { mode: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { mode: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
  { mode: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
  { mode: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
  { mode: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { mode: 'w', x: 0, y: 0.5, cursor: 'ew-resize' },
]

const NUDGE_PCT = 0.5
const COARSE_NUDGE_PCT = 5

const LOUPE_ZOOM = 3
const LOUPE_CROSS = `M${LOUPE_PX / 2} ${LOUPE_PX / 2 - 10}v20M${LOUPE_PX / 2 - 10} ${LOUPE_PX / 2}h20`

/** The dragged handle, as a fraction of the box, and the image size on screen in px. */
type LoupeState = { hx: number; hy: number; w: number; h: number }

/**
 * Draws the artwork rectangle over the poster image (ADR 092).
 *
 * A port of frontend-shopify's PosterInsetEditor onto wp-admin CSS: the same geometry module
 * underneath (shared/insetGeometry.ts, synced), the same handles, the same keyboard nudges.
 * Controlled and deliberately dumb — it owns no inset state, runs no detection and fetches
 * nothing; the panel decides when a box exists.
 */
export function InsetEditor({
  imageUrl,
  imageWidth,
  imageHeight,
  value,
  onChange,
  posterWidthCm,
  posterHeightCm,
  unit,
  disabled = false,
}: InsetEditorProps) {
  const { t } = useTranslation()
  const overlayRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ mode: DragMode; start: PosterInset; startX: number; startY: number } | null>(null)
  const [loupe, setLoupe] = useState<LoupeState | null>(null)

  // A URL image arrives with no pixel size, and the proportions check needs one. Read it
  // from the image itself once it is on screen.
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const pixelW = imageWidth || natural?.w || 0
  const pixelH = imageHeight || natural?.h || 0

  const check = pixelW && pixelH ? aspectCheck(value, pixelW, pixelH, posterWidthCm, posterHeightCm) : null

  const beginDrag = useCallback((e: PointerEvent<HTMLElement>, mode: DragMode) => {
    if (disabled) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { mode, start: value, startX: e.clientX, startY: e.clientY }
    // No loupe for a move of the whole box, or before the image has a size on screen.
    const handle = HANDLES.find((x) => x.mode === mode)
    const rect = overlayRef.current?.getBoundingClientRect()
    if (handle && rect && rect.width > 0 && rect.height > 0) {
      setLoupe({ hx: handle.x, hy: handle.y, w: rect.width, h: rect.height })
    }
  }, [disabled, value])

  const moveDrag = useCallback((e: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    const overlay = overlayRef.current
    if (!drag || !overlay) return
    e.stopPropagation()
    // Read the rect fresh each move: a cached one goes stale the moment the page scrolls
    // under a captured pointer.
    const rect = overlay.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const dxPct = ((e.clientX - drag.startX) / rect.width) * 100
    const dyPct = ((e.clientY - drag.startY) / rect.height) * 100
    onChange(applyDrag(drag.start, drag.mode, dxPct, dyPct))
  }, [onChange])

  const endDrag = useCallback((e: PointerEvent<HTMLElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    dragRef.current = null
    setLoupe(null)
  }, [])

  const onKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const step = e.shiftKey ? COARSE_NUDGE_PCT : NUDGE_PCT
    const mode: DragMode = e.altKey ? 'se' : 'move'
    let dx = 0
    let dy = 0
    if (e.key === 'ArrowLeft') dx = -step
    else if (e.key === 'ArrowRight') dx = step
    else if (e.key === 'ArrowUp') dy = -step
    else if (e.key === 'ArrowDown') dy = step
    else return
    e.preventDefault()
    onChange(applyDrag(value, mode, dx, dy))
  }, [disabled, onChange, value])

  const pct = (n: number) => `${n}%`

  // The wrapper takes the image's own aspect ratio, so the <img> fills it exactly and the
  // overlay's box IS the image's box — no letterbox arithmetic to get wrong.
  const frameStyle: CSSProperties = pixelW && pixelH ? { aspectRatio: `${pixelW} / ${pixelH}` } : {}

  const readout = t('product.inset.readout', {
    left: value.left.toFixed(1),
    top: value.top.toFixed(1),
    width: value.width.toFixed(1),
    height: value.height.toFixed(1),
  })

  const sizeVars = (impliedHeightCm: number) => ({
    boxW: formatLength(posterWidthCm ?? 0, unit),
    boxH: formatLength(impliedHeightCm, unit),
    declW: formatLength(posterWidthCm ?? 0, unit),
    declH: formatLength(posterHeightCm ?? 0, unit),
    unit,
  })

  return (
    <div className="sow-inset">
      <div className="sow-inset__frame" style={frameStyle} ref={overlayRef}>
        <img
          src={imageUrl}
          alt=""
          draggable={false}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        />

        {/* Four scrims rather than a giant spread box-shadow, which escapes the panel. */}
        <div className="sow-inset__scrim" style={{ left: 0, top: 0, right: 0, height: pct(value.top) }} />
        <div className="sow-inset__scrim" style={{ left: 0, top: pct(value.top + value.height), right: 0, bottom: 0 }} />
        <div className="sow-inset__scrim" style={{ left: 0, top: pct(value.top), width: pct(value.left), height: pct(value.height) }} />
        <div className="sow-inset__scrim" style={{ left: pct(value.left + value.width), top: pct(value.top), right: 0, height: pct(value.height) }} />

        <div
          role="group"
          tabIndex={disabled ? -1 : 0}
          aria-label={t('product.inset.rectLabel')}
          className={`sow-inset__box${disabled ? ' is-disabled' : ''}`}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => beginDrag(e, 'move')}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          style={{ left: pct(value.left), top: pct(value.top), width: pct(value.width), height: pct(value.height) }}
        >
          {!disabled && HANDLES.map((h) => (
            <div
              key={h.mode}
              className="sow-inset__handle"
              onPointerDown={(e) => beginDrag(e, h.mode)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onLostPointerCapture={endDrag}
              style={{ left: pct(h.x * 100), top: pct(h.y * 100), cursor: h.cursor }}
            />
          ))}
        </div>

        {loupe && <Loupe src={imageUrl} value={value} {...loupe} />}
      </div>

      <p className="description sow-inset__readout">{readout}</p>

      {check === null && posterWidthCm === null && (
        <p className="description">{t('product.inset.aspect.noSize')}</p>
      )}

      {check?.severity === 'minor' && (
        <p className="description">{t('product.inset.aspect.minor', sizeVars(check.impliedHeightCm))}</p>
      )}

      {check?.severity === 'severe' && (
        <Notice kind="warning" className="sow-inset__notice">
          <p>
            <strong>{t('product.inset.aspect.severeHeading')}</strong>{' '}
            {t('product.inset.aspect.severeBody', sizeVars(check.impliedHeightCm))}
          </p>
          <p>
            <button
              type="button"
              className="button"
              disabled={disabled}
              onClick={() => onChange(snapToDeclared(value, pixelW, pixelH, posterWidthCm!, posterHeightCm!))}
            >
              {t('product.inset.aspect.snap')}
            </button>
          </p>
        </Notice>
      )}
    </div>
  )
}

/**
 * A magnified view of the image at the dragged handle, so the merchant can put the handle
 * exactly on the edge of the print. It stays in a corner of the image clear of the pointer.
 */
function Loupe({ src, value, hx, hy, w, h }: { src: string; value: PosterInset } & LoupeState) {
  const px = value.left + hx * value.width
  const py = value.top + hy * value.height
  const [place, setPlace] = useState<Place | null>(null)
  const next = placeLoupe(place, (px / 100) * w, (py / 100) * h, w, h)
  // Kept from the previous render, so the loupe does not jump during the drag.
  if (next !== place) setPlace(next)
  // On a small image no corner is clear of the handle. Then the loupe would hide the handle.
  if (coversPoint(next, (px / 100) * w, (py / 100) * h, w, h)) return null
  const zw = w * LOUPE_ZOOM
  const zh = h * LOUPE_ZOOM
  // Image % to loupe px, with the handle at the centre.
  const toX = (x: number) => LOUPE_PX / 2 + ((x - px) / 100) * zw
  const toY = (y: number) => LOUPE_PX / 2 + ((y - py) / 100) * zh
  const box = {
    x: toX(value.left),
    y: toY(value.top),
    width: (value.width / 100) * zw,
    height: (value.height / 100) * zh,
    fill: 'none',
  }
  return (
    <div
      className="sow-inset__loupe"
      aria-hidden="true"
      style={{
        [next.startsWith('top') ? 'top' : 'bottom']: INSET,
        [next.endsWith('left') ? 'left' : 'right']: INSET,
        width: LOUPE_PX,
        height: LOUPE_PX,
        // JSON.stringify quotes and escapes the URL, so a quote in it cannot end the CSS string.
        backgroundImage: `url(${JSON.stringify(src)})`,
        backgroundSize: `${zw}px ${zh}px`,
        backgroundPosition: `${toX(0)}px ${toY(0)}px`,
      }}
    >
      <svg width={LOUPE_PX} height={LOUPE_PX}>
        {/* A dark line under a light one, so the lines show on any image. */}
        <rect {...box} stroke="rgba(0, 0, 0, 0.6)" strokeWidth="3" />
        <rect {...box} stroke="#fff" strokeWidth="1.5" />
        <path d={LOUPE_CROSS} stroke="rgba(0, 0, 0, 0.6)" strokeWidth="3" />
        <path d={LOUPE_CROSS} stroke="#fff" strokeWidth="1.5" />
      </svg>
    </div>
  )
}
