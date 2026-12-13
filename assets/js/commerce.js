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
		return mountOfKey( key ) !== null;
	}

	/**
	 * The plugin's mount that sells this key, or null.
	 *
	 * @param {string} key The offer key of the request.
	 * @return {?Element}
	 */
	function mountOfKey( key ) {
		if ( ! /^\d+$/.test( key ) ) {
			return null;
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
					return mounts[ i ];
				}
			}
		}
		return null;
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
	 * Post one add to the Ajax add-to-cart endpoint.
	 *
	 * @param {string} body The form body.
	 * @return {Promise<Response>}
	 */
	function postAdd( body ) {
		return window.fetch( data.endpoint, {
			method: 'POST',
			credentials: 'same-origin',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
				Accept: 'application/json',
			},
			body: body,
		} );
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
		// The order analytics label of the poster (ADR 274). Null without the opt-in or the
		// consent, and then the line carries none.
		var label = typeof window.SeeOnWall.orderLabel === 'function' ? window.SeeOnWall.orderLabel( detail.posterUrl ) : null;
		// The server applies it only to the product of the mount it came from.
		var owner = mountOfKey( detail.selectionKey );
		if ( label && owner && owner.getAttribute( 'data-seeonwall-product' ) ) {
			body += '&seeonwall_state=' + encodeURIComponent( label ) +
				'&seeonwall_product=' + encodeURIComponent( owner.getAttribute( 'data-seeonwall-product' ) );
		}

		postAdd( body )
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

	/**
	 * The result of one batch line: true for a confirmed add, false for a refused one, and
	 * 'unknown' when the request left but no readable answer came back.
	 *
	 * @param {Object} line A line of the batch request.
	 * @return {Promise<{ok: (boolean|string), result: ?Object}>}
	 */
	function addLine( line ) {
		var body = 'product_id=' + encodeURIComponent( line.selectionKey ) + '&quantity=' + encodeURIComponent( line.quantity );
		var unknown = { ok: 'unknown', result: null };
		return Promise.resolve()
			.then( function () {
				return postAdd( body );
			} )
			.then( function ( response ) {
				// WooCommerce refuses an add with 200 and `{ error: true }`. An HTTP error can come
				// after an add that landed: a theme fragment filter that fails, or a proxy timeout.
				if ( ! response.ok ) {
					return unknown;
				}
				return response.json().then( function ( result ) {
					return result && ! result.error ? { ok: true, result: result } : { ok: false, result: null };
				} );
			} )
			// A network error, a PHP notice before the JSON, or a page script that breaks fetch.
			// The add can have landed. The catch also makes sure that the batch always reports.
			.catch( function () {
				return unknown;
			} );
	}

	var isId = function ( key ) {
		return /^\d+$/.test( String( key ) );
	};

	/**
	 * Add the lines one after the other, one request for each line, so each line has a known
	 * result. After an unknown result it stops, because an uncertain add is never repeated
	 * (ADR 235). The lines after it are not added. The theme's mini-carts get the fragments of
	 * the last add, which hold the whole cart.
	 *
	 * The lines carry no label fields. The snippet sends the add-to-cart report of a batch, so a
	 * label here would make the server send it a second time. The order still gets the label:
	 * order-analytics.js writes the label of each cart line into the cookie on the cart page and
	 * the checkout.
	 *
	 * @param {Array<{selectionKey: string, quantity: number}>} lines The lines.
	 * @return {Promise<Array<{selectionKey: string, ok: (boolean|string)}>>}
	 */
	function addLines( lines ) {
		var results = [];
		var stopped = false;
		var last = null;
		return lines
			.reduce( function ( chain, line ) {
				return chain.then( function () {
					if ( stopped ) {
						results.push( { selectionKey: line.selectionKey, ok: false } );
						return null;
					}
					return addLine( line ).then( function ( outcome ) {
						stopped = 'unknown' === outcome.ok;
						last = outcome.result || last;
						results.push( { selectionKey: line.selectionKey, ok: outcome.ok } );
					} );
				} );
			}, Promise.resolve() )
			.then( function () {
				publish( last );
				return results;
			} );
	}

	/**
	 * Add all the posters of the wall on a desktop (ADR 295 section 3).
	 *
	 * @param {CustomEvent} event The `seeonwall:purchase-batch-request` event.
	 */
	function onBatchRequest( event ) {
		var detail = event.detail;
		if ( ! detail || ! Array.isArray( detail.lines ) || typeof detail.report !== 'function' ) {
			return;
		}
		// A key of this plugin is a product or variation ID.
		var ours = detail.lines.every( function ( line ) {
			return line && isId( line.selectionKey );
		} );
		if ( ! ours ) {
			return;
		}
		event.preventDefault();
		addLines( detail.lines ).then( function ( results ) {
			detail.report( results, data.cartUrl );
		} );
	}

	var ADD_LINK = '#seeonwall-add=';
	// The snippet sends at most 8 lines (ADR 295 section 3).
	var MAX_LINK_LINES = 8;
	var MAX_LINK_QUANTITY = 50;

	function isQuantity( quantity ) {
		return typeof quantity === 'number' && quantity >= 1 && quantity <= MAX_LINK_QUANTITY && quantity % 1 === 0;
	}

	/**
	 * The cart page with the lines in the fragment, for a phone (ADR 295 section 5). The phone
	 * tab opens it itself, because the shop tab can be frozen. The fragment does not go to the
	 * server, and a prefetch runs no script, so only a page that runs this script adds. No
	 * signature: the purchase URL of an offer already adds with a GET, so anyone can make a link
	 * that adds to the cart.
	 *
	 * @param {Array<{selectionKey: string, quantity: number}>} lines The lines.
	 * @return {?string}
	 */
	function batchLink( lines ) {
		var valid = Array.isArray( lines ) && lines.length > 0 && lines.length <= MAX_LINK_LINES &&
			lines.every( function ( line ) {
				return line && isId( line.selectionKey ) && isQuantity( line.quantity );
			} );
		if ( ! valid ) {
			return null;
		}
		return data.cartUrl.split( '#' )[ 0 ] + ADD_LINK + lines.map( function ( line ) {
			return line.selectionKey + ':' + line.quantity;
		} ).join( ',' );
	}

	/**
	 * The lines of an add link, or null for a fragment that is not one, or not valid.
	 *
	 * @param {string} hash The fragment of the page URL.
	 * @return {?Array<{selectionKey: string, quantity: number}>}
	 */
	function parseBatchLink( hash ) {
		if ( typeof hash !== 'string' || hash.indexOf( ADD_LINK ) !== 0 ) {
			return null;
		}
		var parts = hash.slice( ADD_LINK.length ).split( ',' );
		if ( parts.length > MAX_LINK_LINES ) {
			return null;
		}
		var lines = [];
		for ( var i = 0; i < parts.length; i++ ) {
			var pair = parts[ i ].split( ':' );
			var quantity = Number( pair[ 1 ] );
			if ( 2 !== pair.length || ! isId( pair[ 0 ] ) || ! isQuantity( quantity ) ) {
				return null;
			}
			lines.push( { selectionKey: pair[ 0 ], quantity: quantity } );
		}
		return lines;
	}

	/**
	 * On the page that the cart URL gives (the cart, or the page it redirects to): add the lines
	 * of the link, then open the cart URL. The fragment goes first, so a reload or Back does not
	 * add again. The cart shows what was added, so there is no notice for a line that was not.
	 */
	function addFromLink() {
		var lines = parseBatchLink( window.location.hash );
		if ( ! lines ) {
			return;
		}
		window.history.replaceState( null, '', window.location.pathname + window.location.search );
		addLines( lines ).then( function () {
			window.location.assign( data.cartUrl );
		} );
	}

	// The mark and a native window listener, with no wait for the snippet: every snippet copy
	// reads the mark when it answers, and the listener survives a handover (ADR 295 section 3).
	window.seeonwallBatchAdapter = 1;
	window.seeonwallBatchLink = batchLink;
	window.addEventListener( 'seeonwall:purchase-batch-request', onBatchRequest );
	addFromLink();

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
