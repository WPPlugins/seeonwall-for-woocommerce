// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertNoAxeViolations, render, screen, userEvent, waitFor } from './test/dom'
import { App } from './App'
import './i18n'
import type { ButtonSettings, RateLimitsResponse, WooCommerceSubscriptionResponse } from './types'

/**
 * The settings screen as a merchant drives it.
 *
 * Everything below the `fetch` boundary is the plugin's PHP, covered by the PHPUnit suite in
 * woocommerce-plugin/tests/. What is asserted here is the half that only exists in the browser:
 * which screen a given store state produces, what a click actually sends, and what a merchant
 * is told when a request fails.
 *
 * Routes are keyed "METHOD path" against the plugin's own `/wp-json/seeonwall/v1/` namespace.
 * A request to a route a test did not register answers 500 rather than reaching anything, so a
 * missing stub shows up as a failing assertion and never as a real network call.
 */

const REST_URL = 'https://store.test/wp-json/seeonwall/v1/'

interface Reply {
  status?: number
  body?: unknown
}

type Route = Reply | ((body: unknown) => Reply | Promise<Reply>)

let routes: Record<string, Route> = {}
let calls: { key: string; body: unknown; query: string }[] = []
let popup: { closed: boolean; opener: unknown; location: { href: string }; close: () => void }

/** Every key a test dispatched, in order. */
function dispatched() {
  return calls.map((call) => call.key)
}

/** The body of the last request to a route, or undefined when it was never called. */
function lastBody(key: string) {
  return calls.filter((call) => call.key === key).pop()?.body
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const method = (init?.method ?? 'GET').toUpperCase()
  const path = String(input).slice(REST_URL.length)
  const key = `${method} ${path.split('?')[0]}`
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
  calls.push({ key, body, query: path.split('?')[1] ?? '' })

  const route = routes[key]
  const reply: Reply =
    route === undefined
      ? { status: 500, body: { message: `no stub for ${key}` } }
      : await (typeof route === 'function' ? route(body) : route)

  const status = reply.status ?? 200
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => reply.body ?? null,
  }
}

const BUTTON_SETTINGS: ButtonSettings = {
  position: 'after_add_to_cart',
  attachmentMode: 'all_with_dimensions',
  imageSource: 'first_image',
  sizeSource: 'dimensions',
  sizeSelector: '',
  buttonStyle: 'brand',
  buttonVariant: 'solid',
  matchColors: false,
  bgColor: '',
  textColor: '',
  borderColor: '',
  borderRadius: '',
  textEn: '',
  textPl: '',
  textDe: '',
  textEs: '',
  textFr: '',
  textIt: '',
  textPt: '',
  textNl: '',
  textSv: '',
  textNb: '',
  textDa: '',
  frameDefaultCm: '',
  frameDefaultColor: '',
  cataloguePlacements: [],
  catalogueIconPosition: 'top_right',
}

const SUBSCRIPTION: WooCommerceSubscriptionResponse = {
  tier: 'FREE',
  status: 'ACTIVE',
  source: 'WOOCOMMERCE',
  currentPeriodEnd: null,
}

const RATE_LIMITS: RateLimitsResponse = {
  limits: {
    sessionsPerHour: 100,
    photosPerHour: 100,
    viewsPerHour: 1000,
    viewsPerMonth: 10000,
    downloadsPerHour: 50,
  },
  usage: {
    sessionsThisHour: 3,
    photosThisHour: 2,
    viewsThisHour: 40,
    viewsThisMonth: 900,
    downloadsThisHour: 1,
  },
}

const SUMMARY = {
  complete: true,
  scanned: 43,
  total: 43,
  counts: { live: 32, disabled: 0, not_opted_in: 0, no_image: 3, no_size: 8, not_connected: 0 },
}

/** The routes a connected screen loads on mount, with per-test overrides on top. */
function connectedRoutes(overrides: Record<string, Route> = {}) {
  window.seeonwallSettings.connected = true
  routes = {
    'GET button-settings': { body: BUTTON_SETTINGS },
    'GET account/subscription': { body: SUBSCRIPTION },
    'GET account/rate-limits': { body: RATE_LIMITS },
    'GET products/summary': { body: SUMMARY },
    'GET products': { body: { items: [], total: 0, pages: 1, page: 1, fastPreviewOn: false } },
    ...overrides,
  }
}

