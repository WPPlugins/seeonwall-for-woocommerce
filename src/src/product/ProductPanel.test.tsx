// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertNoAxeViolations, render, screen, userEvent, waitFor, within } from '../test/dom'
import { ProductPanel } from './ProductPanel'
import type { SeeOnWallProductConfig, WpMediaAttachment } from './types'
import '../i18n'
import { loadBitmap } from './imagePixels'

// jsdom loads no images, so the detector's browser half would wait out its timeout. Every
// path through it resolves null — which is also the path a tainted canvas takes in a real
// browser, and the one the panel must survive.
vi.mock('./imagePixels', () => ({ loadBitmap: vi.fn(async () => null) }))

/**
 * The SeeOnWall tab as a merchant drives it (ADR 208).
 *
 * The PHP underneath — the resolver, the save handler, the storefront — is covered by the
 * PHPUnit suite in woocommerce-plugin/tests/. What is asserted here is the half that only
 * exists in the browser: what the card says for a given saved state, how it answers an
 * unsaved change, and — the contract with WooCommerce's Update button — what lands in the
 * plain form fields the tab drives.
 */

const FIELDS = {
  present: 'seeonwall_panel_present',
  enabled: 'seeonwall_preview_enabled',
  imageId: 'seeonwall_image_id',
  imageUrl: 'seeonwall_image_url',
  inset: 'seeonwall_poster_inset',
  sizes: 'seeonwall_poster_sizes',
}

function liveConfig(overrides: Partial<SeeOnWallProductConfig> = {}): SeeOnWallProductConfig {
  return {
    productId: 42,
    productType: 'simple',
    status: {
      verdict: 'live',
      reason: '',
      connected: true,
      enabled: '',
      attachmentMode: 'all_with_dimensions',
      imageSource: 'first_image',
      image: { source: 'gallery', url: 'https://store.test/poster.jpg', id: 7, declared: false },
      size: { source: 'dimensions', widthCm: 30, heightCm: 40, sizes: [], sizesFrom: '', ignored: '', unit: 'cm', dimensions: { widthCm: 30, heightCm: 40 }, declared: [] },
      frame: { source: 'none', name: '', names: [], catalogue: ['Oak', 'Black'] },
      inset: '',
      insetApplies: false,
    },
    offers: {
      offers: [{ key: '42', width: '30cm', height: '40cm', framePreset: null, productUrl: 'https://store.test/p/42', purchaseUrl: 'https://store.test/cart/?add-to-cart=42&quantity=1' }],
      verdicts: [{ id: 42, label: 'Poster', verdict: 'offer' }],
      reason: '',
    },
    meta: { enabled: '', imageId: 0, imageMissing: false, imageUrl: '', inset: '', sizes: [] },
    library: null,
    gallery: { id: 7, url: 'https://store.test/poster.jpg', thumb: 'https://store.test/poster-300.jpg', width: 1200, height: 1600, title: 'Poster' },
    store: { attachmentMode: 'all_with_dimensions', imageSource: 'first_image', sizeSource: 'dimensions', dimensionUnit: 'cm' },
    fields: FIELDS,
    testMountId: 'seeonwall-product-test',
    settingsUrl: 'https://store.test/wp-admin/admin.php?page=seeonwall',
    preferredLanguage: 'en',
    ...overrides,
  }
}

/** The plain fields PHP prints, which the tab drives. */
function mountFields() {
  document.body.innerHTML = `
    <div id="seeonwall_product_data">
      <input type="hidden" name="${FIELDS.present}" value="1" />
      <input type="hidden" id="${FIELDS.imageId}" value="" />
      <select id="${FIELDS.enabled}"><option value=""></option><option value="yes"></option><option value="no"></option></select>
      <input type="text" id="${FIELDS.imageUrl}" value="" />
      <input type="text" id="${FIELDS.inset}" value="" />
      <input type="text" id="${FIELDS.sizes}" value="" />
      <div id="seeonwall-product-test"><div class="seeonwall-button"></div></div>
    </div>
    <input type="submit" id="publish" value="Update" />`
}

