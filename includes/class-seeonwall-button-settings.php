<?php
/**
 * Storefront button appearance/position settings. Stored locally as a single WP option —
 * this is purely rendering configuration for class-seeonwall-storefront.php, never sent to
 * or read from the seeonwall backend.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Persists and serves the storefront button's color/radius/text/position settings.
 */
class SeeOnWall_Button_Settings {

	const OPTION_KEY = 'seeonwall_button_settings';

	/** Set once the attachment default of an install is decided (ADR 304). */
	const ATTACHMENT_DEFAULT_KEY = 'seeonwall_attachment_default_decided';

	/**
	 * Where the storefront button goes, as a WooCommerce action and a priority (ADR 199).
	 *
	 * Each key is a place on the standard product template. Each value names the action that
	 * WooCommerce fires there, and the priority that puts the button after the template
	 * function of that place. The priorities come from WooCommerce core: the summary hook
	 * runs the title at 5, the price at 10, the short description at 20, the add-to-cart form
	 * at 30 and the meta at 40, and the after-summary hook runs the tabs at 10, the upsells at
	 * 15 and the related products at 20.
	 *
	 * `manual` names no action. The merchant puts the `[seeonwall_button]` shortcode where the
	 * button must go, and no automatic placement competes with it. See
	 * {@see SeeOnWall_Storefront::register_placement()}, which also lets a developer replace
	 * the action and the priority with the `seeonwall_button_hook` and
	 * `seeonwall_button_priority` filters.
	 *
	 * The keys are also the values the settings screen offers, so a key added here is a
	 * position `sanitize()` accepts.
	 */
	const POSITION_HOOKS = array(
		'after_title'        => array( 'woocommerce_single_product_summary', 6 ),
		'after_price'        => array( 'woocommerce_single_product_summary', 11 ),
		'after_excerpt'      => array( 'woocommerce_single_product_summary', 21 ),
		'before_add_to_cart' => array( 'woocommerce_before_add_to_cart_button', 10 ),
		'after_add_to_cart'  => array( 'woocommerce_after_add_to_cart_button', 10 ),
		'after_summary'      => array( 'woocommerce_single_product_summary', 35 ),
		'after_meta'         => array( 'woocommerce_single_product_summary', 41 ),
		'before_tabs'        => array( 'woocommerce_after_single_product_summary', 5 ),
		'after_tabs'         => array( 'woocommerce_after_single_product_summary', 12 ),
		'manual'             => array( '', 10 ),
	);

	/**
	 * Which products get the storefront button — see SeeOnWall_Storefront::is_eligible().
	 * `all_with_dimensions`: every product. The name is kept for stored settings; the plugin no
	 * longer reads the WooCommerce width and height (ADR 303). `custom_field`: only products
	 * where the `seeonwall_preview_enabled` custom field/meta is truthy. The default for a new
	 * install (ADR 304). `targeted`: only products in `targetCategories` or their subcategories,
	 * or with a tag in `targetTags` (ADR 361).
	 */
	const ATTACHMENT_MODES = array( 'all_with_dimensions', 'custom_field', 'targeted' );

	/** The most categories, and the most tags, of the `targeted` mode. The same limit as on Shopify (ADR 259). */
	const MAX_TARGET_TERMS = 100;

	/**
	 * Which image the button uses for the wall preview — see
	 * SeeOnWall_Storefront::resolve_poster_url(). `first_image`: the product's first gallery
	 * image (previous, only behaviour), still overridable per-product via the
	 * `seeonwall_image_url` custom field/meta. `custom_field`: only the `seeonwall_image_url`
	 * meta is used; the button doesn't render when it's missing.
	 */
	const IMAGE_SOURCES = array( 'first_image', 'custom_field' );

	/**
	 * Which product image the preview uses under `first_image` when the product has no image of
	 * its own (ADR 335). `first`, `last`, `aspect`, or a 1-based position. The same values as
	 * the Shopify rule (GalleryImageRule.kt, ADR 257). See SeeOnWall_Product_Status::pick_gallery_image().
	 */
	const GALLERY_IMAGE_PATTERN = '/^(first|last|aspect|[1-9][0-9]{0,2})$/';

