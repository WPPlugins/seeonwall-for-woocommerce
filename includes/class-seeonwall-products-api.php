<?php
/**
 * The Products tab of the settings screen: every product with its storefront verdict, from
 * one REST route (ADR 208).
 *
 * The products list of WooCommerce answers "which products have a button" one page at a time,
 * among twelve other columns. A poster shop with a thousand products wants the count — how
 * many are live, how many have no size — and a list of the ones that are not, which the
 * WooCommerce list cannot filter on, since the verdict is derived and not stored.
 *
 * The verdict is derived per product, and deriving it for a thousand products walks a
 * thousand product records and their variations. That is too slow for one request and too
 * slow to repeat on every page load, so it is done once into an index — a map of product id
 * to verdict — built in chunks across the summary requests the tab polls with, kept in a
 * transient, and thrown away whenever a product or a relevant setting changes. The list
 * itself never needs the index except to filter by verdict; a page of twenty products
 * resolves fresh on every request, so what a row says is always what the storefront says.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * REST routes behind the Products tab, and the verdict index they share.
 */
class SeeOnWall_Products_Api {

	/** Where the verdict index is kept between requests. */
	const INDEX_TRANSIENT = 'seeonwall_product_index';

	/**
	 * How long an index is kept before it is rebuilt anyway. The product and settings hooks
	 * keep the index correct. This limit is only for changes that go around those hooks, such as
	 * an import that writes to the database directly. A short limit makes a large catalogue scan
	 * again on each visit to the Overview tab.
	 */
	const INDEX_TTL = DAY_IN_SECONDS;

	/** Held by the request resolving a chunk, so two polls do not resolve the same one. */
	const LOCK_TRANSIENT = 'seeonwall_product_index_lock';

	/** Longer than a chunk takes on a slow host, shorter than a merchant's patience. */
	const LOCK_TTL = 60;

	/** How many products one summary request resolves before answering. */
	const CHUNK = 500;

	/**
	 * The time after which a summary request stops resolving and answers. On a slow host 500
	 * products can take longer than the PHP time limit, and a request that is stopped saves
	 * nothing. Public and not a constant, so that a test can set it to zero.
	 *
	 * @var float
	 */
	public static $chunk_seconds = 5.0;

	/**
	 * The part of the PHP memory limit after which a summary request stops resolving. Each
	 * resolved product stays in the object cache of the request, about 70 KB. Public and not a
	 * constant, so that a test can set it to zero.
	 *
	 * @var float
	 */
	public static $chunk_memory_share = 0.5;

	/**
	 * The value this request wrote into the lock, or null when it holds no lock. Unlock deletes
	 * only this value, so a late unlock cannot release the lock of a different request.
	 *
	 * @var string|null
	 */
	private static $lock_token = null;

	/** The most rows one list request returns. */
	const MAX_PER_PAGE = 100;

	/** Maximum number of explicit products in one bulk mutation. */
	const MAX_BULK_PRODUCTS = 100;

	/** The post statuses the tab lists: everything a merchant is working on, not only what is public. */
	const STATUSES = array( 'publish', 'draft', 'pending', 'private' );

	/**
	 * Register the routes and the invalidation hooks.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );

		// A change to one product forgets that product's verdict; a change to a store setting
		// forgets them all. The alternative — a tab that says "Live" about a product the
		// merchant hid a minute ago — is a tab the merchant stops trusting.
		//
		// Variations forget their parent, so they are hooked *before* deletion: once the
		// variation's post is gone, nothing says which product it belonged to.
		foreach ( array(
			'woocommerce_new_product',
			'woocommerce_update_product',
			'woocommerce_delete_product',
			'woocommerce_trash_product',
			'woocommerce_untrash_product',
			'woocommerce_new_product_variation',
			'woocommerce_update_product_variation',
			'woocommerce_before_delete_product_variation',
			'woocommerce_trash_product_variation',
		) as $hook ) {
			add_action( $hook, array( __CLASS__, 'forget_product' ) );
		}
		foreach ( array(
			'update_option_' . SeeOnWall_Button_Settings::OPTION_KEY,
			'add_option_' . SeeOnWall_Button_Settings::OPTION_KEY,
			'update_option_' . SeeOnWall_Connect::OPTION_STORE_TOKEN,
			'add_option_' . SeeOnWall_Connect::OPTION_STORE_TOKEN,
			'delete_option_' . SeeOnWall_Connect::OPTION_STORE_TOKEN,
		) as $hook ) {
			add_action( $hook, array( __CLASS__, 'flush_index' ) );
		}

		// The `targeted` mode reads the categories and tags (ADR 361). A product that gets other
		// terms forgets its verdict. SeeOnWall_Product_Status forgets all when a category moves.
		add_action(
			'set_object_terms',
			function ( $object_id, $terms, $tt_ids, $taxonomy ) {
				if ( SeeOnWall_Product_Status::reads_terms( $taxonomy ) ) {
					self::forget_product( $object_id );
				}
			},
			10,
			4
		);
	}

	/**
	 * Register `seeonwall/v1/products`, `/products/summary`, `/products/{id}/preview`,
	 * `/products/{id}/panel`, `/products/{id}/try-it` and `/try-it/session`.
	 */
	public static function register_routes() {
		register_rest_route(
			'seeonwall/v1',
			'/products',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_list' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				'args'                => array(
					'page'             => array(
						'type'    => 'integer',
						'default' => 1,
						'minimum' => 1,
					),
					'per_page'         => array(
						'type'    => 'integer',
						'default' => 20,
						'minimum' => 1,
						'maximum' => self::MAX_PER_PAGE,
					),
					'search'           => array(
						'type'    => 'string',
						'default' => '',
					),
					'status'           => array(
						'type'    => 'string',
						'default' => '',
						'enum'    => array_merge( array( '', SeeOnWall_Product_Status::LIVE ), SeeOnWall_Product_Status::REASONS ),
					),
					'dimension_filter' => array(
						'type'    => 'string',
						'default' => 'all',
						'enum'    => array( 'all', 'has', 'missing' ),
					),
					'dimension'        => array(
						'type'    => 'string',
						'default' => '',
					),
				),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/summary',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_summary' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/(?P<id>\d+)/preview',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_preview' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/(?P<id>\d+)/panel',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_panel' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_panel_save' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/(?P<id>\d+)/try-it',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_try_it' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/try-it/session',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_try_it_session' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/dimensions/bulk',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_bulk_dimensions' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/inset/bulk',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_bulk_inset' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/preview/bulk',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_bulk_preview' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/frames/bulk',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_bulk_frames' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/products/print/bulk',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_bulk_print' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/frame-presets/names',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_frame_names' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);
	}

