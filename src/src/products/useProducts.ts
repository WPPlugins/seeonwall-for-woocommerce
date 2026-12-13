import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, getProducts, getProductsSummary } from '../api'
import type { DimensionFilter, ProductRow, ProductVerdictKey, ProductsSummaryResponse } from '../types'

/** The overview and the bulk screen ask the same two questions, so they ask them here. */

/** The verdicts, in the order the storefront checks them — the order every count list shows. */
export const VERDICTS: ProductVerdictKey[] = ['live', 'disabled', 'not_opted_in', 'not_targeted', 'no_image', 'not_connected']

const POLL_DELAY_MS = 300

/**
 * Poll the summary until the server has resolved every product. One chunk per request, so a
 * large catalogue shows its counts filling in rather than a spinner for a minute.
 */
export function useProductsSummary() {
  const [summary, setSummary] = useState<ProductsSummaryResponse | null>(null)
  const [error, setError] = useState(false)
  const [run, setRun] = useState(0)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const step = () => {
      getProductsSummary()
        .then((next) => {
          if (cancelled) return
          setSummary(next)
          if (!next.complete) timer = setTimeout(step, POLL_DELAY_MS)
        })
        .catch(() => !cancelled && setError(true))
    }
    step()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [run])

  const refresh = useCallback(() => {
    setError(false)
    setRun((n) => n + 1)
  }, [])

  return { summary, error, complete: summary?.complete ?? false, refresh }
}

interface ListQuery {
  page: number
  perPage: number
  search: string
  status: ProductVerdictKey | ''
  dimensionFilter?: DimensionFilter
  dimension?: string
  /** Message for a failure that is not the 409 a filter gets while the index is still building. */
  failedKey: string
}

/**
 * One page of the product list. The list is keyed by what was asked for, and "loading" is the
 * key not matching yet — no flag to set in the effect body, and a stale answer can never land
 * on a newer question.
 */
export function useProductList({ page, perPage, search, status, dimensionFilter, dimension, failedKey }: ListQuery) {
  const { t } = useTranslation()
  const [run, setRun] = useState(0)
  const [list, setList] = useState<{ key: string; rows: ProductRow[]; total: number; pages: number; fastPreviewOn: boolean; error: string | null } | null>(null)
  const key = `${page}|${search}|${status}|${dimensionFilter ?? ''}|${dimension ?? ''}|${run}`

  useEffect(() => {
    let cancelled = false
    getProducts({ page, perPage, search, status, dimensionFilter, dimension })
      .then((result) => {
        if (cancelled) return
        setList({ key, rows: result.items, total: result.total, pages: Math.max(1, result.pages), fastPreviewOn: result.fastPreviewOn, error: null })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // A verdict or dimension filter needs the whole catalogue resolved; the server says so
        // with 409 while it is still working, and the summary poll is what finishes the work.
        const message = err instanceof ApiError && err.status === 409 ? t('products.indexingFilter') : t(failedKey)
        setList((current) => ({ key, rows: current?.rows ?? [], total: current?.total ?? 0, pages: current?.pages ?? 1, fastPreviewOn: current?.fastPreviewOn ?? false, error: message }))
      })
    return () => {
      cancelled = true
    }
  }, [page, perPage, search, status, dimensionFilter, dimension, key, failedKey, t])

  const reload = useCallback(() => setRun((n) => n + 1), [])
  const patchRow = useCallback(
    (row: ProductRow) => setList((current) => current && { ...current, rows: current.rows.map((old) => (old.id === row.id ? row : old)) }),
    [],
  )

  return {
    rows: list?.rows ?? null,
    total: list?.total ?? 0,
    pages: list?.pages ?? 1,
    fastPreviewOn: list?.fastPreviewOn ?? false,
    loading: list?.key !== key,
    error: list?.key === key ? list.error : null,
    reload,
    patchRow,
  }
}
