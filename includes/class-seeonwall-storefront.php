<?php
/**
 * Injects the existing seeonwall integration snippet + a `.seeonwall-button` div on
 * WooCommerce product pages — reusing the same `<script data-shop-id>` / `data-*` contract
 * already consumed by every other seeonwall integration (Shopify, direct script tag).
 * No snippet changes, no new backend rendering path.
 *
 * The merchant chooses where the div goes (ADR 199). A list of places on the product
 * template covers the usual answers, the `[seeonwall_button]` shortcode covers the rest,
 * and two filters let a developer name any action at all.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Injects the seeonwall integration snippet and a `.seeonwall-button` placeholder on
 * WooCommerce product pages.
 */
class SeeOnWall_Storefront {

	const SNIPPET_HANDLE = 'seeonwall-snippet';

	/** Carries the one inline rule in {@see self::enqueue_spacing_rule()}. */
	const SPACING_HANDLE = 'seeonwall-spacing';

	/** Handle of the variation-tracking script (ADR 102). */
	const VARIATIONS_HANDLE = 'seeonwall-variations';

	/** The shortcode that puts the button where the merchant writes it (ADR 199). */
	const SHORTCODE = 'seeonwall_button';

	/** The option of the first screen of the preview (ADR 397): '1' opens it in a sample room. */
	const START_IN_ROOM_OPTION = 'seeonwall_start_in_room';

	/**
	 * True when each button opens the preview in a sample room (ADR 397). False by default.
	 *
	 * @return bool
	 */
	public static function start_in_room() {
		return '1' === (string) get_option( self::START_IN_ROOM_OPTION, '0' );
	}

	/** The option of the room that the preview opens in (ADR 422): a room id, or '' for the best room. */
	const START_ROOM_OPTION = 'seeonwall_start_room';

	/**
	 * The id of the room that the merchant chose (ADR 422), or '' for the best room for each
	 * artwork. A value that is not a room id reads as ''.
	 *
	 * @return string
	 */
	public static function start_room() {
		$room = (string) get_option( self::START_ROOM_OPTION, '' );
		return self::is_room_id( $room ) ? $room : '';
	}

	/**
	 * True for a room id of the backend: a slug or a UUID. As `parseStart` of the snippet.
	 *
	 * @param string $value The value.
	 * @return bool
	 */
	public static function is_room_id( $value ) {
		return 'room' !== strtolower( $value ) && 1 === preg_match( '/^[a-z0-9][a-z0-9_-]{0,127}$/i', $value );
	}

	/** Handle of the cart adapter (ADR 235). */
	const COMMERCE_HANDLE = 'seeonwall-commerce';

	/**
	 * Register the storefront hooks.
	 *
	 * The placement itself is registered on `wp_loaded` and not here. This class boots on
	 * `plugins_loaded`, and the functions.php file of the theme runs after that. A theme
	 * must be able to use the placement filters, so the placement must resolve later than
	 * the theme.
	 */
	public static function init() {
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue_snippet' ) );
		add_action( 'wp_footer', array( __CLASS__, 'print_link_loader' ), 1 );
		add_filter( 'script_loader_tag', array( __CLASS__, 'add_snippet_attributes' ), 10, 2 );
		add_shortcode( self::SHORTCODE, array( __CLASS__, 'render_shortcode' ) );
		add_action( 'wp_loaded', array( __CLASS__, 'register_placement' ) );
	}

	/**
	 * Attach the button to the action the merchant chose (ADR 199).
	 *
	 * The setting names a place on the product template, and
	 * {@see SeeOnWall_Button_Settings::POSITION_HOOKS} turns that name into an action and a
	 * priority. Two filters let a developer name an action that the list does not offer, or
	 * move the button within an action the list does offer. An empty action name attaches
	 * nothing, which is what the `manual` setting stores and what a filter can also return.
	 */
	public static function register_placement() {
		$position = SeeOnWall_Button_Settings::get()['position'];
		$hooks    = SeeOnWall_Button_Settings::POSITION_HOOKS;

		// A stored value the table does not hold falls back to the default position, which is
		// what every other setting does. `get()` fills a missing key but not an invalid value,
		// so a value written by another version or by `update_option` arrives here unchanged.
		// A fallback of "no action" would remove the button from the whole store in silence.
		$entry = isset( $hooks[ $position ] )
			? $hooks[ $position ]
			: $hooks[ SeeOnWall_Button_Settings::defaults()['position'] ];

		/**
		 * Filters the WooCommerce action the button is rendered on.
		 *
		 * Return '' to render no button automatically, which leaves the `[seeonwall_button]`
		 * shortcode and {@see SeeOnWall_Storefront::mount_html()} as the ways to place one.
		 *
		 * Add this filter before `wp_loaded`.
		 *
		 * @param string $hook     Action name, or '' for no automatic placement.
		 * @param string $position The position setting the name came from.
		 */
		$hook = apply_filters( 'seeonwall_button_hook', $entry[0], $position );

		/**
		 * Filters the priority the button is rendered at on its action.
		 *
		 * Add this filter before `wp_loaded`.
		 *
		 * @param int    $priority Action priority.
		 * @param string $position The position setting the priority came from.
		 */
		$priority = apply_filters( 'seeonwall_button_priority', $entry[1], $position );

		$hook = trim( (string) $hook );
		if ( '' === $hook ) {
			return;
		}

		add_action( $hook, array( __CLASS__, 'render_button' ), (int) $priority );
	}

