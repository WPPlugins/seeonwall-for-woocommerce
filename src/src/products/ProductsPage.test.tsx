// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertNoAxeViolations, render, screen, userEvent, waitFor, within } from '../test/dom'
import { ProductsPage } from './ProductsPage'
import type { ProductRow, ProductsSummaryResponse } from '../types'
import '../i18n'

/**
 * The Products tab as a merchant drives it (ADR 208).
 *
 * The verdicts themselves are the PHP resolver's, covered in woocommerce-plugin/tests/. What is
 * asserted here is the browser half: the counts filling in while the server is still checking,
 * which filters are offered when, what a row says, and what a switch on a row sends.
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
    thumb: 'https://store.test/jelly-150.jpg',
    verdict: 'live',
    reason: '',
    label: 'Live',
    enabled: '',
    image: 'gallery',
    size: { source: 'dimensions', sizesFrom: '', ignored: '', widthCm: 50, heightCm: 70, sizes: [], unit: 'cm' },
    frame: { source: 'none', name: '', names: [] },
    fastPreview: true,
    ...overrides,
  }
}

const COMPLETE: ProductsSummaryResponse = {
  complete: true,
  scanned: 3,
  total: 3,
  counts: { live: 2, disabled: 0, not_opted_in: 0, no_image: 0, no_size: 1, not_connected: 0 },
}

beforeEach(() => {
  routes = {}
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

describe('the Products tab', () => {
  it('lists every product with its verdict, and the counts as status links', async () => {
    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': {
        body: {
          items: [
            row(),
            row({ id: 2, name: 'Bare poster', verdict: 'blocked', reason: 'no_size', label: 'No size', size: { source: 'none', sizesFrom: '', ignored: '', widthCm: null, heightCm: null, sizes: [], unit: 'cm' } }),
          ],
          total: 2,
          pages: 1,
          page: 1,
        },
      },
    }
    const { container } = render(<ProductsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    const table = screen.getByRole('table')
    expect(within(table).getByText('50 × 70 cm')).toBeTruthy()
    expect(within(table).getByText('No size')).toBeTruthy()
    expect(within(table).getByText(/No width and height/)).toBeTruthy()

    const filters = screen.getByRole('list', { name: 'Filter by status' })
    expect(within(filters).getByRole('button', { name: /All \(3\)/ })).toBeTruthy()
    expect(within(filters).getByRole('button', { name: /Live \(2\)/ })).toBeTruthy()
    expect(within(filters).getByRole('button', { name: /No size \(1\)/ })).toBeTruthy()
    // A store that is connected has nothing to say about "Not connected".
    expect(within(filters).queryByText(/Not connected/)).toBeNull()

    await assertNoAxeViolations(container)
  })

  it('labels every cell for wp-admin\'s stacked mobile row', async () => {
    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': { body: { items: [row()], total: 1, pages: 1, page: 1 } },
    }
    render(<ProductsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    const tr = screen.getByRole('link', { name: 'Jellyfish' }).closest('tr')!
    // Under 782px wp-admin hides every cell after the primary one and reads `data-colname` for
    // the label it prints in its place, so each header needs its cell to carry the same text.
    const headers = [...screen.getByRole('table').querySelectorAll('thead th')].map((th) => th.textContent)
    expect([...tr.children].map((td) => td.getAttribute('data-colname'))).toEqual([null, ...headers.slice(1)])
    expect(tr.querySelector('.column-primary .toggle-row')).toBeTruthy()
  })

  it('shows which products open from a card, and only where the store shows the icon', async () => {
    // The fast wall preview column is the storefront's own eligibility (ADR 239), so a live
    // product whose size is on its page has to say so: its card carries no icon while the
    // product page still gets a button, and nothing else on the row explains the difference.
    const listing = {
      items: [
        row({ fastPreview: true }),
        row({ id: 2, name: 'Page sized', fastPreview: false, size: { source: 'page', sizesFrom: 'auto', ignored: '', widthCm: null, heightCm: null, sizes: [], unit: 'cm' } }),
        row({ id: 3, name: 'No size', fastPreview: false, verdict: 'blocked', reason: 'no_size', label: 'No size' }),
      ],
      total: 3,
      pages: 1,
      page: 1,
    }

    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': { body: { ...listing, fastPreviewOn: true } },
    }
    const { container, unmount } = render(<ProductsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    let table = screen.getByRole('table')
    expect(within(table).getByRole('columnheader', { name: 'Ready for fast preview' })).toBeTruthy()
    expect(within(table).getByText('Opens from a product card')).toBeTruthy()
    // Named for the live product only: the blocked one's status column already says why.
    expect(within(table).getAllByText('Not on a card')).toHaveLength(2)
    expect(within(table).getAllByText('Its size is on the product page')).toHaveLength(1)
    await assertNoAxeViolations(container)
    unmount()

    // A store with no listing switched on has nothing to report per product.
    routes['GET products'] = { body: { ...listing, fastPreviewOn: false } }
    render(<ProductsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    table = screen.getByRole('table')
    expect(within(table).queryByRole('columnheader', { name: 'Ready for fast preview' })).toBeNull()
    expect(within(table).queryByText('Not on a card')).toBeNull()
  })

  it('says when a product carries Dimensions the store does not read', async () => {
    // The store takes the size from a control on the product page, so this product's own
    // Dimensions are read by nobody (ADR 231). A row saying only "from the product page" would
    // leave the merchant to guess whether the numbers they entered do anything.
    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': {
        body: {
          items: [
            row({ size: { source: 'page', sizesFrom: 'auto', ignored: 'dimensions', widthCm: null, heightCm: null, sizes: [], unit: 'cm' } }),
            row({ id: 2, name: 'Only the page', size: { source: 'page', sizesFrom: 'auto', ignored: '', widthCm: null, heightCm: null, sizes: [], unit: 'cm' } }),
            row({ id: 3, name: 'Page with a fallback', size: { source: 'dimensions', sizesFrom: 'auto', ignored: '', widthCm: 50, heightCm: 70, sizes: [], unit: 'cm' } }),
          ],
          total: 3,
          pages: 1,
          page: 1,
        },
      },
    }
    render(<ProductsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())
    const table = screen.getByRole('table')
    expect(within(table).getByText('From the product page (Dimensions not used)')).toBeTruthy()
    // Nothing to pass over on the second one, so it keeps the plain line.
    expect(within(table).getByText('From the product page')).toBeTruthy()
    // The other page mode still measures the product, and says so as the fallback.
    expect(within(table).getByText('From the product page (50 × 70 cm otherwise)')).toBeTruthy()
  })

  it('shows the counts filling in while the server is still checking, then unlocks the filters', async () => {
    let polls = 0
    routes = {
      'GET products/summary': () => {
        polls += 1
        return polls < 3
          ? { body: { complete: false, scanned: polls * 100, total: 300, counts: { ...COMPLETE.counts, live: polls * 90 } } }
          : { body: { ...COMPLETE, total: 300, scanned: 300 } }
      },
      'GET products': { body: { items: [row()], total: 1, pages: 1, page: 1 } },
    }
    render(<ProductsPage dimensionUnit="cm" />)

    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('100 of 300'))
    // Not yet clickable: the filter needs the whole catalogue resolved.
    expect(screen.queryByRole('button', { name: /Live \(90\)/ })).toBeNull()
    expect(screen.getByRole('list', { name: 'Filter by status' }).textContent).toContain('Live (90)')

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    expect(screen.getByRole('button', { name: /Live \(2\)/ })).toBeTruthy()
    expect(polls).toBe(3)
  })

  it('filters by verdict and searches by name, resetting to the first page', async () => {
    const user = userEvent.setup()
    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': (_body, query) => ({
        body: {
          items: query.get('status') === 'no_size' ? [row({ id: 2, name: 'Bare poster', verdict: 'blocked', reason: 'no_size', label: 'No size' })] : [row()],
          total: 1,
          pages: 1,
          page: 1,
        },
      }),
    }
    render(<ProductsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())

    await user.click(screen.getByRole('button', { name: /No size \(1\)/ }))
    await waitFor(() => expect(screen.getByRole('link', { name: 'Bare poster' })).toBeTruthy())
    expect(calls.filter((c) => c.key === 'GET products').pop()?.query.get('status')).toBe('no_size')

    await user.type(screen.getByRole('searchbox', { name: 'Search products' }), 'jelly{enter}')
    await waitFor(() => expect(calls.filter((c) => c.key === 'GET products').pop()?.query.get('search')).toBe('jelly'))
    expect(calls.filter((c) => c.key === 'GET products').pop()?.query.get('page')).toBe('1')
  })

  it('names the fix on a blocked row instead of only offering Edit', async () => {
    const user = userEvent.setup()
    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': {
        body: {
          items: [
            row({ id: 2, name: 'Bare poster', editUrl: 'https://store.test/wp-admin/post.php?post=2&action=edit&seeonwall=1', verdict: 'blocked', reason: 'no_size', label: 'No size' }),
            row({ id: 3, name: 'Hidden poster', verdict: 'blocked', reason: 'not_opted_in', label: 'Not enabled' }),
          ],
          total: 2,
          pages: 1,
          page: 1,
        },
      },
      'POST products/3/preview': (body) => ({ body: row({ id: 3, name: 'Hidden poster', enabled: (body as { enabled: string }).enabled as 'yes' }) }),
    }
    render(<ProductsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Bare poster' })).toBeTruthy())

    // The fix opens the product's SeeOnWall tab *at the sizes editor*: `seeonwall` carries the
    // section, and the panel puts the cursor in it on arrival.
    expect(screen.getByRole('link', { name: 'Add a print size' }).getAttribute('href')).toBe(
      'https://store.test/wp-admin/post.php?post=2&action=edit&seeonwall=size',
    )
    // A blocked row's Edit link says what opening it is for; a live row keeps plain Edit.
    expect(screen.getAllByRole('link', { name: 'Fix product' })).toHaveLength(2)
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()

    // A row blocked by the switch is one click from live, so the row does that click.
    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(calls.filter((c) => c.key === 'POST products/3/preview').pop()?.body).toEqual({ enabled: 'yes' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull())
  })

  it('switches a product off from the row and sends the state the tab would', async () => {
    const user = userEvent.setup()
    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': { body: { items: [row()], total: 1, pages: 1, page: 1 } },
      'POST products/1/preview': (body) => ({ body: row({ enabled: (body as { enabled: string }).enabled as 'no', verdict: 'blocked', reason: 'disabled', label: 'Hidden' }) }),
    }
    render(<ProductsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())

    await user.selectOptions(screen.getByRole('combobox', { name: 'Button' }), 'no')

    await waitFor(() => expect(within(screen.getByRole('table')).getByText('Hidden')).toBeTruthy())
    expect(calls.find((c) => c.key === 'POST products/1/preview')?.body).toEqual({ enabled: 'no' })
    // The counts are asked for again, since one of them just moved.
    expect(calls.filter((c) => c.key === 'GET products/summary').length).toBeGreaterThan(1)
  })

  it('says so when a switch cannot be saved', async () => {
    const user = userEvent.setup()
    routes = {
      'GET products/summary': { body: COMPLETE },
      'GET products': { body: { items: [row()], total: 1, pages: 1, page: 1 } },
      'POST products/1/preview': { status: 500 },
    }
    render(<ProductsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Jellyfish' })).toBeTruthy())

    await user.selectOptions(screen.getByRole('combobox', { name: 'Button' }), 'yes')

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Jellyfish'))
  })

  it('pages through a long catalogue', async () => {
    const user = userEvent.setup()
    routes = {
      'GET products/summary': { body: { ...COMPLETE, total: 45 } },
      'GET products': (_body, query) => ({
        body: { items: [row({ id: Number(query.get('page')), name: `Page ${query.get('page')}` })], total: 45, pages: 3, page: Number(query.get('page')) },
      }),
    }
    render(<ProductsPage dimensionUnit="cm" />)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Page 1' })).toBeTruthy())
    expect(screen.getByText('45 products')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(screen.getByRole('link', { name: 'Page 2' })).toBeTruthy())
    expect(screen.getByText('Page 2 of 3')).toBeTruthy()
  })
})
