import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ProductPanel } from './ProductPanel'
import '../i18n'
import './product.css'

/**
 * Mounts the SeeOnWall tab over the plain fields PHP printed (ADR 208).
 *
 * `is-enhanced` on the panel hides the fallback fields. They stay in the form and are what is
 * submitted; the tab drives them. Without the config the bundle does nothing and the fallback
 * stays visible.
 */
const config = window.seeonwallProduct
const container = document.getElementById('seeonwall-product-root')

if (config && container) {
  // PHP prints the mount hidden when the saved product gets no button; an empty mount is no mount.
  const testElement = document.getElementById(config.testMountId)
  const testMount = testElement && !testElement.hidden ? testElement : null

  const mount = () => {
    container.closest('.woocommerce_options_panel')?.classList.add('is-enhanced')
    createRoot(container).render(
      <StrictMode>
        <ProductPanel config={config} testMount={testMount} />
      </StrictMode>,
    )
  }

  // A row on the Products tab links here with `?seeonwall=`: `1`, or the section its fix opens
  // (`size`, `image`). Any value opens this tab on arrival. The panel reads the section and
  // puts the cursor there.
  //
  // WooCommerce binds the tabs on `wc-init-tabbed-panels` and then opens the first tab. A tab
  // opened before that is closed again. So the tab is opened after that event, and the panel
  // mounts after the tab, so the cursor lands in a visible panel.
  const tab = document.querySelector<HTMLAnchorElement>('.product_data_tabs .seeonwall_tab a, .product_data_tabs .seeonwall_options a')
  if (new URLSearchParams(window.location.search).get('seeonwall') && tab && window.jQuery) {
    window.jQuery(document.body).one('wc-init-tabbed-panels', () => {
      setTimeout(() => {
        tab.click()
        mount()
      })
    })
  } else {
    mount()
  }
}