/** The one route a disconnected screen asks on mount, with per-test overrides on top. */
function disconnectedRoutes(overrides: Record<string, Route> = {}) {
  window.seeonwallSettings.connected = false
  routes = {
    'GET link-status': { body: { pending: false, approved: false } },
    ...overrides,
  }
}

beforeEach(() => {
  routes = {}
  calls = []
  popup = { closed: false, opener: {}, location: { href: '' }, close: vi.fn() }

  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
  vi.spyOn(window, 'confirm').mockReturnValue(true)

  window.seeonwallSettings = {
    restUrl: REST_URL,
    nonce: 'test-nonce',
    connected: false,
    needsRebind: false,
    shopId: null,
    siteUrl: 'https://store.test',
    preferredLanguage: 'en',
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('connecting a store', () => {
  it('connects, then loads the account and the button settings', async () => {
    const user = userEvent.setup()
    disconnectedRoutes({
      'POST connect': { body: { connected: true, shopId: 'shop-1' } },
      'GET button-settings': { body: BUTTON_SETTINGS },
      'GET account/subscription': { body: SUBSCRIPTION },
      'GET account/rate-limits': { body: RATE_LIMITS },
    })

    // The tab strip PHP prints under the page title, hidden for a store that is not connected.
    const tabs = document.createElement('nav')
    tabs.id = 'seeonwall-tabs'
    tabs.hidden = true
    document.body.appendChild(tabs)

    render(<App />)
    expect(tabs.hidden).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Connect to SeeOnWall' }))

    expect(await screen.findByText('Connected')).toBeTruthy()
    // Both gated-on-connected effects run off the state change, not off a page reload.
    await screen.findByLabelText('Show the button on')
    expect(dispatched()).toContain('POST connect')
    expect(dispatched()).toContain('GET account/subscription')
    // So does the tab strip: connecting on this page brings the tabs without a reload.
    expect(tabs.hidden).toBe(false)
    tabs.remove()
  })

  it('sends the WordPress REST nonce on every request', async () => {
    disconnectedRoutes()
    render(<App />)

    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    const headers = new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers)
    expect(headers.get('X-WP-Nonce')).toBe('test-nonce')
  })

  it('shows the backend message and stays on the connect screen when the handshake fails', async () => {
    const user = userEvent.setup()
    disconnectedRoutes({
      'POST connect': {
        status: 502,
        body: { message: 'Could not verify domain ownership. Please try again.' },
      },
    })

    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Connect to SeeOnWall' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not verify domain ownership. Please try again.')
    expect(screen.getByRole('button', { name: 'Connect to SeeOnWall' })).toBeTruthy()
  })

  it('falls back to its own wording when the failure carries no message', async () => {
    const user = userEvent.setup()
    disconnectedRoutes({ 'POST connect': { status: 500, body: {} } })

    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Connect to SeeOnWall' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Could not connect')
  })

  it('disables the button while the handshake is in flight, so it cannot be sent twice', async () => {
    const user = userEvent.setup()
    let release = () => {}
    const inFlight = new Promise<void>((resolve) => {
      release = resolve
    })

    disconnectedRoutes({
      'POST connect': async () => {
        await inFlight
        return { body: { connected: true, shopId: 'shop-1' } }
      },
      'GET button-settings': { body: BUTTON_SETTINGS },
      'GET account/subscription': { body: SUBSCRIPTION },
      'GET account/rate-limits': { body: RATE_LIMITS },
    })

    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Connect to SeeOnWall' }))

    const busy = await screen.findByRole('button', { name: 'Connecting…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    await user.click(busy)

    release()
    expect(await screen.findByText('Connected')).toBeTruthy()
    expect(dispatched().filter((key) => key === 'POST connect')).toHaveLength(1)
  })

  it('picks a waiting approval back up after a reload', async () => {
    disconnectedRoutes({
      'GET link-status': { body: { pending: true, approved: false, approvalUrl: 'https://seeonwall.test/approve' } },
    })

    render(<App />)

    // The reopen button is the tell: the screen resumed a request rather than offering a new one.
    expect(await screen.findByRole('button', { name: 'Open the approval page again' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Already have a SeeOnWall account/ })).toBeNull()
  })

  it('opens the approval page in the popup it took from the click', async () => {
    const user = userEvent.setup()
    disconnectedRoutes({
      'POST link-start': { body: { approvalUrl: 'https://seeonwall.test/approve', storeUrl: 'https://store.test' } },
    })

    render(<App />)
    await user.click(screen.getByRole('button', { name: /Already have a SeeOnWall account/ }))

    await waitFor(() => expect(popup.location.href).toBe('https://seeonwall.test/approve'))
  })

  it('says so when the browser blocks the popup, instead of failing silently', async () => {
    const user = userEvent.setup()
    disconnectedRoutes()
    vi.mocked(window.open).mockReturnValue(null)

    render(<App />)
    await user.click(screen.getByRole('button', { name: /Already have a SeeOnWall account/ }))

    expect((await screen.findByRole('alert')).textContent).toContain('blocked the new tab')
    expect(dispatched()).not.toContain('POST link-start')
  })
})

describe('loading the connected screen', () => {
  it('offers a retry that refetches the button settings', async () => {
    const user = userEvent.setup()
    let attempt = 0
    connectedRoutes({
      'GET button-settings': () => {
        attempt += 1
        return attempt === 1 ? { status: 500, body: {} } : { body: BUTTON_SETTINGS }
      },
    })

    render(<App />)
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load button settings.')

    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByLabelText('Show the button on')).toBeTruthy()
    expect(dispatched().filter((key) => key === 'GET button-settings')).toHaveLength(2)
  })

  it('keeps the settings form when only the usage figures fail', async () => {
    connectedRoutes({ 'GET account/rate-limits': { status: 500, body: {} } })

    render(<App />)

    expect(await screen.findByLabelText('Show the button on')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers the reconnect prompt when the store URL no longer matches the token', async () => {
    connectedRoutes({ 'POST rebind': { body: { connected: true } } })
    window.seeonwallSettings.needsRebind = true
    const user = userEvent.setup()

    render(<App />)
    const reconnect = await screen.findByRole('button', { name: 'Reconnect' })
    await user.click(reconnect)

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull())
    expect(dispatched()).toContain('POST rebind')
  })
})

describe('saving the button settings', () => {
  it('sends the edited values and confirms the save', async () => {
    const user = userEvent.setup()
    window.seeonwallSettings.tab = 'button'
    connectedRoutes({ 'POST button-settings': (body) => ({ body }) })

    render(<App />)
    const frameWidth = await screen.findByLabelText('Default frame width (cm)')
    await user.clear(frameWidth)
    await user.type(frameWidth, '3')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Saved')).toBeTruthy()
    expect((lastBody('POST button-settings') as ButtonSettings).frameDefaultCm).toBe('3')
  })

  it('refuses an out-of-range frame width without sending anything', async () => {
    const user = userEvent.setup()
    window.seeonwallSettings.tab = 'button'
    connectedRoutes({ 'POST button-settings': (body) => ({ body }) })

    render(<App />)
    const frameWidth = await screen.findByLabelText('Default frame width (cm)')
    await user.clear(frameWidth)
    await user.type(frameWidth, '99')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect((await screen.findByRole('alert')).textContent).toContain('between 0 and 10 cm')
    expect(dispatched()).not.toContain('POST button-settings')
  })

  it('reports a rejected save rather than pretending it worked', async () => {
    const user = userEvent.setup()
    window.seeonwallSettings.tab = 'button'
    connectedRoutes({ 'POST button-settings': { status: 500, body: {} } })

    render(<App />)
    await screen.findByLabelText('Position on the product page')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Could not save')
    expect(screen.queryByText('Saved')).toBeNull()
  })

  it('keeps the catalogue rules on Settings and the button’s look on the Button tab, saved as one', async () => {
    const user = userEvent.setup()
    connectedRoutes({ 'POST button-settings': (body) => ({ body }) })

    const settings = render(<App />)
    expect(await screen.findByLabelText('Show the button on')).toBeTruthy()
    expect(screen.queryByLabelText('Position on the product page')).toBeNull()
    // The nine per-language labels belong to the button too.
    expect(screen.queryByText('Button text — all languages')).toBeNull()
    settings.unmount()

    window.seeonwallSettings.tab = 'button'
    render(<App />)
    expect(await screen.findByLabelText('Position on the product page')).toBeTruthy()
    expect(screen.queryByLabelText('Show the button on')).toBeNull()

    await user.selectOptions(screen.getByLabelText('Position on the product page'), 'after_title')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Saved')).toBeTruthy()
    // Every field goes, edited or not — a save here must not clear what Settings holds.
    const sent = lastBody('POST button-settings') as ButtonSettings
    expect(sent.position).toBe('after_title')
    expect(sent.attachmentMode).toBe(BUTTON_SETTINGS.attachmentMode)
    expect(sent.sizeSource).toBe(BUTTON_SETTINGS.sizeSource)
  })

  it('turns a fast wall preview listing on and sends the whole list, in table order', async () => {
    const user = userEvent.setup()
    window.seeonwallSettings.tab = 'button'
    connectedRoutes({
      'GET account/subscription': { body: { ...SUBSCRIPTION, tier: 'BASIC', source: 'POLAR' } },
      'GET button-settings': { body: { ...BUTTON_SETTINGS, cataloguePlacements: ['search'] } },
      'POST button-settings': (body) => ({ body }),
    })

    render(<App />)
    const rails = await screen.findByLabelText('Related and upsell products on product pages')
    expect((screen.getByLabelText('Search results') as HTMLInputElement).checked).toBe(true)
    // A paid plan reads what a preview costs beside the switch that spends it (ADR 175).
    expect(screen.getByText(/same allowance as previews opened from the button/)).toBeTruthy()

    await user.click(rails)
    await user.selectOptions(screen.getByLabelText('Icon position on the product card'), 'bottom_left')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Saved')).toBeTruthy()
    const sent = lastBody('POST button-settings') as ButtonSettings
    expect(sent.cataloguePlacements).toEqual(['recommendations', 'search'])
    expect(sent.catalogueIconPosition).toBe('bottom_left')
  })

  it('keeps the fast wall preview listings off on the Free plan, and says why', async () => {
    window.seeonwallSettings.tab = 'button'
    connectedRoutes()

    render(<App />)
    const rails = (await screen.findByLabelText('Related and upsell products on product pages')) as HTMLInputElement
    expect(rails.disabled).toBe(true)
    expect(screen.getByText(/available on the Basic, Premium and Ultra plans/)).toBeTruthy()
    // No spending note for a feature the plan cannot reach.
    expect(screen.queryByText(/same allowance as previews opened from the button/)).toBeNull()
  })

  it('leaves the fast wall preview listings editable while the plan is unknown', async () => {
    window.seeonwallSettings.tab = 'button'
    connectedRoutes({ 'GET account/subscription': { status: 500, body: {} } })

    render(<App />)
    const rails = (await screen.findByLabelText('Related and upsell products on product pages')) as HTMLInputElement
    expect(rails.disabled).toBe(false)
    expect(screen.queryByText(/available on the Basic, Premium and Ultra plans/)).toBeNull()
  })

  it('hides the colours a chrome-free shape cannot paint', async () => {
    const user = userEvent.setup()
    window.seeonwallSettings.tab = 'button'
    connectedRoutes()

    render(<App />)
    const shape = await screen.findByLabelText('Button shape')
    expect(screen.queryByLabelText('Background color')).toBeTruthy()

    await user.selectOptions(shape, 'glyph')

    expect(screen.queryByLabelText('Background color')).toBeNull()
    expect(screen.queryByLabelText('Text color')).toBeTruthy()
  })
})

describe('the readiness screen', () => {
  it('leads with the product counts, then the rules, and only then the plan', async () => {
    connectedRoutes()
    window.seeonwallSettings.productsUrl = 'https://store.test/wp-admin/admin.php?page=seeonwall&tab=products'

    render(<App />)

    // The counts are what a merchant came for: a connected store is not a store that shows the
    // button anywhere.
    expect(await screen.findByText('Live (32) · No image (3) · No size (8)')).toBeTruthy()
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings.indexOf('Products ready')).toBe(0)
    expect(headings.indexOf('Your plan')).toBeLessThan(headings.indexOf('Current usage'))
    // The counts are read without a scan: one request, and no scan from this tab.
    expect(calls.filter((call) => call.key === 'GET products/summary').map((call) => call.query)).toEqual(['advance=0'])
    expect(calls.some((call) => call.key === 'GET products')).toBe(false)
  })

  it('does not scan the catalogue itself when the index is not complete', async () => {
    connectedRoutes({ 'GET products/summary': { body: { ...SUMMARY, complete: false, scanned: 0 } } })

    render(<App />)

    expect(await screen.findByText('Your products haven’t been checked yet. Open the Products tab to run the check.')).toBeTruthy()
    await screen.findByRole('heading', { level: 2, name: 'Current usage' })
    expect(calls.filter((call) => call.key === 'GET products/summary')).toHaveLength(1)
  })

  it('offers a retry when the counts cannot be loaded, and still shows the rest', async () => {
    connectedRoutes({ 'GET products/summary': { status: 500, body: { message: 'nope' } } })

    render(<App />)

    expect(await screen.findByText('The counts couldn’t be loaded.')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Your plan' })).toBeTruthy()
  })
})

describe('the Button tab previews', () => {
  /** The mount the snippet paints into, as it stands in the DOM right now. */
  function mount() {
    return document.querySelector('.seeonwall-button') as HTMLElement
  }

  it('writes the appearance settings onto a real mount, and follows an edit', async () => {
    const user = userEvent.setup()
    window.seeonwallSettings.tab = 'button'
    connectedRoutes({
      'GET button-settings': { body: { ...BUTTON_SETTINGS, buttonVariant: 'outline', textColor: '#112233', borderRadius: '12', textEn: 'On my wall' } },
    })

    render(<App />)
    await screen.findByLabelText('Position on the product page')

    // The same data-* contract SeeOnWall_Storefront::button_html() writes, so the snippet paints
    // the storefront button rather than a second drawing of it.
    expect(mount().getAttribute('data-button-variant')).toBe('outline')
    // The field holds a number; the storefront writes `8px`, and the snippet copies it as is.
    expect(mount().getAttribute('data-border-radius')).toBe('12px')
    expect(mount().getAttribute('data-text-color')).toBe('#112233')
    expect(mount().getAttribute('data-button-text-en')).toBe('On my wall')
    // A shape with no fill of its own paints no background, so it carries no background colour.
    expect(mount().getAttribute('data-bg-color')).toBeNull()
    // Nothing here opens a preview, and the theme's Add to cart is not in wp-admin to copy.
    expect(mount().getAttribute('data-match-button')).toBeNull()

    await user.selectOptions(screen.getByLabelText('Button shape'), 'glyph')
    expect(mount().getAttribute('data-button-variant')).toBe('glyph')
  })

  it('keeps the preview frame out of the way until the snippet has painted the button', async () => {
    window.seeonwallSettings.tab = 'button'
    connectedRoutes()

    render(<App />)
    await screen.findByLabelText('Position on the product page')

    // The snippet is fetched from the API domain. A blocked network must not leave an empty box,
    // or a label and a note about a preview that is not there.
    const row = mount().closest('tr') as HTMLElement
    expect(row.hidden).toBe(true)
    expect(row.textContent).toContain('Live preview')

    const painted = document.createElement('button')
    painted.className = 'seeonwall-btn'
    mount().appendChild(painted)

    await waitFor(() => expect(row.hidden).toBe(false))
  })

  it('moves the fast wall preview icon around the card diagram', async () => {
    const user = userEvent.setup()
    window.seeonwallSettings.tab = 'button'
    connectedRoutes({ 'GET account/subscription': { body: { ...SUBSCRIPTION, tier: 'BASIC', source: 'POLAR' } } })

    render(<App />)
    const select = await screen.findByLabelText('Icon position on the product card')
    expect(document.querySelector('.seeonwall-card--top_right')).toBeTruthy()

    await user.selectOptions(select, 'bottom_left')
    expect(document.querySelector('.seeonwall-card--bottom_left')).toBeTruthy()
    expect(document.querySelector('.seeonwall-card--top_right')).toBeNull()
  })
})

describe('billing', () => {
  it('offers the upgrade to a store still on the free WooCommerce plan', async () => {
    const user = userEvent.setup()
    connectedRoutes({
      'GET account/checkout': { body: { checkoutUrl: 'https://polar.test/checkout', checkoutId: 'c1', clientSecret: null } },
    })

    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Upgrade plan' }))

    expect(screen.queryByRole('button', { name: 'Manage subscription' })).toBeNull()
    await waitFor(() => expect(popup.location.href).toBe('https://polar.test/checkout'))
  })

  it('sends a paying store to the Polar portal instead', async () => {
    const user = userEvent.setup()
    connectedRoutes({
      'GET account/subscription': { body: { ...SUBSCRIPTION, tier: 'BASIC', source: 'POLAR' } },
      'POST account/portal': { body: { portalUrl: 'https://polar.test/portal' } },
    })

    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Manage subscription' }))

    expect(screen.queryByRole('button', { name: 'Upgrade plan' })).toBeNull()
    await waitFor(() => expect(popup.location.href).toBe('https://polar.test/portal'))
  })

  it('closes the popup and explains itself when checkout cannot start', async () => {
    const user = userEvent.setup()
    connectedRoutes({ 'GET account/checkout': { status: 500, body: {} } })

    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Upgrade plan' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Could not start checkout')
    expect(popup.close).toHaveBeenCalled()
  })

  it('opens the dashboard through the single-use SSO link', async () => {
    const user = userEvent.setup()
    connectedRoutes({ 'GET account/admin-sso': { body: { ssoUrl: 'https://seeonwall.test/sso?token=abc' } } })

    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Open dashboard ↗' }))

    await waitFor(() => expect(popup.location.href).toBe('https://seeonwall.test/sso?token=abc'))
  })

  it('shows the usage figures the backend reports', async () => {
    connectedRoutes()

    render(<App />)

    expect(await screen.findByText('3 / 100')).toBeTruthy()
    expect(screen.getByText('900 / 10000')).toBeTruthy()
  })
})

