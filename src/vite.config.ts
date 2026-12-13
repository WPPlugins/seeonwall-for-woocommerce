import { defineConfig } from 'vite'
import { wpAdminBundle } from './vite.shared.ts'

// Built as a single IIFE bundle (`settings.js` + `settings.css`) — wp-admin cannot rely on
// native ESM. CI copies dist/ into woocommerce-plugin/seeonwall-for-woocommerce/assets/{js,css}/
// before zipping the plugin. See woocommerce-plugin/seeonwall-for-woocommerce/includes/class-seeonwall-settings.php.
//
// The product tab is a second bundle from the same source tree — see vite.product.config.ts.
// Everything the two share lives in vite.shared.ts.
export default defineConfig(
  wpAdminBundle({
    entry: 'src/main.tsx',
    name: 'SeeOnWallSettings',
    fileName: 'settings.js',
    cssName: 'settings.css',
  }),
)
