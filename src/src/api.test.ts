// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { restRouteUrl } from './api'

/**
 * The one thing about the REST client that depends on the site rather than on the plugin:
 * WordPress' REST root is a path on pretty permalinks and a query parameter on plain ones,
 * and a route with a query of its own has to land correctly on both.
 */
describe('restRouteUrl', () => {
  beforeEach(() => {
    window.seeonwallSettings = {
      restUrl: 'https://store.test/wp-json/seeonwall/v1/',
      nonce: 'n',
      connected: true,
      needsRebind: false,
      shopId: 'shop',
      siteUrl: 'https://store.test',
      preferredLanguage: 'en',
    }
  })

  it('appends the route to the path on pretty permalinks', () => {
    expect(restRouteUrl('products', { page: '2', search: 'a b' })).toBe('https://store.test/wp-json/seeonwall/v1/products?page=2&search=a+b')
    expect(restRouteUrl('account/checkout?successUrl=x')).toBe('https://store.test/wp-json/seeonwall/v1/account/checkout?successUrl=x')
  })

  it('appends the route to rest_route on plain permalinks, and the query beside it', () => {
    window.seeonwallSettings.restUrl = 'https://store.test/?rest_route=/seeonwall/v1/'
    expect(restRouteUrl('products/summary')).toBe('https://store.test/?rest_route=%2Fseeonwall%2Fv1%2Fproducts%2Fsummary')
    expect(restRouteUrl('products', { page: '2' })).toBe('https://store.test/?rest_route=%2Fseeonwall%2Fv1%2Fproducts&page=2')
  })
})
