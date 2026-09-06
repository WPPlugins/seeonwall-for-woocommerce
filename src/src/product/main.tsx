import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ProductPanel } from './ProductPanel'
import '../i18n'
import './product.css'

/**
 * Mounts the SeeOnWall tab over the plain fields PHP printed (ADR 208).
 *
 * `is-enhanced` on the panel hides the fallback fields — they stay in the form and keep being
 * what is submitted; the tab just drives them. Without the config the bundle does nothing, and
 * the fallback stays visible, which is the whole point of having one.
 */
const config = window.seeonwallProduct
const container = document.getElementById('seeonwall-product-root')

if (config && container) {
  const panel = container.closest('.woocommerce_options_panel')
  panel?.classList.add('is-enhanced')
  // PHP prints the mount hidden when the saved product gets no button; an empty mount is no mount.
  const testElement = document.getElementById(config.testMountId)
  const testMount = testElement && !testElement.hidden ? testElement : null

  // A row on the Products tab links here with `?seeonwall=1`: open this tab on arrival, the
  // way WooCommerce itself opens a tab when a link names it.
  if (new URLSearchParams(window.location.search).get('seeonwall')) {
    document.querySelector<HTMLAnchorElement>('.product_data_tabs .seeonwall_tab a, .product_data_tabs .seeonwall_options a')?.click()
  }

  createRoot(container).render(
    <StrictMode>
      <ProductPanel config={config} testMount={testMount} />
    </StrictMode>,
  )
}
