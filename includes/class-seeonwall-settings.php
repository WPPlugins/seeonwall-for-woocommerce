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
	 * User meta that records a merchant dismissing the setup notice.
	 *
	 * Per user, not per site: a store with several administrators has one of them do the
	 * connecting, and the notice is the prompt to do it. Dismissing it is a statement about
	 * that person's own screen, not an instruction to hide the prompt from colleagues.
	 */
	const DISMISS_META = 'seeonwall_setup_notice_dismissed';

	/**
	 * Query argument and nonce action for the dismiss link.
	 */
	const DISMISS_ACTION = 'seeonwall_dismiss_setup_notice';

	/**
	 * Register the admin-menu, asset-enqueue, and proxy-route hooks.
	 */
	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'register_menu' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue_assets' ) );
		add_action( 'rest_api_init', array( __CLASS__, 'register_proxy_route' ) );
		add_action( 'admin_notices', array( __CLASS__, 'render_setup_notice' ) );
		add_action( 'admin_init', array( __CLASS__, 'maybe_dismiss_setup_notice' ) );
		add_filter(
			'plugin_action_links_' . plugin_basename( SEEONWALL_PLUGIN_FILE ),
			array( __CLASS__, 'add_action_links' )
		);
	}

	/**
	 * The admin URL of this plugin's settings page.
	 *
	 * @return string
	 */
	public static function page_url() {
		return admin_url( 'admin.php?page=' . self::PAGE_SLUG );
	}

	/**
	 * Put a link to the settings page on the plugin's row on the Plugins screen.
	 *
	 * The label follows the state, because the two are different errands: a store that has
	 * never connected is being sent to a one-click handshake, not to a screen of settings.
	 *
	 * @param string[] $links The plugin's existing action links.
	 * @return string[] The links, with ours first.
	 */
	public static function add_action_links( $links ) {
		$label = SeeOnWall_Connect::is_connected()
			? __( 'Settings', 'seeonwall-for-woocommerce' )
			: __( 'Connect', 'seeonwall-for-woocommerce' );

		array_unshift(
			$links,
			sprintf(
				'<a href="%s">%s</a>',
				esc_url( self::page_url() ),
				esc_html( $label )
			)
		);

		return $links;
	}

	/**
	 * Prompt a merchant who has activated the plugin but not yet connected the store.
	 *
	 * Shown on the two screens an activation lands on, and nowhere else: the plugin's own
	 * page already says all of this, and every other screen belongs to some other errand.
	 * The notice retires itself once the store is connected, so most merchants never need
	 * the dismiss link at all.
	 */
	public static function render_setup_notice() {
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}

		$screen = get_current_screen();
		if ( ! $screen || ! in_array( $screen->id, array( 'plugins', 'dashboard' ), true ) ) {
			return;
		}

		if ( SeeOnWall_Connect::is_connected() ) {
			return;
		}

		if ( get_user_meta( get_current_user_id(), self::DISMISS_META, true ) ) {
			return;
		}

		$dismiss_url = wp_nonce_url(
			add_query_arg( self::DISMISS_ACTION, '1', self::current_admin_url() ),
			self::DISMISS_ACTION
		);

		$message = sprintf(
			'<p><strong>%s</strong> %s</p><p><a class="button button-primary" href="%s">%s</a> <a href="%s">%s</a></p>',
			esc_html__( 'SeeOnWall is active.', 'seeonwall-for-woocommerce' ),
			esc_html__( 'Connect your store to put a "See on your wall" button on your product pages. It takes one click — there is no signup and no API key to copy.', 'seeonwall-for-woocommerce' ),
			esc_url( self::page_url() ),
			esc_html__( 'Connect to SeeOnWall', 'seeonwall-for-woocommerce' ),
			esc_url( $dismiss_url ),
			esc_html__( 'Dismiss', 'seeonwall-for-woocommerce' )
		);

		wp_admin_notice(
			$message,
			array(
				'type'           => 'info',
				'paragraph_wrap' => false,
			)
		);
	}

	/**
	 * Record a dismissal, then reload the screen without the dismiss arguments in the URL.
	 */
	public static function maybe_dismiss_setup_notice() {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the nonce is checked below, once this is known to be a dismissal at all.
		if ( ! isset( $_GET[ self::DISMISS_ACTION ] ) ) {
			return;
		}

		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}

		check_admin_referer( self::DISMISS_ACTION );

		update_user_meta( get_current_user_id(), self::DISMISS_META, 1 );

		wp_safe_redirect(
			remove_query_arg( array( self::DISMISS_ACTION, '_wpnonce' ), self::current_admin_url() )
		);
		exit;
	}

	/**
	 * The admin URL of the request being served.
	 *
	 * Built from the referer where there is one, so a dismissal returns to the screen the
	 * link was clicked on, and from REQUEST_URI otherwise. `admin_url()` is the last resort,
	 * which keeps the redirect on this site whatever the request carried.
	 *
	 * @return string
	 */
	private static function current_admin_url() {
		$referer = wp_get_referer();
		if ( $referer ) {
			return $referer;
		}

		$uri = isset( $_SERVER['REQUEST_URI'] )
			? esc_url_raw( wp_unslash( $_SERVER['REQUEST_URI'] ) )
			: '';

		return $uri ? $uri : admin_url();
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

		// The standard wp-admin page shell: `.wrap` plus the page title, so the screen sits in
		// WordPress' own chrome and admin notices land where merchants expect them.
		echo '<div class="wrap"><h1>' . esc_html__( 'SeeOnWall', 'seeonwall-for-woocommerce' ) . '</h1>';
		echo '<div id="seeonwall-settings-root"></div></div>';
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