	/**
	 * POST /products/preview/bulk — switch the wall preview on or off across selected products.
	 *
	 * The same shape as {@see self::handle_bulk_dimensions()}: every target is validated before
	 * the first write, and `dryRun` returns the outcome the merchant confirms so what they
	 * review is computed by the code that does the work.
	 *
	 * Nothing is skipped here, unless `onlyUnset` asks for it. Unlike a dimension list, which
	 * variations can outrank, the per-product switch answers for the product whatever its
	 * variations carry. With `onlyUnset`, a product that has a decision of its own is skipped
	 * and keeps it: Auto setup switches on the products it approves, but not a product that
	 * the merchant switched off (ADR 311). In the `targeted` mode it also skips a product in
	 * the chosen categories or tags: it has the button already, and it keeps following the
	 * terms (ADR 361).
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_bulk_preview( WP_REST_Request $request ) {
		$body    = (array) $request->get_json_params();
		$ids     = isset( $body['productIds'] ) && is_array( $body['productIds'] ) ? array_values( array_unique( array_map( 'absint', $body['productIds'] ) ) ) : array();
		$state   = isset( $body['state'] ) && is_scalar( $body['state'] ) ? (string) $body['state'] : '';
		$dry_run = ! empty( $body['dryRun'] );
		$unset   = ! empty( $body['onlyUnset'] );

		if ( ! $ids || count( $ids ) > self::MAX_BULK_PRODUCTS ) {
			return new WP_REST_Response( array( 'message' => __( 'Select between 1 and 100 products.', 'seeonwall-for-woocommerce' ) ), 400 );
		}
		// '' is a value, not a missing one: it clears the per-product decision and hands the
		// product back to the store setting.
		if ( ! in_array( $state, array( '', 'yes', 'no' ), true ) ) {
			return new WP_REST_Response( array( 'message' => __( 'Choose a valid wall preview state.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		$products = array();
		foreach ( $ids as $id ) {
			$product = wc_get_product( $id );
			if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
				return new WP_REST_Response( array( 'message' => __( 'Every selected item must be an existing parent product.', 'seeonwall-for-woocommerce' ) ), 400 );
			}
			$products[] = $product;
		}

		$results  = array();
		$counts   = array(
			'changed'   => 0,
			'unchanged' => 0,
			'skipped'   => 0,
		);
		$settings = SeeOnWall_Button_Settings::get();
		foreach ( $products as $product ) {
			$current = SeeOnWall_Product_Meta::enabled( $product );
			$follows = $unset && 'targeted' === $settings['attachmentMode'] && SeeOnWall_Product_Status::targeted( $product, $settings );
			$outcome = $current === $state ? 'unchanged' : ( $unset && ( '' !== $current || $follows ) ? 'skipped' : 'changed' );
			++$counts[ $outcome ];

			if ( 'changed' === $outcome && ! $dry_run ) {
				SeeOnWall_Product_Meta::set_enabled( $product, $state );
				$product->save();
			}

			$results[] = array(
				'id'      => $product->get_id(),
				'name'    => $product->get_name(),
				'current' => $current,
				'result'  => $state,
				'outcome' => $outcome,
			);
		}

		return new WP_REST_Response( array_merge( $counts, array( 'results' => $results ) ), 200 );
	}

	/**
	 * POST /products/frames/bulk — set the frames that the shopper can pick (ADR 282) on many
	 * products.
	 *
	 * The same shape as {@see self::handle_bulk_preview()}. The values go through the sanitisers
	 * of the product tab, so the rules are the same: the size flag needs a list that names a
	 * frame. An empty list deletes both metas, and the products then follow the shop setting.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_bulk_frames( WP_REST_Request $request ) {
		$body    = (array) $request->get_json_params();
		$ids     = isset( $body['productIds'] ) && is_array( $body['productIds'] ) ? array_values( array_unique( array_map( 'absint', $body['productIds'] ) ) ) : array();
		$raw     = isset( $body['frameOptions'] ) && is_string( $body['frameOptions'] ) ? $body['frameOptions'] : '';
		$fit     = isset( $body['sizeIncluded'] ) && 'yes' === $body['sizeIncluded'] ? 'yes' : '';
		$dry_run = ! empty( $body['dryRun'] );

		if ( ! $ids || count( $ids ) > self::MAX_BULK_PRODUCTS ) {
			return new WP_REST_Response( array( 'message' => __( 'Select between 1 and 100 products.', 'seeonwall-for-woocommerce' ) ), 400 );
		}
		$options = SeeOnWall_Product_Meta::sanitize_frame_options( $raw );
		if ( '' !== trim( $raw ) && '' === $options ) {
			return new WP_REST_Response( array( 'message' => __( 'Choose a valid list of frames.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		$products = array();
		foreach ( $ids as $id ) {
			$product = wc_get_product( $id );
			if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
				return new WP_REST_Response( array( 'message' => __( 'Every selected item must be an existing parent product.', 'seeonwall-for-woocommerce' ) ), 400 );
			}
			$products[] = $product;
		}

		$results = array();
		$counts  = array(
			'changed'   => 0,
			'unchanged' => 0,
			'skipped'   => 0,
		);
		foreach ( $products as $product ) {
			$current = array(
				'options' => SeeOnWall_Product_Meta::frame_options( $product ),
				'fit'     => SeeOnWall_Product_Meta::frame_size_included( $product ) ? 'yes' : '',
			);
			// The sanitisers decide the result, so the review shows what the save stores.
			SeeOnWall_Product_Meta::set_frame_options( $product, $options );
			SeeOnWall_Product_Meta::set_frame_size_included( $product, $fit );
			$result  = array(
				'options' => SeeOnWall_Product_Meta::frame_options( $product ),
				'fit'     => SeeOnWall_Product_Meta::frame_size_included( $product ) ? 'yes' : '',
			);
			$outcome = $current === $result ? 'unchanged' : 'changed';
			++$counts[ $outcome ];

			if ( 'changed' === $outcome && ! $dry_run ) {
				$product->save();
			}

			$results[] = array(
				'id'      => $product->get_id(),
				'name'    => $product->get_name(),
				'current' => $current,
				'result'  => $result,
				'outcome' => $outcome,
			);
		}

		return new WP_REST_Response( array_merge( $counts, array( 'results' => $results ) ), 200 );
	}

	/**
	 * POST /products/print/bulk — set the depth and the sides of the print (ADR 341 section 14)
	 * on many products.
	 *
	 * The same shape as {@see self::handle_bulk_frames()}. Each product gets both values. An
	 * empty depth deletes the depth (a paper print), and empty sides delete the sides, so the
	 * product follows the shop setting.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_bulk_print( WP_REST_Request $request ) {
		$body    = (array) $request->get_json_params();
		$ids     = isset( $body['productIds'] ) && is_array( $body['productIds'] ) ? array_values( array_unique( array_map( 'absint', $body['productIds'] ) ) ) : array();
		$depth   = isset( $body['depth'] ) && is_scalar( $body['depth'] ) ? trim( (string) $body['depth'] ) : '';
		$edge    = isset( $body['edge'] ) && is_scalar( $body['edge'] ) ? trim( (string) $body['edge'] ) : '';
		$dry_run = ! empty( $body['dryRun'] );

		if ( ! $ids || count( $ids ) > self::MAX_BULK_PRODUCTS ) {
			return new WP_REST_Response( array( 'message' => __( 'Select between 1 and 100 products.', 'seeonwall-for-woocommerce' ) ), 400 );
		}
		if ( '' !== $depth && '' === SeeOnWall_Product_Meta::sanitize_print_depth( $depth ) ) {
			return new WP_REST_Response( array( 'message' => __( 'The depth must be more than 0 and at most 10 cm.', 'seeonwall-for-woocommerce' ) ), 400 );
		}
		if ( '' !== $edge && '' === SeeOnWall_Product_Meta::sanitize_print_edge( $edge ) ) {
			return new WP_REST_Response( array( 'message' => __( 'Choose valid sides of the print.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		$products = array();
		foreach ( $ids as $id ) {
			$product = wc_get_product( $id );
			if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
				return new WP_REST_Response( array( 'message' => __( 'Every selected item must be an existing parent product.', 'seeonwall-for-woocommerce' ) ), 400 );
			}
			$products[] = $product;
		}

		$results = array();
		$counts  = array(
			'changed'   => 0,
			'unchanged' => 0,
			'skipped'   => 0,
		);
		foreach ( $products as $product ) {
			$current = array(
				'depth' => SeeOnWall_Product_Meta::print_depth( $product ),
				'edge'  => SeeOnWall_Product_Meta::print_edge( $product ),
			);
			SeeOnWall_Product_Meta::set_print( $product, $depth, $edge );
			$result  = array(
				'depth' => SeeOnWall_Product_Meta::print_depth( $product ),
				'edge'  => SeeOnWall_Product_Meta::print_edge( $product ),
			);
			$outcome = $current === $result ? 'unchanged' : 'changed';
			++$counts[ $outcome ];

			if ( 'changed' === $outcome && ! $dry_run ) {
				$product->save();
			}

			$results[] = array(
				'id'      => $product->get_id(),
				'name'    => $product->get_name(),
				'current' => $current,
				'result'  => $result,
				'outcome' => $outcome,
			);
		}

		return new WP_REST_Response( array_merge( $counts, array( 'results' => $results ) ), 200 );
	}

	/**
	 * GET /frame-presets/names — the published frames of the shop, from the cache: key and name.
	 *
	 * `known` is false while the plugin has not read the catalogue yet. The bulk editor then
	 * waits, because an empty list would then be wrong.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_frame_names() {
		return new WP_REST_Response(
			array(
				'presets' => SeeOnWall_Frame_Presets::catalogue(),
				'known'   => SeeOnWall_Frame_Presets::is_known(),
			),
			200
		);
	}

	/**
	 * GET /products — one page of products with their verdicts.
	 *
	 * Without a verdict filter this is a plain paged query, resolved fresh for the page. With
	 * one, the index says which ids qualify, and the page is cut from those.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_list( WP_REST_Request $request ) {
		$page      = max( 1, (int) $request->get_param( 'page' ) );
		$per_page  = min( self::MAX_PER_PAGE, max( 1, (int) $request->get_param( 'per_page' ) ) );
		$search    = trim( (string) $request->get_param( 'search' ) );
		$status    = (string) $request->get_param( 'status' );
		$filter    = (string) $request->get_param( 'dimension_filter' );
		$dimension = self::dimension_key( $request->get_param( 'dimension' ) );

		if ( in_array( $filter, array( 'has', 'missing' ), true ) && ! $dimension ) {
			return new WP_REST_Response( array( 'message' => __( 'Enter a valid width and height for this filter.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		if ( '' === $status && 'all' === $filter ) {
			$query = wc_get_products(
				array(
					'status'   => self::STATUSES,
					'limit'    => $per_page,
					'page'     => $page,
					'paginate' => true,
					'orderby'  => 'date',
					'order'    => 'DESC',
					's'        => $search,
				)
			);

			return self::page_response( self::rows( $query->products ), (int) $query->total, (int) $query->max_num_pages, $page );
		}

		$index = self::index( true );
		if ( ! $index['complete'] ) {
			return new WP_REST_Response(
				array(
					'code'    => 'indexing',
					'message' => __( 'Still checking your products — try again in a moment.', 'seeonwall-for-woocommerce' ),
				),
				409
			);
		}

		$ids = array();
		foreach ( $index['ids'] as $id ) {
			$status_match    = '' === $status || ( isset( $index['verdicts'][ $id ] ) && $status === $index['verdicts'][ $id ] );
			$dimension_match = true;
			if ( 'has' === $filter ) {
				$dimension_match = isset( $index['dimensions'][ $id ][ $dimension ] );
			} elseif ( 'missing' === $filter ) {
				$dimension_match = ! isset( $index['dimensions'][ $id ][ $dimension ] );
			}
			if ( $status_match && $dimension_match ) {
				$ids[] = (int) $id;
			}
		}

		if ( ! $ids ) {
			return self::page_response( array(), 0, 1, $page );
		}

		if ( '' !== $search ) {
			// The database cuts the page: the qualifying ids go in as the candidate set, the
			// search narrows them, and only the twenty rows of this page come back. Loading
			// every match to intersect in PHP would cost a page of a thousand-product store
			// a thousand-row query for each of its pages.
			$query = wc_get_products(
				array(
					'status'   => self::STATUSES,
					'include'  => $ids,
					'orderby'  => 'include',
					's'        => $search,
					'limit'    => $per_page,
					'page'     => $page,
					'paginate' => true,
				)
			);

			return self::page_response( self::rows( $query->products ), (int) $query->total, max( 1, (int) $query->max_num_pages ), $page );
		}

		$total = count( $ids );
		$pages = max( 1, (int) ceil( $total / $per_page ) );
		$slice = array_slice( $ids, ( $page - 1 ) * $per_page, $per_page );

		return self::page_response( self::rows( array_map( 'wc_get_product', $slice ) ), $total, $pages, $page );
	}

	/**
	 * One page of products, in the shape every path through {@see self::handle_list()} returns.
	 *
	 * Written once because the three paths differ only in how they find the products and count
	 * them — built four times, a field could be spelled differently on the path nobody reads.
	 *
	 * @param array $items Rows already through {@see self::row()}.
	 * @param int   $total Products matching the whole query, not just this page.
	 * @param int   $pages Number of pages that total covers.
	 * @param int   $page  The page being returned.
	 * @return WP_REST_Response
	 */
	private static function page_response( array $items, $total, $pages, $page ) {
		return new WP_REST_Response(
			array(
				'items'         => $items,
				'total'         => (int) $total,
				'pages'         => (int) $pages,
				'page'          => (int) $page,
				// Whether the store shows the fast wall preview at all (ADR 176). The per-row
				// answer below means nothing to a merchant who has not switched a listing on,
				// so the column is not shown at all until one is.
				'fastPreviewOn' => SeeOnWall_Catalogue_Preview::is_active(),
			),
			200
		);
	}

