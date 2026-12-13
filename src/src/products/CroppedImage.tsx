import { useState } from 'react'
import { posterInsetImageStyle, type PosterInset } from '../product/shared/posterInset'
import { useTransparentInset } from '../product/shared/transparentTrim'

/** The trim is measured at the size of the largest copy, the 240px hover preview. A full-size scan is slow on a long table. */
const THUMB_TRIM_SIDE = 240

/** An image cut to [inset], or the full image, with a longest side of [maxPx]. The box gets its proportions when the image loads. */
export function CroppedImage({ src, inset, maxPx, onError }: { src: string; inset: PosterInset | null; maxPx: number; onError?: () => void }) {
  const [imageAspect, setImageAspect] = useState<number | null>(null)
  // With no inset, the visualizer trims a transparent border (ADR 356), so the thumbnail does too.
  const trim = useTransparentInset(inset ? null : src, THUMB_TRIM_SIDE)
  const area = inset ?? trim ?? { left: 0, top: 0, width: 100, height: 100 }
  const aspect = imageAspect ? imageAspect * area.width / area.height : 1
  const width = Math.min(maxPx, maxPx * aspect)
  return (
    <span style={{ display: 'block', position: 'relative', overflow: 'hidden', width, height: width / aspect, visibility: imageAspect && trim !== undefined ? 'visible' : 'hidden' }}>
      <img
        src={src}
        alt=""
        onLoad={(e) => setImageAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
        onError={onError}
        style={posterInsetImageStyle(area)}
      />
    </span>
  )
}
