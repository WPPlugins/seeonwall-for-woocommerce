/**
 * The publish loop of the setup wizard. It is outside React, so a tab change or another
 * unmount of the publish step does not stop it part-way, with some products published and
 * the setup not done.
 */
let current: Promise<void> | null = null

/** Runs [step] until it returns true. While a run is in progress, returns that run. */
export function runPublish(step: () => Promise<boolean>): Promise<void> {
  current ??= (async () => {
    try {
      while (!(await step())) { /* the next batch */ }
    } finally {
      current = null
    }
  })()
  return current
}

/** The run in progress, or null. */
export function currentPublish(): Promise<void> | null {
  return current
}

/**
 * Calls [fn] when no run is in progress. A draft save sets the publish cursor back to the first
 * product, so a save during a run would publish the products again from the start.
 */
export async function afterPublish<T>(fn: () => Promise<T>): Promise<T> {
  await current?.catch(() => {})
  return fn()
}
