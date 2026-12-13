// GENERATED FILE — DO NOT EDIT.
// Copied from frontend-visualizer/src/utils/transparentTrim.ts
// by shopify/scripts/sync-poster-inset.mjs. Edit the source and re-run
// `npm run sync-inset` in shopify/.
import { useEffect, useState } from 'react'
import type { PosterInset } from './posterInset'

/**
 * A pixel is part of the print when its alpha is at least half. A soft drop shadow around
 * a cut-out print is lighter than this, so the shadow is trimmed with the empty border.
 */
const OPAQUE_ALPHA = 128

/** The longest side that is measured by default. A larger image is scaled down first. */
const MAX_SIDE = 1000

/**
 * The inset of the opaque part of an image, from its RGBA pixels. Null when the opaque
 * part fills the image or when no pixel is opaque.
 */
export function opaqueInset(rgba: ArrayLike<number>, width: number, height: number): PosterInset | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] < OPAQUE_ALPHA) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  if (x1 < 0) return null
  if (x0 === 0 && y0 === 0 && x1 === width - 1 && y1 === height - 1) return null
  return {
    left: (100 * x0) / width,
    top: (100 * y0) / height,
    width: (100 * (x1 - x0 + 1)) / width,
    height: (100 * (y1 - y0 + 1)) / height,
  }
}

/** The longest wait for a measurement. The session waits for it, so a slow image must not stop it. */
const TIMEOUT_MS = 3000

/** The measurements of this page, by URL: each image is measured once. */
const pending = new Map<string, Promise<PosterInset | null>>()
const measured = new Map<string, PosterInset | null>()

/**
 * The inset that removes the transparent border of the image at [url], or null. The pixels
 * can be read only when the host of the image allows CORS. When it does not, or the image
 * does not load in [TIMEOUT_MS], the result is null and the poster shows uncropped.
 */
// ponytail: art with transparent parts at its edge is trimmed too, and then shows larger than
// its sheet. Add a shop setting to turn the trim off if a shop sells such art.
export function measureTransparentInset(url: string, maxSide = MAX_SIDE): Promise<PosterInset | null> {
  const key = `${maxSide} ${url}`
  let promise = pending.get(key)
  if (!promise) {
    promise = measure(url, maxSide).then((inset) => {
      measured.set(key, inset)
      return inset
    })
    pending.set(key, promise)
  }
  return promise
}

function measure(url: string, maxSide: number): Promise<PosterInset | null> {
  try {
    // A JPEG has no alpha channel. Do not load it a second time.
    if (/\.jpe?g$/i.test(new URL(url, location.href).pathname)) return Promise.resolve(null)
  } catch {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    const img = new Image()
    const timer = setTimeout(() => resolve(null), TIMEOUT_MS)
    const done = (inset: PosterInset | null) => {
      clearTimeout(timer)
      resolve(inset)
    }
    img.crossOrigin = 'anonymous'
    img.onerror = () => done(null)
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
        const w = Math.max(1, Math.round(img.naturalWidth * scale))
        const h = Math.max(1, Math.round(img.naturalHeight * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return done(null)
        ctx.drawImage(img, 0, 0, w, h)
        done(opaqueInset(ctx.getImageData(0, 0, w, h).data, w, h))
      } catch {
        done(null)
      }
    }
    img.src = url
  })
}

/**
 * The inset that removes the transparent border around the print on the image at `url`
 * (`measureTransparentInset`). Undefined while it is measured. Null with no URL, and when the
 * image has no such border. The Shopify admin uses it too, so that its thumbnails show the crop
 * of the preview. A thumbnail gives a small [maxSide].
 */
export function useTransparentInset(url: string | null | undefined, maxSide = MAX_SIDE): PosterInset | null | undefined {
  // The result is in `measured`. The state only renders again when it arrives.
  const [, setDone] = useState(0)

  useEffect(() => {
    if (!url || measured.has(`${maxSide} ${url}`)) return
    let cancelled = false
    void measureTransparentInset(url, maxSide).then(() => {
      if (!cancelled) setDone((n) => n + 1)
    })
    return () => { cancelled = true }
  }, [url, maxSide])

  if (!url) return null
  const key = `${maxSide} ${url}`
  return measured.has(key) ? measured.get(key) : undefined
}
