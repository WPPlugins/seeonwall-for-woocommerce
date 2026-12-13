<?php
/**
 * Opt-in order analytics (ADR 274, stage 2).
 *
 * The browser keeps the state of the preview session for each poster in a session cookie, only
 * with the opt-in of the merchant and the consent of the shopper. It writes the cookie when the
 * poster goes into the cart, and again on the cart and the checkout, so the order carries the
 * state at checkout. A withdrawn consent deletes the cookie. When the order is created, the plugin
 * copies the label of each line from the cookie into the order item, and reports the labelled
 * lines from the server. A line is a poster URL, a quantity and a label.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The switch, the order hooks, and the queued reports.
 */
class SeeOnWall_Order_Analytics {

	/** The local copy of the flag of the backend: 'yes' or 'no'. */
	const OPTION = 'seeonwall_order_analytics';

	/** The posted label of an add-to-cart. */
	const FIELD = 'seeonwall_state';

	/** The posted product of the mount the label is for. */
	const PRODUCT_FIELD = 'seeonwall_product';

	/** The session cookie: a JSON object of product ID to label. Written by the browser script. */
	const COOKIE = 'seeonwall_labels';

	/** The hidden order item meta. The leading underscore keeps it out of emails and the order screen. */
	const ITEM_META = '_seeonwall_state';

	/** Hidden order meta: the purchase was reported. */
	const REPORTED_META = '_seeonwall_reported';

	/** Hidden order meta: the lines of each reported refund, to take back a deleted one. */
	const REFUNDS_META = '_seeonwall_refunds';

	/** The Action Scheduler hook that sends one report. */
	const SEND_ACTION = 'seeonwall_send_order_event';

	/** The WP-Cron hook that reads the flag of the backend again. */
	const REFRESH_HOOK = 'seeonwall_refresh_order_analytics';

	const SCRIPT_HANDLE = 'seeonwall-order-analytics';

	/** The labels of ADR 274 section 3. Anything else is not a label. */
	const LABELS = array( 'started', 'ready', 'ready_shown', 'none' );

	/** The limits of the backend. Over one, it refuses the whole report. */
	const MAX_ITEMS      = 50;
	const MAX_QUANTITY   = 1000;
	const MAX_URL_LENGTH = 2048;
	const MAX_BODY_BYTES = 60000;

	/** Tries of a report after the first, for a backend that fails or cannot be reached. */
	const MAX_RETRIES = 5;

	/**
	 * Register the hooks.
	 *
	 * The order hooks only while the flag is on (ADR 274 section 5). The sender and the refresh
	 * always: a report queued before an opt-out still runs, and the backend refuses it then.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		add_action( self::SEND_ACTION, array( __CLASS__, 'send' ), 10, 5 );
		add_action( self::REFRESH_HOOK, array( __CLASS__, 'refresh' ) );
		add_action( 'init', array( __CLASS__, 'schedule_refresh' ) );
		// The plugin reads consent through the WP Consent API.
		add_filter( 'wp_consent_api_registered_' . plugin_basename( SEEONWALL_PLUGIN_FILE ), '__return_true' );

		if ( ! self::is_enabled() ) {
			return;
		}
		// After the snippet, which is enqueued at the default priority.
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue_for_page' ), 20 );
		add_action( 'woocommerce_add_to_cart', array( __CLASS__, 'report_add_to_cart' ), 10, 2 );
		add_action( 'woocommerce_checkout_create_order_line_item', array( __CLASS__, 'label_order_item' ), 10, 3 );
		add_action( 'woocommerce_order_status_processing', array( __CLASS__, 'queue_purchase' ) );
		add_action( 'woocommerce_order_status_completed', array( __CLASS__, 'queue_purchase' ) );
		add_action( 'woocommerce_order_refunded', array( __CLASS__, 'queue_refund' ), 10, 2 );
		add_action( 'woocommerce_refund_deleted', array( __CLASS__, 'queue_refund_cancel' ), 10, 2 );
	}

	/**
	 * Whether the merchant turned order analytics on, as far as this store knows.
	 *
	 * @return bool
	 */
	public static function is_enabled() {
		return 'yes' === get_option( self::OPTION );
	}

