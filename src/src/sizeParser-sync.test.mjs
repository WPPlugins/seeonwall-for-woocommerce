// Drift guard for the ADR 094 size parser.
//
// src/product/sizeParser.ts is a copy: the plugin ships this app's src/ alone for
// wordpress.org guideline 4, so the parser cannot be imported from the snippet. Only the
// header differs between the copies — everything from NAMED_SIZES down must be identical,
// which is what the other copies' shared test vectors already assert of them.
//
// Fix a failure by copying integration-snippet/src/sizeParser.ts from `export const
// NAMED_SIZES` to the end over the tail of the copy, never the other way round.

import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const MARKER = 'export const NAMED_SIZES'

function tail(file) {
  const source = fs.readFileSync(file, 'utf8')
  const at = source.indexOf(MARKER)
  assert.notEqual(at, -1, `${file} has no ${MARKER}`)
  return source.slice(at)
}

test('the WooCommerce size parser copy matches the canonical snippet parser', () => {
  assert.equal(
    tail(path.join(ROOT, 'frontend-woocommerce/src/product/sizeParser.ts')),
    tail(path.join(ROOT, 'integration-snippet/src/sizeParser.ts')),
    'src/product/sizeParser.ts has drifted from integration-snippet/src/sizeParser.ts'
  )
})
