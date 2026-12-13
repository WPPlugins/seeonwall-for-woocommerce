import { useEffect, useState } from 'react'
import { getSetupReadiness } from '../api'
import type { SetupProduct } from '../types'
import { untilIndexed } from './indexing'

/**
 * A published product with an image and a size, for a product page preview. `undefined` while it
 * is looked up, `null` when the store has none or the lookup failed.
 */
export function usePreviewSample(enabled = true): SetupProduct | null | undefined {
  const [sample, setSample] = useState<SetupProduct | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return
    let live = true
    untilIndexed(getSetupReadiness, () => {}, () => live)
      .then((ready) => { if (live && ready) setSample(ready.sample) })
      .catch(() => { if (live) setSample(null) })
    return () => { live = false }
  }, [enabled])
  return sample
}
