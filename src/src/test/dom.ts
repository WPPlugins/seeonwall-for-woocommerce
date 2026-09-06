import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

/**
 * Single entry point for DOM-based tests. Import from here rather than from
 * `@testing-library/react` directly.
 *
 * The reason is not style. `vitest.config.ts` sets `globals: false`, and testing-library only
 * auto-registers its `afterEach(cleanup)` when globals are on. Without it every render in a
 * file accumulates in the same document, and `getByRole` starts failing with "found multiple
 * elements" in the *second* test of a file — a failure that points at the assertion rather
 * than at the missing cleanup.
 *
 * Importing this module registers the cleanup hook for the importing file.
 *
 * Files using this must opt into a DOM with `// @vitest-environment jsdom` on their first line;
 * the global environment stays `node` on purpose.
 */
afterEach(() => {
  cleanup()
})

export { render, screen, within, fireEvent, act, waitFor } from '@testing-library/react'
export { default as userEvent } from '@testing-library/user-event'
export { assertNoAxeViolations } from './axe'
