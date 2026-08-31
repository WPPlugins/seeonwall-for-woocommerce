import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

import {checkCatalogueSet, isClean} from '../../scripts/i18n/coverage.mjs'
import {CATALOGUE_SETS, LANGUAGES} from '../../scripts/i18n/catalogues.config.mjs'

/**
 * Catches strings that shipped untranslated. See `scripts/i18n/coverage.mjs` — the
 * check and the allow-lists are shared with every other module and with
 * `make test-i18n`, so this file only points the runner at them.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SET = CATALOGUE_SETS.find((s) => s.name === 'frontend-woocommerce')

test('frontend-woocommerce is registered in the shared catalogue config', () => {
    assert.ok(SET, 'frontend-woocommerce missing from scripts/i18n/catalogues.config.mjs')
})

for (const result of checkCatalogueSet(SET, {root: ROOT, languages: LANGUAGES, fs, path}).results) {
    test(`${result.lang} covers English`, () => {
        assert.deepEqual(result.missing, [], 'keys that fall back to English')
        assert.deepEqual(result.extra, [], 'keys not present in English')
        assert.deepEqual(result.brokenPlaceholders, [], 'interpolation placeholders lost in translation')
        assert.deepEqual(result.untranslated, [], 'values still holding the English string')
        assert.ok(isClean(result))
    })
}
