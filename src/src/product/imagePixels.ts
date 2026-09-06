import type { Bitmap } from './shared/artworkDetect'

/**
 * The browser half of artwork detection: turns an image URL into raw pixels. The half that
 * is worth testing lives in shared/artworkDetect.ts, which takes a Bitmap and needs no DOM.
 *
 * **Never throws, never rejects.** Every failure path resolves null — a tainted canvas (an
 * image URL on another host with no CORS header), a slow or missing image, a browser with no
 * 2D context. A merchant must lose the suggestion, not the ability to draw the box by hand.
 */
export async function loadBitmap(url: string, maxSide: number, timeoutMs = 10_000): Promise<Bitmap | null> {
  const image = await loadImage(url, timeoutMs)
  if (!image) return null

  const scale = Math.min(1, maxSide / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))

  try {
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(image, 0, 0, width, height)
    const data = ctx.getImageData(0, 0, width, height)
    return { data: data.data, width, height }
  } catch {
    return null
  }
}

function loadImage(url: string, timeoutMs: number): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    let settled = false
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      image.src = ''
      finish(null)
    }, timeoutMs)
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    image.onload = () => finish(image)
    image.onerror = () => finish(null)
    image.src = url
  })
}
