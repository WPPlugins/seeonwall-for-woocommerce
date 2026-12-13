/**
 * Order analytics in the browser (ADR 274, stage 2). Loaded only while the merchant has order
 * analytics on.
 *
 * It passes the consent of the WP Consent API to the snippet: without the API there is no signal,
 * and thus no consent. With consent, it keeps the label of each poster in a session cookie of
 * this store, which the server reads when it creates the order: on an add-to-cart for the mount's
 * own product, and again on the cart and the checkout, so the order carries the state at checkout.
 * Without consent, it deletes the cookie.
 *
 * It also posts the label with the cart form, for the add-to-cart report.
 *
 * Dependency-free, like commerce.js.
 */
( function () {
	'use strict';

	var FIELD = 'seeonwall_state';
	var PRODUCT_FIELD = 'seeonwall_product';
	var MAX_ENTRIES = 50;
	var data = window.seeonwallOrders || { cookie: 'seeonwall_labels', lines: [] };

	function snippet() {
		var api = window.SeeOnWall;
		return api && typeof api.setConsent === 'function' && typeof api.orderLabel === 'function' ? api : null;
	}

	function consented() {
		return typeof window.wp_has_consent === 'function' && window.wp_has_consent( 'statistics' ) === true;
	}

	/** @return {Object} Product ID to label. */
	function readLabels() {
		var match = document.cookie.match( new RegExp( '(?:^|; )' + data.cookie + '=([^;]*)' ) );
		if ( ! match ) {
			return {};
		}
		try {
			var parsed = JSON.parse( decodeURIComponent( match[ 1 ] ) );
			return parsed && typeof parsed === 'object' ? parsed : {};
		} catch ( e ) {
			return {};
		}
	}

	/**
	 * A session cookie: it ends when the browser closes, and the state of a preview is old by then.
	 *
	 * @param {Object} labels Product ID to label. Empty deletes the cookie.
	 */
	function writeLabels( labels ) {
		var keys = Object.keys( labels ).slice( -MAX_ENTRIES );
		var kept = {};
		keys.forEach( function ( key ) {
			kept[ key ] = labels[ key ];
		} );
		var secure = window.location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = keys.length
			? data.cookie + '=' + encodeURIComponent( JSON.stringify( kept ) ) + '; path=/; SameSite=Lax' + secure
			: data.cookie + '=; path=/; max-age=0; SameSite=Lax' + secure;
	}

	/**
	 * The cart and the checkout: the label of each product, as the session is now. A null answer
	 * means the settings did not answer in time: the cookie then stays as it is, because an answer
	 * that is not known is not a withdrawal.
	 *
	 * @param {Object} api The snippet.
	 */
	function relabelCart( api ) {
		if ( ! data.lines.length || typeof api.sessionLabel !== 'function' ) {
			return;
		}
		Promise.all(
			data.lines.map( function ( line ) {
				return api.sessionLabel( line.posterUrl );
			} )
		).then( function ( answers ) {
			if ( ! consented() || answers.indexOf( null ) !== -1 ) {
				return;
			}
			var labels = readLabels();
			data.lines.forEach( function ( line, i ) {
				labels[ line.productId ] = answers[ i ];
			} );
			writeLabels( labels );
		} );
	}

	function syncConsent() {
		var api = snippet();
		var now = consented();
		if ( api ) {
			api.setConsent( now );
		}
		if ( ! now ) {
			// A withdrawn consent, or none: nothing stays on the device.
			writeLabels( {} );
		} else if ( api ) {
			relabelCart( api );
		}
	}

	/**
	 * The plugin's mount of the product the form adds, or null.
	 *
	 * @param {HTMLFormElement} form The cart form.
	 * @return {?Element}
	 */
	function mountFor( form ) {
		var input = form.querySelector( '[name="add-to-cart"]' );
		var id = input ? String( input.value ).replace( /[^0-9]/g, '' ) : '';
		return id ? document.querySelector( '.seeonwall-button[data-seeonwall-product="' + id + '"][data-poster-url]' ) : null;
	}

	function setField( form, name, value ) {
		var field = form.querySelector( 'input[name="' + name + '"]' );
		if ( value === null ) {
			if ( field ) {
				field.parentNode.removeChild( field );
			}
			return;
		}
		if ( ! field ) {
			field = document.createElement( 'input' );
			field.type = 'hidden';
			field.name = name;
			form.appendChild( field );
		}
		field.value = value;
	}

	/**
	 * Label an add-to-cart: the cookie for the order, and the form fields for the report. On
	 * submit, and on a press of the button, for a theme that reads the form on click for an Ajax
	 * add. Capture phase, so it runs before any handler of the theme. The last add wins.
	 *
	 * @param {Event} event The submit or click event.
	 */
	function label( event ) {
		var target = event.target;
		var form = target && typeof target.closest === 'function' ? target.closest( 'form.cart' ) : null;
		if ( ! form ) {
			return;
		}
		var api = snippet();
		var mount = mountFor( form );
		var value = api && mount ? api.orderLabel( mount.getAttribute( 'data-poster-url' ) ) : null;
		var product = mount ? mount.getAttribute( 'data-seeonwall-product' ) : null;
		setField( form, FIELD, value );
		setField( form, PRODUCT_FIELD, value ? product : null );
		if ( product && consented() ) {
			var labels = readLabels();
			if ( value ) {
				labels[ product ] = value;
			} else {
				delete labels[ product ];
			}
			writeLabels( labels );
		}
	}

	document.addEventListener( 'submit', label, true );
	document.addEventListener(
		'click',
		function ( event ) {
			var target = event.target;
			if ( target && typeof target.closest === 'function' && target.closest( 'form.cart [type="submit"], form.cart button' ) ) {
				label( event );
			}
		},
		true
	);
	document.addEventListener( 'wp_listen_for_consent_change', syncConsent );

	// The snippet is deferred, and a script optimiser can delay it past page load. Wait for it.
	// Consent is applied to the cookie at once, with or without the snippet.
	// ponytail: polling for at most 30 seconds; an event from the snippet would be exact.
	if ( ! consented() ) {
		writeLabels( {} );
	}
	var tries = 0;
	( function wait() {
		var api = snippet();
		if ( api && typeof api.ready === 'function' ) {
			api.ready().then( syncConsent );
			return;
		}
		if ( ++tries < 60 ) {
			window.setTimeout( wait, 500 );
		}
	}() );
}() );
