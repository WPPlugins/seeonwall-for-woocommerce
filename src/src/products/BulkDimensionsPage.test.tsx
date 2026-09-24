// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, userEvent, waitFor, within } from '../test/dom'
import { BulkDimensionsPage } from './BulkDimensionsPage'
import type { DimensionBulkResponse, ProductRow, ProductsSummaryResponse } from '../types'
import '../i18n'

/**
 * The bulk dimensions screen as a merchant drives it (ADR 236).
 *
 * The outcomes themselves are the PHP dry run's, covered in woocommerce-plugin/tests/. What is
 * asserted here is the browser half: that an open review is never left standing over a payload it
 * was not computed from, and that the dimension filter only reaches the server as a whole pair.
 */

const REST_URL = 'https://store.test/wp-json/seeonwall/v1/'

interface Reply {
  status?: number
  body?: unknown
}
type Route = Reply | ((body: unknown, query: URLSearchParams) => Reply)

let routes: Record<string, Route> = {}
let calls: { key: string; body: unknown; query: URLSearchParams }[] = []

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const method = (init?.method ?? 'GET').toUpperCase()
  const url = new URL(String(input))
  const path = url.pathname.slice(new URL(REST_URL).pathname.length)
  const key = `${method} ${path}`
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
  calls.push({ key, body, query: url.searchParams })
  const route = routes[key]
  const reply: Reply = route === undefined ? { status: 500, body: { message: `no stub for ${key}` } } : typeof route === 'function' ? route(body, url.searchParams) : route
  const status = reply.status ?? 200
  return { ok: status >= 200 && status < 300, status, json: async () => reply.body ?? null }
}

function row(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: 1,
    name: 'Jellyfish',
    type: 'simple',
    postStatus: 'publish',
    editUrl: 'https://store.test/wp-admin/post.php?post=1&action=edit&seeonwall=1',
    permalink: 'https://store.test/product/jellyfish/',
    thumb: '',
    verdict: 'live',
    reason: '',
    label: 'Live',
    enabled: '',
    image: 'gallery',
    size: { source: 'declared', sizesFrom: '', ignored: '', widthCm: null, heightCm: null, sizes: [{ w: 30, h: 40 }], unit: 'cm' },
    frame: { source: 'none', name: '', names: [] },
    fastPreview: false,
    declaredSizes: [{ w: 30, h: 40 }],
    presetCandidate: null,
    ...overrides,
  }
}

const COMPLETE: ProductsSummaryResponse = {
  complete: true,
  scanned: 1,
  total: 1,
  counts: { live: 1, disabled: 0, not_opted_in: 0, no_image: 0, no_size: 0, not_connected: 0 },
}

const PRESETS = {
  items: [
    { id: 'a', name: 'Small', sizes: [{ w: 21, h: 29.7 }] },
    { id: 'b', name: 'Large', sizes: [{ w: 50, h: 70 }] },
  ],
}

function dryRun(sizes: { w: number; h: number }[]): DimensionBulkResponse {
  return {
    changed: 1,
    unchanged: 0,
    skipped: 0,
    results: [{ id: 1, name: 'Jellyfish', current: [{ w: 30, h: 40 }], result: [{ w: 30, h: 40 }, ...sizes], outcome: 'changed', reason: '' }],
  }
}