	/**
	 * How the storefront button is styled (ADR 114). 'match' copies the shape and
	 * typography of the theme's own Add to cart button at runtime; 'brand' uses ours.
	 */
	const BUTTON_STYLES = array( 'brand', 'match' );

	/**
	 * Which parts of the storefront button are painted (ADR 184). 'solid' is the filled
	 * button, and the only shape any install had before. 'outline' keeps the box without
	 * the fill, 'glyph' drops the box, and 'icon' drops the label from the page as well.
	 *
	 * A separate axis from BUTTON_STYLES: the shape says which parts are painted, the
	 * style says what colour they are.
	 */
	const BUTTON_VARIANTS = array( 'solid', 'outline', 'glyph', 'icon' );

	/** The width of the button under the default style: the width of its label, or of its column. */
	const BUTTON_WIDTHS = array( 'auto', 'full' );

	/**
	 * How the preview puts the image into a size of other proportions (ADR 260, ADR 276). 'auto'
	 * distorts the image by up to 8% and crops the remainder. 'cover' crops the image
	 * to the size. 'stretch' distorts it, which is what every preview did before ADR 260.
	 */
	const POSTER_FITS = array( 'auto', 'cover', 'stretch' );

	/**
	 * The longest CSS selector the size-control setting accepts.
	 *
	 * A selector is written by hand into a text field, and the value goes into an attribute
	 * on the product page. A limit keeps a paste of a whole page out of the markup.
	 */
	const MAX_SIZE_SELECTOR_LENGTH = 200;

	/** Mirrors MAX_FRAME_WIDTH_CM in the visualizer — the widest frame its editor accepts. */
	const MAX_FRAME_WIDTH_CM = 10;

	/**
	 * Where the fast wall preview icon can go (ADR 176).
	 *
	 * Each value names a kind of page that renders a product loop, and the merchant turns
	 * each on by itself — the same list the Shopify app offers, in WooCommerce's terms.
	 * `recommendations` is the related and upsell rails of a product page, `archives` is the
	 * shop page and every product category, tag and attribute archive, `search` is a product
	 * search, and `pages` is any other page that lists products: the homepage, a landing page,
	 * a `[products]` shortcode or a Product Collection block on a post.
	 *
	 * Nothing is on by default. The icon is a second control on every product card, and a
	 * paid plan is what the backend asks for before it opens one (ADR 175), so a merchant
	 * turns it on after reading what it costs.
	 */
	const CATALOGUE_PLACEMENTS = array( 'recommendations', 'archives', 'search', 'pages' );

	/**
	 * Which corner of the product card the fast wall preview icon covers (ADR 186).
	 *
	 * A theme frequently has a control of its own in one corner — a wishlist heart, a sale
	 * badge, a quick-add — and two controls in one corner hide each other. The merchant names
	 * the free corner. The two centre values are for a card whose corners are all taken.
	 */
	const CATALOGUE_ICON_POSITIONS = array( 'top_right', 'top_left', 'bottom_right', 'bottom_left', 'top_center', 'bottom_center' );

	/**
	 * The languages a merchant can write their own button label in.
	 *
	 * The seven the merchant UI itself speaks, plus the seven the shopper-facing surfaces add
	 * (ADRs 201, 214, 217, 262, 278, 332). This is the plugin's counterpart to BUTTON_TEXT_LANGS in
	 * integration-snippet/src/i18n.ts, and the one place a new language is added on this side:
	 * the setting key is `text` + the code capitalised, and the attribute the storefront emits
	 * is `data-button-text-` + the code.
	 */
	const TEXT_LANGS = array( 'en', 'pl', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'sv', 'nb', 'da', 'fi', 'cs', 'sk', 'uk', 'ru' );

	/**
	 * The `textEn`-style settings key for a language code.
	 *
	 * @param string $lang Two-letter language code from {@see self::TEXT_LANGS}.
	 * @return string
	 */
	public static function text_key( $lang ) {
		return 'text' . ucfirst( $lang );
	}

