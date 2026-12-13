<?php
/**
 * The fast wall preview on product listings (ADR 176).
 *
 * Once a shopper has set up a wall on one product page, every other product card can open on
 * that same wall in one tap: a small icon on the card opens the read-only Catalogue Preview
 * route of the visualizer (ADR 172) instead of the full flow. The shared snippet owns the
 * session, the ticket, the modal and the analytics; this class owns what only WordPress can
 * know — which card is which product, and whether that product qualifies.
 *
 * Three parts, one per question:
 *
 * - A marker in the product loop. WooCommerce runs PHP for every card, so the card is told its
 *   product by the loop that renders it, not found by a theme-specific selector the way the
 *   Shopify adapter has to (ADR 179). The marker carries a signed token that names the product,
 *   and nothing else: no artwork URL, no dimensions, no store credential reaches archive HTML.
 * - A same-origin REST endpoint. After the click, the storefront script trades the token for the
 *   one product's preview configuration — the same facts the product-page button carries in its
 *   `data-*` attributes — and hands them to the snippet's launcher. No SeeOnWall-backend call
 *   into the merchant's store is ever needed, because the plugin and the shopper's page already
 *   share an origin.
 * - The scripts, enqueued only where a card can be. On archives and searches the shared snippet
 *   and the adapter go into the head, deferred; anywhere else the first marker printed puts them
 *   in the footer, so a page with no eligible card loads nothing.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Markers in product loops, the resolver endpoint and the scripts that connect the two.
 */
class SeeOnWall_Catalogue_Preview {

	/** Handle of the storefront adapter script. */
	const ADAPTER_HANDLE = 'seeonwall-catalogue-preview';

	/** The attribute that carries the token on a card. The adapter finds cards by it. */
	const MARKER_ATTRIBUTE = 'data-seeonwall-catalogue';

	/**
	 * Format version of the token. A token of another version resolves nothing, which is how a
	 * later release can change what a token carries without honouring what an older one did.
	 */
	const TOKEN_VERSION = '1';

	/** The one placement of a product page: its related and upsell rails. */
	const PLACEMENT_RECOMMENDATIONS = 'recommendations';

	/** The shop page and the product category, tag and attribute archives. */
	const PLACEMENT_ARCHIVES = 'archives';

	/** Product search results. */
	const PLACEMENT_SEARCH = 'search';

	/** Any other page that lists products: the homepage, a landing page, a post. */
	const PLACEMENT_PAGES = 'pages';

	/**
	 * How many resolutions one address may ask for in a minute.
	 *
	 * A shopper clicks a few cards; a script asks for the whole catalogue. Sixty is well above
	 * the first and well below what a scrape needs, and the answer is public product data the
	 * scraper could read off the product pages anyway, so the limit guards the database, not the
	 * data.
	 */
	const RATE_LIMIT_PER_MINUTE = 60;

	/**
	 * The longest side of the image the resolver serves, in pixels (ADR 172).
	 *
	 * The preview has no zoom, so a full-size original adds load time and nothing visible. This
	 * is WordPress's own `1536x1536` intermediate size, generated for every upload since 5.3, so
	 * it costs no new thumbnail.
	 */
	const IMAGE_SIZE = '1536x1536';