describe('disconnecting', () => {
  it('asks first, then returns to the connect screen', async () => {
    const user = userEvent.setup()
    connectedRoutes({
      'POST disconnect': { body: { connected: false } },
      'GET link-status': { body: { pending: false, approved: false } },
    })

    render(<App />)
    await screen.findByLabelText('Show the button on')
    await user.click(screen.getByRole('button', { name: 'Disconnect this store' }))

    expect(window.confirm).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Connect to SeeOnWall' })).toBeTruthy()
  })

  it('does nothing at all when the merchant cancels the confirmation', async () => {
    const user = userEvent.setup()
    vi.mocked(window.confirm).mockReturnValue(false)
    connectedRoutes()

    render(<App />)
    await screen.findByLabelText('Show the button on')
    await user.click(screen.getByRole('button', { name: 'Disconnect this store' }))

    expect(dispatched()).not.toContain('POST disconnect')
  })
})

describe('accessibility', () => {
  it('has no WCAG 2.2 AA violations on the connect screen', async () => {
    disconnectedRoutes()

    const { container } = render(<App />)
    await screen.findByRole('button', { name: 'Connect to SeeOnWall' })

    await assertNoAxeViolations(container)
  })

  it('has no WCAG 2.2 AA violations on the connected screen', async () => {
    connectedRoutes()

    const { container } = render(<App />)
    await screen.findByLabelText('Show the button on')

    await assertNoAxeViolations(container)
  })

  it('announces a failure rather than only colouring it', async () => {
    const user = userEvent.setup()
    disconnectedRoutes({ 'POST connect': { status: 500, body: {} } })

    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Connect to SeeOnWall' }))

    // role="alert" is what makes a screen reader read the failure out; a red box alone is
    // invisible to one.
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('announces the loading state while the settings are on their way', async () => {
    connectedRoutes({ 'GET button-settings': () => new Promise<Reply>(() => {}) })

    render(<App />)

    expect(await screen.findByRole('status')).toBeTruthy()
  })
})