beforeEach(() => {
  routes = {
    'GET products/summary': { body: COMPLETE },
    'GET products': { body: { items: [row()], total: 1, pages: 1, page: 1 } },
    'GET products/dimension-presets': { body: PRESETS },
    'POST products/dimensions/bulk': (body) => ({ body: dryRun((body as { sizes: { w: number; h: number }[] }).sizes) }),
  }
  calls = []
  window.seeonwallSettings = {
    restUrl: REST_URL,
    nonce: 'n',
    connected: true,
    needsRebind: false,
    shopId: 'shop',
    siteUrl: 'https://store.test',
    preferredLanguage: 'en',
    tab: 'products',
    dimensionUnit: 'cm',
  }
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the bulk dimensions screen', () => {
  it('leads the review with what will change and folds the rest away', async () => {
    const user = userEvent.setup()
    routes['GET products'] = {
      body: {
        items: [row(), row({ id: 2, name: 'Bare poster' }), row({ id: 3, name: 'Tall poster' })],
        total: 3,
        pages: 1,
        page: 1,
      },
    }
    routes['POST products/preview/bulk'] = {
      body: {
        changed: 1,
        unchanged: 1,
        skipped: 1,
        results: [
          { id: 1, name: 'Jellyfish', current: '', result: 'no', outcome: 'unchanged' },
          { id: 2, name: 'Bare poster', current: '', result: 'no', outcome: 'changed' },
          { id: 3, name: 'Tall poster', current: '', result: 'no', outcome: 'skipped' },
        ],
      },
    }
    render(<BulkDimensionsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    await user.click(screen.getByRole('checkbox', { name: 'Select all products on this page' }))
    await user.selectOptions(screen.getByLabelText('Action'), 'preview_off')
    await user.click(screen.getByRole('button', { name: 'Review changes' }))

    const review = await screen.findByRole('region', { name: '3. Review' })
    // A hundred rows of "Unchanged" would bury the one product that moves, so the review is the
    // changes, and the rest is a count the merchant can open.
    const listed = [...review.querySelectorAll('ul')][0].textContent
    expect(listed).toContain('Bare poster')
    expect(listed).not.toContain('Jellyfish')
    expect(within(review).getByText('Nothing to change (2)')).toBeTruthy()
  })

  /**
   * The wall-preview switch across a selection. It shares the screen's selection and review
   * flow, but spends no preset — so the preset group goes, and Review is reachable without one.
   */
  it('switches the wall preview across the selection, with no preset involved', async () => {
    const user = userEvent.setup()
    routes['POST products/preview/bulk'] = (body) => {
      const { productIds, state } = body as { productIds: number[]; state: string }
      return {
        body: {
          changed: productIds.length,
          unchanged: 0,
          skipped: 0,
          results: productIds.map((id) => ({ id, name: 'Jellyfish', current: '', result: state, outcome: 'changed' })),
        },
      }
    }
    render(<BulkDimensionsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    await user.click(screen.getByRole('checkbox', { name: 'Select Jellyfish' }))
    await user.selectOptions(screen.getByLabelText('Action'), 'preview_off')

    // Nothing here reads a preset, so the preset group is gone rather than sitting disabled.
    expect(screen.queryByLabelText('Print size set')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Review changes' }))
    await waitFor(() => expect(screen.getByRole('region', { name: '3. Review' })).toBeTruthy())

    // The before and after read as the switch's states, not as measurements.
    expect(screen.getByRole('region', { name: '3. Review' }).textContent).toContain('Follow the store setting → Never show')

    await user.click(screen.getByRole('button', { name: 'Apply changes' }))
    await waitFor(() => expect(calls.filter((call) => call.key === 'POST products/preview/bulk')).toHaveLength(2))

    const applied = calls.filter((call) => call.key === 'POST products/preview/bulk')[1].body as { state: string; dryRun?: boolean }
    expect(applied.state).toBe('no')
    expect(applied.dryRun).toBeFalsy()
  })

  /**
   * The saved-dimensions column names a size the way the shopper sees it named, but the server
   * reports `label` as an empty string for an entry that named nothing — not as absent. Falling
   * back on that empty string rendered a row of bare commas.
   */
  it('shows measurements for sizes that named no format, and the name for ones that did', async () => {
    routes['GET products'] = {
      body: {
        items: [
          row({ id: 1, name: 'Named', declaredSizes: [{ w: 21, h: 29.7, written: 'a4', label: 'A4' }] }),
          row({ id: 2, name: 'Plain', declaredSizes: [{ w: 30, h: 40, written: '30x40', label: '' }] }),
        ],
        total: 2, pages: 1, page: 1,
      },
    }
    render(<BulkDimensionsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Plain' })).toBeTruthy())

    const saved = (name: string) =>
      screen.getByRole('link', { name }).closest('tr')!.querySelector('[data-colname="Saved print dimensions"]')!.textContent

    expect(saved('Named')).toBe('A4')
    expect(saved('Plain')).toBe('30 × 40 cm')
  })

  /**
   * A size may state its own unit (ADR 094). The preset editor is where a merchant types one,
   * so what is asserted is the conversion: a named paper format and an inch measurement both
   * reach the server as plain numbers in the unit the store is configured in, never verbatim.
   */
  it('sends a named format as the name, resolved to the store unit', async () => {
    const user = userEvent.setup()
    routes['PUT products/dimension-presets'] = (body) => ({ body: { items: (body as { presets: unknown[] }).presets } })
    render(<BulkDimensionsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'New set' }))
    await user.type(screen.getByLabelText('Name'), 'Paper')

    await user.clear(screen.getByLabelText('Size 1'))
    await user.type(screen.getByLabelText('Size 1'), 'a4')

    // The preview reads the same parse the save does, so the merchant sees the numbers first.
    await waitFor(() => expect(screen.getByText(/Saved as: 21 × 29.7 cm/)).toBeTruthy())

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(calls.some((call) => call.key === 'PUT products/dimension-presets')).toBe(true))

    const sent = calls.find((call) => call.key === 'PUT products/dimension-presets')!.body as { presets: { name: string; sizes: { w: number; h: number }[] }[] }
    // The name goes to the server, not only the numbers: applying this preset writes `a4`.
    expect(sent.presets.find((preset) => preset.name === 'Paper')!.sizes).toEqual([{ w: 21, h: 29.7, written: 'a4' }])
  })

  it('converts a size written in inches into the centimetres the store counts in', async () => {
    const user = userEvent.setup()
    routes['PUT products/dimension-presets'] = (body) => ({ body: { items: (body as { presets: unknown[] }).presets } })
    render(<BulkDimensionsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'New set' }))
    await user.type(screen.getByLabelText('Name'), 'Imperial')

    await user.clear(screen.getByLabelText('Size 1'))
    await user.type(screen.getByLabelText('Size 1'), '12x16in')

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(calls.some((call) => call.key === 'PUT products/dimension-presets')).toBe(true))

    const sent = calls.find((call) => call.key === 'PUT products/dimension-presets')!.body as { presets: { name: string; sizes: { w: number; h: number }[] }[] }
    expect(sent.presets.find((preset) => preset.name === 'Imperial')!.sizes).toEqual([{ w: 30.48, h: 40.64, written: '12x16in' }])
  })

  it('drops an open review when the preset changes, so nothing unreviewed can be applied', async () => {
    const user = userEvent.setup()
    render(<BulkDimensionsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    await user.click(screen.getByRole('checkbox', { name: 'Select Jellyfish' }))
    await user.click(screen.getByRole('button', { name: 'Review changes' }))

    await waitFor(() => expect(screen.getByRole('region', { name: '3. Review' })).toBeTruthy())
    expect(screen.getByRole('region', { name: '3. Review' }).textContent).toContain('21 × 29.7 cm')

    await user.selectOptions(screen.getByLabelText('Print size set'), 'b')

    // The review is gone rather than showing the small preset's before/after over a payload that
    // would now write the large one.
    expect(screen.queryByRole('region', { name: '3. Review' })).toBeNull()
    expect(calls.filter((call) => call.key === 'POST products/dimensions/bulk')).toHaveLength(1)
  })

  it('sends the dimension filter only once a size has been entered and applied', async () => {
    const user = userEvent.setup()
    render(<BulkDimensionsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())

    await user.selectOptions(screen.getByLabelText('Saved dimensions'), 'has')

    // A filter with no dimension is a 400 — so it is never sent.
    expect(calls.filter((call) => call.key === 'GET products').every((call) => !call.query.get('dimension_filter') || call.query.get('dimension_filter') === 'all')).toBe(true)
    expect(screen.getByRole('button', { name: 'Apply filter' })).toHaveProperty('disabled', true)

    await user.type(screen.getByLabelText('Size to match'), '30x40')
    await user.click(screen.getByRole('button', { name: 'Apply filter' }))

    await waitFor(() => expect(calls.some((call) => call.query.get('dimension') === '30x40')).toBe(true))
    expect(calls.filter((call) => call.query.get('dimension_filter') === 'has')).toHaveLength(1)
  })

  /**
   * The filter takes the same grammar as every other size field (ADR 094). It is sent as
   * written; the server resolves it to the numbers its index is keyed on, so `a4` matches a
   * product that stored the name and one that stored 21x29.7 alike.
   */
  it('sends a named format to the filter as written', async () => {
    const user = userEvent.setup()
    render(<BulkDimensionsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())

    await user.selectOptions(screen.getByLabelText('Saved dimensions'), 'has')
    await user.type(screen.getByLabelText('Size to match'), 'a4')
    await user.click(screen.getByRole('button', { name: 'Apply filter' }))

    await waitFor(() => expect(calls.some((call) => call.query.get('dimension') === 'a4')).toBe(true))
  })
})
