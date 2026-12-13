/**
 * The fast wall preview icon on product cards (ADR 176).
 *
 * WooCommerce-only adapter. The plugin marks every eligible card in PHP with a signed token
 * (class-seeonwall-catalogue-preview.php), so this script never guesses which element is a
 * card and never asks the server which products qualify. It draws the icon, and on a click it
 * trades the token for the product's preview configuration at a same-origin endpoint and
 * hands that to the shared snippet, which owns the session, the ticket, the modal and the
 * analytics — exactly as the Shopify theme extension does in
 * shopify/extensions/seeonwall-theme-extension/assets/seeonwall-catalogue-preview.js.
 *
 * The icon appears only while the shopper has a ready wall: without one there is nothing to
 * preview on, and the product page is where a wall is set up.
 */
( function () {
	'use strict';

	var config = window.seeonwallCataloguePreview;
	if ( ! config || ! config.shopId || ! config.resolveUrl ) {
		return;
	}

	var MARKER = '[data-seeonwall-catalogue]';

	// The words the icon carries, per shopper language: its accessible name and its tooltip.
	// The eleven shopper languages of the snippet, in the wording the Shopify storefront uses
	// for the same control, so a shopper meets one label on either platform.
	var LABELS = {
		en: 'See on wall',
		de: 'An der Wand ansehen',
		pl: 'Zobacz na ścianie',
		es: 'Ver en la pared',
		fr: 'Voir sur le mur',
		it: 'Vedi sulla parete',
		pt: 'Ver na parede',
		nl: 'Bekijk aan de muur',
		sv: 'Se på väggen',
		nb: 'Se på veggen',
		da: 'Se på væggen'
	};

	// The corner of the card the icon covers (ADR 186). A value the list does not hold can
	// only come from a setting of another release; the icon then keeps the usual corner.
	var POSITIONS = [ 'top_right', 'top_left', 'bottom_right', 'bottom_left', 'top_center', 'bottom_center' ];
	var DEFAULT_POSITION = 'top_right';
	var position = POSITIONS.indexOf( ( config.iconPosition || '' ).trim() ) === -1
		? DEFAULT_POSITION
		: config.iconPosition.trim();

	var scanTimer;

	function label() {
		var lang = ( document.documentElement.lang || 'en' ).toLowerCase().split( /[-_]/ )[ 0 ];
		// Norwegian arrives as `no` from some sites and `nb` from others; both are Bokmål here.
		if ( lang === 'no' ) {
			lang = 'nb';
		}
		return LABELS[ lang ] || LABELS.en;
	}

	// The same rules as the Shopify adapter, verbatim: one shape for the control on every
	// platform. Every property that makes the shape carries !important, so a theme rule for
	// `button` cannot turn the icon into something shaped like an add-to-cart. The rules match
	// only the attribute of this control, so no other element of the storefront changes.
	var STYLE_ID = 'seeonwall-catalogue-preview-style';
	var STYLE_RULES = [
		'button[data-seeonwall-catalogue-preview]{',
		'box-sizing:border-box!important;display:inline-flex!important;align-items:center!important;',
		'justify-content:center!important;width:44px!important;height:44px!important;',
		'min-width:44px!important;min-height:44px!important;padding:10px!important;margin:0!important;',
		'border:1px solid rgba(255,255,255,0.85)!important;border-radius:50%!important;',
		'background:rgba(24,24,27,0.72)!important;color:#fff!important;',
		'box-shadow:0 2px 8px rgba(0,0,0,0.28)!important;cursor:pointer!important;',
		'font:inherit!important;line-height:0!important;text-indent:0!important;letter-spacing:normal!important;',
		'-webkit-appearance:none!important;appearance:none!important;',
		'transition:background 0.2s ease,transform 0.2s ease!important;}',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"]{',
		'position:absolute!important;z-index:5!important;}',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="false"]{',
		'position:relative!important;margin:8px 0 0!important;}',
		// Over the product image: the corner is computed from the image's box and written as
		// inline left/top, thus this rule gives no offsets of its own.
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="image"]{',
		'position:absolute!important;z-index:5!important;}',
		// One rule per corner, each naming only the two sides it uses (ADR 186).
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="top_right"]{',
		'top:10px!important;right:10px!important;}',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="top_left"]{',
		'top:10px!important;left:10px!important;}',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="bottom_right"]{',
		'bottom:10px!important;right:10px!important;}',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="bottom_left"]{',
		'bottom:10px!important;left:10px!important;}',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="top_center"]{',
		'top:10px!important;left:50%!important;transform:translateX(-50%)!important;}',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="bottom_center"]{',
		'bottom:10px!important;left:50%!important;transform:translateX(-50%)!important;}',
		'button[data-seeonwall-catalogue-preview]:hover{',
		'background:rgba(24,24,27,0.92)!important;transform:scale(1.06)!important;}',
		// A centred icon keeps its centring on hover: `transform` is one property, and the
		// scale above would replace the shift that centres it (ADR 186).
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="top_center"]:hover,',
		'button[data-seeonwall-catalogue-preview][data-seeonwall-overlay="true"][data-seeonwall-position="bottom_center"]:hover{',
		'transform:translateX(-50%) scale(1.06)!important;}',
		'button[data-seeonwall-catalogue-preview]:focus-visible{',
		'outline:2px solid #fff!important;outline-offset:2px!important;',
		'box-shadow:0 0 0 5px rgba(24,24,27,0.75)!important;}',
		'button[data-seeonwall-catalogue-preview] svg{display:block!important;width:100%!important;',
		'height:100%!important;fill:none!important;stroke:currentColor!important;stroke-width:1.8!important;',
		'stroke-linecap:round!important;stroke-linejoin:round!important;}',
		'@media (prefers-reduced-motion:reduce){button[data-seeonwall-catalogue-preview]{',
		'transition:none!important;}}'
	].join( '' );

	// A framed picture above the line of a floor: the poster on a wall. The one mark of the
	// product (ADR 184); every copy is guarded by shopify/test/glyph-sync.test.mjs. Strokes
	// only — the rules above force fill:none on this svg.
	var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
		+ '<rect x="3" y="3" width="18" height="14" rx="1.5"/>'
		+ '<path d="m6.5 14 3.2-3.8 2.3 2.4 2.4-3.2L18 14"/>'
		+ '<circle cx="15.6" cy="7" r="1.1"/>'
		+ '<path d="M2.5 21h19"/></svg>';

	function installStyles() {
		if ( document.getElementById( STYLE_ID ) ) {
			return;
		}
		var style = document.createElement( 'style' );
		style.id = STYLE_ID;
		style.textContent = STYLE_RULES;
		( document.head || document.documentElement ).appendChild( style );
	}

	/**
	 * The card a marker sits in.
	 *
	 * WooCommerce renders every loop item as `li.product`, the Product Collection block as
	 * `li.wc-block-product`, and the marker is printed inside that item by the loop hook. The
	 * nearest of those is the card; failing both, the parent of the marker is. Not the bare
	 * `.product` class: on a product page that is also the wrapper of the whole page, and a
	 * rail whose items a theme names otherwise would put one icon on the page.
	 *
	 * A marker inside a link is handled the way the Shopify adapter handles a card that is a
	 * link: a button inside a link is not valid HTML, so the icon goes after the link instead.
	 */
	function cardFor( marker ) {
		var card = marker.closest( 'li.product, .wc-block-product, li.wc-block-grid__product' ) || marker.parentElement;
		if ( ! card || card === document.body || card === document.documentElement ) {
			return null;
		}
		var anchor = marker.closest( 'a' ) || ( card.tagName === 'A' ? card : null );
		if ( anchor && ! anchor.parentElement ) {
			return null;
		}
		return { card: card, anchor: anchor };
	}

	/** The icon is 44px square and sits 10px inside the corner, as the stylesheet says. */
	var ICON_SIZE = 44;
	var ICON_INSET = 10;

	/**
	 * The product image of a card, or null.
	 *
	 * The card holds the title, the price and the add-to-cart button under the image, thus a
	 * corner of the card is not a corner of the image: bottom-right of the card is beside
	 * Add to cart. The icon covers a corner of the picture, the way it does on the Shopify
	 * demo, thus it is placed against the image and not the card. WooCommerce marks the
	 * thumbnail `wp-post-image` in the classic loop; the Product Collection block wraps it in
	 * `.wc-block-components-product-image`; the first image of the card is the last resort.
	 */
	function imageFor( card ) {
		return card.querySelector( 'img.wp-post-image, .wc-block-components-product-image img, img.attachment-woocommerce_thumbnail, .woocommerce-LoopProduct-link img, img' );
	}

	/** button → { host, image } for every icon that sits over an image. */
	var placements = new WeakMap();
	/** image → button, for the observer's entries. */
	var buttonsByImage = new WeakMap();

	/**
	 * Write the corner of the image into the icon, relative to the host it is positioned in.
	 *
	 * Rects rather than offsetLeft: the image is frequently inside a link or a figure of the
	 * theme, thus its offset parent is not the host. The host's client edges take its border
	 * out of the difference, because an absolutely positioned child is placed from the
	 * padding edge.
	 */
	function placeOnImage( button ) {
		var placement = placements.get( button );
		if ( ! placement ) {
			return;
		}
		var host = placement.host;
		var rect = placement.image.getBoundingClientRect();
		// An image that has no box yet — lazy, or not laid out — is placed when it gets one.
		if ( ! rect.width || ! rect.height ) {
			return;
		}
		var hostRect = host.getBoundingClientRect();
		var left = rect.left - hostRect.left - host.clientLeft;
		var top = rect.top - hostRect.top - host.clientTop;
		var x = left + ICON_INSET;
		var y = top + ICON_INSET;
		if ( position === 'top_right' || position === 'bottom_right' ) {
			x = left + rect.width - ICON_SIZE - ICON_INSET;
		} else if ( position === 'top_center' || position === 'bottom_center' ) {
			x = left + rect.width / 2 - ICON_SIZE / 2;
		}
		if ( position === 'bottom_right' || position === 'bottom_left' || position === 'bottom_center' ) {
			y = top + rect.height - ICON_SIZE - ICON_INSET;
		}
		button.style.left = Math.round( x ) + 'px';
		button.style.top = Math.round( y ) + 'px';
	}

	// One observer for every image the icons sit over. The image changes size when it loads,
	// when the grid reflows and when the window changes, and the host changes with the grid;
	// each of those moves the corner. Images that left the page are dropped on the next scan.
	var resizeObserver = typeof ResizeObserver === 'function'
		? new ResizeObserver( function ( entries ) {
			entries.forEach( function ( entry ) {
				var button = buttonsByImage.get( entry.target );
				if ( button ) {
					placeOnImage( button );
				} else if ( entry.target.hasAttribute( 'data-seeonwall-catalogue-host' ) ) {
					entry.target.querySelectorAll( 'button[data-seeonwall-overlay="image"]' ).forEach( placeOnImage );
				}
			} );
		} )
		: null;

	function watch( button, host, image ) {
		placements.set( button, { host: host, image: image } );
		buttonsByImage.set( image, button );
		if ( resizeObserver ) {
			resizeObserver.observe( image );
			if ( ! host.hasAttribute( 'data-seeonwall-catalogue-host' ) ) {
				host.setAttribute( 'data-seeonwall-catalogue-host', 'true' );
				resizeObserver.observe( host );
			}
		}
		// The first placement, and one more once the picture has its final size.
		placeOnImage( button );
		image.addEventListener( 'load', function () {
			placeOnImage( button );
		} );
	}

	/**
	 * The element the icon is positioned against, or null when the icon must go in the flow.
	 *
	 * The card itself, when the marker is in it directly. When the marker is inside a link,
	 * the icon goes outside the link and only the link's parent can carry it — and only when
	 * that parent is not the grid, which holds every product.
	 */
	function overlayHost( place ) {
		var host = place.anchor ? place.anchor.parentElement : place.card;
		if ( ! host ) {
			return null;
		}
		if ( place.anchor && host.querySelectorAll( MARKER ).length > 1 ) {
			return null;
		}
		return host;
	}

	function sessionEntry() {
		try {
			return JSON.parse( window.localStorage.getItem( 'seeonwall:session:' + config.shopId ) || '{}' );
		} catch ( _ ) {
			return {};
		}
	}

	/**
	 * The storefront capability that the preview gave this page for the session, or null.
	 *
	 * Without one the snippet asks for no ticket (ADR 198), so an icon would only open the
	 * product page. The page then shows no icons until the shopper opens the preview, which
	 * mints one. The Shopify adapter reads the same entry.
	 */
	function hasCapability() {
		try {
			var session = sessionEntry();
			var entry = JSON.parse( window.localStorage.getItem( 'seeonwall:capability:' + config.shopId ) || '{}' );
			if ( typeof entry.token !== 'string' || ! session.sessionId || entry.sessionId !== session.sessionId ) {
				return false;
			}
			var expiry = new Date( entry.expiresAt || '' ).getTime();
			// The same 60-second allowance for clock drift that the snippet uses.
			return ! isNaN( expiry ) && Date.now() < expiry - 60000;
		} catch ( _ ) {
			return false;
		}
	}

	/**
	 * Which size to open a many-sized product on, from the sizes the resolver listed.
	 *
	 * The launcher needs one width and one height. The product page opens on the middle
	 * size until the shopper picks one; a card has no picker, so the size closest in area to
	 * the wall the shopper set up is the one to open on, and the middle size when the snippet has
	 * recorded no such size. The preview route keeps the whole list for its size pills, and
	 * moves to the nearest size that fits when this one does not (ADR 172).
	 */
	function chooseSize( product ) {
		if ( product.posterWidth && product.posterHeight ) {
			return product;
		}
		var sizes = ( product.posterSizesCm || [] ).map( function ( pair ) {
			return { w: pair[ 0 ], h: pair[ 1 ] };
		} );
		if ( ! sizes.length ) {
			return product;
		}
		var reference = sessionEntry().referenceSize;
		var chosen = sizes[ Math.floor( ( sizes.length - 1 ) / 2 ) ];
		if ( reference && reference.widthCm > 0 && reference.heightCm > 0 ) {
			var target = reference.widthCm * reference.heightCm;
			sizes.forEach( function ( size ) {
				if ( Math.abs( size.w * size.h - target ) < Math.abs( chosen.w * chosen.h - target ) ) {
					chosen = size;
				}
			} );
		}
		var withSize = {};
		Object.keys( product ).forEach( function ( key ) {
			withSize[ key ] = product[ key ];
		} );
		withSize.posterWidth = chosen.w + 'cm';
		withSize.posterHeight = chosen.h + 'cm';
		return withSize;
	}

	function resolveUrl( token ) {
		var url = new URL( config.resolveUrl, window.location.href );
		url.searchParams.set( 'token', token );
		return url.toString();
	}

	function open( marker ) {
		var fallback = marker.getAttribute( 'data-seeonwall-product-url' );
		var token = marker.getAttribute( 'data-seeonwall-catalogue' );
		var leave = function () {
			// The product link is the guaranteed fallback: the page the card already led to.
			if ( fallback ) {
				window.location.assign( fallback );
			}
		};
		var start = window.SeeOnWall.isSessionReady() ? Promise.resolve() : window.SeeOnWall.ready();
		start.then( function () {
			return fetch( resolveUrl( token ), { credentials: 'omit', headers: { Accept: 'application/json' } } );
		} ).then( function ( response ) {
			if ( ! response.ok ) {
				throw new Error( 'resolve failed' );
			}
			return response.json();
		} ).then( function ( product ) {
			return window.SeeOnWall.openCataloguePreview( chooseSize( product ) );
		} ).then( function ( result ) {
			if ( ! result || result.opened === false ) {
				leave();
			}
		} ).catch( leave );
	}

	function addControl( marker ) {
		if ( marker.getAttribute( 'data-seeonwall-placed' ) === 'true' ) {
			return;
		}
		var place = cardFor( marker );
		if ( ! place ) {
			return;
		}
		// A card that already carries the icon — the marker of a card the page re-rendered
		// while the icon stayed — gets no second one.
		var existing = place.anchor
			? place.anchor.nextElementSibling && place.anchor.nextElementSibling.hasAttribute( 'data-seeonwall-catalogue-preview' )
			: place.card.querySelector( '[data-seeonwall-catalogue-preview]' );
		if ( existing ) {
			marker.setAttribute( 'data-seeonwall-placed', 'true' );
			return;
		}

		installStyles();
		var host = overlayHost( place );
		// The image the icon covers. Only when the icon is a child of the card: an icon put
		// after a link is outside the element that holds the picture, and a corner of the
		// host is the best it can do there.
		var image = host && ! place.anchor ? imageFor( place.card ) : null;
		var button = document.createElement( 'button' );
		button.type = 'button';
		button.setAttribute( 'data-seeonwall-catalogue-preview', 'true' );
		button.setAttribute( 'data-seeonwall-overlay', image ? 'image' : host ? 'true' : 'false' );
		button.setAttribute( 'data-seeonwall-position', position );
		var text = label();
		button.setAttribute( 'aria-label', text );
		button.setAttribute( 'title', text );
		button.innerHTML = ICON;
		button.addEventListener( 'click', function ( event ) {
			event.preventDefault();
			event.stopPropagation();
			open( marker );
		} );

		if ( place.anchor ) {
			place.anchor.insertAdjacentElement( 'afterend', button );
		} else {
			place.card.appendChild( button );
		}
		// A static host becomes relative, which moves nothing: the icon is out of the normal
		// flow, so the card keeps its size (ADR 172).
		if ( host && window.getComputedStyle( host ).position === 'static' ) {
			host.style.position = 'relative';
		}
		if ( image ) {
			watch( button, host, image );
		}
		marker.setAttribute( 'data-seeonwall-placed', 'true' );
	}

	function scan() {
		if ( ! window.SeeOnWall || ! window.SeeOnWall.isSessionReady() || ! hasCapability() ) {
			return;
		}
		document.querySelectorAll( MARKER ).forEach( addControl );
		// A grid a filter replaced took its images with it; a page change may have moved the
		// ones that stayed.
		document.querySelectorAll( 'button[data-seeonwall-overlay="image"]' ).forEach( function ( button ) {
			var placement = placements.get( button );
			if ( ! placement ) {
				return;
			}
			if ( ! placement.image.isConnected && resizeObserver ) {
				resizeObserver.unobserve( placement.image );
				placements.delete( button );
				return;
			}
			placeOnImage( button );
		} );
	}

	function schedule() {
		clearTimeout( scanTimer );
		scanTimer = setTimeout( scan, 80 );
	}

	function start() {
		if ( ! window.SeeOnWall || typeof window.SeeOnWall.openCataloguePreview !== 'function' ) {
			return;
		}
		window.SeeOnWall.ready().then( schedule );
		window.SeeOnWall.on( 'session-change', schedule );
		// AJAX filters and infinite scroll replace or extend the grid; every new marker is
		// picked up, and every marker already served is skipped.
		new MutationObserver( schedule ).observe( document.body, { childList: true, subtree: true } );
	}

	// The adapter is deferred after the snippet, so the global is normally there already.
	// A theme that prints scripts in another order still gets the icons once the DOM is ready.
	if ( window.SeeOnWall ) {
		start();
	} else if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', start );
	} else {
		start();
	}
}() );
