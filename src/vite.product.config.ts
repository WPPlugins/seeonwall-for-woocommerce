import { defineConfig } from 'vite'
import { wpAdminBundle } from './vite.shared.ts'

// The SeeOnWall tab on the WooCommerce product edit screen (ADR 208): `product-panel.js` +
// `product-panel.css`, enqueued by class-seeonwall-product-panel.php. Its own IIFE because
// Vite's library mode builds one entry per config, and because the two screens are enqueued
// on different admin pages — neither should carry the other's code.
export default defineConfig(
  wpAdminBundle({
    entry: 'src/product/main.tsx',
    name: 'SeeOnWallProductPanel',
    fileName: 'product-panel.js',
    cssName: 'product-panel.css',
  }),
)