	/**
	 * Register the settings REST routes.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		add_action( 'delete_term', array( __CLASS__, 'forget_term' ), 10, 3 );
		self::keep_the_old_attachment_default();
	}

	/**
	 * Remove a deleted category or tag from the chosen terms of the settings and of the setup
	 * draft. Else it stays chosen with no check box, and matches no product (ADR 361).
	 *
	 * @param int    $term_id  The term.
	 * @param int    $tt_id    The term taxonomy ID.
	 * @param string $taxonomy The taxonomy.
	 */
	public static function forget_term( $term_id, $tt_id, $taxonomy ) {
		$key = array(
			'product_cat' => 'targetCategories',
			'product_tag' => 'targetTags',
		)[ $taxonomy ] ?? '';
		if ( '' === $key ) {
			return;
		}
		foreach ( array( self::OPTION_KEY, SeeOnWall_Setup::OPTION_KEY ) as $option ) {
			$stored = get_option( $option );
			if ( is_array( $stored ) && is_array( $stored[ $key ] ?? null ) && in_array( (int) $term_id, $stored[ $key ], true ) ) {
				$stored[ $key ] = array_values( array_diff( $stored[ $key ], array( (int) $term_id ) ) );
				update_option( $option, $stored, false );
			}
		}
	}

	/**
	 * Keep "every product" for an install that used it before it stopped being the default.
	 *
	 * Runs one time. An install that is connected and has no stored attachment mode shows
	 * buttons on every product now, and must not lose them on update. A new install is not connected
	 * on its first request, so it gets the new default.
	 *
	 * The product index of the previous version can hold the `no_size` verdict that ADR 303
	 * removed, so it is built again.
	 */
	private static function keep_the_old_attachment_default() {
		if ( get_option( self::ATTACHMENT_DEFAULT_KEY ) ) {
			return;
		}
		$stored = get_option( self::OPTION_KEY );
		if ( ! isset( $stored['attachmentMode'] ) && SeeOnWall_Connect::is_connected() ) {
			$stored = is_array( $stored ) ? $stored : array();
			update_option( self::OPTION_KEY, array( 'attachmentMode' => 'all_with_dimensions' ) + $stored, false );
		}
		delete_transient( SeeOnWall_Products_Api::INDEX_TRANSIENT );
		add_option( self::ATTACHMENT_DEFAULT_KEY, '1' );
	}

