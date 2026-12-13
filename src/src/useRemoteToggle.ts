import { useState } from 'react'
import { errorText } from './api'
import { useAsync } from './useAsync'

/**
 * A shop setting that the plugin loads and saves through its own route: gallery walls and order
 * analytics (an on/off switch), the 3D and AR mode, and the sides of a canvas. [load] and [save] must be stable, such as the functions of
 * `api.ts`. A failed load keeps [value] null, so no switch can save a value that was not read.
 */
export function useRemoteToggle<T, V = boolean>(load: () => Promise<T>, save: (value: V) => Promise<T>, saveError: string) {
  const { state, data: value, retry, setData } = useAsync(load)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle(next: V) {
    setSaving(true)
    setError(null)
    try {
      setData(await save(next))
    } catch (err) {
      setError(errorText(err, saveError))
    } finally {
      setSaving(false)
    }
  }

  return { value, saving, error, loadFailed: state.status === 'failed', toggle, retry }
}
