<?php
/**
 * Store-local dimension presets for the WooCommerce Products bulk screen.
 *
 * Presets are deliberately local to the installation: they are small merchant convenience
 * data, not SeeOnWall account data, and never need a backend endpoint or subscription gate.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Owns the ordered, validated dimension preset option and its REST routes.
 */
class SeeOnWall_Dimension_Presets {

	const OPTION_KEY  = 'seeonwall_dimension_presets';
	const MAX_PRESETS = 50;
	const MAX_NAME    = 100;

	/** Register the preset REST routes. */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/** Register the read and atomic replace routes. */
	public static function register_routes() {
		register_rest_route(
			'seeonwall/v1',
			'/products/dimension-presets',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_list' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( __CLASS__, 'handle_update' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
			)
		);
	}

	/** Return the canonical stored collection. */
	public static function handle_list() {
		return new WP_REST_Response( array( 'items' => self::all() ), 200 );
	}

	/**
	 * Replace all presets after validating every entry.
	 *
	 * @param WP_REST_Request $request Request with a `presets` array.
	 * @return WP_REST_Response
	 */
	public static function handle_update( WP_REST_Request $request ) {
		$body  = (array) $request->get_json_params();
		$raw   = isset( $body['presets'] ) ? $body['presets'] : $body;
		$valid = self::validate_collection( $raw );
		if ( is_wp_error( $valid ) ) {
			return new WP_REST_Response( array( 'message' => $valid->get_error_message() ), 400 );
		}

		update_option( self::OPTION_KEY, $valid, false );
		return new WP_REST_Response( array( 'items' => $valid ), 200 );
	}

	/** Return the option, rebuilding malformed legacy data as an empty collection. */
	public static function all() {
		$stored = get_option( self::OPTION_KEY, array() );
		$valid  = self::validate_collection( $stored );
		return is_wp_error( $valid ) ? array() : $valid;
	}

	/**
	 * Validate and canonicalise a complete collection without writing anything.
	 *
	 * @param mixed $raw Collection from REST or the option.
	 * @return array|WP_Error
	 */
	private static function validate_collection( $raw ) {
		if ( ! is_array( $raw ) || count( $raw ) > self::MAX_PRESETS ) {
			return new WP_Error( 'invalid_presets', __( 'Use no more than 50 dimension presets.', 'seeonwall-for-woocommerce' ) );
		}

		$out   = array();
		$ids   = array();
		$names = array();
		foreach ( $raw as $preset ) {
			if ( ! is_array( $preset ) ) {
				return new WP_Error( 'invalid_preset', __( 'Each dimension preset must be an object.', 'seeonwall-for-woocommerce' ) );
			}
			// The client may send a preset it has just made with no ID of its own, because
			// crypto.randomUUID() needs a secure context and wp-admin is not always on one.
			$id   = isset( $preset['id'] ) && is_scalar( $preset['id'] ) ? strtolower( trim( (string) $preset['id'] ) ) : '';
			$id   = '' === $id ? wp_generate_uuid4() : $id;
			$name = isset( $preset['name'] ) ? trim( sanitize_text_field( (string) $preset['name'] ) ) : '';
			if ( in_array( $id, $ids, true ) ) {
				return new WP_Error( 'invalid_preset_id', __( 'Dimension preset IDs must be unique.', 'seeonwall-for-woocommerce' ) );
			}
			if ( '' === $name || mb_strlen( $name ) > self::MAX_NAME || in_array( strtolower( $name ), $names, true ) ) {
				return new WP_Error( 'invalid_preset_name', __( 'Dimension preset names must be unique and no longer than 100 characters.', 'seeonwall-for-woocommerce' ) );
			}
			// parse_sizes() is the validator every size field in the plugin uses: the ADR 094
			// grammar, duplicates dropped, capped at MAX_SIZES.
			$parsed = SeeOnWall_Product_Meta::parse_sizes( self::sizes_csv( isset( $preset['sizes'] ) ? $preset['sizes'] : array() ) );
			if ( ! $parsed ) {
				return new WP_Error( 'invalid_preset_size', __( 'Every dimension needs a positive width and height.', 'seeonwall-for-woocommerce' ) );
			}
			// Only the three the option holds. `written` is what makes a preset that says A4
			// apply A4; the centimetres are derived and would go stale if the store's
			// dimension unit ever changed under them.
			$sizes = array();
			foreach ( $parsed as $size ) {
				$sizes[] = array(
					'w'       => $size['w'],
					'h'       => $size['h'],
					'written' => $size['written'],
				);
			}
			$ids[]   = $id;
			$names[] = strtolower( $name );
			$out[]   = array(
				'id'    => $id,
				'name'  => $name,
				'sizes' => $sizes,
			);
		}
		return $out;
	}

	/**
	 * The raw sizes list for REST size objects. Validation is parse_sizes()'s job.
	 *
	 * The editor sends what the merchant typed beside the numbers it resolved to, and the
	 * typed form is what is kept: rebuilt from the numbers, a preset named A4 would apply
	 * `21x29.7` and the shopper would never see the name (ADR 094).
	 *
	 * @param mixed $raw Size objects.
	 * @return string
	 */
	private static function sizes_csv( $raw ) {
		if ( ! is_array( $raw ) ) {
			return '';
		}
		$parts = array();
		foreach ( $raw as $size ) {
			if ( ! is_array( $size ) ) {
				continue;
			}
			if ( isset( $size['written'] ) && is_scalar( $size['written'] ) && '' !== trim( (string) $size['written'] ) ) {
				$parts[] = trim( (string) $size['written'] );
			} elseif ( isset( $size['w'], $size['h'] ) && is_scalar( $size['w'] ) && is_scalar( $size['h'] ) ) {
				$parts[] = trim( (string) $size['w'] ) . 'x' . trim( (string) $size['h'] );
			}
		}
		return implode( ',', $parts );
	}
}
