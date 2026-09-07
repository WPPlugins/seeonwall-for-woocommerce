import assert from 'node:assert/strict'
import test from 'node:test'
import { validateButtonSettings } from './validation.mjs'

const base = {
  position: 'after_add_to_cart', attachmentMode: 'all_with_dimensions', imageSource: 'first_image',
  sizeSource: 'dimensions', sizeSelector: '',
  buttonStyle: 'brand', buttonVariant: 'solid', matchColors: false, bgColor: '', textColor: '', borderColor: '', borderRadius: '',
  textEn: '', textPl: '', textDe: '', textEs: '', textFr: '', textIt: '', textPt: '', textNl: '', textSv: '', textNb: '', textDa: '', frameDefaultCm: '', frameDefaultColor: '',
}

test('accepts empty optional values and valid limits', () => {
  assert.equal(validateButtonSettings({ ...base, borderRadius: '60', frameDefaultCm: '10' }), null)
  assert.equal(validateButtonSettings({ ...base, frameDefaultCm: '0' }), null)
})

test('rejects radius and frame width outside supported ranges', () => {
  assert.equal(validateButtonSettings({ ...base, borderRadius: '-1' }), 'errors.invalidRadius')
  assert.equal(validateButtonSettings({ ...base, frameDefaultCm: '11' }), 'errors.invalidFrameWidth')
})

test('rejects storefront labels that are too long', () => {
  assert.equal(validateButtonSettings({ ...base, textEn: 'x'.repeat(121) }), 'errors.invalidButtonText')
})