	/**
	 * Read the flag again every hour, so a switch in the dashboard reaches the store.
	 */
	public static function schedule_refresh() {
		if ( SeeOnWall_Connect::is_connected() && ! wp_next_scheduled( self::REFRESH_HOOK ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'hourly', self::REFRESH_HOOK );
		}
	}

	/**
	 * The hourly refresh. A failure keeps the copy as it is.
	 */
	public static function refresh() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( $token ) {
			self::keep( SeeOnWall_Api::get_authed( '/api/woocommerce/order-analytics', $token ) );
		}
	}

	/**
	 * The REST routes of the Analytics tab.
	 */
	public static function register_routes() {
		register_rest_route(
			SeeOnWall_Account_Api::NAMESPACE_V1,
			'/order-analytics',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_get' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_set' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
					'args'                => array(
						'enabled' => array(
							'type'     => 'boolean',
							'required' => true,
						),
					),
				),
			)
		);
	}

	/**
	 * GET /order-analytics. The flag of the backend, which also refreshes the local copy.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_get() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::keep( SeeOnWall_Api::get_authed( '/api/woocommerce/order-analytics', $token ) );
	}

	/**
	 * POST /order-analytics. Turns the flag on or off, then keeps the answer locally.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_set( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return self::not_connected();
		}
		return self::keep(
			SeeOnWall_Api::patch_authed(
				'/api/woocommerce/order-analytics',
				array( 'enabled' => (bool) $request->get_param( 'enabled' ) ),
				$token
			)
		);
	}

	/**
	 * The backend's answer about the flag, kept as the local copy. An answer without the flag,
	 * such as a 200 page of a proxy, changes nothing.
	 *
	 * @param array|WP_Error $result What SeeOnWall_Api returned.
	 * @return WP_REST_Response
	 */
	private static function keep( $result ) {
		$result = SeeOnWall_Api::require_fields( $result, array( 'enabled' ) );
		if ( is_wp_error( $result ) ) {
			return new WP_REST_Response( array( 'message' => $result->get_error_message() ), SeeOnWall_Api::status_of( $result ) );
		}
		$enabled = true === $result['enabled'];
		update_option( self::OPTION, $enabled ? 'yes' : 'no' );
		return new WP_REST_Response( array( 'enabled' => $enabled ), 200 );
	}

	/**
	 * The script on the pages that need it: a page with a mount, and the cart and the checkout
	 * when a line shows a button. The snippet comes along to those two, because it holds the
	 * session state.
	 */
	public static function enqueue_for_page() {
		if ( ( is_cart() || is_checkout() ) && self::cart_lines() ) {
			SeeOnWall_Storefront::enqueue_snippet_script();
		}
		if ( wp_script_is( SeeOnWall_Storefront::SNIPPET_HANDLE, 'enqueued' ) ) {
			self::enqueue_script();
		}
	}

	/**
	 * Enqueue the browser script. The mount builder calls this too, for a mount printed late: a
	 * shortcode, or a theme (ADR 208).
	 *
	 * On a product page the data is the same for every shopper, so a full-page cache can keep it.
	 */
	public static function enqueue_script() {
		if ( ! self::is_enabled() || wp_script_is( self::SCRIPT_HANDLE, 'enqueued' ) ) {
			return;
		}
		wp_enqueue_script(
			self::SCRIPT_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/order-analytics.js',
			array(),
			SEEONWALL_VERSION,
			array( 'in_footer' => true )
		);
		wp_localize_script(
			self::SCRIPT_HANDLE,
			'seeonwallOrders',
			array(
				'cookie' => self::COOKIE,
				// On the cart and the checkout, the products to label again. These pages show the
				// cart, so they are not cached.
				'lines'  => is_cart() || is_checkout() ? self::cart_lines() : array(),
			)
		);
	}

	/**
	 * The products of the cart that show a button, with the poster of that button.
	 *
	 * @return array<int, array{productId: int, posterUrl: string}>
	 */
	private static function cart_lines() {
		$lines = array();
		$cart  = WC()->cart;
		if ( ! $cart ) {
			return $lines;
		}
		foreach ( $cart->get_cart() as $item ) {
			$id = (int) $item['product_id'];
			if ( isset( $lines[ $id ] ) ) {
				continue;
			}
			$product = wc_get_product( $id );
			$url     = $product instanceof WC_Product ? self::poster_url( $product, true ) : '';
			if ( '' !== $url ) {
				$lines[ $id ] = array(
					'productId' => $id,
					'posterUrl' => $url,
				);
			}
		}
		return array_values( $lines );
	}

	/**
	 * Report a labelled add-to-cart (ADR 274 section 4). The label applies only to the product of
	 * the mount it came from: a grouped product adds other products with the same posted fields.
	 * The label of the order line comes from the cookie, at checkout.
	 *
	 * @param string $cart_item_key The key of the cart item.
	 * @param int    $product_id    The product ID. For a variation, the parent.
	 */
	public static function report_add_to_cart( $cart_item_key, $product_id ) {
		// phpcs:disable WordPress.Security.NonceVerification.Missing -- WooCommerce adds to the cart without a nonce; this only reads a label that the server checks below.
		$label = isset( $_POST[ self::FIELD ] ) ? sanitize_key( wp_unslash( $_POST[ self::FIELD ] ) ) : '';
		$owner = isset( $_POST[ self::PRODUCT_FIELD ] ) ? absint( wp_unslash( $_POST[ self::PRODUCT_FIELD ] ) ) : 0;
		// phpcs:enable WordPress.Security.NonceVerification.Missing
		$product = wc_get_product( $product_id );
		if ( in_array( $label, self::LABELS, true ) && (int) $product_id === $owner
			&& $product instanceof WC_Product && '' !== self::poster_url( $product, true ) ) {
			self::queue( array( 'add_to_cart', (int) $product_id, $label ) );
		}
	}

	/**
	 * The label of each product in the cookie of the shopper.
	 *
	 * @return array
	 */
	private static function cookie_labels() {
		if ( ! isset( $_COOKIE[ self::COOKIE ] ) ) {
			return array();
		}
		$labels = json_decode( sanitize_text_field( wp_unslash( $_COOKIE[ self::COOKIE ] ) ), true );
		return is_array( $labels ) ? $labels : array();
	}

	/**
	 * Copy the label of the product from the cookie into the order item. Classic and block
	 * checkout both call this hook, in the shopper's request, with the shopper's cookies.
	 *
	 * @param WC_Order_Item_Product $item          The new order item.
	 * @param string                $cart_item_key The key of the cart item.
	 * @param array                 $values        The cart item.
	 */
	public static function label_order_item( $item, $cart_item_key, $values ) {
		$id      = isset( $values['product_id'] ) ? (int) $values['product_id'] : 0;
		$labels  = self::cookie_labels();
		$label   = isset( $labels[ $id ] ) ? (string) $labels[ $id ] : '';
		$product = wc_get_product( $id );
		if ( in_array( $label, self::LABELS, true ) && $product instanceof WC_Product && '' !== self::poster_url( $product, true ) ) {
			$item->add_meta_data( self::ITEM_META, $label, true );
		}
	}

	/**
	 * Queue the purchase report of a paid order, once. `processing` and `completed` can both
	 * fire, months apart, and the order claim of the backend lives only 30 days.
	 *
	 * @param int $order_id The order ID.
	 */
	public static function queue_purchase( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( $order && ! $order->get_meta( self::REPORTED_META ) && self::labelled_items( $order ) ) {
			self::queue( array( 'purchase', (int) $order_id, '' ) );
		}
	}

	/**
	 * Queue the refund report of an order with a labelled line.
	 *
	 * A refund with no lines is a full refund when nothing is left to refund after it. That is
	 * decided now, not when the report runs, when a later refund can have changed the order.
	 *
	 * @param int $order_id  The order ID.
	 * @param int $refund_id The refund ID.
	 */
	public static function queue_refund( $order_id, $refund_id ) {
		$order  = wc_get_order( $order_id );
		$refund = wc_get_order( $refund_id );
		if ( ! $order instanceof WC_Order || ! $refund instanceof WC_Order_Refund || ! self::labelled_items( $order ) ) {
			return;
		}
		$full = ! $refund->get_items() && (float) $order->get_remaining_refund_amount() <= 0;
		self::queue( array( 'refund', (int) $order_id, (string) $refund_id, $full ) );
	}

	/**
	 * Queue the take-back of a deleted refund that was reported.
	 *
	 * @param int $refund_id The refund ID.
	 * @param int $order_id  The order ID.
	 */
	public static function queue_refund_cancel( $refund_id, $order_id ) {
		$order    = wc_get_order( $order_id );
		$reported = $order ? $order->get_meta( self::REFUNDS_META ) : array();
		if ( is_array( $reported ) && isset( $reported[ (string) $refund_id ] ) ) {
			self::queue( array( 'refund_cancelled', (int) $order_id, (string) $refund_id ) );
		}
	}

	/**
	 * Send one report to seeonwall.com. Runs from Action Scheduler, so no shopper waits for it.
	 *
	 * A failure of the backend or of the network is tried again later, with a growing wait. The
	 * last failure is thrown, so Action Scheduler records it.
	 *
	 * @param string     $type    'add_to_cart', 'purchase', 'refund' or 'refund_cancelled'.
	 * @param int        $id      The product ID for an add-to-cart, the order ID otherwise.
	 * @param string|int $extra   The label for an add-to-cart, the refund ID for a refund.
	 * @param bool       $full    A refund with no lines that refunds the rest of the order.
	 * @param int        $attempt The number of earlier tries.
	 * @throws Exception When the last try fails.
	 */
	public static function send( $type, $id, $extra = '', $full = false, $attempt = 0 ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return;
		}
		$order = 'add_to_cart' === $type ? null : wc_get_order( (int) $id );
		// A second purchase report, from the other paid status.
		if ( 'purchase' === $type && $order && $order->get_meta( self::REPORTED_META ) ) {
			return;
		}
		// The refund of an order whose purchase was never reported would count against nothing.
		if ( 'refund' === $type && ( ! $order || ! $order->get_meta( self::REPORTED_META ) ) ) {
			return;
		}
		$body = self::event_body( (string) $type, (int) $id, (string) $extra, (bool) $full );
		if ( null === $body ) {
			return;
		}
		$result = SeeOnWall_Api::post_authed( '/api/woocommerce/order-events', $body, $token );
		if ( is_wp_error( $result ) ) {
			$status = SeeOnWall_Api::status_of( $result );
			// 403: the merchant turned order analytics off after the report was queued.
			if ( 403 === $status ) {
				return;
			}
			if ( ( $status >= 500 || 429 === $status ) && $attempt < self::MAX_RETRIES ) {
				self::queue( array( $type, $id, $extra, $full, $attempt + 1 ), MINUTE_IN_SECONDS * ( 2 ** $attempt ) );
				return;
			}
			throw new Exception( esc_html( $result->get_error_message() ) );
		}
		if ( $order ) {
			self::remember( $order, (string) $type, (string) $extra, $body );
		}
	}

	/**
	 * Keep on the order what a report sent: that the purchase was reported, and the lines of each
	 * refund, which a deleted refund takes back.
	 *
	 * @param WC_Order $order The order.
	 * @param string   $type  The report type.
	 * @param string   $extra The refund ID for a refund.
	 * @param array    $body  The report that was sent.
	 */
	private static function remember( WC_Order $order, $type, $extra, array $body ) {
		$refunds = $order->get_meta( self::REFUNDS_META );
		$refunds = is_array( $refunds ) ? $refunds : array();
		if ( 'purchase' === $type ) {
			$order->update_meta_data( self::REPORTED_META, 'yes' );
		} elseif ( 'refund' === $type ) {
			$refunds[ $extra ] = $body['items'];
			$order->update_meta_data( self::REFUNDS_META, $refunds );
		} elseif ( 'refund_cancelled' === $type ) {
			unset( $refunds[ $extra ] );
			$order->update_meta_data( self::REFUNDS_META, $refunds );
		}
		$order->save();
	}

	/**
	 * The body of one report, or null when there is no eligible line.
	 *
	 * @param string $type  'add_to_cart', 'purchase', 'refund' or 'refund_cancelled'.
	 * @param int    $id    The product ID for an add-to-cart, the order ID otherwise.
	 * @param string $extra The label for an add-to-cart, the refund ID for a refund.
	 * @param bool   $full  A refund with no lines that refunds the rest of the order.
	 * @return array|null
	 */
	public static function event_body( $type, $id, $extra, $full = false ) {
		if ( 'add_to_cart' === $type ) {
			$product = wc_get_product( $id );
			$url     = $product instanceof WC_Product ? self::poster_url( $product ) : '';
			if ( '' === $url || ! in_array( $extra, self::LABELS, true ) ) {
				return null;
			}
			return self::body( array( 'type' => 'ADD_TO_CART' ), array( self::line( $url, 1, $extra ) ) );
		}

		$order = wc_get_order( $id );
		if ( ! $order instanceof WC_Order ) {
			return null;
		}

		if ( 'purchase' === $type ) {
			$items = array();
			foreach ( self::labelled_items( $order ) as $item ) {
				$items[] = self::item_line( $item, (int) $item->get_quantity() );
			}
			return self::body(
				array(
					'type'    => 'PURCHASE',
					'orderId' => (string) $order->get_id(),
				),
				$items
			);
		}

		if ( 'refund_cancelled' === $type ) {
			$reported = $order->get_meta( self::REFUNDS_META );
			if ( ! is_array( $reported ) || ! isset( $reported[ $extra ] ) ) {
				return null;
			}
			return self::body(
				array(
					'type'     => 'REFUND_CANCELLED',
					'orderId'  => (string) $order->get_id(),
					'refundId' => $extra,
				),
				$reported[ $extra ]
			);
		}

		if ( 'refund' === $type ) {
			$refund = wc_get_order( (int) $extra );
			if ( ! $refund instanceof WC_Order_Refund ) {
				return null;
			}
			return self::body(
				array(
					'type'     => 'REFUND',
					'orderId'  => (string) $order->get_id(),
					'refundId' => (string) $refund->get_id(),
				),
				self::refund_lines( $order, $refund, $full )
			);
		}

		return null;
	}

	/**
	 * The lines of a refund.
	 *
	 * A refund with lines names the order line it refunds in `_refunded_item_id`, with a negative
	 * quantity. A full refund with no lines, such as the status "Refunded" makes, refunds what the
	 * earlier refunds did not. A partial amount-only refund has no quantity and reports nothing.
	 *
	 * @param WC_Order        $order  The order.
	 * @param WC_Order_Refund $refund The refund.
	 * @param bool            $full   Whether a refund with no lines refunds the rest of the order.
	 * @return array
	 */
	private static function refund_lines( WC_Order $order, WC_Order_Refund $refund, $full ) {
		$items    = array();
		$refunded = $refund->get_items();
		if ( $refunded ) {
			foreach ( $refunded as $line ) {
				$original = $order->get_item( (int) $line->get_meta( '_refunded_item_id' ) );
				if ( $original instanceof WC_Order_Item_Product ) {
					$items[] = self::item_line( $original, abs( (int) $line->get_quantity() ) );
				}
			}
			return $items;
		}
		if ( ! $full ) {
			return $items;
		}
		foreach ( self::labelled_items( $order ) as $item ) {
			// The quantity of the earlier refunds; this one has no lines, so it is not in it.
			$rest    = (int) $item->get_quantity() - abs( (int) $order->get_qty_refunded_for_item( $item->get_id() ) );
			$items[] = self::item_line( $item, $rest );
		}
		return $items;
	}

	/**
	 * A report body: the fields, and the lines that the backend accepts. Lines over the limits are
	 * dropped, not the report.
	 *
	 * @param array $fields The fields of the report.
	 * @param array $items  The lines, with null for a line that cannot be reported.
	 * @return array|null Null when no line is left.
	 */
	private static function body( array $fields, array $items ) {
		$items = array_slice( array_values( array_filter( $items ) ), 0, self::MAX_ITEMS );
		while ( $items ) {
			$size = strlen( (string) wp_json_encode( $fields + array( 'items' => $items ) ) );
			if ( $size <= self::MAX_BODY_BYTES ) {
				break;
			}
			array_pop( $items );
		}
		return $items ? $fields + array( 'items' => $items ) : null;
	}

	/**
	 * The order items that carry a label.
	 *
	 * @param WC_Order $order The order.
	 * @return WC_Order_Item_Product[]
	 */
	private static function labelled_items( WC_Order $order ) {
		$items = array();
		foreach ( $order->get_items() as $item ) {
			if ( $item instanceof WC_Order_Item_Product && in_array( $item->get_meta( self::ITEM_META ), self::LABELS, true ) ) {
				$items[] = $item;
			}
		}
		return $items;
	}

	/**
	 * One report line for an order item, or null when it cannot be reported. A quantity over the
	 * limit of the backend is reported at the limit.
	 *
	 * @param WC_Order_Item_Product $item     The order item, with its label.
	 * @param int                   $quantity The quantity to report.
	 * @return array|null
	 */
	private static function item_line( WC_Order_Item_Product $item, $quantity ) {
		$product = wc_get_product( $item->get_product_id() );
		$url     = $product instanceof WC_Product ? self::poster_url( $product ) : '';
		$label   = (string) $item->get_meta( self::ITEM_META );
		if ( '' === $url || $quantity < 1 || ! in_array( $label, self::LABELS, true ) ) {
			return null;
		}
		return self::line( $url, min( $quantity, self::MAX_QUANTITY ), $label );
	}

	/**
	 * One line of a report.
	 *
	 * @param string $url      The poster URL.
	 * @param int    $quantity The quantity.
	 * @param string $label    The label.
	 * @return array|null Null when the URL is over the limit of the backend.
	 */
	private static function line( $url, $quantity, $label ) {
		// Characters that the URI parser of the backend refuses, which an image URL can hold.
		$url = preg_replace_callback(
			'/[\s|^{}`"<>\\\\]/',
			static function ( $matches ) {
				return rawurlencode( $matches[0] );
			},
			$url
		);
		if ( strlen( $url ) > self::MAX_URL_LENGTH ) {
			return null;
		}
		return array(
			'posterUrl' => $url,
			'quantity'  => $quantity,
			'label'     => $label,
		);
	}

	/**
	 * The poster URL the mount uses for the product, or ''.
	 *
	 * @param WC_Product $product   The product.
	 * @param bool       $live_only Only for a product that shows a button now.
	 * @return string
	 */
	private static function poster_url( WC_Product $product, $live_only = false ) {
		$status = SeeOnWall_Product_Status::resolve( $product );
		if ( $live_only && SeeOnWall_Product_Status::LIVE !== $status['verdict'] ) {
			return '';
		}
		return isset( $status['image']['url'] ) ? (string) $status['image']['url'] : '';
	}

	/**
	 * Queue one report with Action Scheduler, which WooCommerce bundles. Never sent in the
	 * shopper's request: that would put a remote call into the checkout.
	 *
	 * @param array $args  The arguments of {@see self::send()}.
	 * @param int   $delay Seconds to wait first, or 0.
	 */
	private static function queue( array $args, $delay = 0 ) {
		if ( $delay > 0 && function_exists( 'as_schedule_single_action' ) ) {
			as_schedule_single_action( time() + $delay, self::SEND_ACTION, $args, 'seeonwall' );
		} elseif ( function_exists( 'as_enqueue_async_action' ) ) {
			as_enqueue_async_action( self::SEND_ACTION, $args, 'seeonwall' );
		}
	}

	/**
	 * The answer for a store that has no token.
	 *
	 * @return WP_REST_Response
	 */
	private static function not_connected() {
		return new WP_REST_Response( array( 'message' => __( 'Not connected to seeonwall.com.', 'seeonwall-for-woocommerce' ) ), 400 );
	}
}