	/**
	 * Register the storefront hooks and the REST route.
	 *
	 * The marker goes on `woocommerce_after_shop_loop_item` at 15: after the add-to-cart button
	 * at 10, so a theme that reads the last child of a card as its call to action is not
	 * misled. The same action runs for every card WooCommerce renders — archives, related and
	 * upsell rails, the `[products]` shortcode, and the Product Collection block, whose
	 * compatibility layer fires the classic hooks inside each item — so one hook covers every
	 * placement, and {@see self::placement_for_request()} tells them apart.
	 */
	public static function init() {
		add_action( 'woocommerce_after_shop_loop_item', array( __CLASS__, 'render_marker' ), 15 );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue_for_listing' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/**
	 * Which placement the current request is, or '' when its cards get no icon whatever the
	 * settings say.
	 *
	 * The order matters. A product search is also a product archive to WooCommerce, so search
	 * is asked first. A product page is singular, so it is asked before the page-shaped
	 * fallback. The cart, checkout and account pages are pages a merchant may have put a
	 * products block on, and they still get nothing: a shopper who is paying is not browsing.
	 *
	 * A loop rendered over admin-ajax has no page to be judged by — a filter plugin refreshing
	 * a category grid is what does this — and it counts as an archive, since a product grid a
	 * script asked for is a listing by definition.
	 *
	 * @return string One of the PLACEMENT_* constants, or ''.
	 */
	public static function placement_for_request() {
		if ( wp_doing_ajax() ) {
			return self::PLACEMENT_ARCHIVES;
		}
		if ( is_admin() || is_feed() ) {
			return '';
		}
		if ( is_search() ) {
			return self::PLACEMENT_SEARCH;
		}
		if ( is_product() ) {
			return self::PLACEMENT_RECOMMENDATIONS;
		}
		if ( is_shop() || is_product_taxonomy() ) {
			return self::PLACEMENT_ARCHIVES;
		}
		if ( is_cart() || is_checkout() || is_account_page() ) {
			return '';
		}
		if ( is_front_page() || is_home() || is_singular() ) {
			return self::PLACEMENT_PAGES;
		}
		return '';
	}

	/**
	 * Whether the merchant turned a placement on.
	 *
	 * @param string $placement One of the PLACEMENT_* constants.
	 * @return bool
	 */
	public static function is_enabled( $placement ) {
		$placements = SeeOnWall_Button_Settings::get()['cataloguePlacements'];
		return is_array( $placements ) && in_array( $placement, $placements, true );
	}

	/**
	 * Whether the merchant turned any placement on. The resolver refuses everything otherwise,
	 * so a marker left in a cached page after the feature was switched off opens nothing.
	 *
	 * @return bool
	 */
	public static function is_active() {
		$placements = SeeOnWall_Button_Settings::get()['cataloguePlacements'];
		return is_array( $placements ) && count( $placements ) > 0;
	}

	/**
	 * Whether a product can open in the fast wall preview.
	 *
	 * The product-page verdict (ADR 208), plus one more condition: the size has to be one the
	 * server states outright. A product sized from the size control of its own page (ADR 185) is
	 * live there, because the control is on that page — but a card has no such control, so there
	 * is nothing to read the size from, and an icon that opened onto a preview with no size would
	 * be a broken control.
	 *
	 * `sizesFrom` is empty exactly when the server states the size: a list on the SeeOnWall tab,
	 * or sizes named by the variations (ADR 303). Such a product keeps its icon.
	 *
	 * @param WC_Product $product The product.
	 * @return bool
	 */
	public static function is_eligible( WC_Product $product ) {
		$status = SeeOnWall_Product_Status::resolve( $product );
		return SeeOnWall_Product_Status::LIVE === $status['verdict'] && '' === $status['size']['sizesFrom'];
	}

	/**
	 * Print the marker for the card of the current loop item, when the card gets an icon.
	 *
	 * Eligibility is decided here, in PHP, so only a card that can open carries a marker: the
	 * adapter never asks the server which cards qualify, and a shopper never meets an icon that
	 * leads nowhere. The verdict is memoised per product for the request, so a product that is
	 * in two rails is resolved once.
	 *
	 * The first marker printed also enqueues the scripts (see {@see self::enqueue_adapter()}),
	 * which is what keeps them off a page with no eligible card.
	 */
	public static function render_marker() {
		global $product;
		if ( ! $product instanceof WC_Product || ! SeeOnWall_Connect::is_connected() ) {
			return;
		}

		$placement = self::placement_for_request();
		if ( '' === $placement || ! self::is_enabled( $placement ) ) {
			return;
		}

		if ( ! self::is_eligible( $product ) ) {
			return;
		}

		self::enqueue_adapter( $placement );

		printf(
			'<span class="seeonwall-catalogue-item" %s="%s" data-seeonwall-product-url="%s" hidden></span>',
			esc_attr( self::MARKER_ATTRIBUTE ),
			esc_attr( self::token( $product->get_id() ) ),
			esc_url( $product->get_permalink() )
		);
	}

	/**
	 * Put the scripts in the head of a page that is a listing by its URL.
	 *
	 * Archives and searches are listings before any card renders, so the deferred fetch of the
	 * snippet can start as soon as the browser reads the head — the same reason the product
	 * page enqueues it there (ADR 208). Every other placement waits for its first marker: a
	 * product page whose own product has no button still needs the snippet for its rails, and
	 * a landing page may or may not hold a grid, and only the loop can tell.
	 */
	public static function enqueue_for_listing() {
		if ( ! SeeOnWall_Connect::is_connected() ) {
			return;
		}

		$placement = self::placement_for_request();
		if ( self::PLACEMENT_ARCHIVES !== $placement && self::PLACEMENT_SEARCH !== $placement ) {
			return;
		}

		if ( self::is_enabled( $placement ) ) {
			self::enqueue_adapter( $placement );
		}
	}

	/**
	 * Enqueue the shared snippet and the adapter, once, with the adapter's configuration.
	 *
	 * The adapter depends on the snippet handle, so WordPress prints it after the snippet and
	 * the browser runs the two deferred scripts in that order: `window.SeeOnWall` exists by the
	 * time the adapter looks for it. Enqueued from the head this lands in the head; enqueued
	 * from a marker in the body it lands in the footer, and works the same from there.
	 *
	 * Everything the adapter is given is public: the shop id is already on the snippet tag, the
	 * endpoint is a public route, and the label and the corner are the merchant's own choices.
	 *
	 * @param string $placement The placement of the current request, for the adapter's telemetry.
	 */
	private static function enqueue_adapter( $placement ) {
		SeeOnWall_Storefront::enqueue_snippet_script();

		if ( wp_script_is( self::ADAPTER_HANDLE, 'enqueued' ) ) {
			return;
		}

		wp_enqueue_script(
			self::ADAPTER_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/catalogue-preview.js',
			array( SeeOnWall_Storefront::SNIPPET_HANDLE ),
			SEEONWALL_VERSION,
			array(
				'in_footer' => true,
				'strategy'  => 'defer',
			)
		);

		wp_localize_script(
			self::ADAPTER_HANDLE,
			'seeonwallCataloguePreview',
			array(
				'shopId'       => SeeOnWall_Connect::get_shop_id(),
				'resolveUrl'   => rest_url( 'seeonwall/v1/catalogue-preview/product' ),
				'iconPosition' => SeeOnWall_Button_Settings::get()['catalogueIconPosition'],
				'placement'    => $placement,
			)
		);
	}

	/**
	 * The token a card carries for one product.
	 *
	 * `version.id.signature`, signed with the site's own auth salt. It is identity, not
	 * authorization: it says which product a card is, so a page cache can keep it for as long
	 * as it keeps the page, and the resolver checks everything that can change — publication,
	 * the settings, the connection, the verdict — at the time of the click. Rotating the salts
	 * invalidates every token, and every cached page then falls back to its product links.
	 *
	 * The product id is in the clear. WooCommerce already prints it on every card, in the
	 * `post-123` class and on the add-to-cart button, so hiding it here would hide nothing.
	 *
	 * @param int $product_id The product.
	 * @return string
	 */
	public static function token( $product_id ) {
		$payload = self::TOKEN_VERSION . '.' . (int) $product_id;
		return $payload . '.' . self::signature( $payload );
	}

	/**
	 * The product a token names, or 0 when the token is not one this site issued.
	 *
	 * @param mixed $token The token as received.
	 * @return int Product id, or 0.
	 */
	public static function product_id_from_token( $token ) {
		if ( ! is_string( $token ) || ! preg_match( '/^(\d{1,3})\.(\d{1,12})\.([0-9a-f]{32})$/', $token, $matches ) ) {
			return 0;
		}
		if ( self::TOKEN_VERSION !== $matches[1] ) {
			return 0;
		}
		$payload = $matches[1] . '.' . $matches[2];
		if ( ! hash_equals( self::signature( $payload ), $matches[3] ) ) {
			return 0;
		}
		return (int) $matches[2];
	}

	/**
	 * The signature of a token payload: the first half of an HMAC-SHA256 under the auth salt.
	 *
	 * Half of the digest is 128 bits, which is more than a forgery could search, and half the
	 * length in every card of a long listing.
	 *
	 * @param string $payload `version.id`.
	 * @return string 32 hex characters.
	 */
	private static function signature( $payload ) {
		return substr( hash_hmac( 'sha256', 'seeonwall-catalogue-preview:' . $payload, wp_salt( 'auth' ) ), 0, 32 );
	}

	/**
	 * Register the resolver route.
	 *
	 * Public by design: the caller is a shopper's browser on the storefront, which has no
	 * WordPress user and no nonce. What it can learn is the preview configuration of one
	 * published product it already has a card for, which is what the product page prints in
	 * the open for the same product. Every other route of the plugin stays behind
	 * `manage_woocommerce`.
	 */
	public static function register_routes() {
		register_rest_route(
			'seeonwall/v1',
			'/catalogue-preview/product',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_resolve' ),
				'permission_callback' => '__return_true',
				'args'                => array(
					'token' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);
	}

	/**
	 * REST callback: the preview configuration of the product a token names.
	 *
	 * Answers in the shape the snippet's launcher takes, so the adapter passes the body on
	 * as it is: `posterUrl`, `posterTitle`, `posterWidth` and `posterHeight` (with their unit,
	 * or absent when the product is sold in several sizes and the shopper has picked none),
	 * `posterSizes`, `sizeUnit`, `posterInset`, `framePreset`, `printDepth`, `printEdge` and
	 * `productPageUrl`. It also
	 * gives `posterSizesCm`, which only the storefront script reads. The same
	 * facts, from the same verdict, that {@see SeeOnWall_Storefront::mount_html()} writes onto
	 * the product-page button.
	 *
	 * Refusals carry no body. The adapter follows the product link on any failure, and there
	 * is nothing a shopper could do with the difference between a stale token and a hidden
	 * product.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_resolve( WP_REST_Request $request ) {
		if ( ! self::within_rate_limit() ) {
			return self::refuse( 429 );
		}

		if ( ! SeeOnWall_Connect::is_connected() || ! self::is_active() ) {
			return self::refuse( 404 );
		}

		$product_id = self::product_id_from_token( $request->get_param( 'token' ) );
		if ( ! $product_id ) {
			return self::refuse( 404 );
		}

		$product = wc_get_product( $product_id );
		if ( ! $product instanceof WC_Product || 'publish' !== get_post_status( $product_id ) ) {
			return self::refuse( 404 );
		}

		if ( ! self::is_eligible( $product ) ) {
			return self::refuse( 404 );
		}

		$response = new WP_REST_Response( self::poster_params( $product ), 200 );
		// The answer follows the settings and the product as they are now, and a shared cache
		// that kept it would keep a product the merchant has since hidden.
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	/**
	 * A refusal with no body and no cache.
	 *
	 * @param int $status HTTP status.
	 * @return WP_REST_Response
	 */
	public static function refuse( $status ) {
		$response = new WP_REST_Response( null, $status );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	/**
	 * The preview configuration of one eligible product, in the launcher's shape.
	 *
	 * Mirrors the rules of {@see SeeOnWall_Storefront::mount_html()}: several sizes list them
	 * all and name none; the inset rides along only with the merchant's own declared image
	 * (ADR 092); the frame is named only when every variation is sold in that one frame
	 * (ADR 164); the values carry their own unit (ADR 094).
	 *
	 * @param WC_Product $product A product {@see self::is_eligible()} accepted.
	 * @return array
	 */
	public static function poster_params( WC_Product $product ) {
		$status = SeeOnWall_Product_Status::resolve( $product );
		$size   = $status['size'];

		$params = array(
			'posterUrl'      => self::display_image_url( $status['image'] ),
			'posterTitle'    => SeeOnWall_Storefront::display_title( $product ),
			'productPageUrl' => $product->get_permalink(),
		);

		if ( count( $size['sizes'] ) > 1 ) {
			$params['posterSizes'] = SeeOnWall_Variations::to_csv( $size['sizes'] );
			// The storefront script chooses the size to open on from these. The list above keeps
			// the unit the merchant wrote (`a4`, `12x16in`), so the script cannot read it.
			$params['posterSizesCm'] = array_map(
				function ( $entry ) {
					return array( (float) SeeOnWall_Size_Parser::format_number( $entry['w'] ), (float) SeeOnWall_Size_Parser::format_number( $entry['h'] ) );
				},
				$size['sizes']
			);
		} elseif ( $size['widthCm'] && $size['heightCm'] ) {
			$params['posterWidth']  = SeeOnWall_Size_Parser::format_number( $size['widthCm'] ) . 'cm';
			$params['posterHeight'] = SeeOnWall_Size_Parser::format_number( $size['heightCm'] ) . 'cm';
		}

		$size_unit = SeeOnWall_Storefront::display_size_unit();
		if ( $size_unit ) {
			$params['sizeUnit'] = $size_unit;
		}

		if ( $status['insetApplies'] && '' !== $status['inset'] ) {
			$params['posterInset'] = $status['inset'];
		}

		if ( '' !== $status['frame']['name'] ) {
			$params['framePreset'] = $status['frame']['name'];
		}

		// The mat of the product (ADR 250), in centimetres like the button carries it.
		$mat = SeeOnWall_Product_Meta::snippet_mat( $product );
		if ( '' !== $mat ) {
			$params['posterMat'] = $mat;
			$color               = SeeOnWall_Product_Meta::mat_color( $product );
			if ( '' !== $color ) {
				$params['posterMatColor'] = $color;
			}
		}

		// Only 'cover' and 'stretch' are stated. The visualizer reads no value as 'auto' (ADR 276).
		$fit = SeeOnWall_Button_Settings::get()['posterFit'];
		if ( 'auto' !== $fit ) {
			$params['posterFit'] = $fit;
		}

		// The product always hangs alone (ADR 294), as the button of the product page says.
		if ( SeeOnWall_Product_Meta::gallery_wall_off( $product ) ) {
			$params['galleryWall'] = false;
		}

		// The AR flag of the product (ADR 341 sections 7 and 15), as the button of the product page says.
		$ar = SeeOnWall_Product_Meta::ar( $product );
		if ( '' !== $ar ) {
			$params['ar'] = 'on' === $ar;
		}

		// The depth and the sides of the print (ADR 341 section 14), as the button of the product
		// page says. The depth is in centimetres with its unit, as the size is.
		$depth = SeeOnWall_Product_Meta::print_depth_cm( $product );
		if ( null !== $depth ) {
			$params['printDepth'] = SeeOnWall_Size_Parser::format_number( $depth ) . 'cm';
		}
		$edge = SeeOnWall_Product_Meta::print_edge( $product );
		if ( '' !== $edge ) {
			$params['printEdge'] = $edge;
		}

		return $params;
	}

	/**
	 * The image at display size (ADR 172), when WordPress holds one.
	 *
	 * An image in the media library is served through its `1536x1536` size, which is the
	 * original for a smaller upload and a resize for a larger one. An image declared by URL is
	 * served as it is: it lives wherever the merchant put it, and no resize of it exists here.
	 * The inset is measured in percentages of the image, so a resize does not move it.
	 *
	 * @param array $image The image facet of the verdict.
	 * @return string
	 */
	private static function display_image_url( array $image ) {
		if ( $image['id'] > 0 ) {
			$resized = wp_get_attachment_image_url( (int) $image['id'], self::IMAGE_SIZE );
			if ( $resized ) {
				return $resized;
			}
		}
		return $image['url'];
	}

	/**
	 * Count one resolution against the caller's address, and say whether it is still within
	 * the minute's allowance.
	 *
	 * A transient per address, expiring after a minute. Not exact — an object cache and the
	 * options table both round the window — and it need not be: the limit is a ceiling on
	 * database work, not a quota anyone is billed against.
	 *
	 * The address is the one WooCommerce itself attributes the request to, which reads the
	 * `X-Real-IP` and `X-Forwarded-For` headers a proxy sets before falling back to
	 * `REMOTE_ADDR`. Behind Cloudflare or any other proxy `REMOTE_ADDR` is the proxy, and a
	 * limit keyed on it would put every shopper of the store into one bucket of sixty: past
	 * that, every click would fall back to the product page and nobody would know why.
	 *
	 * @return bool
	 */
	private static function within_rate_limit() {
		$address = (string) WC_Geolocation::get_ip_address();
		$key     = 'seeonwall_cp_' . md5( $address );

		$count = (int) get_transient( $key );
		if ( $count >= self::RATE_LIMIT_PER_MINUTE ) {
			return false;
		}

		set_transient( $key, $count + 1, MINUTE_IN_SECONDS );
		return true;
	}
}
