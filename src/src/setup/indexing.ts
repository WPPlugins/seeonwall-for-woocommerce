type Indexing = { code: 'indexing'; scanned: number; total: number }

export function isIndexing(value: unknown): value is Indexing {
  return typeof value === 'object' && value !== null && (value as { code?: unknown }).code === 'indexing'
}

/** As the Products tab waits between polls: another request can hold the index lock. */
const INDEX_POLL_MS = 300

/** Calls the route again while the product index is built, and reports the progress. */
export async function untilIndexed<T>(call: () => Promise<T | Indexing>, onProgress: (scanned: number, total: number) => void, live: () => boolean): Promise<T | null> {
  for (;;) {
    const answer = await call()
    if (!live()) return null
    if (!isIndexing(answer)) return answer
    onProgress(answer.scanned, answer.total)
    await new Promise((resolve) => window.setTimeout(resolve, INDEX_POLL_MS))
    if (!live()) return null
  }
}
