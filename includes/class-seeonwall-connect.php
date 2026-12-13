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
	const TRANSIENT_LINK_CODE  = 'seeonwall_pending_link_code';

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
			'/link-start',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_link_start' ),
				'permission_callback' => array( __CLASS__, 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/link-status',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_link_status' ),
				'permission_callback' => array( __CLASS__, 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/link-complete',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_link_complete' ),
				'permission_callback' => array( __CLASS__, 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/link-cancel',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_link_cancel' ),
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
		// A connect registers a new shop. A merchant who waits to link an existing account must
		// not get one by accident, so the link request is cancelled first or expires.
		if ( self::get_pending_link() ) {
			return new WP_REST_Response( array( 'code' => 'link_pending' ), 409 );
		}

		$store_url = untrailingslashit( home_url() );

		$complete = self::prove_domain(
			$store_url,
			__( 'Could not start the connection.', 'seeonwall-for-woocommerce' ),
			array( 'shopId', 'storeToken' ),
			function ( $challenge_id ) {
				return SeeOnWall_Api::post_public(
					'/api/woocommerce/register/complete',
					array(
						'challengeId' => $challenge_id,
						'email'       => self::current_user_email(),
					)
				);
			}
		);
		if ( $complete instanceof WP_REST_Response ) {
			return $complete;
		}
		if ( is_wp_error( $complete ) ) {
			return self::error_response( $complete, self::verify_failed_message( $complete ) );
		}

		self::store_connection( $complete['shopId'], $complete['storeToken'], $store_url );

		return new WP_REST_Response(
			array(
				'connected' => true,
				'shopId'    => $complete['shopId'],
			),
			200
		);
	}

	/**
	 * Persists a freshly issued connection, whichever handshake produced it.
	 *
	 * @param string $shop_id     Shop the previews belong to.
	 * @param string $store_token Bearer token issued to this installation.
	 * @param string $store_url   Store URL the token was issued for.
	 */
	private static function store_connection( $shop_id, $store_token, $store_url ) {
		update_option( self::OPTION_SHOP_ID, sanitize_text_field( $shop_id ) );
		update_option( self::OPTION_STORE_TOKEN, $store_token, false );
		update_option( self::OPTION_CONNECTED_URL, $store_url );

		// The frame names kept for the previous shop are not the frame names of this one
		// (ADR 164). A site that connects to a different shop must not show the frames of the
		// shop it left. The new shop's names are read here and now, in the merchant's own
		// request, so the first product page after connecting already carries them (ADR 212).
		SeeOnWall_Frame_Presets::flush();
		SeeOnWall_Frame_Presets::refresh();
	}

	/**
	 * Starts "I already have a SeeOnWall account" (ADR 183): asks the backend for a link code
	 * and hands back the URL the merchant approves it at.
	 *
	 * The code stays here, in a transient, and never reaches the browser — the merchant's tab
	 * only carries the approval URL. Completing still needs a fresh domain-ownership challenge,
	 * so a leaked approval URL cannot connect anything on its own.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_link_start() {
		$store_url = untrailingslashit( home_url() );

		$start = SeeOnWall_Api::require_fields(
			SeeOnWall_Api::post_public( '/api/woocommerce/register/link/start', array( 'storeUrl' => $store_url ) ),
			array( 'linkCode', 'approvalUrl' )
		);
		if ( is_wp_error( $start ) ) {
			return self::error_response( $start, __( 'Could not start the connection.', 'seeonwall-for-woocommerce' ) );
		}

		// 15 minutes, matching the backend's link-request TTL. The approval URL is stored beside
		// the code so a merchant who reloads wp-admin mid-flow is put back where they were,
		// rather than starting a request they may already have approved. Both keys are required
		// by {@see self::get_pending_link()}.
		set_transient(
			self::TRANSIENT_LINK_CODE,
			array(
				'code'        => $start['linkCode'],
				'approvalUrl' => $start['approvalUrl'],
			),
			15 * MINUTE_IN_SECONDS
		);

		return new WP_REST_Response(
			array(
				'approvalUrl' => $start['approvalUrl'],
				'storeUrl'    => $store_url,
			),
			200
		);
	}

	/**
	 * Whether the merchant has approved the pending link request yet. Polled by the settings
	 * screen while the approval tab is open. With no request, `connected` tells a request that
	 * was used, whose answer the screen may have lost, from one that expired.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_link_status() {
		$pending = self::get_pending_link();
		if ( ! $pending ) {
			return self::no_pending_link_response();
		}

		$status = SeeOnWall_Api::require_fields(
			SeeOnWall_Api::post_public( '/api/woocommerce/register/link/status', array( 'linkCode' => $pending['code'] ) ),
			array( 'approved' )
		);
		if ( is_wp_error( $status ) ) {
			// A 404 means the request expired or was already used. Another 4xx except 429 is final
			// too, as in handle_link_complete(): a request kept after it would block a connect.
			$code = SeeOnWall_Api::status_of( $status );
			if ( $code >= 400 && $code < 500 && 429 !== $code ) {
				delete_transient( self::TRANSIENT_LINK_CODE );
				return self::no_pending_link_response();
			}
			// A network error, a 5xx or a 429: the request is still here, so the answer says so. The
			// screen then keeps the waiting notice and its Cancel, and the next poll asks again.
			return new WP_REST_Response(
				array(
					'pending'     => true,
					'approved'    => false,
					'approvalUrl' => $pending['approvalUrl'],
				),
				200
			);
		}

		return new WP_REST_Response(
			array(
				'pending'     => true,
				'approved'    => (bool) $status['approved'],
				'approvalUrl' => $pending['approvalUrl'],
			),
			200
		);
	}

	/**
	 * The link-status answer when no link request is pending.
	 *
	 * @return WP_REST_Response
	 */
	private static function no_pending_link_response() {
		return new WP_REST_Response(
			array(
				'pending'   => false,
				'approved'  => false,
				'connected' => self::is_connected(),
			),
			200
		);
	}

	/**
	 * Finishes an approved link: proves domain ownership exactly as {@see self::handle_connect}
	 * does, but sends the approved link code with it, so the backend binds this store to the
	 * merchant's existing account rather than provisioning a new one.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_link_complete() {
		$pending = self::get_pending_link();
		if ( ! $pending ) {
			return new WP_REST_Response(
				array( 'message' => __( 'This connection request has expired. Please start again.', 'seeonwall-for-woocommerce' ) ),
				410
			);
		}

		$store_url = untrailingslashit( home_url() );

		$complete = self::prove_domain(
			$store_url,
			__( 'Could not start the connection.', 'seeonwall-for-woocommerce' ),
			array( 'shopId', 'storeToken' ),
			function ( $challenge_id ) use ( $pending ) {
				return SeeOnWall_Api::post_public(
					'/api/woocommerce/register/complete',
					array(
						'challengeId' => $challenge_id,
						'linkCode'    => $pending['code'],
						'email'       => self::current_user_email(),
					)
				);
			}
		);
		if ( $complete instanceof WP_REST_Response ) {
			return $complete;
		}
		if ( is_wp_error( $complete ) ) {
			$data   = $complete->get_error_data();
			$status = SeeOnWall_Api::status_of( $complete );
			if ( 409 === $status ) {
				$reason = is_array( $data ) && isset( $data['reason'] ) ? $data['reason'] : '';
				// Two different conflicts, two different things for the merchant to do.
				// 'account-connected' now means that the account has no room for another store.
				$message = 'account-connected' === $reason
					? __( 'That seeonwall.com account has reached the number of stores its plan allows. Connect again and replace one of its stores with this one.', 'seeonwall-for-woocommerce' )
					: __( 'This store is still connected to another seeonwall.com account. Disconnect it there first.', 'seeonwall-for-woocommerce' );
				return new WP_REST_Response( array( 'message' => $message ), 409 );
			}
			// 425 Too Early: the approval has not happened yet. The settings screen keeps
			// polling rather than treating it as a failure.
			if ( 425 === $status ) {
				return new WP_REST_Response( array( 'approved' => false ), 425 );
			}
			// Keep the request after a network error, a 5xx or a 429. The backend uses the code
			// only after it verifies the domain, so the next poll can finish an approved link.
			if ( $status >= 400 && $status < 500 && 429 !== $status ) {
				delete_transient( self::TRANSIENT_LINK_CODE );
			}
			return self::error_response( $complete, self::verify_failed_message( $complete ) );
		}

		delete_transient( self::TRANSIENT_LINK_CODE );
		self::store_connection( $complete['shopId'], $complete['storeToken'], $store_url );

		return new WP_REST_Response(
			array(
				'connected' => true,
				'shopId'    => $complete['shopId'],
			),
			200
		);
	}

	/**
	 * The pending link request, or false when there is none. Older builds stored a bare code
	 * string; a transient written by one of those is treated as expired rather than half-read.
	 *
	 * @return array|false
	 */
	private static function get_pending_link() {
		$pending = get_transient( self::TRANSIENT_LINK_CODE );
		if ( ! is_array( $pending ) || empty( $pending['code'] ) || empty( $pending['approvalUrl'] ) ) {
			return false;
		}
		return $pending;
	}

	/** Abandons a pending link request — the merchant closed the approval tab or changed course. */
	public static function handle_link_cancel() {
		delete_transient( self::TRANSIENT_LINK_CODE );
		return new WP_REST_Response( array( 'pending' => false ), 200 );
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
		// A new connection can be another shop, whose flag the plugin has not read yet.
		delete_option( SeeOnWall_Order_Analytics::OPTION );
		wp_clear_scheduled_hook( SeeOnWall_Order_Analytics::REFRESH_HOOK );
		// The job of the daily Auto setup belongs to this shop.
		delete_option( SeeOnWall_Catalogue_Prep_Api::AUTO_OPTION );
		delete_post_meta_by_key( SeeOnWall_Catalogue_Prep_Api::AUTO_TRIED_KEY );
		wp_clear_scheduled_hook( SeeOnWall_Catalogue_Prep_Api::AUTO_HOOK );
		// For the same reason, the next connection starts setup again. start_after_connect() adds
		// the setup state only when there is none, so a state left here would skip the wizard.
		delete_option( SeeOnWall_Setup::OPTION_KEY );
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

		$rebind = self::prove_domain(
			$store_url,
			__( 'Could not start the reconnection.', 'seeonwall-for-woocommerce' ),
			array( 'storeToken' ),
			function ( $challenge_id ) use ( $store_token ) {
				return SeeOnWall_Api::post_authed(
					'/api/woocommerce/rebind',
					array(
						'challengeId' => $challenge_id,
						'email'       => self::current_user_email(),
					),
					$store_token
				);
			}
		);
		if ( $rebind instanceof WP_REST_Response ) {
			return $rebind;
		}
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
		return new WP_REST_Response( array( 'message' => $fallback_message ), SeeOnWall_Api::status_of( $error ) );
	}

	/**
	 * The merchant-facing message for a failed domain-ownership proof.
	 *
	 * A 422 means the backend could not read the challenge from /verify. Often a firewall or bot
	 * protection blocks the backend's request, and a retry gives the same result. Thus the
	 * message tells the merchant what to allow.
	 *
	 * @param WP_Error $error The error returned by the completing call.
	 * @return string
	 */
	private static function verify_failed_message( WP_Error $error ) {
		if ( 422 === SeeOnWall_Api::status_of( $error ) ) {
			return sprintf(
				/* translators: %s: the URL of this site's verification endpoint. */
				__( 'Could not verify domain ownership: seeonwall.com could not read %s. If a firewall or bot protection (for example Cloudflare) protects this site, allow requests to that address and try again.', 'seeonwall-for-woocommerce' ),
				rest_url( 'seeonwall/v1/verify' )
			);
		}
		return __( 'Could not verify domain ownership. Please try again.', 'seeonwall-for-woocommerce' );
	}

	/**
	 * Prove that this site owns its domain, then make the call that uses the proof.
	 *
	 * The backend gives a challenge. This site serves it on /verify while $call runs, because
	 * the backend reads it back during that call.
	 *
	 * @param string   $store_url     This site's URL.
	 * @param string   $start_message Merchant-facing message when the backend gives no challenge.
	 * @param string[] $fields        The fields the result of $call must have.
	 * @param callable $call          Takes the challenge ID and returns the backend result.
	 * @return array|WP_Error|WP_REST_Response The result of $call, or the error response when
	 *                                         the backend gives no challenge.
	 */
	private static function prove_domain( $store_url, $start_message, array $fields, callable $call ) {
		$start = SeeOnWall_Api::require_fields(
			SeeOnWall_Api::post_public( '/api/woocommerce/register/start', array( 'storeUrl' => $store_url ) ),
			array( 'challenge', 'challengeId' )
		);
		if ( is_wp_error( $start ) ) {
			return self::error_response( $start, $start_message );
		}

		// 10 minutes, matching the backend's challenge TTL.
		set_transient( self::TRANSIENT_CHALLENGE, $start['challenge'], 10 * MINUTE_IN_SECONDS );
		try {
			return SeeOnWall_Api::require_fields( $call( $start['challengeId'] ), $fields );
		} finally {
			delete_transient( self::TRANSIENT_CHALLENGE );
		}
	}
}
