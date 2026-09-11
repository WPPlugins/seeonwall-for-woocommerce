/**
 * Adds the offer the shopper chose in the preview to the WooCommerce cart (ADR 235).
 *
 * The mount carries what the store sells of the poster, and every offer has a purchase URL
 * — the cart page with `add-to-cart=<id>` — that works with no script at all. This is the
 * enhancement over it: the same press posts to WooCommerce's Ajax add-to-cart endpoint and
 * then goes to the cart, so the page the shopper is on is not asked to add anything on the
 * way.
 *
 * Dependency-free on purpose. variations.js needs jQuery and is not loaded for a simple product
 * or a single-size one, and this has to run wherever a live single-product mount is.
 *
 * The key of an offer is the product or variation ID. It is posted as `product_id` for both:
 * WooCommerce derives the parent and the attributes of a variation from the variation itself,
 * and posting the parent with a `variation_id` beside it is the older shape that needs the
 * attributes spelled out as well.
 */
( function () {
	'use strict';

	var data = window.seeonwallCommerce;
	if ( ! data || ! data.endpoint || ! data.cartUrl ) {
		return;
	}

	/**
	 * Whether a key is one this plugin wrote on a mount of this page.
	 *
	 * Only the mounts the plugin marked as its own are read, so another integration's mount on
	 * the same page — a hand-written one whose keys happen to be numbers too — is left to the
	 * snippet and its own purchase URL. Nothing of the theme is read.
	 *
	 * @param {string} key The offer key of the request.
	 * @return {boolean}
	 */
	function ownsKey( key ) {
		if ( ! /^\d+$/.test( key ) ) {
			return false;
		}
		var mounts = document.querySelectorAll( '.seeonwall-button[data-seeonwall-source="woocommerce"][data-poster-offers]' );
		for ( var i = 0; i < mounts.length; i++ ) {
			var offers;
			try {
				offers = JSON.parse( mounts[ i ].getAttribute( 'data-poster-offers' ) || '[]' );
			} catch ( e ) {
				continue;
			}
			for ( var j = 0; j < offers.length; j++ ) {
				if ( offers[ j ] && String( offers[ j ].key ) === key ) {
					return true;
				}
			}
		}
		return false;
	}

	/**
	 * Tell the theme's cart widgets, when they are listening. WooCommerce's own add-to-cart
	 * script publishes `added_to_cart` with the fragments, and mini-carts refresh on it. A
	 * hint only: the navigation below is what completes the add, with or without listeners.
	 *
	 * @param {Object} result The endpoint's JSON.
	 */
	function publish( result ) {
		if ( ! window.jQuery || ! result || ! result.fragments ) {
			return;
		}
		try {
			window.jQuery( document.body ).trigger( 'added_to_cart', [ result.fragments, result.cart_hash, null ] );
		} catch ( e ) {
			// A listener that throws is the theme's fault, not the shopper's.
		}
	}

	/**
	 * Add one offer, then go to the cart. Anything short of a confirmed add falls back to the
	 * product page — never to the purchase URL, which could add a second time after an add
	 * that did land but whose answer was lost.
	 *
	 * @param {CustomEvent} event The `seeonwall:purchase-request` event.
	 */
	function onPurchaseRequest( event ) {
		var detail = event.detail;
		if ( ! detail || ! ownsKey( detail.selectionKey ) ) {
			return;
		}
		// Synchronously, or the snippet navigates to the purchase URL itself.
		event.preventDefault();

		var body = 'product_id=' + encodeURIComponent( detail.selectionKey ) + '&quantity=1';

		window.fetch( data.endpoint, {
			method: 'POST',
			credentials: 'same-origin',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
				Accept: 'application/json',
			},
			body: body,
		} )
			.then( function ( response ) {
				if ( ! response.ok ) {
					throw new Error( 'HTTP ' + response.status );
				}
				return response.json();
			} )
			.then( function ( result ) {
				// WooCommerce answers a refused add with 200 and `{ error: true }`: a stale
				// variation, out of stock, or a validation notice.
				if ( ! result || result.error ) {
					throw new Error( 'not added' );
				}
				publish( result );
				window.location.assign( data.cartUrl );
			} )
			.catch( function () {
				detail.navigateFallback();
			} );
	}

	function install() {
		if ( ! window.SeeOnWall || typeof window.SeeOnWall.on !== 'function' ) {
			return;
		}
		window.SeeOnWall.on( 'purchase-request', onPurchaseRequest );
	}

	// The snippet is deferred and starts on DOMContentLoaded; ready() resolves once it has.
	// Loaded after it, or before it: either way this waits for the object to exist. A native
	// window listener survives a handover between two snippet copies, so once is enough.
	if ( window.SeeOnWall && typeof window.SeeOnWall.ready === 'function' ) {
		window.SeeOnWall.ready().then( install );
	} else {
		window.addEventListener( 'DOMContentLoaded', function () {
			if ( window.SeeOnWall && typeof window.SeeOnWall.ready === 'function' ) {
				window.SeeOnWall.ready().then( install );
			}
		} );
	}
}() );
