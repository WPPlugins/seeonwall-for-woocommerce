import assert from 'node:assert/strict'
import test from 'node:test'
import { navigatePopup, openExternalPopup } from './navigation.mjs'

test('opens a popup synchronously and removes its opener', () => {
  const popup = { opener: {}, location: { href: '' } }
  globalThis.window = { open: () => popup }
  assert.equal(openExternalPopup(), popup)
  assert.equal(popup.opener, null)
})

test('navigates the already-open popup', () => {
  const popup = { location: { href: '' } }
  navigatePopup(popup, 'https://seeonwall.com/checkout')
  assert.equal(popup.location.href, 'https://seeonwall.com/checkout')
})

test('rejects navigation after the popup was closed', () => {
  const popup = { closed: true, location: { href: '' } }
  assert.throws(() => navigatePopup(popup, 'https://seeonwall.com/checkout'), /popupClosed/)
})
