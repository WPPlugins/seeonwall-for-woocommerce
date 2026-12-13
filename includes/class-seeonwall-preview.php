<?php
/**
 * Admin preview mode of the product page (ADR 320).
 *
 * The setup wizard shows the real product page in a frame before anything is live. A request
 * with a valid `seeonwall_preview` nonce from a user who can manage WooCommerce gets the mount
 * on every product that has a connection, and the button look from `seeonwall_look` in place of
 * the saved look. Every other request gets the normal page.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Decides whether this request is a preview, and which look it shows.
 */
class SeeOnWall_Preview {

	const QUERY = 'seeonwall_preview';

	const LOOK_QUERY = 'seeonwall_look';

	const NONCE_ACTION = 'seeonwall_preview';

	/** The settings that a preview can change. All other settings stay as saved. */
	const LOOK_KEYS = array( 'position', 'buttonStyle', 'matchColors', 'buttonVariant', 'bgColor', 'textColor', 'borderColor', 'borderRadius', 'galleryImage', 'imageSource', 'autoSetup' );

	/**
	 * The memoised answer of {@see self::active()}.
	 *
	 * @var bool|null
	 */
	private static $active = null;

	/**
	 * Register the hooks of a preview request.
	 */
	public static function init() {
		add_action( 'template_redirect', array( __CLASS__, 'prepare_response' ) );
	}

	/**
	 * A preview must not go into a page cache, and the admin bar is not part of the storefront.
	 */
	public static function prepare_response() {
		if ( ! self::active() ) {
			return;
		}
		nocache_headers();
		show_admin_bar( false );
	}

	/**
	 * Whether this request is a preview. The answer is known only after `init`, when the user
	 * is set.
	 *
	 * @return bool
	 */
	public static function active() {
		if ( null !== self::$active ) {
			return self::$active;
		}
		if ( ! did_action( 'init' ) || is_admin() || ! isset( $_GET[ self::QUERY ] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the value is the nonce, verified below.
			return false;
		}
		$nonce        = sanitize_text_field( wp_unslash( $_GET[ self::QUERY ] ) ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the value is the nonce, verified here.
		self::$active = current_user_can( 'manage_woocommerce' ) && false !== wp_verify_nonce( $nonce, self::NONCE_ACTION );
		return self::$active;
	}

	/**
	 * Put the look of the preview over the saved settings.
	 *
	 * @param array $settings The saved settings, with defaults.
	 * @return array
	 */
	public static function apply( array $settings ) {
		if ( ! self::active() || ! isset( $_GET[ self::LOOK_QUERY ] ) || ! is_string( $_GET[ self::LOOK_QUERY ] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- active() verified the nonce.
			return $settings;
		}
		$look = json_decode( wp_unslash( $_GET[ self::LOOK_QUERY ] ), true ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended,WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- active() verified the nonce; sanitize() checks each value.
		if ( ! is_array( $look ) ) {
			return $settings;
		}
		return SeeOnWall_Button_Settings::sanitize( array_intersect_key( $look, array_flip( self::LOOK_KEYS ) ) + $settings );
	}

	/**
	 * Forget the answer. For tests, which run many requests in one process.
	 */
	public static function reset() {
		self::$active = null;
	}
}