	/**
	 * Register the `seeonwall/v1/button-settings` REST routes.
	 */
	public static function register_routes() {
		register_rest_route(
			'seeonwall/v1',
			'/button-settings',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_get' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/button-settings',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_save' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/product-terms',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_terms' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);
	}

	/**
	 * REST callback: GET the product categories and tags, for the `targeted` mode (ADR 361).
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_terms() {
		$list = function ( $taxonomy ) {
			$terms = get_terms(
				array(
					'taxonomy'   => $taxonomy,
					'hide_empty' => false,
					'orderby'    => 'name',
				)
			);
			$out   = array();
			foreach ( is_array( $terms ) ? $terms : array() as $term ) {
				$out[] = array(
					'id'     => (int) $term->term_id,
					'name'   => html_entity_decode( $term->name, ENT_QUOTES, 'UTF-8' ),
					'parent' => (int) $term->parent,
					'count'  => (int) $term->count,
				);
			}
			return $out;
		};
		return new WP_REST_Response(
			array(
				'categories' => $list( 'product_cat' ),
				'tags'       => $list( 'product_tag' ),
			),
			200
		);
	}

	/**
	 * Default settings — empty color/text overrides mean "use the integration snippet's
	 * built-in defaults" (see integration-snippet/src/button.ts and styles.ts).
	 *
	 * @return array
	 */
	public static function defaults() {
		// One blank label per language, so a new language costs nothing here but its code in
		// TEXT_LANGS. Merged under the literal rather than over it: the literal is the
		// authority on every key it names.
		$labels = array_fill_keys( array_map( array( __CLASS__, 'text_key' ), self::TEXT_LANGS ), '' );

		return $labels + array(
			'position'              => 'after_add_to_cart',
			// Only products the merchant switched on, so a new store chooses where the button
			// shows (ADR 304).
			'attachmentMode'        => 'custom_field',
			// Term IDs, so that a renamed category or tag stays selected (ADR 361).
			'targetCategories'      => array(),
			'targetTags'            => array(),
			'imageSource'           => 'first_image',
			'galleryImage'          => 'first',
			// Empty means "search the page". A selector is the answer for a shop where the
			// search finds nothing, or more than one thing.
			'sizeSelector'          => '',
			'posterFit'             => 'auto',
			// 'brand' keeps the look every existing install already has (ADR 114).
			'buttonStyle'           => 'brand',
			// 'solid' is the shape every existing install already shows (ADR 184).
			'buttonVariant'         => 'solid',
			// 'auto' is the width every existing install already shows.
			'buttonWidth'           => 'auto',
			'matchColors'           => false,
			'bgColor'               => '',
			'textColor'             => '',
			'borderColor'           => '',
			'borderRadius'          => '',
			'frameDefaultCm'        => '',
			'frameDefaultColor'     => '',
			// Off everywhere until the merchant chooses (ADR 176).
			'cataloguePlacements'   => array(),
			// The corner every Shopify shop had before it became a setting (ADR 186).
			'catalogueIconPosition' => 'top_right',
			// Off: the offers go out without a purchase URL, so the preview shows View product (ADR 326).
			'previewCart'           => true,
			// On: a daily Auto setup of new products, applied without review (ADR 352).
			'autoSetup'             => false,
		);
	}

	/**
	 * Read the current settings, filled in with defaults for anything unset.
	 *
	 * @return array
	 */
	public static function get() {
		return SeeOnWall_Preview::apply( self::saved() );
	}

	/**
	 * The saved settings, without the look of a preview. For work that must not follow a draft,
	 * such as the schedule of Auto setup.
	 *
	 * @return array
	 */
	public static function saved() {
		$stored = get_option( self::OPTION_KEY, array() );
		return wp_parse_args( is_array( $stored ) ? $stored : array(), self::defaults() );
	}

	/**
	 * REST callback: GET the current settings.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_get() {
		return new WP_REST_Response( self::get(), 200 );
	}

	/**
	 * REST callback: sanitize and persist new settings.
	 *
	 * @param WP_REST_Request $request The incoming REST request.
	 * @return WP_REST_Response
	 */
	public static function handle_save( WP_REST_Request $request ) {
		$sanitized = self::sanitize( (array) $request->get_json_params() );
		update_option( self::OPTION_KEY, $sanitized, false );
		return new WP_REST_Response( $sanitized, 200 );
	}

	/**
	 * Sanitize raw input into a safe settings array — unrecognized/invalid values fall back
	 * to their default rather than rejecting the whole request.
	 *
	 * @param array $input Raw decoded JSON body.
	 * @return array
	 */
	public static function sanitize( array $input ) {
		$defaults = self::defaults();

		// `is_string` first: the REST route accepts any JSON body, and `array_key_exists`
		// raises a TypeError for an array key.
		$position = isset( $input['position'] ) && is_string( $input['position'] )
			&& array_key_exists( $input['position'], self::POSITION_HOOKS )
				? $input['position']
				: $defaults['position'];

		// Every other choice is the same question — is this one of the values we allow? — so
		// it is asked once against a table. A new choice is a row here, not another six lines
		// that have to be read to be sure they say what the five above them say.
		$choices = array(
			'attachmentMode'        => self::ATTACHMENT_MODES,
			'imageSource'           => self::IMAGE_SOURCES,
			'posterFit'             => self::POSTER_FITS,
			'buttonStyle'           => self::BUTTON_STYLES,
			'buttonVariant'         => self::BUTTON_VARIANTS,
			'buttonWidth'           => self::BUTTON_WIDTHS,
			'catalogueIconPosition' => self::CATALOGUE_ICON_POSITIONS,
		);

		$chosen = array();
		foreach ( $choices as $key => $allowed ) {
			$chosen[ $key ] = isset( $input[ $key ] ) && in_array( $input[ $key ], $allowed, true )
				? $input[ $key ]
				: $defaults[ $key ];
		}

		$labels = array();
		foreach ( self::TEXT_LANGS as $lang ) {
			$key            = self::text_key( $lang );
			$labels[ $key ] = sanitize_text_field( $input[ $key ] ?? '' );
		}

		return $labels + array(
			'position'              => $position,
			'attachmentMode'        => $chosen['attachmentMode'],
			'targetCategories'      => self::sanitize_terms( $input['targetCategories'] ?? array(), 'product_cat' ),
			'targetTags'            => self::sanitize_terms( $input['targetTags'] ?? array(), 'product_tag' ),
			'imageSource'           => $chosen['imageSource'],
			'galleryImage'          => self::sanitize_gallery_image( $input['galleryImage'] ?? '' ),
			'sizeSelector'          => self::sanitize_size_selector( $input['sizeSelector'] ?? '' ),
			'posterFit'             => $chosen['posterFit'],
			'buttonStyle'           => $chosen['buttonStyle'],
			'buttonVariant'         => $chosen['buttonVariant'],
			'buttonWidth'           => $chosen['buttonWidth'],
			// Cast rather than trust: the SPA sends a real boolean, but the REST route
			// accepts any JSON body and the storefront branches on this value.
			'matchColors'           => ! empty( $input['matchColors'] ),
			'bgColor'               => self::sanitize_color( $input['bgColor'] ?? '' ),
			'textColor'             => self::sanitize_color( $input['textColor'] ?? '' ),
			'borderColor'           => self::sanitize_color( $input['borderColor'] ?? '' ),
			'borderRadius'          => self::sanitize_radius( $input['borderRadius'] ?? '' ),
			'frameDefaultCm'        => self::sanitize_frame_width( $input['frameDefaultCm'] ?? '' ),
			'frameDefaultColor'     => self::sanitize_color( $input['frameDefaultColor'] ?? '' ),
			'cataloguePlacements'   => self::sanitize_placements( $input['cataloguePlacements'] ?? array() ),
			'catalogueIconPosition' => $chosen['catalogueIconPosition'],
			// A save without the key keeps the default, so only an explicit false turns the cart off.
			'previewCart'           => ! isset( $input['previewCart'] ) || ! empty( $input['previewCart'] ),
			'autoSetup'             => ! empty( $input['autoSetup'] ),
		);
	}

	/**
	 * The IDs of existing terms of the taxonomy, each once, at most MAX_TARGET_TERMS. The settings
	 * page refuses a longer list, so the cut only applies to a request that does not come from it.
	 * A page that was open when the merchant deleted a term still sends its ID, which must not
	 * come back as a choice that matches nothing (ADR 361).
	 *
	 * @param mixed  $value    Raw list.
	 * @param string $taxonomy `product_cat` or `product_tag`.
	 * @return int[]
	 */
	public static function sanitize_terms( $value, $taxonomy ) {
		$ids = array_slice( self::ids( $value ), 0, self::MAX_TARGET_TERMS );
		// term_exists() reads the table, with no language filter of Polylang or WPML.
		return array_values(
			array_filter(
				$ids,
				function ( $id ) use ( $taxonomy ) {
					return (bool) term_exists( $id, $taxonomy );
				}
			)
		);
	}

	/**
	 * Positive IDs, each once. A value that is not a positive integer is removed, also a negative
	 * one, which `absint` would make a different ID.
	 *
	 * @param mixed $value Raw list.
	 * @return int[]
	 */
	public static function ids( $value ) {
		if ( ! is_array( $value ) ) {
			return array();
		}
		$ids = array_filter(
			array_map( 'intval', array_filter( $value, 'is_scalar' ) ),
			function ( $id ) {
				return $id > 0;
			}
		);
		return array_values( array_unique( $ids ) );
	}

	/**
	 * Keep only the placements the table names, each once, in the table's order (ADR 176).
	 *
	 * Anything that is not a list — a string, an object, a number — is an empty list rather
	 * than an error: the storefront reads this to decide where to print a marker, and a value
	 * it cannot read must print none.
	 *
	 * @param mixed $value Raw list.
	 * @return string[]
	 */
	private static function sanitize_placements( $value ) {
		if ( ! is_array( $value ) ) {
			return array();
		}

		$placements = array();
		foreach ( self::CATALOGUE_PLACEMENTS as $placement ) {
			if ( in_array( $placement, $value, true ) ) {
				$placements[] = $placement;
			}
		}
		return $placements;
	}

	/**
	 * A gallery rule, or `first` for a value that is not one. Position 1 is `first`.
	 *
	 * @param mixed $value Raw rule.
	 * @return string
	 */
	private static function sanitize_gallery_image( $value ) {
		$value = is_scalar( $value ) ? strtolower( trim( (string) $value ) ) : '';
		return preg_match( self::GALLERY_IMAGE_PATTERN, $value ) && '1' !== $value ? $value : 'first';
	}

	/**
	 * Validate the CSS selector that names the size control (ADR 185).
	 *
	 * The value goes into a `data-` attribute, and the snippet gives it to
	 * `querySelector`. An invalid selector is therefore a problem for the snippet and not
	 * for the page: the snippet catches it, reports it in the console and shows no button.
	 * That leaves this to remove what an attribute cannot hold. `esc_attr` escapes the rest
	 * at render time, which is what lets a selector keep the characters it needs — quotes in
	 * `input[name="size"]`, and `>` in `.field > select`.
	 *
	 * `>` is a combinator, and removing it silently changes which control the selector names:
	 * `.field > select` would become `.field select`, which also matches a control further
	 * down. `<` is the only character stripped, because no selector contains one.
	 *
	 * @param mixed $value Raw selector.
	 * @return string Empty string when unset, else the trimmed selector.
	 */
	private static function sanitize_size_selector( $value ) {
		// The REST route accepts any JSON body, so an array or an object can arrive here. Every
		// other field in sanitize() is read through a function that refuses one; casting this to
		// a string instead would raise a PHP notice and store the word "Array".
		if ( ! is_scalar( $value ) ) {
			return '';
		}

		$value = trim( preg_replace( '/[\r\n\t<]+/', ' ', (string) $value ) );
		if ( '' === $value ) {
			return '';
		}

		// Characters and not bytes, to match the length the settings field counts and to keep
		// the cut from landing inside a multi-byte character.
		//
		// A host with no mbstring extension normally still has `mb_substr`, because WordPress
		// supplies its own in wp-includes/compat.php and loads that file before any plugin
		// runs. The fallback below owes nothing to either: it cuts on characters through a
		// UTF-8 aware pattern, which needs only PCRE. A pattern that cannot read the value as
		// UTF-8 returns false, and the cut is then made on bytes — the value is a CSS selector
		// and is ASCII in every ordinary case.
		if ( function_exists( 'mb_substr' ) ) {
			return mb_substr( $value, 0, self::MAX_SIZE_SELECTOR_LENGTH );
		}

		if ( preg_match( '/^.{0,' . self::MAX_SIZE_SELECTOR_LENGTH . '}/us', $value, $matches ) ) {
			return $matches[0];
		}

		return substr( $value, 0, self::MAX_SIZE_SELECTOR_LENGTH );
	}

	/**
	 * The value as a trimmed string, or '' when it is not a scalar at all.
	 *
	 * The REST route accepts any JSON body, so an array or an object can arrive in any field.
	 * Casting one to a string raises a PHP warning and stores the word "Array" — which then
	 * goes into an attribute on the product page. {@see self::sanitize_size_selector()} guards
	 * the same way, for the same reason.
	 *
	 * @param mixed $value Raw value.
	 * @return string Empty string when the value is not a scalar.
	 */
	private static function scalar_string( $value ) {
		return is_scalar( $value ) ? trim( (string) $value ) : '';
	}

	/**
	 * Validate the default frame width in centimetres (ADR 087). Empty means "preview the
	 * bare print", which is the default for every shop that doesn't sell framed prints.
	 * Clamped to the widest frame the visualizer's placement editor can express, so a typo
	 * can't put it into a state its own controls cannot undo.
	 *
	 * @param mixed $value Raw width value.
	 * @return string Empty string when unset, else the numeric width.
	 */
	private static function sanitize_frame_width( $value ) {
		$value = self::scalar_string( $value );
		if ( '' === $value || ! is_numeric( $value ) ) {
			return '';
		}
		$width = (float) $value;
		if ( $width <= 0 ) {
			return '';
		}
		return (string) min( $width, self::MAX_FRAME_WIDTH_CM );
	}

	/**
	 * Validate an artwork inset (ADR 092): four "left,top,width,height" percentages, or for a set
	 * 2 to 8 of them joined by ";" that do not overlap (ADR 297).
	 *
	 * Mirrors PosterPieces.parse on the backend and parsePosterPieces in the visualizer, so
	 * a value this accepts is a value they will honour. Anything else resolves to "unset"
	 * rather than an error: a typo here must degrade to the uncropped rendering, not break
	 * the merchant's product page. The order of the pieces is kept; the readers sort them.
	 *
	 * Public because the per-product field in {@see SeeOnWall_Product_Meta::set_inset()} stores the
	 * same shape and must accept exactly the same values.
	 *
	 * @param mixed $value Raw inset value.
	 * @return string Empty string when unset or malformed, else the normalized inset.
	 */
	public static function sanitize_inset( $value ) {
		$value = self::scalar_string( $value );
		if ( '' === $value ) {
			return '';
		}
		$parts = explode( ';', $value );
		if ( count( $parts ) > 8 ) {
			return '';
		}
		$rects = array();
		foreach ( $parts as $part ) {
			$rect = self::inset_rect( $part );
			if ( null === $rect ) {
				return '';
			}
			foreach ( $rects as $other ) {
				// Touching edges are not an overlap. The margin absorbs the rounding to 4 decimals.
				$x = min( $rect[0] + $rect[2], $other[0] + $other[2] ) - max( $rect[0], $other[0] );
				$y = min( $rect[1] + $rect[3], $other[1] + $other[3] ) - max( $rect[1], $other[1] );
				if ( $x > 0.0001 && $y > 0.0001 ) {
					return '';
				}
			}
			$rects[] = $rect;
		}
		return implode(
			';',
			array_map(
				function ( $rect ) {
					return implode( ',', $rect );
				},
				$rects
			)
		);
	}

	/**
	 * One "left,top,width,height" rectangle of an inset, or null when it is malformed.
	 *
	 * @param string $value One rectangle.
	 * @return float[]|null
	 */
	private static function inset_rect( $value ) {
		$parts = explode( ',', $value );
		if ( count( $parts ) !== 4 ) {
			return null;
		}
		$nums = array();
		foreach ( $parts as $part ) {
			$part = trim( $part );
			// Plain decimal only, matching PosterInset.DECIMAL on the backend and
			// parsePosterInset in the visualizer. `is_numeric` would also accept "1e2",
			// which those two reject — and a value this stores is one they must honour.
			if ( ! preg_match( '/^-?(?:\d+(?:\.\d+)?|\.\d+)$/', $part ) ) {
				return null;
			}
			$nums[] = (float) $part;
		}
		list( $left, $top, $width, $height ) = $nums;
		if ( $left < 0 || $top < 0 || $width <= 0 || $height <= 0 ) {
			return null;
		}
		// Tolerance absorbs a merchant rounding 33.333333 to 33.3333 four times over.
		if ( $left + $width > 100.0001 || $top + $height > 100.0001 ) {
			return null;
		}
		return $nums;
	}

	/**
	 * Validate a color value as a `#rgb`/`#rrggbb` hex string (matches the `<input type="color">`
	 * the settings SPA uses). Anything else — including empty string — resolves to "unset".
	 *
	 * @param mixed $value Raw color value.
	 * @return string
	 */
	private static function sanitize_color( $value ) {
		$value = self::scalar_string( $value );
		if ( '' === $value ) {
			return '';
		}
		$hex = sanitize_hex_color( $value );
		return $hex ? $hex : '';
	}

	/**
	 * Validate a border-radius value as a non-negative integer pixel count.
	 *
	 * @param mixed $value Raw radius value (plain number, no unit — the SPA sends px as an int).
	 * @return string Empty string when unset, else `"{n}px"`.
	 */
	private static function sanitize_radius( $value ) {
		$value = self::scalar_string( $value );
		if ( '' === $value || ! is_numeric( $value ) ) {
			return '';
		}
		$int = absint( $value );
		return $int > 0 ? $int . 'px' : '';
	}
}