	/**
	 * Resolve a list of products into rows, skipping anything that is no longer a product.
	 *
	 * The index path passes ids through wc_get_product(), which returns false for a product
	 * deleted since the index was built, so the guard earns its place on every path.
	 *
	 * @param array $products Products, or the falsey results of looking some up.
	 * @return array
	 */
	private static function rows( array $products ) {
		$rows = array();
		foreach ( $products as $product ) {
			if ( $product instanceof WC_Product ) {
				$rows[] = self::row( $product );
			}
		}
		return $rows;
	}

	/**
	 * GET /products/summary — the counts per verdict, building the index one chunk at a time.
	 *
	 * The tab polls this until `complete` is true, and shows the counts so far meanwhile. One
	 * chunk per request keeps every request short on a host with a low execution limit; the
	 * cost of a thousand products is then spread over two quick requests. A chunk also stops
	 * after `$chunk_seconds`, so a slow host makes more requests, not longer ones.
	 *
	 * With `advance=0` the request reads the index and resolves nothing. Since 2.4.0 no screen
	 * of the plugin sends it: the Overview tab scans too.
	 *
	 * @param WP_REST_Request $request The request, with an optional `advance` query parameter.
	 * @return WP_REST_Response
	 */
	public static function handle_summary( WP_REST_Request $request ) {
		$index = self::index( '0' !== (string) $request->get_param( 'advance' ) );

		$counts = array_fill_keys( array_merge( array( SeeOnWall_Product_Status::LIVE ), SeeOnWall_Product_Status::REASONS ), 0 );
		foreach ( $index['verdicts'] as $verdict ) {
			if ( isset( $counts[ $verdict ] ) ) {
				++$counts[ $verdict ];
			}
		}

		return new WP_REST_Response(
			array(
				'complete' => $index['complete'],
				'scanned'  => count( $index['verdicts'] ),
				'total'    => count( $index['ids'] ),
				'counts'   => $counts,
			),
			200
		);
	}

