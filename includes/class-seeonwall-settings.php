<?php
/**
 * WP-Admin settings page: mounts the `frontend-woocommerce` React SPA, and exposes an
 * authenticated proxy REST route the SPA uses to reach `/api/woocommerce/**` without ever
 * putting the raw store token in front-end JS or admin HTML — see class-seeonwall-api.php.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * WP-Admin settings page: mounts the frontend-woocommerce React SPA and exposes an admin-only,
 * token-authed proxy REST route the SPA uses to reach the seeonwall backend.
 */
class SeeOnWall_Settings {

	const PAGE_SLUG = 'seeonwall';

	/**
	 * Register the admin-menu, asset-enqueue, and proxy-route hooks.
	 */
	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'register_menu' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue_assets' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_proxy_route' ) );
	}

	/**
	 * Add the SeeOnWall page under the WooCommerce admin menu.
	 */
	public static function register_menu() {
		add_submenu_page(
			'woocommerce',
			__( 'SeeOnWall', 'seeonwall-for-woocommerce' ),
			__( 'SeeOnWall', 'seeonwall-for-woocommerce' ),
			'manage_woocommerce',
			self::PAGE_SLUG,
			array( __CLASS__, 'render_page' )
		);
	}

	/**
	 * Render the mount point for the settings React SPA.
	 */
	public static function render_page() {
		// This page holds the link to the frame catalogue, which the merchant edits in the
		// dashboard. A merchant who comes back to this page has possibly changed the frames,
		// so the storefront must read them again instead of waiting for the cache to end.
		SeeOnWall_Frame_Presets::flush();

		echo '<div id="seeonwall-settings-root"></div>';
	}

	/**
	 * Enqueue the settings SPA's JS/CSS assets on its admin page only.
	 *
	 * @param string $hook The current admin page hook suffix.
	 */
	public static function enqueue_assets( $hook ) {
		if ( 'woocommerce_page_' . self::PAGE_SLUG !== $hook ) {
			return;
		}

		$asset_file = SEEONWALL_PLUGIN_DIR . 'assets/js/settings.js';
		if ( ! file_exists( $asset_file ) ) {
			return;
		}

		wp_enqueue_style(
			'seeonwall-settings',
			SEEONWALL_PLUGIN_URL . 'assets/css/settings.css',
			array(),
			SEEONWALL_VERSION
		);

		// Depends on WordPress' bundled React (globals `window.React` / `window.ReactDOM` /
		// `window.ReactJSXRuntime`) rather than shipping our own copy — the settings bundle is built
		// with React marked external. `react-jsx-runtime` (WP 6.6+) backs the automatic JSX runtime.
		wp_enqueue_script(
			'seeonwall-settings',
			SEEONWALL_PLUGIN_URL . 'assets/js/settings.js',
			array( 'react', 'react-dom', 'react-jsx-runtime' ),
			SEEONWALL_VERSION,
			true
		);

		wp_localize_script(
			'seeonwall-settings',
			'seeonwallSettings',
			array(
				'restUrl'           => esc_url_raw( rest_url( 'seeonwall/v1/' ) ),
				'nonce'             => wp_create_nonce( 'wp_rest' ),
				'connected'         => SeeOnWall_Connect::is_connected(),
				'needsRebind'       => SeeOnWall_Connect::needs_rebind(),
				'shopId'            => SeeOnWall_Connect::get_shop_id(),
				'siteUrl'           => untrailingslashit( home_url() ),
				'storefrontUrl'     => function_exists( 'wc_get_page_permalink' ) ? wc_get_page_permalink( 'shop' ) : home_url(),
				'preferredLanguage' => substr( get_locale(), 0, 2 ),
			)
		);
	}

	/**
	 * Generic authenticated proxy: `/wp-json/seeonwall/v1/proxy/{path}` -> backend
	 * `/api/woocommerce/{path}`, with the stored store token attached server-side.
	 * Admin-only (manage_woocommerce); {path} is restricted to a safe charset.
	 */
	public static function register_proxy_route() {
		register_rest_route(
			'seeonwall/v1',
			'/proxy/(?P<path>[a-zA-Z0-9\-_\/]+)',
			array(
				'methods'             => array( 'GET', 'POST', 'PATCH' ),
				'callback'            => array( __CLASS__, 'handle_proxy' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);
	}

	/**
	 * Handle the authenticated proxy REST route callback.
	 *
	 * @param WP_REST_Request $request The incoming REST request.
	 * @return WP_REST_Response The proxied backend response.
	 */
	public static function handle_proxy( WP_REST_Request $request ) {
		$store_token = SeeOnWall_Connect::get_store_token();
		if ( ! $store_token ) {
			return new WP_REST_Response( array( 'message' => __( 'Not connected to SeeOnWall.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		$path = '/api/woocommerce/' . $request->get_param( 'path' );

		switch ( $request->get_method() ) {
			case 'GET':
				$result = SeeOnWall_Api::get_authed( $path, $store_token, $request->get_query_params() );
				break;
			case 'PATCH':
				$result = SeeOnWall_Api::patch_authed( $path, (array) $request->get_json_params(), $store_token );
				break;
			default:
				$result = SeeOnWall_Api::post_authed( $path, (array) $request->get_json_params(), $store_token );
				break;
		}

		if ( is_wp_error( $result ) ) {
			$data   = $result->get_error_data();
			$status = is_array( $data ) && isset( $data['status'] ) ? (int) $data['status'] : 502;
			return new WP_REST_Response( array( 'message' => $result->get_error_message() ), $status );
		}

		return new WP_REST_Response( $result, 200 );
	}
}