function field(id: string) {
  return document.getElementById(id) as HTMLInputElement | HTMLSelectElement
}

function renderPanel(config: SeeOnWallProductConfig) {
  mountFields()
  const testMount = document.getElementById('seeonwall-product-test')
  return render(<ProductPanel config={config} testMount={testMount} />, {
    container: document.getElementById('seeonwall_product_data')!.appendChild(document.createElement('div')),
  })
}

const NO_IMAGE = { source: 'none', url: '', id: 0, declared: false } as const

/** A Products row's fix link, as the browser would arrive from it. */
function arriveAt(target: string) {
  window.history.replaceState({}, '', `/wp-admin/post.php?post=42&action=edit&seeonwall=${target}`)
}

beforeEach(() => {
  window.history.replaceState({}, '', '/wp-admin/post.php?post=42&action=edit')
  delete window.wp
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('the status card', () => {
  it('says live for a product the storefront prints a button for, and hosts the test button', async () => {
    const { container } = renderPanel(liveConfig())

    expect(screen.getByRole('status').textContent).toContain('Live on your storefront')
    expect(within(screen.getByRole('status')).getByText(/uses the saved settings/)).toBeTruthy()
    // The server-rendered mount was moved into the card rather than copied.
    expect(document.querySelectorAll('#seeonwall-product-test')).toHaveLength(1)
    expect(screen.getByRole('status').querySelector('.seeonwall-button')).not.toBeNull()

    await assertNoAxeViolations(container)
  })

  it('names the reason when the storefront prints nothing', () => {
    renderPanel(
      liveConfig({
        status: { ...liveConfig().status, verdict: 'blocked', reason: 'no_size', size: { source: 'none', widthCm: null, heightCm: null, sizes: [], sizesFrom: '', ignored: '', unit: 'cm', dimensions: null, declared: [] } },
      }),
    )

    expect(screen.getByRole('status').textContent).toContain('No button on this product')
    expect(screen.getByRole('status').textContent).toContain('no size to preview')
    // Once in the checklist, once beside "Available now" in the sizes section.
    expect(screen.getAllByRole('button', { name: 'Go to Shipping' })).toHaveLength(2)
  })

  it('says the store does not read this product\u2019s Dimensions', () => {
    // The debug screen is where a merchant checks why a preview looks wrong. A product whose
    // Dimensions are the postal tube is Live and previews from the page, and the numbers under
    // Shipping are read by nobody — say so, or the tab looks like it is using them (ADR 231).
    renderPanel(
      liveConfig({
        status: {
          ...liveConfig().status,
          size: { source: 'page', widthCm: null, heightCm: null, sizes: [], sizesFrom: '#plakat-rozmiar', ignored: 'dimensions', unit: 'cm', dimensions: { widthCm: 20, heightCm: 20 }, declared: [] },
        },
        store: { ...liveConfig().store, sizeSource: 'page_field_only' },
      }),
    )

    expect(screen.getByText(/Read from the size field on the product page/)).toBeTruthy()
    expect(screen.getByText(/20 × 20 cm under Shipping → Dimensions is not used/)).toBeTruthy()
  })

  it('points a variable product at its variations rather than at Shipping', () => {
    renderPanel(
      liveConfig({
        productType: 'variable',
        status: { ...liveConfig().status, verdict: 'blocked', reason: 'no_size', size: { source: 'none', widthCm: null, heightCm: null, sizes: [], sizesFrom: '', ignored: '', unit: 'cm', dimensions: null, declared: [] } },
      }),
    )

    expect(screen.getAllByRole('button', { name: 'Go to Variations' }).length).toBeGreaterThan(0)
    expect(screen.getByText(/width and height of its variation/)).toBeTruthy()
  })
})

describe('the visibility switch', () => {
  it('answers at once, marked as pending, and writes the select the form submits', async () => {
    const user = userEvent.setup()
    renderPanel(liveConfig())

    await user.click(screen.getByRole('radio', { name: /Never show/ }))

    // The storefront stays live until Update. The card says what the change will do.
    const card = screen.getByRole('status')
    expect(card.textContent).toContain('Will be hidden after you update')
    expect(card.textContent).toContain('switched off for this product')
    expect(within(card).getByRole('button', { name: 'Go to the Update button' })).toBeTruthy()
    expect(field(FIELDS.enabled).value).toBe('no')

    await user.click(screen.getByRole('radio', { name: /Follow the store setting/ }))
    expect(screen.getByRole('status').textContent).toContain('Live on your storefront')
    expect(field(FIELDS.enabled).value).toBe('')
  })

  it('explains an opt-in store, and the checklist action switches the product on', async () => {
    const user = userEvent.setup()
    const base = liveConfig()
    renderPanel(
      liveConfig({
        status: { ...base.status, verdict: 'blocked', reason: 'not_opted_in', attachmentMode: 'custom_field' },
        store: { ...base.store, attachmentMode: 'custom_field' },
      }),
    )

    expect(screen.getByRole('status').textContent).toContain('only on products where it’s switched on')

    await user.click(screen.getByRole('button', { name: 'Switch on' }))

    // Not live yet. The storefront prints the saved product.
    expect(screen.getByRole('status').textContent).toContain('Ready to go live')
    expect(screen.getByRole('status').textContent).not.toContain('Live on your storefront')
    expect((screen.getByRole('radio', { name: /Always show/ }) as HTMLInputElement).checked).toBe(true)
    expect(field(FIELDS.enabled).value).toBe('yes')
  })
})

describe('the poster image', () => {
  const picked: WpMediaAttachment = {
    id: 99,
    url: 'https://store.test/mockup.jpg',
    width: 2000,
    height: 2000,
    title: 'Mockup',
    sizes: { medium: { url: 'https://store.test/mockup-300.jpg', width: 300, height: 300 } },
  }

  function stubMedia(selection: WpMediaAttachment | null) {
    window.wp = {
      media: vi.fn(() => {
        const handlers: Record<string, () => void> = {}
        return {
          on: (event: 'select' | 'close', handler: () => void) => {
            handlers[event] = handler
          },
          // The real toolbar closes the frame first and triggers the selection second; a
          // picker that reads `close` as "cancelled" drops every choice. The stub keeps that order.
          open: () => {
            handlers.close?.()
            if (selection) handlers.select?.()
          },
          state: () => ({ get: () => ({ first: () => ({ toJSON: () => selection! }) }) }),
        }
      }),
    }
  }

  it('is the product image until one is chosen, then the chosen one, written as its attachment id', async () => {
    const user = userEvent.setup()
    stubMedia(picked)
    renderPanel(liveConfig())

    expect(screen.getByText('Using the product image.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Choose image' }))

    expect(screen.getByText(/Using an image from the media library/)).toBeTruthy()
    expect(field(FIELDS.imageId).value).toBe('99')
    expect(field(FIELDS.imageUrl).value).toBe('')
    // The artwork editor is now available: a chosen image is one a rectangle can be measured on.
    expect(screen.getByRole('button', { name: 'Mark the artwork' })).toBeTruthy()
  })

  it('lands on the image picker when the row named that fix instead', () => {
    arriveAt('image')
    const base = liveConfig()
    stubMedia(picked)
    renderPanel(
      liveConfig({
        status: { ...base.status, verdict: 'blocked', reason: 'no_image', image: NO_IMAGE, imageSource: 'custom_field' },
        store: { ...base.store, imageSource: 'custom_field' },
      }),
    )

    // Focused, not opened. A media modal that opens by itself on page load is a surprise.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose image' }))
  })

  it('opens the picker from the checklist, where the failure is reported', async () => {
    const user = userEvent.setup()
    stubMedia(picked)
    const base = liveConfig()
    // The store previews only images chosen here, and the product has none. The check fails
    // and must name the way out.
    renderPanel(
      liveConfig({
        status: { ...base.status, verdict: 'blocked', reason: 'no_image', image: NO_IMAGE, imageSource: 'custom_field' },
        store: { ...base.store, imageSource: 'custom_field' },
      }),
    )

    const checklist = screen.getByRole('list', { name: 'What the storefront checks' })
    await user.click(within(checklist).getByRole('button', { name: 'Choose poster image' }))

    expect(field(FIELDS.imageId).value).toBe('99')
  })

  it('closing the picker without choosing changes nothing', async () => {
    const user = userEvent.setup()
    stubMedia(null)
    renderPanel(liveConfig())

    await user.click(screen.getByRole('button', { name: 'Choose image' }))

    expect(screen.getByText('Using the product image.')).toBeTruthy()
    expect(field(FIELDS.imageId).value).toBe('')
  })

  it('takes a URL instead, and validates it before accepting', async () => {
    const user = userEvent.setup()
    renderPanel(liveConfig())

    await user.click(screen.getByRole('button', { name: 'Use an image URL instead' }))
    const input = screen.getByLabelText('Image URL')
    await user.type(input, 'not a url')
    expect((screen.getByRole('button', { name: 'Use this URL' }) as HTMLButtonElement).disabled).toBe(true)

    await user.clear(input)
    await user.type(input, 'https://cdn.example.com/print.png{enter}')

    expect(field(FIELDS.imageUrl).value).toBe('https://cdn.example.com/print.png')
    expect(field(FIELDS.imageId).value).toBe('')
    expect(screen.getByText(/Using an image URL/)).toBeTruthy()
  })

  it('clearing a chosen image goes back to the product image and drops the rectangle with it', async () => {
    const user = userEvent.setup()
    renderPanel(
      liveConfig({
        meta: { enabled: '', imageId: 99, imageMissing: false, imageUrl: '', inset: '10.0000,10.0000,80.0000,80.0000', sizes: [] },
        library: { id: 99, url: 'https://store.test/mockup.jpg', thumb: 'https://store.test/mockup-300.jpg', width: 2000, height: 2000, title: 'Mockup' },
      }),
    )

    expect(field(FIELDS.imageId).value).toBe('99')
    expect(field(FIELDS.inset).value).toBe('10.0000,10.0000,80.0000,80.0000')
    expect(screen.getByRole('group', { name: /Artwork area/ })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Use the product image instead' }))

    expect(field(FIELDS.imageId).value).toBe('')
    expect(field(FIELDS.inset).value).toBe('')
    expect(screen.getByText('Using the product image.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: /Artwork area/ })).toBeNull()
  })

  it('says so when the chosen image is gone from the library', () => {
    renderPanel(liveConfig({ meta: { enabled: '', imageId: 0, imageMissing: true, imageUrl: '', inset: '', sizes: [] } }))
    expect(screen.getByText(/deleted from the media library/)).toBeTruthy()
  })
})

describe('the artwork area', () => {
  it('needs a chosen or pinned image, and pinning the product image makes it available', async () => {
    const user = userEvent.setup()
    renderPanel(liveConfig())

    expect(screen.getByText(/first choose or pin a poster image/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Pin the product image' }))

    expect(field(FIELDS.imageId).value).toBe('7')
    expect(screen.getByRole('button', { name: 'Mark the artwork' })).toBeTruthy()
  })

  it('starts a box even when the image cannot be read, and the box is what the form submits', async () => {
    const user = userEvent.setup()
    renderPanel(
      liveConfig({
        meta: { enabled: '', imageId: 99, imageMissing: false, imageUrl: '', inset: '', sizes: [] },
        library: { id: 99, url: 'https://store.test/mockup.jpg', thumb: 'https://store.test/mockup-300.jpg', width: 2000, height: 2000, title: 'Mockup' },
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Mark the artwork' }))

    // jsdom loads no images, so detection degrades to the default box rather than failing.
    await waitFor(() => expect(screen.getByRole('group', { name: /Artwork area/ })).toBeTruthy())
    expect(screen.getByText(/couldn’t be read/)).toBeTruthy()
    expect(field(FIELDS.inset).value).toBe('10.0000,10.0000,80.0000,80.0000')

    // Arrow keys nudge the box, and the field follows.
    const box = screen.getByRole('group', { name: /Artwork area/ })
    box.focus()
    await user.keyboard('{ArrowRight}')
    expect(field(FIELDS.inset).value).toBe('10.5000,10.0000,80.0000,80.0000')

    await user.click(screen.getByRole('button', { name: 'Use the whole image' }))
    expect(field(FIELDS.inset).value).toBe('')
  })

  it('drops a detection that finishes after the image was swapped, rather than stamping it on the new one', async () => {
    const user = userEvent.setup()
    let release: (bitmap: null) => void = () => {}
    vi.mocked(loadBitmap).mockImplementationOnce(() => new Promise<null>((resolve) => (release = resolve)))
    renderPanel(
      liveConfig({
        meta: { enabled: '', imageId: 99, imageMissing: false, imageUrl: '', inset: '', sizes: [] },
        library: { id: 99, url: 'https://store.test/mockup.jpg', thumb: 'https://store.test/mockup-300.jpg', width: 2000, height: 2000, title: 'Mockup' },
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Mark the artwork' }))
    expect(screen.getByText(/Looking for the artwork/)).toBeTruthy()

    // The mockup is still being read when the merchant switches to a URL image.
    await user.click(screen.getByRole('button', { name: 'Use an image URL instead' }))
    await user.type(screen.getByLabelText('Image URL'), 'https://cdn.example.com/print.png{enter}')
    expect(field(FIELDS.imageUrl).value).toBe('https://cdn.example.com/print.png')

    // …and starts reading the new one before the old read has finished.
    let releaseSecond: (bitmap: null) => void = () => {}
    vi.mocked(loadBitmap).mockImplementationOnce(() => new Promise<null>((resolve) => (releaseSecond = resolve)))
    await user.click(screen.getByRole('button', { name: 'Mark the artwork' }))

    release(null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    // The old image's result never lands: no box, no note, an empty field, and the new
    // image's detection is still the one in progress.
    expect(field(FIELDS.inset).value).toBe('')
    expect(screen.queryByRole('group', { name: /Artwork area/ })).toBeNull()
    expect(screen.getByText(/Looking for the artwork/)).toBeTruthy()

    releaseSecond(null)
    await waitFor(() => expect(screen.getByRole('group', { name: /Artwork area/ })).toBeTruthy())
    expect(field(FIELDS.inset).value).toBe('10.0000,10.0000,80.0000,80.0000')
  })

  it('warns when the box does not match the print size, and one click fixes it', () => {
    renderPanel(
      liveConfig({
        meta: { enabled: '', imageId: 99, imageMissing: false, imageUrl: '', inset: '0,0,100,50', sizes: [] },
        library: { id: 99, url: 'https://store.test/mockup.jpg', thumb: 'https://store.test/mockup-300.jpg', width: 1000, height: 1000, title: 'Mockup' },
      }),
    )

    // A 1000×500 px box on a 30×40 cm print is 2:1 against 3:4 — severe.
    expect(screen.getByText(/proportions don’t match/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Match the print size' })).toBeTruthy()
  })
})

describe('the print sizes', () => {
  it('shows what the product carries now, and a list replaces it for the preview only', async () => {
    const user = userEvent.setup()
    renderPanel(liveConfig())

    expect(screen.getByText('30 × 40 cm, from Shipping → Dimensions.', { selector: 'dd' })).toBeTruthy()
    expect(field(FIELDS.sizes).value).toBe('')

    await user.click(screen.getByRole('button', { name: 'Start from the product dimensions' }))
    expect(screen.getByLabelText('Size 1')).toHaveProperty('value', '30x40')

    await user.click(screen.getByRole('button', { name: 'Add another size' }))
    await user.type(screen.getByLabelText('Size 2'), '50x70')

    expect(field(FIELDS.sizes).value).toBe('30x40,50x70')
    expect(screen.getByText(/The list below. Shipping → Dimensions are not changed./)).toBeTruthy()
    expect(screen.getByText('Shoppers will pick between: 30 × 40 cm, 50 × 70 cm.')).toBeTruthy()
    // The checklist reads the list, and the change is pending until Update.
    expect(screen.getByText('2 sizes set on this tab: 30 × 40 cm, 50 × 70 cm.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('takes effect when you update')

    await user.click(screen.getByRole('button', { name: 'Clear the list' }))
    expect(field(FIELDS.sizes).value).toBe('')
  })

  it('lands on the sizes editor when a Products row sent the merchant to it', async () => {
    // The row's link names the section, so the merchant does not search for the editor.
    arriveAt('size')
    renderPanel(
      liveConfig({
        status: { ...liveConfig().status, verdict: 'blocked', reason: 'no_size', size: { source: 'none', widthCm: null, heightCm: null, sizes: [], sizesFrom: '', ignored: '', unit: 'cm', dimensions: null, declared: [] } },
      }),
    )

    expect(document.activeElement).toBe(screen.getByLabelText('Size 1'))
  })

  it('adds a row from the checklist and puts the cursor in it', async () => {
    const user = userEvent.setup()
    renderPanel(
      liveConfig({
        status: { ...liveConfig().status, verdict: 'blocked', reason: 'no_size', size: { source: 'none', widthCm: null, heightCm: null, sizes: [], sizesFrom: '', ignored: '', unit: 'cm', dimensions: null, declared: [] } },
      }),
    )

    const checklist = screen.getByRole('list', { name: 'What the storefront checks' })
    // The editor is several sections below the checklist. The action puts the merchant in it.
    await user.click(within(checklist).getByRole('button', { name: 'Add a print size' }))

    const first = screen.getByLabelText('Size 1')
    expect(document.activeElement).toBe(first)
    // The other screen is offered second. A variation's dimensions are a valid answer too.
    expect(within(checklist).getByRole('button', { name: 'Go to Shipping' })).toBeTruthy()
  })

  it('gives a product with no size a size, and flips the verdict', async () => {
    const user = userEvent.setup()
    renderPanel(
      liveConfig({
        status: { ...liveConfig().status, verdict: 'blocked', reason: 'no_size', size: { source: 'none', widthCm: null, heightCm: null, sizes: [], sizesFrom: '', ignored: '', unit: 'cm', dimensions: null, declared: [] } },
      }),
    )
    expect(screen.getByRole('status').textContent).toContain('No button on this product')
    expect(screen.getByText(/Nothing yet — the product has no width and height/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Add a size' }))
    await user.type(screen.getByLabelText('Size 1'), '21x29.7')

    expect(field(FIELDS.sizes).value).toBe('21x29.7')
    expect(screen.getByRole('status').textContent).toContain('Ready to go live')
    expect(screen.getByText('21 × 29.7 cm, set on this tab.')).toBeTruthy()
  })

  it('flags a row that does not read as a size and leaves it out of the field', async () => {
    const user = userEvent.setup()
    renderPanel(liveConfig())

    await user.click(screen.getByRole('button', { name: 'Add a size' }))
    await user.type(screen.getByLabelText('Size 1'), 'poster')

    expect(screen.getByText('Not a size. Try 30x40, a4, or 12x16in.')).toBeTruthy()
    expect(field(FIELDS.sizes).value).toBe('')
  })

  /**
   * A named format and a declared unit reach the field as the merchant wrote them (ADR 094).
   * Storing the centimetres instead would be the same list to the preview and a different one
   * to the shopper, who is shown the name on the size pill.
   */
  it('keeps a named format and a declared unit as written, and says what each works out to', async () => {
    const user = userEvent.setup()
    renderPanel(liveConfig())

    await user.click(screen.getByRole('button', { name: 'Add a size' }))
    await user.type(screen.getByLabelText('Size 1'), 'a4')
    await user.click(screen.getByRole('button', { name: 'Add another size' }))
    await user.type(screen.getByLabelText('Size 2'), '12x16in')

    expect(field(FIELDS.sizes).value).toBe('a4,12x16in')
    // Each row echoes the print it draws, so a name is never a number the merchant cannot see.
    expect(screen.getByText('21 × 29.7 cm')).toBeTruthy()
    expect(screen.getByText('30.5 × 40.6 cm')).toBeTruthy()
  })

  it('converts a store measured in inches, and steps aside for variations', () => {
    const inches = liveConfig({
      store: { ...liveConfig().store, dimensionUnit: 'in' },
      meta: { enabled: '', imageId: 0, imageMissing: false, imageUrl: '', inset: '', sizes: [{ w: 12, h: 16 }] },
      status: { ...liveConfig().status, size: { source: 'declared', widthCm: 30.48, heightCm: 40.64, sizes: [{ w: 30.48, h: 40.64 }], sizesFrom: '', ignored: '', unit: 'in', dimensions: null, declared: [{ w: 30.48, h: 40.64 }] } },
    })
    renderPanel(inches)
    expect(field(FIELDS.sizes).value).toBe('12x16')
    expect(screen.getByText('12 × 16 in, set on this tab.')).toBeTruthy()

    document.body.innerHTML = ''
    renderPanel(
      liveConfig({
        productType: 'variable',
        status: { ...liveConfig().status, size: { source: 'variations', widthCm: null, heightCm: null, sizes: [{ w: 30, h: 40 }, { w: 50, h: 70 }], sizesFrom: '', ignored: '', unit: 'cm', dimensions: null, declared: [] } },
      }),
    )
    // A list here outranks the variations now, so the editor stays available and the note
    // says what a list would do to them rather than refusing to take one.
    expect(screen.getByText(/A list here replaces them for the preview/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add a size' })).toBeTruthy()
  })
})

describe('the frame', () => {
  it('reports the frame the product is sold in', () => {
    renderPanel(liveConfig({ status: { ...liveConfig().status, frame: { source: 'fixed', name: 'Oak', names: ['Oak'], catalogue: ['Oak', 'Black'] } } }))
    expect(screen.getByText(/Sold in Oak/)).toBeTruthy()
  })

  it('lists the catalogue when nothing matched, so the merchant knows what to name', () => {
    renderPanel(liveConfig())
    expect(screen.getByText(/Oak, Black/)).toBeTruthy()
  })
})

describe('the offers of the finished preview (ADR 235)', () => {
  it('counts the offers and names the verdict of every row', () => {
    renderPanel(liveConfig({
      productType: 'variable',
      offers: {
        offers: [{ key: '7', width: '30cm', height: '40cm', framePreset: 'Oak', productUrl: 'https://store.test/p/7', purchaseUrl: 'https://store.test/cart/?add-to-cart=7&quantity=1' }],
        verdicts: [
          { id: 7, label: '30x40, oak', verdict: 'offer' },
          { id: 8, label: '30x40, walnut', verdict: 'unknown_frame' },
          { id: 9, label: '50x70, oak', verdict: 'unavailable' },
        ],
        reason: '',
      },
    }))
    expect(screen.getByText(/1 offer —/)).toBeTruthy()
    expect(screen.getByText('30x40, walnut').parentElement?.textContent).toMatch(/not in your frame catalogue/)
    expect(screen.getByText('50x70, oak').parentElement?.textContent).toMatch(/not purchasable/)
  })

  it('says why a product produces nothing at all', () => {
    renderPanel(liveConfig({ offers: { offers: [], verdicts: [], reason: 'page_sized' } }))
    expect(screen.getByText(/read from a control on the page/)).toBeTruthy()
  })

  it('says the ambiguous ones are never guessed, and does not count them', () => {
    // The server writes both ambiguous rows into the list — the snippet sees two candidates
    // for one selection and refuses — so the list is longer than what gets "Add to cart".
    const pair = (key: string) => ({ key, width: '30cm', height: '40cm', framePreset: null, productUrl: `https://store.test/p/${key}`, purchaseUrl: `https://store.test/cart/?add-to-cart=${key}&quantity=1` })
    renderPanel(liveConfig({
      offers: {
        offers: [pair('7'), pair('8')],
        verdicts: [
          { id: 7, label: '30x40, matte', verdict: 'ambiguous' },
          { id: 8, label: '30x40, glossy', verdict: 'ambiguous' },
        ],
        reason: '',
      },
    }))
    expect(screen.getByText(/No offer — the preview opens the product page/)).toBeTruthy()
    expect(screen.getAllByText(/another variation has the same size and frame/)).toHaveLength(2)
  })
})