	/**
	 * POST /products/{id}/preview — set the preview state of one product from the tab.
	 *
	 * The one per-product setting that makes sense from a list, the same one quick edit and
	 * bulk edit carry. Everything else is a job for the product's own tab, which the row links to.
	 *
	 * @param WP_REST_Request $request The request, with `enabled` in its body.
	 * @return WP_REST_Response
	 */
	public static function handle_preview( WP_REST_Request $request ) {
		$product = wc_get_product( (int) $request->get_param( 'id' ) );
		if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
			return new WP_REST_Response( null, 404 );
		}

		$body    = (array) $request->get_json_params();
		$enabled = isset( $body['enabled'] ) && is_scalar( $body['enabled'] ) ? (string) $body['enabled'] : '';

		SeeOnWall_Product_Meta::set_enabled( $product, $enabled );
		// $product->save() fires woocommerce_update_product, which flushes the index; the row
		// below is resolved fresh.
		$product->save();

		return new WP_REST_Response( self::row( wc_get_product( $product->get_id() ) ), 200 );
	}

	/**
	 * GET /products/{id}/panel — what the product tab is drawn from, for the quick edit on the
	 * Products tab.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_panel( WP_REST_Request $request ) {
		$product = wc_get_product( (int) $request->get_param( 'id' ) );
		if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
			return new WP_REST_Response( null, 404 );
		}
		return new WP_REST_Response( SeeOnWall_Product_Panel::script_data( $product ), 200 );
	}

	/**
	 * POST /products/{id}/panel — save the fields of one quick-edit section, and answer with
	 * the row as the storefront now sees it.
	 *
	 * The body carries the field keys of script_data()['fields']. A key that is not in the body
	 * is not changed, see SeeOnWall_Product_Panel::apply().
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_panel_save( WP_REST_Request $request ) {
		$product = wc_get_product( (int) $request->get_param( 'id' ) );
		if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
			return new WP_REST_Response( null, 404 );
		}

		$body   = (array) $request->get_json_params();
		$fields = array();
		foreach ( array( 'enabled', 'imageId', 'imageUrl', 'inset', 'sizes', 'mat', 'matColor' ) as $key ) {
			if ( isset( $body[ $key ] ) && is_scalar( $body[ $key ] ) ) {
				$fields[ $key ] = sanitize_text_field( (string) $body[ $key ] );
			}
		}

		SeeOnWall_Product_Panel::apply( $product, $fields );
		// $product->save() fires woocommerce_update_product, which flushes the index.
		$product->save();

		return new WP_REST_Response( self::row( wc_get_product( $product->get_id() ) ), 200 );
	}

	/**
	 * GET /products/{id}/try-it — the visualizer URL parameters of one product, for the
	 * preview the merchant opens from the Products tab.
	 *
	 * The same facts as the storefront button ({@see SeeOnWall_Catalogue_Preview::poster_params()}),
	 * with the size in centimetres for the session. A product with no image or no known size has
	 * no preview: 422.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_try_it( WP_REST_Request $request ) {
		$product = wc_get_product( (int) $request->get_param( 'id' ) );
		if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
			return new WP_REST_Response( null, 404 );
		}

		$size   = SeeOnWall_Product_Status::resolve( $product )['size'];
		$first  = count( $size['sizes'] ) > 0
			? array( $size['sizes'][0]['w'], $size['sizes'][0]['h'] )
			: array( $size['widthCm'], $size['heightCm'] );
		$params = SeeOnWall_Catalogue_Preview::poster_params( $product );
		if ( '' === (string) $params['posterUrl'] || ! $first[0] || ! $first[1] ) {
			return new WP_REST_Response( null, 422 );
		}

		$query = array(
			'shopId'         => SeeOnWall_Connect::get_shop_id(),
			'posterWidthCm'  => SeeOnWall_Size_Parser::format_number( $first[0] ),
			'posterHeightCm' => SeeOnWall_Size_Parser::format_number( $first[1] ),
		);
		foreach ( array( 'posterUrl', 'posterTitle', 'posterSizes', 'sizeUnit', 'posterInset', 'posterMat', 'posterMatColor', 'posterFit', 'framePreset', 'productPageUrl' ) as $key ) {
			if ( isset( $params[ $key ] ) ) {
				$query[ $key ] = $params[ $key ];
			}
		}
		// The try-it preview offers the frames that the storefront offers (ADR 282).
		$frame_options = SeeOnWall_Product_Meta::frame_options( $product );
		if ( '' !== $frame_options ) {
			$query['frameOptions'] = SeeOnWall_Product_Meta::frame_size_included( $product )
				? (string) wp_json_encode(
					array(
						'options'           => json_decode( $frame_options ),
						'sizeIncludesFrame' => true,
					),
					JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
				)
				: $frame_options;
		}

		return new WP_REST_Response(
			array(
				'embedUrl' => seeonwall_api_base_url() . '/visualizer/embed',
				'query'    => $query,
			),
			200
		);
	}

	/**
	 * POST /try-it/session — a preview session the merchant owns, from the backend.
	 *
	 * @param WP_REST_Request $request The request, with `posterWidthCm` and `posterHeightCm`.
	 * @return WP_REST_Response
	 */
	public static function handle_try_it_session( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return new WP_REST_Response( null, 400 );
		}
		$body   = (array) $request->get_json_params();
		$result = SeeOnWall_Api::post_authed(
			'/api/woocommerce/try-it/session',
			array(
				'posterWidthCm'  => isset( $body['posterWidthCm'] ) ? (float) $body['posterWidthCm'] : null,
				'posterHeightCm' => isset( $body['posterHeightCm'] ) ? (float) $body['posterHeightCm'] : null,
			),
			$token
		);
		if ( is_wp_error( $result ) ) {
			return new WP_REST_Response( null, SeeOnWall_Api::status_of( $result ) );
		}
		return new WP_REST_Response( $result, 200 );
	}

	/**
	 * One product as the tab shows it.
	 *
	 * @param WC_Product $product The product.
	 * @return array
	 */
	public static function row( WC_Product $product ) {
		$status = SeeOnWall_Product_Status::resolve( $product );
		// Show the image the preview uses. If it has no attachment (no image, or a typed URL), show
		// the product image: a typed URL has no thumbnail size, and the full image is too large for a row.
		$image_id = $status['image']['id'] ? $status['image']['id'] : (int) $product->get_image_id();
		$thumb    = $image_id ? wp_get_attachment_image_url( $image_id, 'thumbnail' ) : '';

		return array(
			'id'              => $product->get_id(),
			'name'            => $product->get_name(),
			'type'            => $product->get_type(),
			'postStatus'      => $product->get_status(),
			'editUrl'         => add_query_arg( 'seeonwall', '1', get_edit_post_link( $product->get_id(), 'raw' ) ),
			'permalink'       => $product->get_permalink(),
			'thumb'           => $thumb ? $thumb : '',
			'verdict'         => $status['verdict'],
			'reason'          => $status['reason'],
			'label'           => SeeOnWall_Product_Status::label( $status ),
			'enabled'         => $status['enabled'],
			'image'           => $status['image']['source'],
			'imageAspect'     => self::image_aspect( $status ),
			'missingSizes'    => self::missing_sizes( $product, $status ),
			'size'            => array(
				'source'    => $status['size']['source'],
				'sizesFrom' => $status['size']['sizesFrom'],
				'widthCm'   => $status['size']['widthCm'],
				'heightCm'  => $status['size']['heightCm'],
				'sizes'     => $status['size']['sizes'],
				'unit'      => $status['size']['unit'],
			),
			// Whether a card opens this product in the fast wall preview (ADR 239). The
			// storefront's own gate, asked here, so the table cannot describe a rule the
			// cards do not follow.
			'fastPreview'     => SeeOnWall_Catalogue_Preview::is_eligible( $product ),
			'declaredSizes'   => SeeOnWall_Product_Meta::sizes( $product ),
			'presetCandidate' => SeeOnWall_Product_Status::preset_candidate( $product ),
			// The image the preview shows, for the mockup match on the Products page. The match
			// reads pixels, so it gets a downscaled rendition. 'medium' keeps the aspect ratio;
			// 'thumbnail' is cropped.
			'poster'          => array(
				'id'      => $status['image']['id'],
				'scanUrl' => self::scan_url( $status['image'] ),
				'inset'   => $status['insetApplies'] ? SeeOnWall_Button_Settings::sanitize_inset( $status['inset'] ) : '',
			),
			'frame'           => array(
				'source'  => $status['frame']['source'],
				// The names to show for the keys. Only the column shows them.
				'name'    => '' === $status['frame']['name'] ? '' : SeeOnWall_Frame_Presets::label( $status['frame']['name'] ),
				'names'   => array_map( array( 'SeeOnWall_Frame_Presets', 'label' ), $status['frame']['names'] ),
				// The frames ticked on the SeeOnWall tab (ADR 282), for the column when no attribute names one.
				'options' => SeeOnWall_Product_Meta::frame_options( $product ),
			),
			// The mat in centimetres, so the size checks compare the image to the opening it fills.
			'mat'             => SeeOnWall_Product_Meta::snippet_mat( $product ),
		);
	}

	/**
	 * A small rendition of the poster image, or the image URL when there is no attachment.
	 *
	 * @param array $image The `image` part of SeeOnWall_Product_Status::resolve().
	 * @return string
	 */
	public static function scan_url( array $image ) {
		if ( $image['id'] ) {
			$url = wp_get_attachment_image_url( $image['id'], 'medium' );
			if ( $url ) {
				return $url;
			}
		}
		return $image['url'];
	}

	/**
	 * POST /products/inset/bulk — set one artwork inset on many products (ADR 267).
	 *
	 * The Products page finds the products whose image comes from the same mockup template,
	 * and sends each id with the image id and the scan URL it measured. A product whose image
	 * changed after that, or that was deleted, is skipped. An inset is only used when the image is declared on the SeeOnWall tab
	 * (ADR 092), so a product that shows its gallery image gets that image declared too.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_bulk_inset( WP_REST_Request $request ) {
		$body  = (array) $request->get_json_params();
		$items = isset( $body['items'] ) && is_array( $body['items'] ) ? $body['items'] : array();
		$inset = SeeOnWall_Button_Settings::sanitize_inset( isset( $body['inset'] ) ? $body['inset'] : '' );

		if ( ! $items || count( $items ) > self::MAX_BULK_PRODUCTS ) {
			return new WP_REST_Response( array( 'message' => __( 'Select between 1 and 100 products.', 'seeonwall-for-woocommerce' ) ), 400 );
		}
		if ( '' === $inset ) {
			return new WP_REST_Response( array( 'message' => __( 'The artwork area is not valid.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		// One entry per product. The last entry for an id wins.
		$expected = array();
		foreach ( $items as $item ) {
			if ( is_array( $item ) && isset( $item['id'] ) ) {
				$expected[ absint( $item['id'] ) ] = array(
					isset( $item['imageId'] ) ? absint( $item['imageId'] ) : 0,
					isset( $item['scanUrl'] ) && is_string( $item['scanUrl'] ) ? $item['scanUrl'] : '',
				);
			}
		}

		$changed = 0;
		$skipped = 0;
		foreach ( $expected as $id => list( $image_id, $scan_url ) ) {
			// A product deleted after the scan is skipped like a product whose image changed.
			$product = wc_get_product( $id );
			if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
				++$skipped;
				continue;
			}
			// The id and the URL together: an image declared by URL has the id 0.
			$image = SeeOnWall_Product_Status::resolve( $product )['image'];
			if ( 'none' === $image['source'] || $image['id'] !== $image_id || self::scan_url( $image ) !== $scan_url ) {
				++$skipped;
				continue;
			}
			if ( 'gallery' === $image['source'] ) {
				SeeOnWall_Product_Meta::set_image_id( $product, $image['id'] );
			}
			SeeOnWall_Product_Meta::set_inset( $product, $inset );
			$product->save();
			++$changed;
		}

		return new WP_REST_Response(
			array(
				'changed' => $changed,
				'skipped' => $skipped,
			),
			200
		);
	}

	/**
	 * Width / height of the part of the image the preview shows, or null when it is not known.
	 *
	 * Read from the attachment metadata, so a typed image URL has no aspect here.
	 *
	 * @param array $status The result of SeeOnWall_Product_Status::resolve().
	 * @return float|null
	 */
	public static function image_aspect( array $status ) {
		$meta = $status['image']['id'] ? wp_get_attachment_metadata( $status['image']['id'] ) : false;
		if ( empty( $meta['width'] ) || empty( $meta['height'] ) ) {
			return null;
		}
		$aspect = $meta['width'] / $meta['height'];
		// The stored meta can be written past the plugin, so it is checked again here. The
		// storefront ignores an inset that fails the check, and so does this.
		$inset = $status['insetApplies'] ? SeeOnWall_Button_Settings::sanitize_inset( $status['inset'] ) : '';
		if ( false !== strpos( $inset, ';' ) ) {
			// A set (ADR 297). The size check of each piece is not built yet.
			return null;
		}
		if ( '' !== $inset ) {
			// The inset is "left,top,width,height" in percent of each image side.
			$parts   = array_map( 'floatval', explode( ',', $inset ) );
			$aspect *= $parts[2] / $parts[3];
		}
		return $aspect;
	}

	/**
	 * Whether the sizes come from the variations and one or more of them has no size.
	 *
	 * @param WC_Product $product The product.
	 * @param array      $status  The result of SeeOnWall_Product_Status::resolve().
	 * @return bool
	 */
	private static function missing_sizes( WC_Product $product, array $status ) {
		if ( 'variations' !== $status['size']['source'] ) {
			return false;
		}
		$sized = count( SeeOnWall_Variations::for_product( $product )['map'] );
		return $sized < count( SeeOnWall_Variations::visible( $product ) );
	}

	/**
	 * The verdict index, advanced by one chunk when asked to.
	 *
	 * @param bool $advance Whether to resolve the next chunk before returning.
	 * `enabled`, `images`, `sources` and `published` let the setup wizard compute the verdict
	 * after its changes and count the products that are ready (ADR 320).
	 *
	 * @return array{ids: int[], verdicts: array<int, string>, dimensions: array<int, array<string, bool>>, enabled: array<int, string>, images: array<int, bool>, sources: array<int, string>, published: array<int, bool>, complete: bool, version: string}
	 */
	public static function index( $advance = false ) {
		$index   = get_transient( self::INDEX_TRANSIENT );
		$changed = false;

		// An index of a different plugin version is rebuilt: a new version can give different
		// verdicts, and the index can live for a day.
		if ( ! is_array( $index ) || ! isset( $index['ids'], $index['verdicts'], $index['dimensions'], $index['enabled'], $index['images'], $index['sources'], $index['published'], $index['complete'], $index['version'] )
			|| SEEONWALL_VERSION !== $index['version'] ) {
			$ids     = wc_get_products(
				array(
					'status'  => self::STATUSES,
					'limit'   => -1,
					'return'  => 'ids',
					'orderby' => 'date',
					'order'   => 'DESC',
				)
			);
			$index   = array(
				'ids'        => array_map( 'intval', $ids ),
				'verdicts'   => array(),
				'dimensions' => array(),
				'enabled'    => array(),
				'images'     => array(),
				'sources'    => array(),
				'published'  => array(),
				'complete'   => empty( $ids ),
				'version'    => SEEONWALL_VERSION,
			);
			$changed = true;
		}

		if ( $advance && ! $index['complete'] && self::lock() ) {
			$started = microtime( true );
			$limit   = wp_convert_hr_to_bytes( (string) ini_get( 'memory_limit' ) );
			// No memory limit (-1) means no memory stop.
			$memory  = $limit > 0 ? $limit * self::$chunk_memory_share : PHP_INT_MAX;
			$done    = 0;
			$dropped = array();
			foreach ( $index['ids'] as $id ) {
				if ( isset( $index['verdicts'][ $id ] ) ) {
					continue;
				}
				$product = wc_get_product( $id );
				if ( $product instanceof WC_Product && in_array( $product->get_status(), self::STATUSES, true ) ) {
					$status                     = SeeOnWall_Product_Status::resolve( $product );
					$index['verdicts'][ $id ]   = SeeOnWall_Product_Status::LIVE === $status['verdict'] ? SeeOnWall_Product_Status::LIVE : $status['reason'];
					$index['enabled'][ $id ]    = $status['enabled'];
					$index['images'][ $id ]     = 'none' !== $status['image']['source'];
					$index['sources'][ $id ]    = $status['size']['source'];
					$index['published'][ $id ]  = 'publish' === $product->get_status();
					$index['dimensions'][ $id ] = array();
					foreach ( SeeOnWall_Product_Meta::sizes( $product ) as $size ) {
						$index['dimensions'][ $id ][ SeeOnWall_Size_Parser::size_key( $size['w'], $size['h'] ) ] = true;
					}
				} else {
					// Trashed or deleted since the ids were listed: not a product with no
					// image, a product that is no longer in the catalogue. Leave it out.
					$dropped[] = $id;
				}
				// At least one product each time, so that a slow product cannot stop the scan.
				if ( ++$done >= self::CHUNK || microtime( true ) - $started >= self::$chunk_seconds || memory_get_usage() >= $memory ) {
					break;
				}
			}
			if ( $dropped ) {
				$index['ids'] = array_values( array_diff( $index['ids'], $dropped ) );
			}
			$index['complete'] = count( $index['verdicts'] ) >= count( $index['ids'] );
			$changed           = true;
			self::unlock();
		}

		// Written only when something moved. A complete index polled every few seconds would
		// otherwise have its lifetime renewed on every poll and never be rebuilt on its own.
		if ( $changed ) {
			set_transient( self::INDEX_TRANSIENT, $index, self::INDEX_TTL );
		}
		return $index;
	}

	/**
	 * Apply one reviewed operation to up to 100 parent products, or preview it.
	 *
	 * Every target is resolved and every requested size is validated before the first product is
	 * saved. This keeps a malformed selection from producing a half-applied bulk edit. A
	 * `dryRun` body flag returns the same per-product outcomes and writes nothing, so the
	 * review the merchant confirms is computed by the code that will do the work.
	 *
	 * @param WP_REST_Request $request Request body.
	 * @return WP_REST_Response
	 */
	public static function handle_bulk_dimensions( WP_REST_Request $request ) {
		$body      = (array) $request->get_json_params();
		$ids       = isset( $body['productIds'] ) && is_array( $body['productIds'] ) ? array_values( array_unique( array_map( 'absint', $body['productIds'] ) ) ) : array();
		$operation = isset( $body['operation'] ) ? (string) $body['operation'] : '';
		$dry_run   = ! empty( $body['dryRun'] );

		if ( ! $ids || count( $ids ) > self::MAX_BULK_PRODUCTS ) {
			return new WP_REST_Response( array( 'message' => __( 'Select between 1 and 100 products.', 'seeonwall-for-woocommerce' ) ), 400 );
		}
		if ( ! in_array( $operation, array( 'add', 'replace', 'remove' ), true ) ) {
			return new WP_REST_Response( array( 'message' => __( 'Choose a valid dimension operation.', 'seeonwall-for-woocommerce' ) ), 400 );
		}

		$clean = '';
		$mats  = array();
		if ( 'remove' !== $operation ) {
			$clean = self::requested_sizes( isset( $body['sizes'] ) ? $body['sizes'] : array() );
			$mats  = SeeOnWall_Product_Meta::size_mats( isset( $body['sizes'] ) ? $body['sizes'] : array() );
			if ( null === $mats ) {
				return new WP_REST_Response( array( 'message' => __( 'A mat is too wide for its size, or is not a width or a size.', 'seeonwall-for-woocommerce' ) ), 400 );
			}
			if ( ! $clean ) {
				return new WP_REST_Response( array( 'message' => __( 'Add or replace needs at least one valid dimension.', 'seeonwall-for-woocommerce' ) ), 400 );
			}
		}

		$products = array();
		foreach ( $ids as $id ) {
			$product = wc_get_product( $id );
			if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
				return new WP_REST_Response( array( 'message' => __( 'Every selected item must be an existing parent product.', 'seeonwall-for-woocommerce' ) ), 400 );
			}
			$products[] = $product;
		}

		$results = array();
		$counts  = array(
			'changed'   => 0,
			'unchanged' => 0,
			'skipped'   => 0,
		);
		foreach ( $products as $product ) {
			$current = self::sizes_csv( SeeOnWall_Product_Meta::sizes( $product ) );
			// Nothing is skipped any more: the list outranks the variations, so what is written
			// here is what the preview will draw, on a variable product as much as a simple one.
			// `skipped` stays in the counts, which the screen renders, and stays at zero.
			if ( 'add' === $operation ) {
				$result = SeeOnWall_Product_Meta::sanitize_sizes( trim( $current . ',' . $clean, ',' ) );
			} elseif ( 'replace' === $operation ) {
				$result = $clean;
			} else {
				$result = '';
			}

			// The mats of the typed sizes go into the mat list of the product (ADR 310). A list
			// that would be too long to store is left as it is, and the row says so.
			$mat_current = SeeOnWall_Product_Meta::mat( $product );
			$kept        = SeeOnWall_Product_Meta::parse_sizes( $result );
			$merged      = SeeOnWall_Product_Meta::merge_mat( $mat_current, self::list_mats( $kept, $mats ), $kept );
			$mat_result  = $merged['mat'];
			$reason      = $merged['reason'];

			$outcome = $current === $result && $mat_current === $mat_result ? 'unchanged' : 'changed';
			++$counts[ $outcome ];
			if ( 'changed' === $outcome && ! $dry_run ) {
				SeeOnWall_Product_Meta::set_sizes( $product, $result );
				if ( $mat_current !== $mat_result ) {
					SeeOnWall_Product_Meta::set_mat( $product, $mat_result, SeeOnWall_Product_Meta::mat_color( $product ) );
				}
				$product->save();
			}

			$results[] = array(
				'id'         => $product->get_id(),
				'name'       => $product->get_name(),
				'current'    => SeeOnWall_Product_Meta::parse_sizes( $current ),
				'result'     => $kept,
				'currentMat' => $mat_current,
				'resultMat'  => $mat_result,
				'outcome'    => $outcome,
				'reason'     => $reason,
			);
		}

		return new WP_REST_Response( array_merge( $counts, array( 'results' => $results ) ), 200 );
	}

	/**
	 * Return a canonical filter key for a single store-unit dimension.
	 *
	 * @param mixed $value Raw dimension value.
	 * @return string Canonical key, or an empty string when it is not exactly one dimension.
	 */
	private static function dimension_key( $value ) {
		$raw = is_scalar( $value ) ? (string) $value : '';
		// sanitize_sizes() splits a list on commas, so a decimal comma from a locale that writes
		// 29,7 would give the pair "7x42" instead of one invalid value. A single pair has no comma.
		if ( false !== strpos( $raw, ',' ) ) {
			return '';
		}
		$sizes = SeeOnWall_Product_Meta::parse_sizes( $raw );
		if ( 1 !== count( $sizes ) ) {
			return '';
		}
		return SeeOnWall_Size_Parser::size_key( $sizes[0]['w'], $sizes[0]['h'] );
	}

	/**
	 * The canonical CSV for the REST size array, through the same sanitizer the product fields
	 * use: a pair that is not a positive decimal is dropped, duplicates go, and the list is
	 * capped at {@see SeeOnWall_Product_Meta::MAX_SIZES}.
	 *
	 * @param mixed $sizes REST size objects.
	 * @return string Canonical CSV, or an empty string when nothing survives.
	 */
	private static function requested_sizes( $sizes ) {
		if ( ! is_array( $sizes ) ) {
			return '';
		}
		$parts = array_map( array( 'SeeOnWall_Product_Meta', 'size_object_entry' ), $sizes );
		return SeeOnWall_Product_Meta::sanitize_sizes( implode( ',', $parts ) );
	}

	/**
	 * The sizes of the product's new list that carry a mat (ADR 310), in the form that
	 * {@see SeeOnWall_Product_Meta::merge_mat()} takes. Only the sizes that the list keeps: a
	 * size that sanitize_sizes() drops as a duplicate or over the cap gets no mat. The key is the
	 * size without the label of the merchant, because a mat list takes no label (ADR 284).
	 *
	 * @param array                 $kept The new sizes list of the product, parsed.
	 * @param array<string, string> $mats Mats keyed on the size, from size_mats().
	 * @return array<int, array{key: string, cmW: float, cmH: float, mat: string}>
	 */
	private static function list_mats( array $kept, array $mats ) {
		$out = array();
		foreach ( $kept as $size ) {
			$key = SeeOnWall_Size_Parser::size_key( $size['cmW'], $size['cmH'] );
			if ( isset( $mats[ $key ] ) ) {
				$out[] = array(
					'key' => SeeOnWall_Size_Parser::split_label( $size['written'] )[1],
					'cmW' => $size['cmW'],
					'cmH' => $size['cmH'],
					'mat' => $mats[ $key ],
				);
			}
		}
		return $out;
	}

	/**
	 * The canonical list form of parsed size pairs, each entry as it was written.
	 *
	 * Rebuilt from the numbers this would rewrite every named format on the store into its
	 * centimetres the first time a bulk action touched the product — including the products
	 * the same run reports as unchanged.
	 *
	 * @param array $sizes Parsed sizes.
	 * @return string Canonical CSV.
	 */
	private static function sizes_csv( array $sizes ) {
		$parts = array();
		foreach ( $sizes as $size ) {
			$parts[] = $size['written'];
		}
		return implode( ',', $parts );
	}

	/**
	 * Take the chunk lock, so two summary requests that arrive together do not both resolve the
	 * same chunk and the second overwrite what the first saved.
	 *
	 * Transients are not atomic, so this narrows the window rather than closing it: the
	 * loser of a race that lands inside the read-and-set of the lock itself re-resolves a
	 * chunk and writes the same verdicts again, which costs time and nothing else.
	 *
	 * A request that PHP stops (time or memory limit) releases the lock at shutdown, so the
	 * next poll can continue at once. The lock also expires on its own, for a process that is
	 * killed and runs no shutdown.
	 *
	 * @return bool Whether this request holds the lock.
	 */
	private static function lock() {
		if ( get_transient( self::LOCK_TRANSIENT ) ) {
			return false;
		}
		self::$lock_token = wp_generate_uuid4();
		set_transient( self::LOCK_TRANSIENT, self::$lock_token, self::LOCK_TTL );
		register_shutdown_function(
			static function () {
				self::unlock();
			}
		);
		return true;
	}

	/**
	 * Release the chunk lock, if this request holds it. Safe to call more than once.
	 */
	private static function unlock() {
		if ( null === self::$lock_token ) {
			return;
		}
		if ( get_transient( self::LOCK_TRANSIENT ) === self::$lock_token ) {
			delete_transient( self::LOCK_TRANSIENT );
		}
		self::$lock_token = null;
	}

	/**
	 * Forget the index, so the next summary request starts over.
	 */
	public static function flush_index() {
		delete_transient( self::INDEX_TRANSIENT );
	}

	/**
	 * Forget one product's verdict, so the next summary request resolves it again.
	 *
	 * A variation forgets its parent, since the parent's verdict is what its sizes feed. A
	 * product the index has never seen is added to the front, where the newest products are;
	 * one that is gone is dropped. Nothing else is touched, so a thousand-product index
	 * survives a merchant editing one poster.
	 *
	 * @param int $product_id The product or variation that changed.
	 */
	public static function forget_product( $product_id ) {
		$index = get_transient( self::INDEX_TRANSIENT );
		if ( ! is_array( $index ) || ! isset( $index['ids'], $index['verdicts'], $index['dimensions'] ) ) {
			return;
		}

		$product_id = (int) $product_id;
		$parent_id  = (int) wp_get_post_parent_id( $product_id );
		if ( $parent_id ) {
			$product_id = $parent_id;
		}

		unset( $index['verdicts'][ $product_id ] );
		unset( $index['dimensions'][ $product_id ] );

		$post   = get_post( $product_id );
		$listed = $post instanceof WP_Post && 'product' === $post->post_type && in_array( $post->post_status, self::STATUSES, true );
		$known  = in_array( $product_id, $index['ids'], true );

		if ( $listed && ! $known ) {
			array_unshift( $index['ids'], $product_id );
		} elseif ( ! $listed && $known ) {
			$index['ids'] = array_values( array_diff( $index['ids'], array( $product_id ) ) );
		}

		$index['complete'] = count( $index['verdicts'] ) >= count( $index['ids'] );
		set_transient( self::INDEX_TRANSIENT, $index, self::INDEX_TTL );
	}
}
