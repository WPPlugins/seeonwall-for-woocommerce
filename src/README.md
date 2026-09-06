# Building the settings page

The SeeOnWall settings screen in WP-Admin, and the SeeOnWall tab on the product edit screen, are
two small React + TypeScript bundles built from one source tree. The plugin ships the compiled
output only:

- `../assets/js/settings.js` and `../assets/css/settings.css` — the settings screen
- `../assets/js/product-panel.js` and `../assets/css/product-panel.css` — the product tab

This directory is the complete, human-readable source those two files are built from, included so
that the plugin can be independently rebuilt and verified as required by the WordPress.org plugin
guidelines.

## Requirements

- Node.js 20 or newer
- npm 10 or newer

## Build

```sh
cd src
npm install
npm run build
```

This produces `dist/settings.js`, `dist/settings.css`, `dist/product-panel.js` and
`dist/product-panel.css`. Copy them into the plugin:

```sh
cp dist/settings.js ../assets/js/settings.js
cp dist/settings.css ../assets/css/settings.css
cp dist/product-panel.js ../assets/js/product-panel.js
cp dist/product-panel.css ../assets/css/product-panel.css
```

## Development

```sh
npm run dev     # Vite dev server on http://localhost:5178
npm run lint    # ESLint
```

## Notes on the build

**React is not bundled.** WordPress ships its own React and registers the `react`, `react-dom` and
`react-jsx-runtime` script handles; the plugin declares those as enqueue dependencies and the
bundle resolves them at runtime from `window.React` / `window.ReactDOM` / `window.ReactJSXRuntime`.
This keeps the plugin compliant with guideline 13 ("use WordPress' default libraries") and keeps
the bundle small. `react/jsx-runtime` is marked external for the same reason — leaving it bundled
makes Rollup emit a literal `require("react")`, which throws in the browser.

**The output is an IIFE, not an ES module,** because wp-admin cannot rely on native ESM.

**`process.env.NODE_ENV` is replaced at build time.** Vite's normal app-build mode does this
automatically, but library/IIFE mode does not, and React checks that value internally — without the
explicit replacement the bundle throws `ReferenceError: process is not defined`.

See `vite.shared.ts` for the full configuration (`vite.config.ts` and `vite.product.config.ts` name
the two entries), and `../includes/class-seeonwall-settings.php` and
`../includes/class-seeonwall-product-panel.php` for how the assets are enqueued.

## Licence

GPLv2 or later, same as the plugin. See `../LICENSE.txt`.
