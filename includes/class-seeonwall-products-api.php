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

	/** How long an index is trusted before it is rebuilt anyway. */
	const INDEX_TTL = 900;

	/** Held by the request resolving a chunk, so two polls do not resolve the same one. */
	const LOCK_TRANSIENT = 'seeonwall_product_index_lock';

	/** Longer than a chunk takes on a slow host, shorter than a merchant's patience. */
	const LOCK_TTL = 60;

	/** How many products one summary request resolves before answering. */
	const CHUNK = 150;

	/** The most rows one list request returns. */
	const MAX_PER_PAGE = 100;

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
	}

	/**
	 * Register `seeonwall/v1/products`, `/products/summary` and `/products/{id}/preview`.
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
					'page'     => array(
						'type'    => 'integer',
						'default' => 1,
						'minimum' => 1,
					),
					'per_page' => array(
						'type'    => 'integer',
						'default' => 20,
						'minimum' => 1,
						'maximum' => self::MAX_PER_PAGE,
					),
					'search'   => array(
						'type'    => 'string',
						'default' => '',
					),
					'status'   => array(
						'type'    => 'string',
						'default' => '',
						'enum'    => array_merge( array( '', SeeOnWall_Product_Status::LIVE ), SeeOnWall_Product_Status::REASONS ),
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
		$page     = max( 1, (int) $request->get_param( 'page' ) );
		$per_page = min( self::MAX_PER_PAGE, max( 1, (int) $request->get_param( 'per_page' ) ) );
		$search   = trim( (string) $request->get_param( 'search' ) );
		$status   = (string) $request->get_param( 'status' );

		if ( '' === $status ) {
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

			$rows = array();
			foreach ( $query->products as $product ) {
				$rows[] = self::row( $product );
			}

			return new WP_REST_Response(
				array(
					'items' => $rows,
					'total' => (int) $query->total,
					'pages' => (int) $query->max_num_pages,
					'page'  => $page,
				),
				200
			);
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
			if ( isset( $index['verdicts'][ $id ] ) && $status === $index['verdicts'][ $id ] ) {
				$ids[] = $id;
			}
		}

		if ( ! $ids ) {
			return new WP_REST_Response(
				array(
					'items' => array(),
					'total' => 0,
					'pages' => 1,
					'page'  => $page,
				),
				200
			);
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

			$rows = array();
			foreach ( $query->products as $product ) {
				$rows[] = self::row( $product );
			}

			return new WP_REST_Response(
				array(
					'items' => $rows,
					'total' => (int) $query->total,
					'pages' => max( 1, (int) $query->max_num_pages ),
					'page'  => $page,
				),
				200
			);
		}

		$total = count( $ids );
		$pages = max( 1, (int) ceil( $total / $per_page ) );
		$slice = array_slice( $ids, ( $page - 1 ) * $per_page, $per_page );

		$rows = array();
		foreach ( $slice as $id ) {
			$product = wc_get_product( $id );
			if ( $product instanceof WC_Product ) {
				$rows[] = self::row( $product );
			}
		}

		return new WP_REST_Response(
			array(
				'items' => $rows,
				'total' => $total,
				'pages' => $pages,
				'page'  => $page,
			),
			200
		);
	}

	/**
	 * GET /products/summary — the counts per verdict, building the index one chunk at a time.
	 *
	 * The tab polls this until `complete` is true, and shows the counts so far meanwhile. One
	 * chunk per request keeps every request short on a host with a low execution limit; the
	 * cost of a thousand products is then spread over seven quick requests.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_summary() {
		$index = self::index( true );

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
	 * One product as the tab shows it.
	 *
	 * @param WC_Product $product The product.
	 * @return array
	 */
	public static function row( WC_Product $product ) {
		$status = SeeOnWall_Product_Status::resolve( $product );
		$thumb  = $product->get_image_id() ? wp_get_attachment_image_url( (int) $product->get_image_id(), 'thumbnail' ) : '';

		return array(
			'id'         => $product->get_id(),
			'name'       => $product->get_name(),
			'type'       => $product->get_type(),
			'postStatus' => $product->get_status(),
			'editUrl'    => add_query_arg( 'seeonwall', '1', get_edit_post_link( $product->get_id(), 'raw' ) ),
			'permalink'  => $product->get_permalink(),
			'thumb'      => $thumb ? $thumb : '',
			'verdict'    => $status['verdict'],
			'reason'     => $status['reason'],
			'label'      => SeeOnWall_Product_Status::label( $status ),
			'enabled'    => $status['enabled'],
			'image'      => $status['image']['source'],
			'size'       => array(
				'source'    => $status['size']['source'],
				// Whether the row is read from the page, and whether a measurement it passes
				// over exists, so the table can tell the two page modes apart (ADR 231).
				'sizesFrom' => $status['size']['sizesFrom'],
				'ignored'   => $status['size']['ignored'],
				'widthCm'   => $status['size']['widthCm'],
				'heightCm'  => $status['size']['heightCm'],
				'sizes'     => $status['size']['sizes'],
				'unit'      => $status['size']['unit'],
			),
			'frame'      => array(
				'source' => $status['frame']['source'],
				'name'   => $status['frame']['name'],
				'names'  => $status['frame']['names'],
			),
		);
	}

	/**
	 * The verdict index, advanced by one chunk when asked to.
	 *
	 * @param bool $advance Whether to resolve the next chunk before returning.
	 * @return array{ids: int[], verdicts: array<int, string>, complete: bool}
	 */
	public static function index( $advance = false ) {
		$index   = get_transient( self::INDEX_TRANSIENT );
		$changed = false;

		if ( ! is_array( $index ) || ! isset( $index['ids'], $index['verdicts'], $index['complete'] ) ) {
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
				'ids'      => array_map( 'intval', $ids ),
				'verdicts' => array(),
				'complete' => empty( $ids ),
			);
			$changed = true;
		}

		if ( $advance && ! $index['complete'] && self::lock() ) {
			$done    = 0;
			$dropped = array();
			foreach ( $index['ids'] as $id ) {
				if ( isset( $index['verdicts'][ $id ] ) ) {
					continue;
				}
				$product = wc_get_product( $id );
				if ( $product instanceof WC_Product && in_array( $product->get_status(), self::STATUSES, true ) ) {
					$status                   = SeeOnWall_Product_Status::resolve( $product );
					$index['verdicts'][ $id ] = SeeOnWall_Product_Status::LIVE === $status['verdict'] ? SeeOnWall_Product_Status::LIVE : $status['reason'];
				} else {
					// Trashed or deleted since the ids were listed: not a product with no
					// image, a product that is no longer in the catalogue. Leave it out.
					$dropped[] = $id;
				}
				if ( ++$done >= self::CHUNK ) {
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
	 * Take the chunk lock, so two summary requests that arrive together do not both resolve the
	 * same chunk and the second overwrite what the first saved.
	 *
	 * Transients are not atomic, so this narrows the window rather than closing it: the
	 * loser of a race that lands inside the read-and-set of the lock itself re-resolves a
	 * chunk and writes the same verdicts again, which costs time and nothing else. The lock
	 * expires on its own, so a request killed mid-chunk does not stall the index for good.
	 *
	 * @return bool Whether this request holds the lock.
	 */
	private static function lock() {
		if ( get_transient( self::LOCK_TRANSIENT ) ) {
			return false;
		}
		set_transient( self::LOCK_TRANSIENT, time(), self::LOCK_TTL );
		return true;
	}

	/**
	 * Release the chunk lock.
	 */
	private static function unlock() {
		delete_transient( self::LOCK_TRANSIENT );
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
		if ( ! is_array( $index ) || ! isset( $index['ids'], $index['verdicts'] ) ) {
			return;
		}

		$product_id = (int) $product_id;
		$parent_id  = (int) wp_get_post_parent_id( $product_id );
		if ( $parent_id ) {
			$product_id = $parent_id;
		}

		unset( $index['verdicts'][ $product_id ] );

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