	/**
	 * Enqueue the seeonwall snippet on a product page that gets a button.
	 *
	 * The same verdict mount_html() renders from (ADR 208). A product the merchant has hidden,
	 * or one with no image or no size, prints no mount, and a page with no mount has no use for
	 * a script fetched from another host. A mount that reaches the page some other way — the
	 * shortcode naming another product, a theme printing mount_html() itself — enqueues the
	 * snippet on its own; see {@see self::mount_html()}.
	 *
	 * Queried object rather than `global $product`, since that is not yet set this early in
	 * the request — on a single product page the two are the same product.
	 */
	public static function enqueue_snippet() {
		if ( ! is_product() || ! SeeOnWall_Connect::is_connected() ) {
			return;
		}

		$product = wc_get_product( get_queried_object_id() );
		if ( ! $product instanceof WC_Product ) {
			return;
		}

		$status = SeeOnWall_Product_Status::resolve( $product );
		if ( ! self::shows( $status, $product ) ) {
			return;
		}

		self::enqueue_snippet_script();
		// Only a product sized from its page waits for the control, and only that mount needs it.
		if ( '' !== $status['size']['sizesFrom'] ) {
			self::enqueue_spacing_rule();
		}
		self::enqueue_variations_script( $product );
	}

	/**
	 * Enqueue the snippet itself, which is the part a mount cannot do without.
	 *
	 * The mount builder calls this too, for every mount it builds, and the product tab in wp-admin
	 * calls it for the test button (ADR 208). A shortcode that names a product with the `id`
	 * attribute can stand on a page that is not a product page, and a theme can print a mount
	 * for a product other than the page's own, and {@see self::enqueue_snippet()} covers
	 * neither. WordPress prints a script enqueued this late in the footer, and the snippet
	 * finds the mount from there in the same way. Enqueueing is idempotent, so the head path
	 * and this one never produce two tags.
	 *
	 * Head plus `defer`, rather than the footer: the browser starts the seeonwall.com fetch
	 * as soon as it reads the head, but runs nothing until the document is parsed, so a slow
	 * response cannot hold up the page. The footer would delay the fetch itself for no gain.
	 *
	 * The snippet is written for this. It reads its `data-*` configuration by querying for
	 * the tag as well as from `document.currentScript`, and it defers its own auto-init until
	 * the DOM is ready. Nothing on the page waits on it either: the variation script writes
	 * `data-poster-width` and friends onto the `.seeonwall-button` mount, which is the element
	 * the snippet injects the button *into* and never replaces, and the snippet reads those
	 * attributes at click time. Whichever of the two runs first, the other still sees its work.
	 */
	public static function enqueue_snippet_script() {
		wp_enqueue_script(
			self::SNIPPET_HANDLE,
			seeonwall_api_base_url() . '/seeonwall.js',
			array(),
			SEEONWALL_VERSION,
			array(
				'in_footer' => false,
				'strategy'  => 'defer',
			)
		);
	}

	/**
	 * Give the spacing back to a mount that really has a button (ADR 185).
	 *
	 * A mount whose size only the page can state may or may not become a button, and
	 * button_html() therefore reserves no space for it. This rule adds the space once the
	 * button is in the mount, so the two cases look the same to the shopper.
	 *
	 * `:has()` is what makes that conditional, and a browser too old for it simply keeps the
	 * mount with no margin. That is the safe half of the trade: a button sitting closer to Add
	 * to cart than intended is not noticeable, while a gap held open beside Add to cart for a
	 * button that never appears is.
	 *
	 * Registered with no source, which is how WordPress carries inline CSS that belongs to no
	 * stylesheet.
	 */
	private static function enqueue_spacing_rule() {
		// One rule per page, however many mounts ask for it: a product page with the
		// shortcode beside the automatic mount would otherwise print the style twice.
		if ( wp_style_is( self::SPACING_HANDLE, 'enqueued' ) ) {
			return;
		}

		wp_register_style( self::SPACING_HANDLE, false, array(), SEEONWALL_VERSION );
		wp_enqueue_style( self::SPACING_HANDLE );
		wp_add_inline_style(
			self::SPACING_HANDLE,
			'.seeonwall-button-spacing--when-shown:has(.seeonwall-btn){margin:14px 0;}'
		);
	}

