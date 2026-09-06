import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

/**
 * Guards the IIFE settings bundle against Node-only globals.
 *
 * wp-admin has no CommonJS loader and no Node `process`. A dependency that survives the
 * build as CommonJS therefore throws on the first render, and the settings page stays
 * blank with `ReferenceError: require is not defined` (or `process is not defined`) as
 * the only clue. Both have shipped before:
 *
 *   - `react/jsx-runtime` left bundled, so Rollup wrapped its CJS shim in `require("react")`
 *   - `use-sync-external-store/shim` (pulled in by react-i18next) doing the same
 *   - library mode not replacing `process.env.NODE_ENV`, which React reads internally
 *
 * The fix in each case is a build-config change in vite.config.ts — `external` for a
 * CJS package that must come from a WordPress global, `resolve.alias` for one that has
 * no global, or `define` for a bare `process` reference.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const ASSETS = path.join(ROOT, 'woocommerce-plugin/seeonwall-for-woocommerce/assets/js')
const DIST = path.join(ROOT, 'frontend-woocommerce/dist')

// Both wp-admin bundles: the settings screen (ADR 069) and the product tab (ADR 208). Built
// from the same vite.shared.ts, so a regression in one is a regression in both — and each is
// checked, because the product tab's screen is not the settings screen.
const BUNDLES = [
    {name: 'settings.js', screen: 'the settings page'},
    {name: 'product-panel.js', screen: 'the SeeOnWall product tab'},
]

// `process.env` rather than a bare `process.`, and `require(` rather than a bare `require`:
// the narrower spellings are the ones that actually throw, and they cannot collide with a
// translated string the way the loose forms could.
const NODE_ONLY = [
    {pattern: /require\(/, name: 'require(', cause: 'a CommonJS dependency was bundled instead of externalised or aliased'},
    {pattern: /process\.env/, name: 'process.env', cause: 'vite.config.ts `define` no longer replaces it'},
    {pattern: /module\.exports/, name: 'module.exports', cause: 'a CommonJS module reached the output unconverted'},
    {pattern: /__dirname|__filename/, name: '__dirname / __filename', cause: 'a Node-targeted module was bundled'},
]

for (const bundle of BUNDLES) {
    const shipped = path.join(ASSETS, bundle.name)
    const built = path.join(DIST, bundle.name)

    test(`the shipped ${bundle.name} exists`, () => {
        assert.ok(fs.existsSync(shipped), `${shipped} is missing — run \`make woocommerce-plugin-assets\``)
    })

    for (const {pattern, name, cause} of NODE_ONLY) {
        test(`the shipped ${bundle.name} has no ${name}`, () => {
            const source = fs.readFileSync(shipped, 'utf8')
            assert.equal(
                pattern.test(source),
                false,
                `${name} reached assets/js/${bundle.name} — ${bundle.screen} will be blank in wp-admin. Likely cause: ${cause}.`,
            )
        })
    }

    // Catches a rebuild that never made it into the plugin. The two files are only allowed to
    // differ while dist/ is stale, which `make woocommerce-plugin-assets` resolves by copying.
    test(`the shipped ${bundle.name} matches the current build`, {skip: fs.existsSync(built) ? false : `dist/${bundle.name} not built`}, () => {
        assert.equal(
            fs.readFileSync(shipped, 'utf8'),
            fs.readFileSync(built, 'utf8'),
            `assets/js/${bundle.name} is out of date with dist/${bundle.name} — run \`make woocommerce-plugin-assets\``,
        )
    })
}
