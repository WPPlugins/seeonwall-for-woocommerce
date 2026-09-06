<?php
/**
 * The account routes the settings screen calls on the seeonwall backend, one REST route per
 * backend call, with the store token attached server-side.
 *
 * These replace a generic proxy that forwarded any safe-looking path under
 * `/api/woocommerce/` with three HTTP methods. That proxy was gated by the same capability and
 * nonce as these routes, but it made every present and future backend endpoint reachable from
 * an administrator's browser session — and so from any script that ran in it. An allowlist of
 * five named calls, each with its own method and its own validated parameters, is the whole
 * surface now: a new backend endpoint is not reachable from here until someone adds a route
 * for it, on purpose.
 *
 * The store token never leaves the server: the SPA calls these routes with the REST nonce,
 * and the routes call the backend with the token.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * `/seeonwall/v1/account/*` → `/api/woocommerce/*`, by name.
 */
class SeeOnWall_Account_Api {

	/** The REST namespace every route lives in. */
	const NAMESPACE_V1 = 'seeonwall/v1';

	/**
	 * Register the routes.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/**
	 * The five calls, each explicit about its method and what it forwards.
	 */
	public static function register_routes() {
		$admin_only = array( 'SeeOnWall_Connect', 'require_manage_woocommerce' );

		// The current plan, status and billing source of this store.
		register_rest_route(
			self::NAMESPACE_V1,
			'/account/subscription',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_subscription' ),
				'permission_callback' => $admin_only,
			)
		);

		// The plan's limits and this store's usage against them.
		register_rest_route(
			self::NAMESPACE_V1,
			'/account/rate-limits',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_rate_limits' ),
				'permission_callback' => $admin_only,
			)
		);

		// A checkout session for upgrading; the backend answers with the URL to open. The one
		// parameter is where the merchant lands afterwards, and it must be a page of this
		// wp-admin — nothing else is a place this plugin should send a merchant after paying.
		register_rest_route(
			self::NAMESPACE_V1,
			'/account/checkout',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_checkout' ),
				'permission_callback' => $admin_only,
				'args'                => array(
					'successUrl' => array(
						'type'              => 'string',
						'required'          => true,
						'sanitize_callback' => 'esc_url_raw',
						'validate_callback' => array( __CLASS__, 'is_admin_url' ),
					),
				),
			)
		);

		// A customer-portal session for a merchant billed through Polar. A POST, since the
		// backend mints a session; it takes nothing from the caller.
		register_rest_route(
			self::NAMESPACE_V1,
			'/account/portal',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_portal' ),
				'permission_callback' => $admin_only,
			)
		);

		// A one-time link into the seeonwall dashboard (ADR 070).
		register_rest_route(
			self::NAMESPACE_V1,
			'/account/admin-sso',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_admin_sso' ),
				'permission_callback' => $admin_only,
			)
		);
	}

	/**
	 * GET /account/subscription.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_subscription() {
		return self::get( '/api/woocommerce/subscription' );
	}

	/**
	 * GET /account/rate-limits.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_rate_limits() {
		return self::get( '/api/woocommerce/rate-limits' );
	}

	/**
	 * GET /account/checkout?successUrl=…
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_checkout( WP_REST_Request $request ) {
		return self::get( '/api/woocommerce/checkout', array( 'successUrl' => (string) $request->get_param( 'successUrl' ) ) );
	}

	/**
	 * POST /account/portal.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_portal() {
		return self::post( '/api/woocommerce/portal' );
	}

	/**
	 * GET /account/admin-sso.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_admin_sso() {
		return self::get( '/api/woocommerce/admin-sso' );
	}

	/**
	 * Whether a URL points into this site's wp-admin — the only place a checkout may return to.
	 *
	 * Compared by scheme, host and path prefix against `admin_url()`, so a merchant's own
	 * admin on either scheme passes and any other origin does not.
	 *
	 * @param string $value The submitted URL.
	 * @return bool
	 */
	public static function is_admin_url( $value ) {
		$candidate = wp_parse_url( (string) $value );
		$admin     = wp_parse_url( admin_url() );
		if ( ! is_array( $candidate ) || ! is_array( $admin ) || empty( $candidate['host'] ) || empty( $candidate['scheme'] ) ) {
			return false;
		}
		if ( ! in_array( strtolower( $candidate['scheme'] ), array( 'http', 'https' ), true ) ) {
			return false;
		}
		if ( strtolower( $candidate['host'] ) !== strtolower( (string) $admin['host'] ) ) {
			return false;
		}
		if ( isset( $candidate['port'] ) !== isset( $admin['port'] ) || ( isset( $candidate['port'] ) && $candidate['port'] !== $admin['port'] ) ) {
			return false;
		}
		$admin_path = isset( $admin['path'] ) ? $admin['path'] : '/';
		$path       = isset( $candidate['path'] ) ? $candidate['path'] : '/';
		return 0 === strpos( $path, $admin_path );
	}

	/**
	 * GET a backend path with the store token, as a REST response.
	 *
	 * @param string $path  Backend path.
	 * @param array  $query Query arguments to forward — only what the route declared.
	 * @return WP_REST_Response
	 */
	private static function get( $path, array $query = array() ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( SeeOnWall_Api::get_authed( $path, $token, $query ) );
	}

	/**
	 * POST to a backend path with the store token and an empty body, as a REST response.
	 *
	 * @param string $path Backend path.
	 * @return WP_REST_Response
	 */
	private static function post( $path ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( SeeOnWall_Api::post_authed( $path, array(), $token ) );
	}

	/**
	 * The answer for a store that has no token: nothing is called.
	 *
	 * @return WP_REST_Response
	 */
	private static function not_connected() {
		return new WP_REST_Response( array( 'message' => __( 'Not connected to SeeOnWall.', 'seeonwall-for-woocommerce' ) ), 400 );
	}

	/**
	 * A backend result as the REST response the SPA reads.
	 *
	 * @param array|WP_Error $result What SeeOnWall_Api returned.
	 * @return WP_REST_Response
	 */
	private static function respond( $result ) {
		if ( is_wp_error( $result ) ) {
			$data   = $result->get_error_data();
			$status = is_array( $data ) && isset( $data['status'] ) ? (int) $data['status'] : 502;
			return new WP_REST_Response( array( 'message' => $result->get_error_message() ), $status );
		}
		return new WP_REST_Response( $result, 200 );
	}
}
