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

	const POSITIONS = array( 'before_add_to_cart', 'after_add_to_cart', 'after_summary' );

	/**
	 * Which products get the storefront button — see SeeOnWall_Storefront::is_eligible().
	 * `all_with_dimensions`: every product with WooCommerce width/height set (previous, only
	 * behaviour). `custom_field`: only products where the `seeonwall_preview_enabled` custom
	 * field/meta is truthy.
	 */
	const ATTACHMENT_MODES = array( 'all_with_dimensions', 'custom_field' );

	/**
	 * Which image the button uses for the wall preview — see
	 * SeeOnWall_Storefront::resolve_poster_url(). `first_image`: the product's first gallery
	 * image (previous, only behaviour), still overridable per-product via the
	 * `seeonwall_image_url` custom field/meta. `custom_field`: only the `seeonwall_image_url`
	 * meta is used; the button doesn't render when it's missing.
	 */
	const IMAGE_SOURCES = array( 'first_image', 'custom_field' );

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

	/** Mirrors MAX_FRAME_WIDTH_CM in the visualizer — the widest frame its editor accepts. */
	const MAX_FRAME_WIDTH_CM = 10;

	/**
	 * Register the settings REST routes.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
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
	}

	/**
	 * Default settings — empty color/text overrides mean "use the integration snippet's
	 * built-in defaults" (see integration-snippet/src/button.ts and styles.ts).
	 *
	 * @return array
	 */
	public static function defaults() {
		return array(
			'position'          => 'after_add_to_cart',
			'attachmentMode'    => 'all_with_dimensions',
			'imageSource'       => 'first_image',
			// 'brand' keeps the look every existing install already has (ADR 114).
			'buttonStyle'       => 'brand',
			// 'solid' is the shape every existing install already shows (ADR 184).
			'buttonVariant'     => 'solid',
			'matchColors'       => false,
			'bgColor'           => '',
			'textColor'         => '',
			'borderColor'       => '',
			'borderRadius'      => '',
			'textEn'            => '',
			'textPl'            => '',
			'textDe'            => '',
			'textEs'            => '',
			'textFr'            => '',
			'textIt'            => '',
			'frameDefaultCm'    => '',
			'frameDefaultColor' => '',
		);
	}

	/**
	 * Read the current settings, filled in with defaults for anything unset.
	 *
	 * @return array
	 */
	public static function get() {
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
	private static function sanitize( array $input ) {
		$defaults = self::defaults();

		$position = isset( $input['position'] ) && in_array( $input['position'], self::POSITIONS, true )
			? $input['position']
			: $defaults['position'];

		$attachment_mode = isset( $input['attachmentMode'] ) && in_array( $input['attachmentMode'], self::ATTACHMENT_MODES, true )
			? $input['attachmentMode']
			: $defaults['attachmentMode'];

		$image_source = isset( $input['imageSource'] ) && in_array( $input['imageSource'], self::IMAGE_SOURCES, true )
			? $input['imageSource']
			: $defaults['imageSource'];

		$button_style = isset( $input['buttonStyle'] ) && in_array( $input['buttonStyle'], self::BUTTON_STYLES, true )
			? $input['buttonStyle']
			: $defaults['buttonStyle'];

		$button_variant = isset( $input['buttonVariant'] ) && in_array( $input['buttonVariant'], self::BUTTON_VARIANTS, true )
			? $input['buttonVariant']
			: $defaults['buttonVariant'];

		return array(
			'position'          => $position,
			'attachmentMode'    => $attachment_mode,
			'imageSource'       => $image_source,
			'buttonStyle'       => $button_style,
			'buttonVariant'     => $button_variant,
			// Cast rather than trust: the SPA sends a real boolean, but the REST route
			// accepts any JSON body and the storefront branches on this value.
			'matchColors'       => ! empty( $input['matchColors'] ),
			'bgColor'           => self::sanitize_color( $input['bgColor'] ?? '' ),
			'textColor'         => self::sanitize_color( $input['textColor'] ?? '' ),
			'borderColor'       => self::sanitize_color( $input['borderColor'] ?? '' ),
			'borderRadius'      => self::sanitize_radius( $input['borderRadius'] ?? '' ),
			'textEn'            => sanitize_text_field( $input['textEn'] ?? '' ),
			'textPl'            => sanitize_text_field( $input['textPl'] ?? '' ),
			'textDe'            => sanitize_text_field( $input['textDe'] ?? '' ),
			'textEs'            => sanitize_text_field( $input['textEs'] ?? '' ),
			'textFr'            => sanitize_text_field( $input['textFr'] ?? '' ),
			'textIt'            => sanitize_text_field( $input['textIt'] ?? '' ),
			'frameDefaultCm'    => self::sanitize_frame_width( $input['frameDefaultCm'] ?? '' ),
			'frameDefaultColor' => self::sanitize_color( $input['frameDefaultColor'] ?? '' ),
		);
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
		$value = trim( (string) $value );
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
	 * Validate an artwork inset as four "left,top,width,height" percentages (ADR 092).
	 *
	 * Mirrors PosterInset.parse on the backend and parsePosterInset in the visualizer, so
	 * a value this accepts is a value they will honour. Anything else resolves to "unset"
	 * rather than an error: a typo here must degrade to the uncropped rendering, not break
	 * the merchant's product page.
	 *
	 * Public because the per-product field in {@see SeeOnWall_Product_Inset} stores the
	 * same shape and must accept exactly the same values.
	 *
	 * @param mixed $value Raw inset value.
	 * @return string Empty string when unset or malformed, else the normalized inset.
	 */
	public static function sanitize_inset( $value ) {
		$value = trim( (string) $value );
		if ( '' === $value ) {
			return '';
		}
		$parts = explode( ',', $value );
		if ( count( $parts ) !== 4 ) {
			return '';
		}
		$nums = array();
		foreach ( $parts as $part ) {
			$part = trim( $part );
			// Plain decimal only, matching PosterInset.DECIMAL on the backend and
			// parsePosterInset in the visualizer. `is_numeric` would also accept "1e2",
			// which those two reject — and a value this stores is one they must honour.
			if ( ! preg_match( '/^-?(?:\d+(?:\.\d+)?|\.\d+)$/', $part ) ) {
				return '';
			}
			$nums[] = (float) $part;
		}
		list( $left, $top, $width, $height ) = $nums;
		if ( $left < 0 || $top < 0 || $width <= 0 || $height <= 0 ) {
			return '';
		}
		// Tolerance absorbs a merchant rounding 33.333333 to 33.3333 four times over.
		if ( $left + $width > 100.0001 || $top + $height > 100.0001 ) {
			return '';
		}
		return implode( ',', $nums );
	}

	/**
	 * Validate a color value as a `#rgb`/`#rrggbb` hex string (matches the `<input type="color">`
	 * the settings SPA uses). Anything else — including empty string — resolves to "unset".
	 *
	 * @param mixed $value Raw color value.
	 * @return string
	 */
	private static function sanitize_color( $value ) {
		$value = trim( (string) $value );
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
		$value = trim( (string) $value );
		if ( '' === $value || ! is_numeric( $value ) ) {
			return '';
		}
		$int = absint( $value );
		return $int > 0 ? $int . 'px' : '';
	}
}
