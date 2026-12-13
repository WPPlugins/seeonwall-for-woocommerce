import { useCallback, useEffect, useState } from 'react'

export type AsyncState<T> =
  | { status: 'loading' }
  | { status: 'failed'; error: unknown }
  | { status: 'ready'; data: T }

/**
 * Runs [load] on mount and on [retry]. A late answer of an old run does not land.
 * [load] must be stable, such as a function of `api.ts`.
 */
export function useAsync<T>(load: () => Promise<T>) {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    load()
      .then((data) => { if (!cancelled) setState({ status: 'ready', data }) })
      .catch((error: unknown) => { if (!cancelled) setState({ status: 'failed', error }) })
    return () => { cancelled = true }
  }, [load, attempt])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])
  const setData = useCallback((data: T) => setState({ status: 'ready', data }), [])

  return { state, data: state.status === 'ready' ? state.data : null, retry, setData }
}
