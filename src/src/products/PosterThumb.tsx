import { useState } from 'react'
import type { ProductRow } from '../types'
import { parsePosterInset } from '../product/shared/posterInset'
import { CroppedImage } from './CroppedImage'

/** The side of the row thumbnail, and the longest side of the hover preview, in px. */
const THUMB_PX = 40
const PREVIEW_PX = 240

/**
 * The row thumbnail of the product tables: the image that the preview uses, cut to the artwork
 * area, as in the Shopify app. On hover or focus, a larger copy shows. With [onClick] it is a button.
 */
export function PosterThumb({ row, label, onClick }: { row: ProductRow; label?: string; onClick?: () => void }) {
  // The images that did not load. The row then tries the product thumbnail, then shows the placeholder.
  const [broken, setBroken] = useState<string[]>([])
  const poster = row.poster?.scanUrl
  const src = [poster, row.thumb].find((url) => url && !broken.includes(url)) ?? ''
  // The inset belongs to the poster image, not to the product thumbnail.
  const inset = src === poster ? parsePosterInset(row.poster?.inset) : null
  const ok = src !== ''
  const thumb = ok
    ? <CroppedImage key={src} src={src} inset={inset} maxPx={THUMB_PX} onError={() => setBroken((now) => [...now, src])} />
    : <span className="seeonwall-products__thumb-empty" />

  return (
    <span className="seeonwall-products__thumb-wrap">
      {onClick ? (
        <button type="button" className="seeonwall-products__thumb" onClick={onClick} aria-label={label}>{thumb}</button>
      ) : (
        <span className="seeonwall-products__thumb" aria-hidden="true">{thumb}</span>
      )}
      {ok && (
        <span className="seeonwall-products__thumb-preview" aria-hidden="true">
          <CroppedImage key={src} src={src} inset={inset} maxPx={PREVIEW_PX} />
        </span>
      )}
    </span>
  )
}
