import { resolve } from 'path'
import type { UserConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The one build shape both wp-admin bundles share: the settings screen (`settings.js`, ADR 069)
 * and the product tab (`product-panel.js`, ADR 208). Vite's library mode builds one IIFE per
 * config, so there are two configs — and one function, so the two cannot drift on the parts
 * that have bitten before (see the comments below and `bundle.test.mjs`).
 */
export function wpAdminBundle(options: { entry: string; name: string; fileName: string; cssName: string }): UserConfig {
  return {
    plugins: [react()],
    server: {
      port: 5178,
    },
    resolve: {
      alias: {
        // react-i18next imports the CommonJS `use-sync-external-store/shim`, whose `require("react")`
        // survives into the IIFE bundle and throws `ReferenceError: require is not defined` in
        // wp-admin. Point it at an ESM module that re-exports the hook from React.
        'use-sync-external-store/shim': resolve(import.meta.dirname, 'src/shims/use-sync-external-store-shim.ts'),
      },
    },
    // Vite's normal app-build mode replaces `process.env.NODE_ENV` (which React checks
    // internally) automatically; library/IIFE mode does not, leaving a bare `process` reference
    // that throws `ReferenceError: process is not defined` in the browser — there's no Node
    // `process` global in wp-admin. Replace it explicitly at build time.
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      lib: {
        entry: resolve(import.meta.dirname, options.entry),
        name: options.name,
        formats: ['iife'],
        fileName: () => options.fileName,
      },
      outDir: 'dist',
      // Two bundles land in one dist/. Each build only removes what it writes.
      emptyOutDir: false,
      cssCodeSplit: false,
      rollupOptions: {
        // Do not ship our own copy of React. WordPress bundles React/ReactDOM and registers the
        // `react` / `react-dom` / `react-jsx-runtime` script handles (globals `window.React` /
        // `window.ReactDOM` / `window.ReactJSXRuntime`, the last added in WP 6.6), which the plugin
        // declares as enqueue dependencies. This keeps us compliant with WordPress.org plugin
        // guideline 13 ("use WordPress' default libraries") and shrinks the bundle.
        //
        // `react/jsx-runtime` MUST be external too: the automatic JSX runtime imports `jsx`/`jsxs`
        // from it, and if left bundled Rollup wraps that CommonJS shim with a literal `require("react")`
        // that throws `ReferenceError: require is not defined` in the browser.
        external: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
        output: {
          globals: {
            react: 'React',
            'react-dom': 'ReactDOM',
            'react-dom/client': 'ReactDOM',
            'react/jsx-runtime': 'ReactJSXRuntime',
          },
          assetFileNames: (assetInfo) => (
            assetInfo.name?.endsWith('.css') ? options.cssName : 'assets/[name][extname]'
          ),
        },
      },
    },
  }
}
