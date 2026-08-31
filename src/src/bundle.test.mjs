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
const SHIPPED = path.join(ROOT, 'woocommerce-plugin/seeonwall-for-woocommerce/assets/js/settings.js')
const BUILT = path.join(ROOT, 'frontend-woocommerce/dist/settings.js')

// `process.env` rather than a bare `process.`, and `require(` rather than a bare `require`:
// the narrower spellings are the ones that actually throw, and they cannot collide with a
// translated string the way the loose forms could.
const NODE_ONLY = [
    {pattern: /require\(/, name: 'require(', cause: 'a CommonJS dependency was bundled instead of externalised or aliased'},
    {pattern: /process\.env/, name: 'process.env', cause: 'vite.config.ts `define` no longer replaces it'},
    {pattern: /module\.exports/, name: 'module.exports', cause: 'a CommonJS module reached the output unconverted'},
    {pattern: /__dirname|__filename/, name: '__dirname / __filename', cause: 'a Node-targeted module was bundled'},
]

test('the shipped bundle exists', () => {
    assert.ok(fs.existsSync(SHIPPED), `${SHIPPED} is missing — run \`make woocommerce-plugin-assets\``)
})

for (const {pattern, name, cause} of NODE_ONLY) {
    test(`the shipped bundle has no ${name}`, () => {
        const source = fs.readFileSync(SHIPPED, 'utf8')
        assert.equal(
            pattern.test(source),
            false,
            `${name} reached assets/js/settings.js — the settings page will be blank in wp-admin. Likely cause: ${cause}.`,
        )
    })
}

// Catches a rebuild that never made it into the plugin. The two files are only allowed to
// differ while dist/ is stale, which `make woocommerce-plugin-assets` resolves by copying.
test('the shipped bundle matches the current build', {skip: fs.existsSync(BUILT) ? false : 'dist/settings.js not built'}, () => {
    assert.equal(
        fs.readFileSync(SHIPPED, 'utf8'),
        fs.readFileSync(BUILT, 'utf8'),
        'assets/js/settings.js is out of date with dist/settings.js — run `make woocommerce-plugin-assets`',
    )
})