	/**
	 * Enqueue the variation-tracking script, but only for a product where the variation
	 * changes something the button says: the size (ADR 102) or the frame (ADR 164). A simple
	 * product, or a variable one whose variations all measure the same and name the same
	 * frame, has nothing for it to do.
	 *
	 * @param WC_Product $product The product of the page, which the caller has resolved as live.
	 */
	private static function enqueue_variations_script( WC_Product $product ) {
		// The caller has already applied the verdict (ADR 208): only a live product reaches
		// here. A product sized from the page (ADR 185) is live because the size is on the page,
		// and the frame of a variation still has to reach its button, which is what this script
		// carries for it.
		$variations = SeeOnWall_Variations::for_product( $product );

		$frames = SeeOnWall_Frame_Presets::for_product( $product );
		// A map goes out only for the product the resolver really sized from its variations.
		// The script writes a width and a height onto the mount as the shopper picks, so for
		// any other product it would overwrite the answer mount_html() already wrote with the
		// one thing that lost: the list on the SeeOnWall tab, which outranks the variations
		// (ADR 208). Asking the resolver is what keeps the two in step; counting the
		// variations here answers a different question than the one the mount was built from.
		//
		// One distinct size is not a choice, so the count still decides too.
		$sizes_vary  = 'variations' === SeeOnWall_Product_Status::resolve( $product )['size']['source']
			&& count( $variations['sizes'] ) > 1;
		$frames_vary = SeeOnWall_Frame_Presets::varies( $frames );

		if ( ! $sizes_vary && ! $frames_vary ) {
			return;
		}

		wp_enqueue_script(
			self::VARIATIONS_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/variations.js',
			array( 'jquery' ),
			SEEONWALL_VERSION,
			array( 'in_footer' => true )
		);

		// A map goes to the script only when its own value can change with the variation.
		// mount_html() has already written the value that does not change, and a script
		// that rewrites it can only write it wrong for a variation the map does not hold.
		$data = array();
		if ( $sizes_vary ) {
			$data['sizes'] = SeeOnWall_Variations::to_script_map( $variations['map'] );
		}
		if ( $frames_vary ) {
			$data['frames'] = SeeOnWall_Frame_Presets::to_script_map( $frames['map'] );
		}

		wp_localize_script( self::VARIATIONS_HANDLE, 'seeonwallVariations', $data );
	}

	/**
	 * Add all on a phone (ADR 295 section 5). The phone opens the cart URL with the lines of the
	 * wall in the fragment. The fragment does not go to the server, and the cart URL can redirect
	 * (to checkout, or to the shop page for an empty cart), so every page of a connected store
	 * gets this loader. It loads the cart adapter only when the fragment is there. A page that
	 * already has the adapter needs no loader.
	 */
	public static function print_link_loader() {
		if ( is_admin() || wp_script_is( self::COMMERCE_HANDLE, 'enqueued' ) || ! SeeOnWall_Connect::is_connected() ) {
			return;
		}
		wp_print_inline_script_tag(
			sprintf(
				"if(location.hash.indexOf('#seeonwall-add=')===0){window.seeonwallCommerce=%s;var s=document.createElement('script');s.src=%s;document.body.appendChild(s);}",
				wp_json_encode( self::commerce_data() ),
				wp_json_encode( add_query_arg( 'ver', SEEONWALL_VERSION, SEEONWALL_PLUGIN_URL . 'assets/js/commerce.js' ) )
			)
		);
	}

	/**
	 * The data of the cart adapter: the add-to-cart endpoint and the cart page.
	 *
	 * @return array{endpoint: string, cartUrl: string}
	 */
	private static function commerce_data() {
		return array(
			'endpoint' => WC_AJAX::get_endpoint( 'add_to_cart' ),
			'cartUrl'  => wc_get_cart_url(),
		);
	}

	/**
	 * Enqueue the cart adapter (ADR 235), which is the Ajax enhancement over the purchase URL.
	 *
	 * Dependency-free, and its own asset: variations.js is not loaded for a simple product or
	 * a single-size one, and it needs jQuery, while the adapter is wanted on every live
	 * single-product mount. Localised with the two things it needs and nothing else — the
	 * add-to-cart endpoint and the cart page.
	 */
	public static function enqueue_commerce_script() {
		if ( wp_script_is( self::COMMERCE_HANDLE, 'enqueued' ) ) {
			return;
		}

		wp_enqueue_script(
			self::COMMERCE_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/commerce.js',
			array(),
			SEEONWALL_VERSION,
			array( 'in_footer' => true )
		);

		wp_localize_script( self::COMMERCE_HANDLE, 'seeonwallCommerce', self::commerce_data() );
	}

	/**
	 * Add the snippet's data-* attributes to its `<script>` tag.
	 *
	 * The `wp_enqueue_script()` API has no first-class support for arbitrary data-* attributes,
	 * so the shop-id / embed-url the snippet needs are injected via this `script_loader_tag` filter.
	 *
	 * `nowprocket` tells WP Rocket not to delay the snippet until the first interaction of the
	 * shopper. A delayed snippet shows no button when the page loads, and the button then
	 * moves the page when it comes. The other scripts of the plugin stay delayed: they put
	 * nothing into the flow of the page.
	 *
	 * @param string $tag    The full `<script>` HTML tag.
	 * @param string $handle The registered script handle.
	 * @return string The (possibly modified) `<script>` tag.
	 */
	public static function add_snippet_attributes( $tag, $handle ) {
		if ( self::SNIPPET_HANDLE !== $handle ) {
			return $tag;
		}

		$shop_id   = esc_attr( SeeOnWall_Connect::get_shop_id() );
		$embed_url = esc_url( seeonwall_api_base_url() . '/visualizer/embed' );

		return str_replace(
			' src=',
			sprintf( ' nowprocket data-shop-id="%s" data-embed-url="%s" src=', $shop_id, $embed_url ),
			$tag
		);
	}

