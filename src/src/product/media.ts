import type { DraftImage, WpMediaAttachment } from './types'

/**
 * The media-library picker, which is wp.media (loaded by wp_enqueue_media()) behind one
 * function. Resolves null when the merchant closes the frame without choosing.
 *
 * One frame per call rather than one cached frame: the frame is cheap, and a cached one keeps
 * the previous selection highlighted, which reads as "already chosen" for an image that is not.
 */
export function pickImage(labels: { title: string; button: string }): Promise<DraftImage | null> {
  return new Promise((resolve) => {
    const factory = window.wp?.media
    if (!factory) {
      resolve(null)
      return
    }
    const frame = factory({
      title: labels.title,
      button: { text: labels.button },
      library: { type: 'image' },
      multiple: false,
    })
    let settled = false
    frame.on('select', () => {
      settled = true
      resolve(toDraftImage(frame.state().get('selection').first().toJSON()))
    })
    // wp.media fires no dedicated "cancelled" event that is reliable across versions; the
    // frame's `close` is the one that always fires. It also fires *before* `select` when the
    // merchant confirms — the toolbar closes the frame, then triggers the selection — so the
    // cancel verdict waits a tick, and a select arriving in that tick wins.
    frame.on('close', () => {
      setTimeout(() => {
        if (!settled) resolve(null)
      }, 0)
    })
    frame.open()
  })
}

export function mediaAvailable(): boolean {
  return typeof window.wp?.media === 'function'
}

export function toDraftImage(attachment: WpMediaAttachment): DraftImage {
  const medium = attachment.sizes?.medium ?? attachment.sizes?.large
  return {
    kind: 'library',
    id: attachment.id,
    url: attachment.url,
    thumb: medium?.url ?? attachment.url,
    width: attachment.width ?? 0,
    height: attachment.height ?? 0,
    title: attachment.title ?? '',
  }
}
