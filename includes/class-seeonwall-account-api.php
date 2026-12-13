<?php
/**
 * The account routes the settings screen calls on the seeonwall backend, one REST route per
 * backend call, with the store token attached server-side.
 *
 * These replace a generic proxy that forwarded any safe-looking path under
 * `/api/woocommerce/` with three HTTP methods. That proxy was gated by the same capability and
 * nonce as these routes, but it made every present and future backend endpoint reachable from
 * an administrator's browser session — and so from any script that ran in it. An allowlist of
 * named calls, each with its own method and its own validated parameters, is the whole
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
	 * The calls, each explicit about its method and what it forwards.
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

		// Whether the Overview tab asks for a review (ADR 325). Only the two values it needs.
		register_rest_route(
			self::NAMESPACE_V1,
			'/account/review-prompt',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_review_prompt' ),
				'permission_callback' => $admin_only,
			)
		);

		// Hides the review request for good. The body is fixed: no other preference changes here.
		register_rest_route(
			self::NAMESPACE_V1,
			'/account/review-prompt/dismiss',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_review_prompt_dismiss' ),
				'permission_callback' => $admin_only,
			)
		);

		// The gallery walls and More artworks settings of the shop (ADR 294, ADR 360). The backend enforces them, so no local copy.
		register_rest_route(
			self::NAMESPACE_V1,
			'/gallery-walls',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_gallery_walls' ),
					'permission_callback' => $admin_only,
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_gallery_walls_set' ),
					'permission_callback' => $admin_only,
					'args'                => array(
						'enabled'   => array(
							'type' => 'boolean',
						),
						'catalogue' => array(
							'type' => 'boolean',
						),
					),
				),
			)
		);

		// The 3D and AR mode of the shop (ADR 341 section 4). The backend enforces it, so no local copy.
		register_rest_route(
			self::NAMESPACE_V1,
			'/ar-mode',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_ar_mode' ),
					'permission_callback' => $admin_only,
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_ar_mode_set' ),
					'permission_callback' => $admin_only,
					'args'                => array(
						'mode' => array(
							'type'     => 'string',
							'enum'     => array( '2d', 'auto', 'ar', 'chosen' ),
							'required' => true,
						),
					),
				),
			)
		);

		// The 3D rooms setting of the shop (ADR 344 section 4). The backend enforces it, so no local copy.
		register_rest_route(
			self::NAMESPACE_V1,
			'/rooms-3d',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_rooms_3d' ),
					'permission_callback' => $admin_only,
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_rooms_3d_set' ),
					'permission_callback' => $admin_only,
					'args'                => array(
						'enabled' => array(
							'type'     => 'boolean',
							'required' => true,
						),
					),
				),
			)
		);

		// The first screen of the preview (ADR 397) and its room (ADR 422). Options of the plugin:
		// the storefront writes them on the button, and the backend does not keep them.
		register_rest_route(
			self::NAMESPACE_V1,
			'/start-in-room',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_start_in_room' ),
					'permission_callback' => $admin_only,
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_start_in_room_set' ),
					'permission_callback' => $admin_only,
					'args'                => array(
						'enabled' => array(
							'type'     => 'boolean',
							'required' => true,
						),
						// Absent: the room does not change. Null: the best room for each artwork.
						'roomId'  => array(
							'type'              => array( 'string', 'null' ),
							'required'          => false,
							'validate_callback' => array( __CLASS__, 'valid_room_id' ),
						),
					),
				),
			)
		);

		// The photo rooms that the merchant can choose for the first screen (ADR 422).
		register_rest_route(
			self::NAMESPACE_V1,
			'/start-rooms',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_start_rooms' ),
				'permission_callback' => $admin_only,
			)
		);

		// The message before Add to cart (ADR 417). Null is no message. The backend keeps it, so no
		// local copy.
		register_rest_route(
			self::NAMESPACE_V1,
			'/cart-note',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_cart_note' ),
					'permission_callback' => $admin_only,
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_cart_note_set' ),
					'permission_callback' => $admin_only,
					'args'                => array(
						// Not `required`: WordPress reads a required null as a missing value.
						'note' => array(
							'type'      => array( 'string', 'null' ),
							'maxLength' => 500,
						),
					),
				),
			)
		);

		// The default sides of a canvas (ADR 341 section 14). Null is white. The backend keeps it,
		// so no local copy.
		register_rest_route(
			self::NAMESPACE_V1,
			'/print-edge',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_print_edge' ),
					'permission_callback' => $admin_only,
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_print_edge_set' ),
					'permission_callback' => $admin_only,
					'args'                => array(
						// Not `required`: WordPress reads a required null as a missing value.
						'edge' => array(
							'type'    => array( 'string', 'null' ),
							'pattern' => '^(wrap|mirror|#[0-9a-f]{6})$',
						),
					),
				),
			)
		);

		// Test endpoint of the Shop rail (ADR 321 section 7): the backend calls the catalogue route
		// of this store as the rail calls it, and tells why each dropped product is dropped.
		register_rest_route(
			self::NAMESPACE_V1,
			'/catalogue-test',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_catalogue_test' ),
				'permission_callback' => $admin_only,
			)
		);

		// Test offers endpoint (ADR 322 section 6): the backend calls the offers route of this
		// store for one product, and tells why each dropped offer is dropped.
		register_rest_route(
			self::NAMESPACE_V1,
			'/offers-test',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_offers_test' ),
				'permission_callback' => $admin_only,
				'args'                => array(
					'productId' => array(
						'type'     => 'string',
						'pattern'  => '^[0-9]{1,20}$',
						'required' => true,
					),
				),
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
	 * GET /account/review-prompt: `dismissed` from the account, `posterViews` from the shop's
	 * analytics. Analytics is not read when the prompt is dismissed.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_review_prompt() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		$account = SeeOnWall_Api::get_authed( '/api/woocommerce/account', $token );
		if ( is_wp_error( $account ) ) {
			return self::respond( $account );
		}
		$dismissed = ! empty( $account['reviewPromptDismissed'] );
		$shop_id   = SeeOnWall_Connect::get_shop_id();
		if ( $dismissed || ! $shop_id ) {
			return new WP_REST_Response(
				array(
					'dismissed'   => $dismissed,
					'posterViews' => 0,
				),
				200
			);
		}
		$analytics = SeeOnWall_Api::get_authed( '/api/woocommerce/shops/' . rawurlencode( $shop_id ) . '/analytics', $token );
		if ( is_wp_error( $analytics ) ) {
			return self::respond( $analytics );
		}
		return new WP_REST_Response(
			array(
				'dismissed'   => false,
				'posterViews' => isset( $analytics['totalPosterViews'] ) ? (int) $analytics['totalPosterViews'] : 0,
			),
			200
		);
	}

	/**
	 * POST /account/review-prompt/dismiss.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_review_prompt_dismiss() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		$result = SeeOnWall_Api::patch_authed( '/api/woocommerce/account/preferences', array( 'reviewPromptDismissed' => true ), $token );
		return is_wp_error( $result ) ? self::respond( $result ) : new WP_REST_Response( array( 'dismissed' => true ), 200 );
	}

	/**
	 * GET /gallery-walls: `enabled`, `maxPostersPerWall` and `catalogue`.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_gallery_walls() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( self::gallery_walls_state( SeeOnWall_Api::get_authed( '/api/woocommerce/gallery-walls', $token ) ) );
	}

	/**
	 * POST /gallery-walls. A field that is not sent keeps its setting; at least one is needed.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_gallery_walls_set( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		$change = array();
		foreach ( array( 'enabled', 'catalogue' ) as $field ) {
			if ( null !== $request->get_param( $field ) ) {
				$change[ $field ] = (bool) $request->get_param( $field );
			}
		}
		if ( empty( $change ) ) {
			return new WP_REST_Response( null, 400 );
		}
		return self::respond(
			self::gallery_walls_state( SeeOnWall_Api::patch_authed( '/api/woocommerce/gallery-walls', $change, $token ) )
		);
	}

	/**
	 * GET /ar-mode: `mode`, `trialEndsAt` and `includedInPlan`.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_ar_mode() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( self::ar_mode_state( SeeOnWall_Api::get_authed( '/api/woocommerce/ar-mode', $token ) ) );
	}

	/**
	 * POST /ar-mode.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_ar_mode_set( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond(
			self::ar_mode_state(
				SeeOnWall_Api::patch_authed( '/api/woocommerce/ar-mode', array( 'mode' => (string) $request->get_param( 'mode' ) ), $token )
			)
		);
	}

	/**
	 * The backend answer of the ar-mode routes, or an error when a field is missing.
	 *
	 * @param array|WP_Error $result Backend answer.
	 * @return array|WP_Error
	 */
	private static function ar_mode_state( $result ) {
		return SeeOnWall_Api::require_fields( $result, array( 'mode', 'includedInPlan' ) );
	}

	/**
	 * GET /rooms-3d: `enabled`, `trialEndsAt` and `includedInPlan`.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_rooms_3d() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( self::rooms_3d_state( SeeOnWall_Api::get_authed( '/api/woocommerce/rooms-3d', $token ) ) );
	}

	/**
	 * POST /rooms-3d.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_rooms_3d_set( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond(
			self::rooms_3d_state(
				SeeOnWall_Api::patch_authed( '/api/woocommerce/rooms-3d', array( 'enabled' => (bool) $request->get_param( 'enabled' ) ), $token )
			)
		);
	}

	/**
	 * The backend answer of the rooms-3d routes, or an error when a field is missing.
	 *
	 * @param array|WP_Error $result Backend answer.
	 * @return array|WP_Error
	 */
	private static function rooms_3d_state( $result ) {
		return SeeOnWall_Api::require_fields( $result, array( 'enabled', 'includedInPlan' ) );
	}

	/**
	 * GET /start-in-room: `enabled`, true when a new preview opens in a sample room (ADR 397).
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_start_in_room() {
		$room = SeeOnWall_Storefront::start_room();
		return new WP_REST_Response(
			array(
				'enabled' => SeeOnWall_Storefront::start_in_room(),
				'roomId'  => '' === $room ? null : $room,
			),
			200
		);
	}

	/**
	 * Validates `roomId` of POST /start-in-room: null or a room id.
	 *
	 * @param mixed $value The value.
	 * @return bool
	 */
	public static function valid_room_id( $value ) {
		return null === $value || ( is_string( $value ) && SeeOnWall_Storefront::is_room_id( $value ) );
	}

	/**
	 * GET /start-rooms: the photo rooms of the room picker of the shop, from the public room list
	 * of the backend (ADR 422). A 3D room cannot be the first room (ADR 397).
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_start_rooms() {
		$shop_id = SeeOnWall_Connect::get_shop_id();
		if ( ! $shop_id ) {
			return self::not_connected();
		}
		$result = SeeOnWall_Api::get_public( '/api/shops/' . rawurlencode( $shop_id ) . '/room-templates/published' );
		if ( is_wp_error( $result ) ) {
			return self::respond( $result );
		}
		$rooms = array();
		foreach ( isset( $result['rooms'] ) && is_array( $result['rooms'] ) ? $result['rooms'] : array() as $room ) {
			// The storefront ignores an id that is not a slug or a UUID, and a save of one is refused.
			if ( ! is_array( $room ) || ! is_string( $room['id'] ?? null ) || ! SeeOnWall_Storefront::is_room_id( $room['id'] ) || ( isset( $room['kind'] ) && '3d' === $room['kind'] ) ) {
				continue;
			}
			$rooms[] = array(
				'id'           => (string) $room['id'],
				'name'         => isset( $room['name'] ) && '' !== $room['name'] ? (string) $room['name'] : null,
				'type'         => isset( $room['type'] ) ? (string) $room['type'] : 'other',
				'thumbnailUrl' => isset( $room['thumbnailUrl'] ) ? esc_url_raw( (string) $room['thumbnailUrl'] ) : '',
				'wallColour'   => ! empty( $room['wallMaskUrl'] ),
			);
		}
		return new WP_REST_Response( array( 'rooms' => $rooms ), 200 );
	}

	/**
	 * POST /start-in-room.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_start_in_room_set( WP_REST_Request $request ) {
		// A string: update_option() does not save `false` for an option that is not there.
		update_option( SeeOnWall_Storefront::START_IN_ROOM_OPTION, $request->get_param( 'enabled' ) ? '1' : '0' );
		if ( $request->has_param( 'roomId' ) ) {
			update_option( SeeOnWall_Storefront::START_ROOM_OPTION, (string) $request->get_param( 'roomId' ) );
		}
		return self::handle_start_in_room();
	}

	/**
	 * GET /cart-note: `note`, the message before Add to cart, or null (ADR 417).
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_cart_note() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( self::cart_note_state( SeeOnWall_Api::get_authed( '/api/woocommerce/cart-note', $token ) ) );
	}

	/**
	 * POST /cart-note. A request without `note` is refused, so it does not remove the message.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_cart_note_set( WP_REST_Request $request ) {
		if ( ! $request->has_param( 'note' ) ) {
			return new WP_REST_Response( null, 400 );
		}
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond(
			self::cart_note_state(
				SeeOnWall_Api::patch_authed( '/api/woocommerce/cart-note', array( 'note' => $request->get_param( 'note' ) ), $token )
			)
		);
	}

	/**
	 * The backend answer of the cart-note routes, or an error when it has no `note`. A null
	 * `note` is an answer, so the check is for the key.
	 *
	 * @param array|WP_Error $result Backend answer.
	 * @return array|WP_Error
	 */
	private static function cart_note_state( $result ) {
		if ( is_wp_error( $result ) || array_key_exists( 'note', $result ) ) {
			return $result;
		}
		return SeeOnWall_Api::require_fields( $result, array( 'note' ) );
	}

	/**
	 * GET /print-edge: `edge`, which is 'wrap', 'mirror', '#rrggbb' or null for white.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_print_edge() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( self::print_edge_state( SeeOnWall_Api::get_authed( '/api/woocommerce/print-edge', $token ) ) );
	}

	/**
	 * POST /print-edge. A request without `edge` is refused, so it does not set white.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_print_edge_set( WP_REST_Request $request ) {
		if ( ! $request->has_param( 'edge' ) ) {
			return new WP_REST_Response( null, 400 );
		}
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond(
			self::print_edge_state(
				SeeOnWall_Api::patch_authed( '/api/woocommerce/print-edge', array( 'edge' => $request->get_param( 'edge' ) ), $token )
			)
		);
	}

	/**
	 * The backend answer of the print-edge routes, or an error when it has no `edge`. A null
	 * `edge` is an answer, so the check is for the key.
	 *
	 * @param array|WP_Error $result Backend answer.
	 * @return array|WP_Error
	 */
	private static function print_edge_state( $result ) {
		if ( is_wp_error( $result ) || array_key_exists( 'edge', $result ) ) {
			return $result;
		}
		return SeeOnWall_Api::require_fields( $result, array( 'edge' ) );
	}

	/**
	 * POST /catalogue-test.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_catalogue_test() {
		return self::test_post( '/api/woocommerce/catalogue-test', array( 'itemCount', 'usableCount', 'dropped' ) );
	}

	/**
	 * POST /offers-test.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_offers_test( WP_REST_Request $request ) {
		return self::test_post( '/api/woocommerce/offers-test', array( 'offerCount', 'usableCount', 'dropped' ), array( 'productId' => (string) $request->get_param( 'productId' ) ) );
	}

	/**
	 * A test of a route that the backend calls. A store on http has no Shop rail (ADR 321
	 * section 5). The backend answers 404 for that and for other causes, so the plugin names this
	 * cause itself.
	 *
	 * @param string   $path   Backend path.
	 * @param string[] $fields Fields that the answer must have.
	 * @param array    $body   The JSON body.
	 * @return WP_REST_Response
	 */
	private static function test_post( $path, array $fields, array $body = array() ) {
		if ( 'http' === wp_parse_url( (string) get_option( SeeOnWall_Connect::OPTION_CONNECTED_URL, '' ), PHP_URL_SCHEME ) ) {
			return new WP_REST_Response( array( 'code' => 'store_not_https' ), 409 );
		}
		return self::post( $path, $fields, $body );
	}

	/**
	 * The backend answer of the gallery-walls routes, or an error when a field is missing. An
	 * answer without the fields, such as a 200 page of a proxy, is not a state.
	 *
	 * @param array|WP_Error $result Backend answer.
	 * @return array|WP_Error
	 */
	private static function gallery_walls_state( $result ) {
		return SeeOnWall_Api::require_fields( $result, array( 'enabled', 'maxPostersPerWall' ) );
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
	 * POST to a backend path with the store token, as a REST response.
	 *
	 * @param string   $path   Backend path.
	 * @param string[] $fields Fields that the answer must have, or it is an error.
	 * @param array    $body   The JSON body. Empty by default.
	 * @return WP_REST_Response
	 */
	private static function post( $path, array $fields = array(), array $body = array() ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::respond( SeeOnWall_Api::require_fields( SeeOnWall_Api::post_authed( $path, $body, $token ), $fields ) );
	}

	/**
	 * The answer for a store that has no token: nothing is called.
	 *
	 * @return WP_REST_Response
	 */
	private static function not_connected() {
		return new WP_REST_Response( array( 'message' => __( 'Not connected to seeonwall.com.', 'seeonwall-for-woocommerce' ) ), 400 );
	}

	/**
	 * A backend result as the REST response the SPA reads.
	 *
	 * @param array|WP_Error $result What SeeOnWall_Api returned.
	 * @return WP_REST_Response
	 */
	private static function respond( $result ) {
		if ( is_wp_error( $result ) ) {
			return new WP_REST_Response( array( 'message' => $result->get_error_message() ), SeeOnWall_Api::status_of( $result ) );
		}
		return new WP_REST_Response( $result, 200 );
	}
}