	/**
	 * Print the `.seeonwall-button` mount for the product of the current page.
	 *
	 * The action this runs on is the merchant's choice. See {@see self::register_placement()}.
	 */
	public static function render_button() {
		if ( ! is_product() ) {
			return;
		}

		global $product;
		if ( ! $product instanceof WC_Product ) {
			return;
		}

		echo self::mount_html( $product ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- button_html() escapes every attribute value individually.
	}

	/**
	 * Render the `[seeonwall_button]` shortcode (ADR 199).
	 *
	 * The shortcode puts a button where a hook cannot: in the product description, in a page
	 * builder, or on a landing page that names one product. It renders wherever the merchant
	 * writes it, and the `manual` position is what stops an automatic button from also
	 * appearing.
	 *
	 * @param array|string $atts Shortcode attributes. `id` names a product, and the product of
	 *                           the current page is used when it is absent.
	 * @return string The mount markup, or '' when this product gets no button.
	 */
	public static function render_shortcode( $atts ) {
		$atts    = shortcode_atts( array( 'id' => '' ), $atts, self::SHORTCODE );
		$product = self::shortcode_product( $atts['id'] );

		if ( ! $product instanceof WC_Product ) {
			return '';
		}

		// mount_html() enqueues the snippet for the mount it builds, on this page or any other.
		// A shortcode that names a product is about that one product wherever it stands, so it
		// may carry the offers (ADR 235); one without an id follows the page, and on an archive
		// that is a loop item, which mount_html() leaves without them.
		$named = '' !== trim( (string) $atts['id'] );
		return self::mount_html( $product, $named ? true : null );
	}

	/**
	 * Find the product a shortcode is about, if the shortcode may render it.
	 *
	 * @param mixed $id The `id` attribute, or '' when the shortcode names no product.
	 * @return WC_Product|null Null when no product matches, or when the named product is not
	 *                         published.
	 */
	private static function shortcode_product( $id ) {
		$id = absint( $id );

		if ( $id ) {
			$product = wc_get_product( $id );
			if ( ! $product instanceof WC_Product ) {
				return null;
			}

			// Published products only. A shortcode is public, and a person who can write a post
			// does not necessarily have permission to see the catalogue. Without this test, an
			// `id` puts the title and the image of a draft product into a public page.
			//
			// The status of the product and not `is_visible()`: a product hidden from the
			// catalogue is still a product the merchant can feature on a landing page.
			return 'publish' === get_post_status( $product->get_id() ) ? $product : null;
		}

		// The global is what WooCommerce sets for the product of the page. It also holds the
		// product of the current loop item, thus a shortcode in a product description renders
		// for that product on the page of that product.
		return isset( $GLOBALS['product'] ) && $GLOBALS['product'] instanceof WC_Product
			? $GLOBALS['product']
			: null;
	}

	/**
	 * The id of the variation that the default attributes of a variable product select, or 0.
	 *
	 * @param WC_Product $product The product of the mount.
	 * @return int
	 */
	private static function preselected_variation_id( WC_Product $product ) {
		if ( ! $product instanceof WC_Product_Variable ) {
			return 0;
		}
		// The form selects a variation only when each attribute has a default. A partial match
		// would name a variation that the form does not show as selected.
		$defaults = array_filter(
			$product->get_default_attributes(),
			function ( $value ) {
				return '' !== (string) $value;
			}
		);
		if ( empty( $defaults ) || count( $defaults ) < count( $product->get_variation_attributes() ) ) {
			return 0;
		}
		$attributes = array();
		foreach ( $defaults as $name => $value ) {
			$attributes[ 'attribute_' . sanitize_title( $name ) ] = $value;
		}
		/**
		 * The data store passes the call on to this class.
		 *
		 * @var WC_Product_Data_Store_CPT $store
		 */
		$store = WC_Data_Store::load( 'product' );
		return (int) $store->find_matching_product_variation( $product, $attributes );
	}

	/**
	 * Build the mount markup for one product, or '' when the product gets no button.
	 *
	 * Public because it is the way to place a button from code. Print the return value on any
	 * hook or in any template, and the result is the same button the settings screen
	 * configures.
	 *
	 * @param WC_Product $product     The product to build a button for.
	 * @param bool|null  $with_offers Whether the mount may carry what the store sells of the
	 *                                product (ADR 235). Null decides from the request: a single
	 *                                product page may, an archive or a list may not — a loop of
	 *                                mounts each carrying its catalogue is weight on a page whose
	 *                                buttons are seldom pressed, and a list is not a product.
	 * @return string
	 */
	public static function mount_html( WC_Product $product, $with_offers = null ) {
		$status = SeeOnWall_Product_Status::resolve( $product );

		// One verdict for every surface (ADR 208): the product tab shows the reason this
		// returns nothing, and it can only do that because it asked the same question.
		if ( ! self::shows( $status, $product ) ) {
			return '';
		}

		$size      = $status['size'];
		$width_cm  = $size['widthCm'];
		$height_cm = $size['heightCm'];
		$sizes_csv = '';

		// A variable product sold in several sizes lists them all, and says nothing about
		// which one is selected — WooCommerce preselects a variation only when the merchant
		// set default attributes, and variations.js reports that through `found_variation`
		// on the form's own init. Naming a size here instead would preselect a pill the
		// shopper never picked. The preview opens on the middle size until they choose,
		// which is the snippet's documented sizes-only behaviour.
		if ( count( $size['sizes'] ) > 1 ) {
			$sizes_csv = SeeOnWall_Variations::to_csv( $size['sizes'] );
			$width_cm  = null;
			$height_cm = null;
		}

		// The inset is only valid for the image it was measured against, so it rides along
		// only when the poster is the merchant's own declared image (ADR 092). The resolver
		// has already made that call.
		$inset = $status['insetApplies'] ? $status['inset'] : '';

		// The frame the product is sold in, when every variation is sold in that one frame
		// (ADR 164). When the frame changes with the variation this is '', and variations.js
		// writes the name once the shopper selects one — the same rule as the size above.
		$frame_preset = $status['frame']['name'];

		// What the store sells of this poster (ADR 235): one offer per purchasable variation, or
		// the product itself. Only on a single-product mount. The list is read at click time and
		// never reaches the visualizer; the snippet matches it against the size and the frame on
		// the wall and refuses to guess.
		if ( null === $with_offers ) {
			$with_offers = is_product();
		}
		$offers = $with_offers ? SeeOnWall_Offers::to_attribute( $product ) : '';

		// The variation that the default attributes of the product preselect. variations.js
		// writes its size and frame after `found_variation`, but WP Rocket can delay that script
		// to the first interaction, and the snippet is not delayed (`nowprocket`). When that
		// interaction is a click on the button, the snippet reads the mount before the script
		// runs. So the mount carries the values of the preselected variation from the start.
		// The shopper sees the same variation selected in the form, so this preselects no pill
		// that the shopper did not see. Only on a single-product mount, as the offers.
		$preselected = $with_offers ? self::preselected_variation_id( $product ) : 0;
		if ( $preselected ) {
			if ( $sizes_csv && 'variations' === $size['source'] ) {
				$size_map = SeeOnWall_Variations::for_product( $product )['map'];
				if ( isset( $size_map[ $preselected ] ) ) {
					$width_cm  = $size_map[ $preselected ]['w'];
					$height_cm = $size_map[ $preselected ]['h'];
				}
			}
			if ( '' === $frame_preset ) {
				$frame_map = SeeOnWall_Frame_Presets::for_product( $product )['map'];
				if ( isset( $frame_map[ $preselected ] ) ) {
					$frame_preset = $frame_map[ $preselected ];
				}
			}
		}

		// Read once: the colour goes out only with a list, and the list is parsed to find out.
		$mat = SeeOnWall_Product_Meta::snippet_mat( $product );

		$html = self::button_html(
			$status['image']['url'],
			self::display_title( $product ),
			$width_cm,
			$height_cm,
			$inset,
			$sizes_csv,
			$frame_preset,
			$size['sizesFrom'],
			$offers,
			$mat,
			'' === $mat ? '' : SeeOnWall_Product_Meta::mat_color( $product ),
			$product->get_id(),
			SeeOnWall_Product_Meta::frame_options( $product ),
			SeeOnWall_Product_Meta::frame_size_included( $product ),
			SeeOnWall_Product_Meta::gallery_wall_off( $product ),
			SeeOnWall_Product_Meta::ar( $product ),
			SeeOnWall_Product_Meta::print_depth_cm( $product ),
			SeeOnWall_Product_Meta::print_edge( $product )
		);

		// A mount is only a button once the snippet is on the page, so every mount brings the
		// snippet with it (ADR 208). On the product's own page enqueue_snippet() already put it
		// in the head, and this is a no-op; a mount printed anywhere else — the shortcode, a
		// theme, a page that is not a product page — gets it printed in the footer.
		self::enqueue_snippet_script();
		// And the order analytics script, which a mount printed late would otherwise miss (ADR 274).
		SeeOnWall_Order_Analytics::enqueue_script();
		// And the cart adapter with the offers: the URL in each offer works without it, and it
		// turns the same press into an Ajax add that lands on the cart page.
		if ( '' !== $offers ) {
			self::enqueue_commerce_script();
		}
		// The same condition button_html() applies to the class the rule targets.
		if ( '' !== $size['sizesFrom'] && ! $sizes_csv && ! ( $width_cm && $height_cm ) ) {
			self::enqueue_spacing_rule();
		}

		/**
		 * Filters the mount markup of one product.
		 *
		 * The value is printed as it is. A filter that changes it must escape what it adds.
		 *
		 * @param string     $html    The mount markup.
		 * @param WC_Product $product The product the markup is for.
		 */
		return (string) apply_filters( 'seeonwall_button_html', $html, $product );
	}

	/**
	 * Whether the product gets a mount on this request.
	 *
	 * A preview (ADR 320) also shows the product of the page when it is switched off or has no
	 * image. The snippet then reports the missing image to the setup wizard. Other products on
	 * the page keep their verdict, so the preview shows what a shopper would see of them.
	 *
	 * @param array      $status  The verdict from {@see SeeOnWall_Product_Status::resolve()}.
	 * @param WC_Product $product The product of the mount.
	 * @return bool
	 */
	private static function shows( array $status, WC_Product $product ) {
		return SeeOnWall_Product_Status::LIVE === $status['verdict']
			|| ( SeeOnWall_Preview::active() && SeeOnWall_Product_Status::REASON_NOT_CONNECTED !== $status['reason']
				&& $product->get_id() === get_queried_object_id() );
	}

	/**
	 * What the button tells the snippet to read the sizes from (ADR 185).
	 *
	 * Always set. A product without a SeeOnWall list or sized variations takes its size from
	 * the page (ADR 303). An empty selector means "search the page": the snippet looks at the
	 * controls of the add-to-cart form and takes the one whose options are sizes. A selector
	 * names the control instead, which is the answer for a shop where the search finds
	 * nothing, or finds more than one control that offers sizes.
	 *
	 * @return string 'auto' or a CSS selector.
	 */
	public static function sizes_from() {
		$selector = trim( (string) SeeOnWall_Button_Settings::get()['sizeSelector'] );
		return '' !== $selector ? $selector : 'auto';
	}

	/**
	 * Build the `.seeonwall-button` mount point's HTML, including the merchant's optional
	 * color/border-radius/text overrides from SeeOnWall_Button_Settings — mirrors the
	 * `data-*` contract documented in the Shopify theme block
	 * (shopify/extensions/seeonwall-theme-extension/blocks/seeonwall-button.liquid) so both
	 * integrations behave identically for the same snippet code.
	 *
	 * @param string     $poster_url          Poster image URL.
	 * @param string     $title               Product title.
	 * @param float|null $width_cm            Poster width in cm, or null when only a size list is known.
	 * @param float|null $height_cm           Poster height in cm, or null when only a size list is known.
	 * @param string     $inset               Artwork inset for this product's image, or '' (ADR 092).
	 * @param string     $sizes_csv           Every size this product is sold in, or '' (ADR 102).
	 * @param string     $frame               Name of the frame this product is sold in, or '' (ADR 164).
	 * @param string     $sizes_from          Where the snippet reads the sizes, or '' (ADR 185).
	 * @param string     $offers              What the store sells of the poster, as JSON, or '' (ADR 235).
	 * @param string     $mat                 The mat of the product in centimetres, or '' (ADR 250).
	 * @param string     $mat_color           The colour of that mat, or ''.
	 * @param int        $product_id          The product of the mount, for order analytics (ADR 274), or 0.
	 * @param string     $frame_options       The frames that the shopper can pick, as JSON, or '' (ADR 282).
	 * @param bool       $frame_size_included Whether the size includes the frame (ADR 282).
	 * @param bool       $gallery_wall_off    Whether the product always hangs alone (ADR 294).
	 * @param string     $ar                  The AR flag: 'on', 'off' or '' (ADR 341 sections 7 and 15).
	 * @param float|null $print_depth_cm      The depth of the print in cm, or null (ADR 341 section 14).
	 * @param string     $print_edge          The sides of the print: 'wrap', 'mirror', '#rrggbb' or ''.
	 * @return string
	 */
	private static function button_html( $poster_url, $title, $width_cm, $height_cm, $inset = '', $sizes_csv = '', $frame = '', $sizes_from = '', $offers = '', $mat = '', $mat_color = '', $product_id = 0, $frame_options = '', $frame_size_included = false, $gallery_wall_off = false, $ar = '', $print_depth_cm = null, $print_edge = '' ) {
		$style = SeeOnWall_Button_Settings::get();

		// Values carry their own unit (ADR 094). convert_to_cm() has already turned
		// the store's dimensions into centimetres, and saying so on the value keeps
		// it immune to data-size-unit below — which declares what the *shopper*
		// reads, not what these numbers are in.
		$attributes = array(
			'data-poster-url'   => $poster_url,
			'data-poster-title' => $title,
		);

		// The product page keys the poster view (ADR 316). Without it, a product whose
		// variations carry their own images counts one view per size.
		if ( $product_id ) {
			$permalink = get_permalink( $product_id );
			if ( $permalink ) {
				$attributes['data-product-page-url'] = $permalink;
			}
		}

		// Absent together when the product is sold in several sizes and none is selected
		// yet; variations.js writes them once the shopper picks one (ADR 102).
		if ( $width_cm && $height_cm ) {
			$attributes['data-poster-width']  = SeeOnWall_Size_Parser::format_number( $width_cm ) . 'cm';
			$attributes['data-poster-height'] = SeeOnWall_Size_Parser::format_number( $height_cm ) . 'cm';
		}

		// The sizes the shopper can pick between in the preview. Entries state their own
		// unit, so this is unaffected by data-size-unit below.
		if ( $sizes_csv ) {
			$attributes['data-poster-sizes'] = $sizes_csv;
		}

		// The control on the page, when the sizes live there (ADR 185). It wins over the two
		// values above at the moment the shopper clicks, because it holds what the shopper
		// selected and they hold what the server knew when it rendered the page.
		if ( $sizes_from ) {
			$attributes['data-sizes-from'] = $sizes_from;
		}

		$size_unit = self::display_size_unit();
		if ( $size_unit ) {
			$attributes['data-size-unit'] = $size_unit;
		}

		// Only the colour settings the chosen shape can use (ADR 184). A shape says which parts
		// of the button are painted, so it also says which colours have somewhere to land: the
		// three chrome-free shapes paint no fill, and 'glyph' draws no box, so it has neither a
		// border nor corners. The snippet's stylesheet hard-codes those away, so the attribute
		// cannot win — it would only sit in the page source looking like the reason.
		//
		// The settings screen hides the same fields, and the Shopify mount drops the same
		// attributes. All three read one table, or the same shape looks different depending on
		// where the merchant set it up.
		$paints_fill = 'solid' === $style['buttonVariant'];
		$paints_box  = 'glyph' !== $style['buttonVariant'];

		if ( $style['bgColor'] && $paints_fill ) {
			$attributes['data-bg-color'] = $style['bgColor'];
		}
		// The text colour is in every shape. It paints the label, the mark, and — where the
		// merchant set no border colour — the outline's border through currentColor.
		if ( $style['textColor'] ) {
			$attributes['data-text-color'] = $style['textColor'];
		}
		if ( $style['borderColor'] && $paints_box ) {
			$attributes['data-border-color'] = $style['borderColor'];
		}
		if ( $style['borderRadius'] && $paints_box ) {
			$attributes['data-border-radius'] = $style['borderRadius'];
		}
		// Copy the theme's own Add to cart button (ADR 114). "auto" lets the snippet
		// resolve it — its selector ladder already carries .single_add_to_cart_button,
		// so WooCommerce needs no selector of its own. Colours are left to the settings
		// above unless the merchant asked for those too, which keeps the two buttons
		// tellable apart.
		if ( 'match' === $style['buttonStyle'] ) {
			$attributes['data-match-button'] = 'auto';
			if ( $style['matchColors'] ) {
				$attributes['data-match-colors'] = 'true';
			}
		}
		// Which parts of the button are painted (ADR 184). Declared only away from 'solid':
		// the snippet reads a missing attribute as 'solid', so a merchant who never picked a
		// shape keeps exactly the markup their product page has today.
		if ( 'solid' !== $style['buttonVariant'] ) {
			$attributes['data-button-variant'] = $style['buttonVariant'];
		}
		// The full width of the column. Only under the default style: a matched button takes the
		// width of the theme's button (ADR 216). Not for 'icon', which the snippet keeps square.
		if ( 'full' === $style['buttonWidth'] && 'brand' === $style['buttonStyle'] && 'icon' !== $style['buttonVariant'] ) {
			$attributes['data-button-width'] = 'full';
		}
		// Previews are unframed unless the merchant opted in (ADR 087). The colour is
		// meaningless without a width, so it only rides along with one.
		if ( $style['frameDefaultCm'] ) {
			$attributes['data-frame-default-cm'] = $style['frameDefaultCm'];
			if ( $style['frameDefaultColor'] ) {
				$attributes['data-frame-default-color'] = $style['frameDefaultColor'];
			}
		}
		// The frame of the shop that this product is sold in (ADR 162 section 6, ADR 164). It
		// names a frame in the catalogue of the shop, and the preview opens with that frame at
		// the width the merchant gave it. Both declarations can stand together: a name that
		// matches the catalogue beats the width and the colour above, and a name that matches
		// nothing is ignored, which leaves those two as they are.
		if ( $frame ) {
			$attributes['data-frame-preset'] = $frame;
		}
		// The frames that the shopper can pick (ADR 282). JSON, escaped below like the offers.
		if ( $frame_options ) {
			$attributes['data-frame-options'] = $frame_options;
			if ( $frame_size_included ) {
				$attributes['data-frame-size-included'] = 'true';
			}
		}
		// The product always hangs alone on a wall (ADR 294).
		if ( $gallery_wall_off ) {
			$attributes['data-gallery-wall'] = 'off';
		}
		// The preview opens in a sample room (ADR 397): the room that the merchant chose (ADR 422),
		// or the best room.
		if ( self::start_in_room() ) {
			$room                     = self::start_room();
			$attributes['data-start'] = '' === $room ? 'room' : $room;
		}
		// The AR flag of the product (ADR 341 sections 7 and 15).
		if ( '' !== $ar ) {
			$attributes['data-ar'] = $ar;
		}
		// The depth and the sides of the print (ADR 341 section 14). The depth is in centimetres
		// with its unit, as the size is, so data-size-unit does not change it.
		if ( $print_depth_cm ) {
			$attributes['data-print-depth'] = SeeOnWall_Size_Parser::format_number( $print_depth_cm ) . 'cm';
		}
		if ( '' !== $print_edge ) {
			$attributes['data-print-edge'] = $print_edge;
		}
		// Artwork inset (ADR 092) — per product, because it describes one rectangle inside
		// one image. Omitted entirely when unset, so the whole image is used as before.
		if ( $inset ) {
			$attributes['data-poster-inset'] = $inset;
		}
		// A mat that is part of the product (ADR 250). Per product, and not tied to the image.
		if ( $mat ) {
			$attributes['data-poster-mat'] = $mat;
			if ( $mat_color ) {
				$attributes['data-poster-mat-color'] = $mat_color;
			}
		}
		// How the preview fits the image to the size (ADR 260). A shop-wide setting.
		$attributes['data-poster-fit'] = $style['posterFit'];
		// What the store sells of this poster (ADR 235). JSON in an attribute: esc_attr()
		// below turns its quotes into entities, and the browser turns them back before the
		// snippet parses it.
		// The adapter, assets/js/commerce.js, adds only the offers this plugin wrote, and it
		// tells them apart by the mark — a hand-written mount on the same page, with keys of
		// its own, is left to the snippet and its own purchase URL.
		if ( $offers ) {
			$attributes['data-poster-offers']    = $offers;
			$attributes['data-seeonwall-source'] = 'woocommerce';
		}
		// The product the mount is for. The order analytics script labels only the cart form of
		// this product (ADR 274 stage 2): a grouped product or an upsell form names another one.
		if ( $product_id ) {
			$attributes['data-seeonwall-product'] = (string) $product_id;
		}
		// One label per language the merchant can write (ADR 201 and friends). Driven off the
		// same list the settings store, so a new language reaches the storefront by being added
		// once rather than by a twelfth copy of this block. Empty labels are left out, which is
		// what tells the snippet to use its own translation.
		foreach ( SeeOnWall_Button_Settings::TEXT_LANGS as $lang ) {
			$label = $style[ SeeOnWall_Button_Settings::text_key( $lang ) ] ?? '';
			if ( $label ) {
				$attributes[ 'data-button-text-' . $lang ] = $label;
			}
		}

		$html = '<div class="seeonwall-button"';
		foreach ( $attributes as $name => $value ) {
			$html .= ' ' . esc_attr( $name ) . '="' . esc_attr( $value ) . '"';
		}
		$html .= '></div>';

		// The integration snippet deliberately puts no margin on .seeonwall-button/.seeonwall-btn
		// (spacing is normally left to the host page's own layout) — but here WE choose the
		// injection point (before/after add-to-cart, or after the summary), so it's on us to
		// keep the button from sitting flush against neighbouring theme elements. Inline style
		// so it holds regardless of the active theme's CSS.
		//
		// Except when only the page can say whether there is a button at all (ADR 185). The
		// server has no size for such a product, so it cannot know that the snippet will find
		// one either, and a margin reserved for a button that never appears is a gap beside
		// Add to cart on every product the control does not describe. The rule that
		// enqueue_spacing_rule() adds gives the space back once a button is really there.
		if ( $sizes_from && ! $sizes_csv && ! ( $width_cm && $height_cm ) ) {
			return '<div class="seeonwall-button-spacing seeonwall-button-spacing--when-shown">' . $html . '</div>';
		}

		return '<div class="seeonwall-button-spacing" style="margin: 14px 0;">' . $html . '</div>';
	}

	/**
	 * The unit the shopper should see measurements in, or '' to leave it to their browser.
	 *
	 * Only 'in' is declared: WooCommerce's other units (mm, m, yd) are all metric or
	 * vanishingly rare for posters, and mapping them onto the two units the visualizer
	 * understands would claim more than the store setting actually says.
	 *
	 * Public because the fast wall preview resolver declares the same unit for the same
	 * shopper (ADR 176).
	 *
	 * @return string 'in', or '' when the store is not configured in inches.
	 */
	public static function display_size_unit() {
		return 'in' === get_option( 'woocommerce_dimension_unit' ) ? 'in' : '';
	}

	/**
	 * The product title as plain text, for the shopper to read.
	 *
	 * WordPress keeps a title in HTML form. If a user without the `unfiltered_html`
	 * capability saves the product, `get_name()` gives the title with the HTML entities in
	 * it. Examples are `Sunrise &lt;3` and `Prints &amp; Frames`. The preview shows the
	 * title as text. Thus this function decodes the entities one time.
	 *
	 * Two surfaces use this function. The button attribute is one, and the browser decodes
	 * an attribute one time. The fast wall preview resolver is the other, and its JSON
	 * decodes nothing (ADR 176).
	 *
	 * @param WC_Product $product The product to preview.
	 * @return string
	 */
	public static function display_title( WC_Product $product ) {
		return html_entity_decode( $product->get_name(), ENT_QUOTES, 'UTF-8' );
	}

	/**
	 * Convert a WooCommerce dimension into centimetres. WooCommerce stores a single store-wide
	 * dimension unit (`woocommerce_dimension_unit`) — never assume cm.
	 *
	 * @param mixed $value Raw dimension value in the store's configured unit.
	 * @return float|null Value in centimetres, or null when empty or non-positive.
	 */
	public static function convert_to_cm( $value ) {
		if ( '' === $value || null === $value ) {
			return null;
		}
		$value = (float) $value;
		if ( $value <= 0 ) {
			return null;
		}

		switch ( get_option( 'woocommerce_dimension_unit' ) ) {
			case 'm':
				return $value * 100;
			case 'mm':
				return $value / 10;
			case 'in':
				return $value * 2.54;
			case 'yd':
				return $value * 91.44;
			case 'cm':
			default:
				return $value;
		}
	}

	/**
	 * Convert a centimetre dimension to the store's configured unit.
	 *
	 * @param mixed $value A positive centimetre value.
	 * @return float|null Value in the store unit, or null when invalid.
	 */
	public static function convert_from_cm( $value ) {
		if ( '' === $value || null === $value || (float) $value <= 0 ) {
			return null;
		}

		$value = (float) $value;
		switch ( get_option( 'woocommerce_dimension_unit' ) ) {
			case 'm':
				return $value / 100;
			case 'mm':
				return $value * 10;
			case 'in':
				return $value / 2.54;
			case 'yd':
				return $value / 91.44;
			case 'cm':
			default:
				return $value;
		}
	}
}
