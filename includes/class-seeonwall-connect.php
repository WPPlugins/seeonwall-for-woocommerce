<?php
/**
 * Domain-ownership handshake: proves this WordPress install controls its own domain to the
 * seeonwall backend, with zero merchant interaction beyond a single "Connect" click.
 *
 * See docs/adr/069-woocommerce-integration.md (in the seeonwall.com repo) for the full threat
 * model. In short: the backend mints a single-use challenge; this plugin serves it at
 * `GET /wp-json/seeonwall/v1/verify`; the backend fetches that URL back and, only if it matches,
 * issues a store token. `register`/`connect` can only ever create-or-refresh THIS domain's
 * installation — domain migration is the separate, authenticated `rebind` flow.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the connect/disconnect/rebind REST routes and persists the resulting shop id and
 * store token as WordPress options.
 */
class SeeOnWall_Connect {

	const OPTION_SHOP_ID       = 'seeonwall_shop_id';
	const OPTION_STORE_TOKEN   = 'seeonwall_store_token';
	const OPTION_CONNECTED_URL = 'seeonwall_connected_store_url';
	const TRANSIENT_CHALLENGE  = 'seeonwall_pending_challenge';

	/**
	 * Hook REST route registration onto `rest_api_init`.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/**
	 * Register the plugin's `seeonwall/v1` REST routes.
	 */
	public static function register_routes() {
		register_rest_route(
			'seeonwall/v1',
			'/verify',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_verify' ),
				'permission_callback' => '__return_true',
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/connect',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_connect' ),
				'permission_callback' => array( __CLASS__, 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/disconnect',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_disconnect' ),
				'permission_callback' => array( __CLASS__, 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/rebind',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_rebind' ),
				'permission_callback' => array( __CLASS__, 'require_manage_woocommerce' ),
			)
		);
	}

	/**
	 * Permission callback: only shop managers may connect, disconnect, or rebind.
	 *
	 * @return bool
	 */
	public static function require_manage_woocommerce() {
		return current_user_can( 'manage_woocommerce' );
	}

	/**
	 * Public callback the backend fetches during `register/complete` and `rebind`.
	 * Echoes the challenge this site was asked to serve. No secret leaks: without the
	 * paired challengeId (never exposed here), the reflected value alone is useless.
	 *
	 * The body is written directly via `rest_pre_serve_request` rather than returned as
	 * WP_REST_Response data — the REST server always JSON-encodes response data (wrapping
	 * the challenge in quotes) regardless of the Content-Type header, which breaks the
	 * backend's exact string comparison against the raw challenge.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_verify() {
		$challenge = get_transient( self::TRANSIENT_CHALLENGE );
		if ( ! $challenge ) {
			return new WP_REST_Response( '', 404 );
		}

		add_filter(
			'rest_pre_serve_request',
			function () use ( $challenge ) {
				header( 'Content-Type: text/plain; charset=utf-8' );
				echo esc_html( $challenge );
				return true;
			}
		);

		return new WP_REST_Response( null, 200 );
	}

	/**
	 * Orchestrates the full connect flow in a single request: register/start -> serve the
	 * challenge from this same process (the transient is already persisted) -> register/complete.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_connect() {
		$store_url = untrailingslashit( home_url() );

		$start = SeeOnWall_Api::post_public( '/api/woocommerce/register/start', array( 'storeUrl' => $store_url ) );
		if ( is_wp_error( $start ) ) {
			return self::error_response( $start, __( 'Could not start the connection.', 'seeonwall-for-woocommerce' ) );
		}

		// 10 minutes, matching the backend's challenge TTL.
		set_transient( self::TRANSIENT_CHALLENGE, $start['challenge'], 10 * MINUTE_IN_SECONDS );

		$complete = SeeOnWall_Api::post_public(
			'/api/woocommerce/register/complete',
			array(
				'challengeId' => $start['challengeId'],
				'email'       => self::current_user_email(),
			)
		);
		delete_transient( self::TRANSIENT_CHALLENGE );

		if ( is_wp_error( $complete ) ) {
			return self::error_response( $complete, __( 'Could not verify domain ownership. Please try again.', 'seeonwall-for-woocommerce' ) );
		}

		update_option( self::OPTION_SHOP_ID, sanitize_text_field( $complete['shopId'] ) );
		update_option( self::OPTION_STORE_TOKEN, $complete['storeToken'], false );
		update_option( self::OPTION_CONNECTED_URL, $store_url );

		// The frame names kept for the previous shop are not the frame names of this one
		// (ADR 164). A site that connects to a different shop must not show the frames of the
		// shop it left.
		SeeOnWall_Frame_Presets::flush();

		return new WP_REST_Response(
			array(
				'connected' => true,
				'shopId'    => $complete['shopId'],
			),
			200
		);
	}

	/**
	 * Clear the local connection and best-effort notify the backend. Always succeeds locally so
	 * the merchant can reconnect even if the backend call fails; the backend self-heals stale tokens.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_disconnect() {
		$store_token = get_option( self::OPTION_STORE_TOKEN );
		if ( $store_token ) {
			// Best-effort: even if the backend call fails, clear local state so the
			// merchant can reconnect. The backend also self-heals stale tokens.
			SeeOnWall_Api::post_authed( '/api/woocommerce/disconnect', array(), $store_token );
		}

		delete_option( self::OPTION_SHOP_ID );
		delete_option( self::OPTION_STORE_TOKEN );
		delete_option( self::OPTION_CONNECTED_URL );
		SeeOnWall_Frame_Presets::flush();

		return new WP_REST_Response( array( 'connected' => false ), 200 );
	}

	/**
	 * Authenticated domain migration — used when this WordPress install's own URL no longer
	 * matches the domain the stored token was issued for (e.g. staging -> production move).
	 * Requires BOTH the existing store token (sent as Authorization: Bearer) and a fresh
	 * challenge/verify proof for the new domain.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_rebind() {
		$store_token = get_option( self::OPTION_STORE_TOKEN );
		if ( ! $store_token ) {
			return new WP_REST_Response( array( 'message' => __( 'Not connected yet.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		$store_url = untrailingslashit( home_url() );

		$start = SeeOnWall_Api::post_public( '/api/woocommerce/register/start', array( 'storeUrl' => $store_url ) );
		if ( is_wp_error( $start ) ) {
			return self::error_response( $start, __( 'Could not start the reconnection.', 'seeonwall-for-woocommerce' ) );
		}

		set_transient( self::TRANSIENT_CHALLENGE, $start['challenge'], 10 * MINUTE_IN_SECONDS );

		$rebind = SeeOnWall_Api::post_authed(
			'/api/woocommerce/rebind',
			array(
				'challengeId' => $start['challengeId'],
				'email'       => self::current_user_email(),
			),
			$store_token
		);
		delete_transient( self::TRANSIENT_CHALLENGE );

		if ( is_wp_error( $rebind ) ) {
			return self::error_response( $rebind, __( 'Could not reconnect this domain.', 'seeonwall-for-woocommerce' ) );
		}

		update_option( self::OPTION_STORE_TOKEN, $rebind['storeToken'], false );
		update_option( self::OPTION_CONNECTED_URL, $store_url );

		return new WP_REST_Response( array( 'connected' => true ), 200 );
	}

	/**
	 * Whether a store token is currently stored for this site.
	 *
	 * @return bool
	 */
	public static function is_connected() {
		return (bool) get_option( self::OPTION_STORE_TOKEN );
	}

	/**
	 * True when this site's current URL differs from the domain the stored token was issued
	 * for — surfaced in the settings page as a prompt to run `rebind`.
	 *
	 * @return bool
	 */
	public static function needs_rebind() {
		if ( ! self::is_connected() ) {
			return false;
		}
		$connected_url = get_option( self::OPTION_CONNECTED_URL );
		return $connected_url && untrailingslashit( home_url() ) !== $connected_url;
	}

	/**
	 * The stored store token, or false when not connected.
	 *
	 * @return string|false
	 */
	public static function get_store_token() {
		return get_option( self::OPTION_STORE_TOKEN );
	}

	/**
	 * The stored shop id, or false when not connected.
	 *
	 * @return string|false
	 */
	public static function get_shop_id() {
		return get_option( self::OPTION_SHOP_ID );
	}

	/**
	 * The current WordPress admin's email, sent to the backend at connect/rebind time so it has
	 * a real address for rate-limit alert emails and Polar checkout (mirrors how the Shopify
	 * integration captures the shop owner's email). Both routes require `manage_woocommerce`,
	 * so this is always an authenticated admin's own address — never client-suppliable data.
	 *
	 * @return string|null
	 */
	private static function current_user_email() {
		$current_user = wp_get_current_user();
		if ( $current_user && is_email( $current_user->user_email ) ) {
			return $current_user->user_email;
		}
		return null;
	}

	/**
	 * Build a sanitized REST error response from a WP_Error, hiding backend internals behind a
	 * merchant-facing fallback message.
	 *
	 * @param WP_Error $error            The error returned by SeeOnWall_Api.
	 * @param string   $fallback_message Merchant-facing message for the response body.
	 * @return WP_REST_Response
	 */
	private static function error_response( WP_Error $error, $fallback_message ) {
		$data   = $error->get_error_data();
		$status = is_array( $data ) && isset( $data['status'] ) ? (int) $data['status'] : 502;
		return new WP_REST_Response( array( 'message' => $fallback_message ), $status );
	}
}
