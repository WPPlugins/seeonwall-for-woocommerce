<?php
/**
 * Automatic catalogue preparation (ADR 271): the routes the Products page calls, one per
 * backend call under `/api/woocommerce/catalogue-prep/`, and the route that writes an
 * approved result.
 *
 * The SPA sends product ids only. The image list of each product is made here, so the
 * browser cannot make the backend fetch a URL that is not an image of the product.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * `/seeonwall/v1/catalogue-prep/*` → `/api/woocommerce/catalogue-prep/*`, and
 * `/seeonwall/v1/products/prepare/apply`.
 */
class SeeOnWall_Catalogue_Prep_Api {

	/** Backend path prefix. */
	const BACKEND = '/api/woocommerce/catalogue-prep';

	/** The most images the backend reads per product. */
	const MAX_IMAGES = 10;

	/** The most products in one backend job. */
	const MAX_JOB_PRODUCTS = 2500;

	/** The most products the SPA can name in one request. */
	const MAX_PRODUCTS = 100;

	/** Seconds to wait for `POST analyse`. The backend limit is 90 s. */
	const ANALYSE_TIMEOUT = 100;

	/** Seconds to wait for `POST jobs`, which carries up to 2500 products. */
	const JOB_TIMEOUT = 60;

	/** A job id or an item id. */
	const UUID = '[0-9a-fA-F-]{36}';

	/**
	 * Register the routes.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/**
	 * Register every route of this class.
	 */
	public static function register_routes() {
		$routes = array(
			'/catalogue-prep/quota'          => array( 'GET', 'handle_quota' ),
			'/catalogue-prep/jobs'           => array( 'POST', 'handle_create_job' ),
			'/catalogue-prep/jobs/latest'    => array( 'GET', 'handle_latest_job' ),
			'/catalogue-prep/jobs/(?P<id>' . self::UUID . ')' => array( 'GET', 'handle_job' ),
			'/catalogue-prep/jobs/(?P<id>' . self::UUID . ')/items' => array( 'GET', 'handle_job_items' ),
			'/catalogue-prep/jobs/(?P<id>' . self::UUID . ')/cancel' => array( 'POST', 'handle_cancel_job' ),
			'/catalogue-prep/analyse'        => array( 'POST', 'handle_analyse' ),
			'/catalogue-prep/items/decision' => array( 'POST', 'handle_decision' ),
			'/catalogue-prep/results'        => array( 'POST', 'handle_results' ),
			'/catalogue-prep/results/open'   => array( 'GET', 'handle_open_results' ),
			'/products/prepare/apply'        => array( 'POST', 'handle_apply' ),
		);
		foreach ( $routes as $route => list( $method, $callback ) ) {
			register_rest_route(
				'seeonwall/v1',
				$route,
				array(
					'methods'             => $method,
					'callback'            => array( __CLASS__, $callback ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				)
			);
		}
	}

	/**
	 * GET /catalogue-prep/quota — the backend quota, and `unprepared`: the products that `{all: true}`
	 * can take (see self::candidates()).
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_quota() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return new WP_REST_Response( null, 400 );
		}
		$quota = SeeOnWall_Api::require_fields( SeeOnWall_Api::get_authed( self::BACKEND . '/quota', $token ), array( 'limit', 'remaining' ) );
		if ( is_wp_error( $quota ) ) {
			return self::error( $quota );
		}
		$candidates = self::candidates( $token, 0 );
		if ( is_wp_error( $candidates ) ) {
			return self::error( $candidates );
		}
		$quota['unprepared'] = $candidates['total'];
		return new WP_REST_Response( $quota, 200 );
	}

	/**
	 * POST /catalogue-prep/jobs — `{productIds}` for the selected products, or `{all: true}`
	 * for the products of self::candidates(), at most one job. The quota does not limit the job:
	 * the backend analyses until the quota ends, and products with the mockup of an analysed
	 * product use no quota (ADR 272).
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_create_job( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return new WP_REST_Response( null, 400 );
		}
		$body = (array) $request->get_json_params();

		if ( ! empty( $body['all'] ) ) {
			$quota = SeeOnWall_Api::require_fields( SeeOnWall_Api::get_authed( self::BACKEND . '/quota', $token ), array( 'remaining' ) );
			if ( is_wp_error( $quota ) ) {
				return self::error( $quota );
			}
			$remaining = (int) $quota['remaining'];
			if ( $remaining <= 0 ) {
				// The open items of a running job use the quota too. Then the SPA follows that job.
				$latest = SeeOnWall_Api::get_authed( self::BACKEND . '/jobs/latest', $token );
				$active = ! is_wp_error( $latest ) && isset( $latest['state'] ) && 'running' === $latest['state'];
				return new WP_REST_Response( array( 'code' => $active ? 'catalogue_prep_job_active' : 'catalogue_prep_quota_exceeded' ), 409 );
			}
			$candidates = self::candidates( $token, self::MAX_JOB_PRODUCTS );
			if ( is_wp_error( $candidates ) ) {
				return self::error( $candidates );
			}
			$ids = $candidates['ids'];
		} else {
			$ids = self::product_ids( $body );
			if ( ! $ids ) {
				return new WP_REST_Response( null, 400 );
			}
		}

		// Up to 2500 products and their images are read here, and the backend can take 60 s.
		wc_set_time_limit( self::JOB_TIMEOUT + 60 );
		// One query for all posts and their meta, in place of one or more per product.
		_prime_post_caches( $ids );

		$products = array();
		foreach ( $ids as $id ) {
			$product = self::backend_product( wc_get_product( $id ) );
			if ( $product ) {
				$products[] = $product;
			}
		}
		if ( ! $products ) {
			return new WP_REST_Response( null, 400 );
		}

		$result = SeeOnWall_Api::post_authed( self::BACKEND . '/jobs', array( 'products' => $products ), $token, self::JOB_TIMEOUT );
		return is_wp_error( $result ) ? self::error( $result ) : new WP_REST_Response( $result, 201 );
	}

	/**
	 * GET /catalogue-prep/jobs/latest — the last job, or 204 when the shop has none.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_latest_job() {
		$result = self::get( '/jobs/latest' );
		// The backend client gives an empty array for a 204.
		if ( 200 === $result->get_status() && ! $result->get_data() ) {
			return new WP_REST_Response( null, 204 );
		}
		return $result;
	}

	/**
	 * GET /catalogue-prep/jobs/{id}.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_job( WP_REST_Request $request ) {
		return self::get( '/jobs/' . $request['id'] );
	}

	/**
	 * GET /catalogue-prep/jobs/{id}/items?page=N.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_job_items( WP_REST_Request $request ) {
		return self::get( '/jobs/' . $request['id'] . '/items', array( 'page' => absint( $request->get_param( 'page' ) ) ) );
	}

	/**
	 * POST /catalogue-prep/jobs/{id}/cancel.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_cancel_job( WP_REST_Request $request ) {
		return self::post( '/jobs/' . $request['id'] . '/cancel', array(), 204 );
	}

	/**
	 * POST /catalogue-prep/analyse — `{productId}`, analysed at once.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_analyse( WP_REST_Request $request ) {
		$body    = (array) $request->get_json_params();
		$product = self::backend_product( wc_get_product( isset( $body['productId'] ) ? absint( $body['productId'] ) : 0 ) );
		if ( ! $product ) {
			return new WP_REST_Response( null, 400 );
		}
		// The backend can take 90 s. Many hosts stop PHP after 30 s.
		wc_set_time_limit( self::ANALYSE_TIMEOUT + 20 );
		return self::post( '/analyse', array( 'product' => $product ), 200, self::ANALYSE_TIMEOUT );
	}

	/**
	 * POST /catalogue-prep/items/decision — `{itemIds, decision}`.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_decision( WP_REST_Request $request ) {
		$body     = (array) $request->get_json_params();
		$item_ids = isset( $body['itemIds'] ) && is_array( $body['itemIds'] ) ? array_values( $body['itemIds'] ) : array();
		$decision = isset( $body['decision'] ) ? $body['decision'] : '';
		foreach ( $item_ids as $item_id ) {
			if ( ! is_string( $item_id ) || ! preg_match( '/^' . self::UUID . '$/', $item_id ) ) {
				return new WP_REST_Response( null, 400 );
			}
		}
		if ( ! $item_ids || ! in_array( $decision, array( 'approved', 'rejected' ), true ) ) {
			return new WP_REST_Response( null, 400 );
		}
		return self::post(
			'/items/decision',
			array(
				'itemIds'  => $item_ids,
				'decision' => $decision,
			),
			204
		);
	}

	/**
	 * POST /catalogue-prep/results — `{productIds}`, the last result per product.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_results( WP_REST_Request $request ) {
		$ids = self::product_ids( (array) $request->get_json_params() );
		if ( ! $ids ) {
			return new WP_REST_Response( null, 400 );
		}
		return self::post( '/results', array( 'productRefs' => array_map( 'strval', $ids ) ), 200 );
	}

	/**
	 * GET /catalogue-prep/results/open?page=N — the results without a decision, 200 per page.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_open_results( WP_REST_Request $request ) {
		return self::get( '/results/open', array( 'page' => absint( $request->get_param( 'page' ) ) ) );
	}

	/**
	 * POST /products/prepare/apply — declare the approved image and inset (ADR 271).
	 *
	 * Body: `{items: [{id, imageId, inset}]}`, at most 100. `inset` is '' for a clean image. A
	 * product whose image is no longer its featured or gallery image is skipped. Response:
	 * `{changed, skipped, skippedIds}`.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_apply( WP_REST_Request $request ) {
		$body  = (array) $request->get_json_params();
		$items = isset( $body['items'] ) && is_array( $body['items'] ) ? $body['items'] : array();
		if ( ! $items || count( $items ) > self::MAX_PRODUCTS ) {
			return new WP_REST_Response( null, 400 );
		}

		$changed     = 0;
		$skipped_ids = array();
		foreach ( $items as $item ) {
			$item     = is_array( $item ) ? $item : array();
			$id       = isset( $item['id'] ) ? absint( $item['id'] ) : 0;
			$product  = wc_get_product( $id );
			$image_id = isset( $item['imageId'] ) ? absint( $item['imageId'] ) : 0;
			$inset    = isset( $item['inset'] ) ? $item['inset'] : '';
			// A malformed inset is skipped. Written as '', it would make a croppable image clean.
			$valid = '' === $inset || '' !== SeeOnWall_Button_Settings::sanitize_inset( $inset );
			if ( ! $valid || ! $product instanceof WC_Product || $product->is_type( 'variation' ) || ! in_array( $image_id, self::image_ids( $product ), true ) ) {
				$skipped_ids[] = $id;
				continue;
			}
			// set_image_id() removes the inset, so the inset is written after it.
			SeeOnWall_Product_Meta::set_image_id( $product, $image_id );
			SeeOnWall_Product_Meta::set_inset( $product, $inset );
			$product->save();
			++$changed;
		}

		return new WP_REST_Response(
			array(
				'changed'    => $changed,
				'skipped'    => count( $skipped_ids ),
				'skippedIds' => $skipped_ids,
			),
			200
		);
	}

	/**
	 * The featured image and the gallery images of a product, in that order.
	 *
	 * @param WC_Product $product The product.
	 * @return int[]
	 */
	private static function image_ids( WC_Product $product ) {
		$ids = array_merge( array( (int) $product->get_image_id() ), array_map( 'intval', $product->get_gallery_image_ids() ) );
		return array_values( array_unique( array_filter( $ids ) ) );
	}

	/**
	 * A product as the backend reads it, or null when it is not a parent product with an image.
	 *
	 * @param WC_Product|false|null $product The product.
	 * @return array|null
	 */
	private static function backend_product( $product ) {
		if ( ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
			return null;
		}
		$images = array();
		// The backend reads at most 10 images. An approved image can be later in the gallery.
		foreach ( array_slice( self::image_ids( $product ), 0, self::MAX_IMAGES ) as $id ) {
			$url = wp_get_attachment_image_url( $id, 'large' );
			if ( $url ) {
				$images[] = array(
					'imageRef' => (string) $id,
					'url'      => $url,
				);
			}
		}
		if ( ! $images ) {
			return null;
		}
		return array(
			'productRef' => (string) $product->get_id(),
			'title'      => $product->get_name(),
			'images'     => $images,
		);
	}

	/**
	 * The products for `{all: true}`: no declared image, no analysed result and not hidden by
	 * the merchant, most urgent first.
	 *
	 * @param string $token The store token.
	 * @param int    $limit The most ids to return. 0 returns the count only.
	 * @return array{ids: int[], total: int}|WP_Error
	 */
	private static function candidates( $token, $limit ) {
		$hidden   = array_flip( self::hidden_ids() );
		$ids      = array_values(
			array_filter(
				self::unprepared_ids( -1 )['ids'],
				function ( $id ) use ( $hidden ) {
					return ! isset( $hidden[ $id ] );
				}
			)
		);
		$analysed = array();
		foreach ( array_chunk( $ids, self::MAX_JOB_PRODUCTS ) as $chunk ) {
			$result = SeeOnWall_Api::require_fields(
				SeeOnWall_Api::post_authed( self::BACKEND . '/results', array( 'productRefs' => array_map( 'strval', $chunk ) ), $token ),
				array( 'items' )
			);
			if ( is_wp_error( $result ) ) {
				return $result;
			}
			foreach ( (array) $result['items'] as $item ) {
				if ( isset( $item['productRef'] ) ) {
					$analysed[ (string) $item['productRef'] ] = true;
				}
			}
		}
		$ids   = array_values(
			array_filter(
				$ids,
				function ( $id ) use ( $analysed ) {
					return ! isset( $analysed[ (string) $id ] );
				}
			)
		);
		$total = count( $ids );
		// The order also matters below the limit: the backend analyses a job in this order.
		$ids = $limit > 0 ? array_slice( self::by_priority( $ids ), 0, $limit ) : array();
		return array(
			'ids'   => $ids,
			'total' => $total,
		);
	}

	/**
	 * Products in this order: not live with a warning, not live, live with a warning, the rest,
	 * and last the products that the opt-in mode has not turned on: a size does not show their
	 * button. In each group the order stays newest first.
	 *
	 * @param int[] $ids Product ids.
	 * @return int[]
	 */
	private static function by_priority( array $ids ) {
		// ponytail: resolves each candidate product. Use the verdict index of the Products page if
		// large catalogues make this slow.
		wc_set_time_limit( 120 );
		_prime_post_caches( $ids );
		$fit    = SeeOnWall_Button_Settings::get()['posterFit'];
		$groups = array( array(), array(), array(), array(), array() );
		foreach ( $ids as $id ) {
			$product = wc_get_product( $id );
			if ( ! $product instanceof WC_Product ) {
				continue;
			}
			$status = SeeOnWall_Product_Status::resolve( $product );
			$group  = SeeOnWall_Product_Status::REASON_NOT_OPTED_IN === $status['reason']
				? 4
				: ( SeeOnWall_Product_Status::LIVE === $status['verdict'] ? 2 : 0 ) + ( self::has_warning( $status, $fit ) ? 0 : 1 );

			$groups[ $group ][] = $id;
		}
		return array_merge( ...$groups );
	}

	/**
	 * Whether the Products page shows a size or proportion warning for this status. The same
	 * rules as sizeWarnings() in frontend-woocommerce/src/product/shared/insetGeometry.ts.
	 *
	 * @param array  $status The result of SeeOnWall_Product_Status::resolve().
	 * @param string $fit    The poster fit setting.
	 * @return bool
	 */
	private static function has_warning( array $status, $fit ) {
		$size = $status['size'];
		if ( $size['sizesFrom'] ) {
			return false;
		}
		$sizes  = $size['sizes'] ? $size['sizes'] : array(
			array(
				'w' => (float) $size['widthCm'],
				'h' => (float) $size['heightCm'],
			),
		);
		$ratios = array();
		foreach ( $sizes as $entry ) {
			if ( $entry['w'] > 0 && $entry['h'] > 0 ) {
				if ( min( $entry['w'], $entry['h'] ) < 5 || max( $entry['w'], $entry['h'] ) > 300 ) {
					return true;
				}
				$ratios[] = $entry['w'] / $entry['h'];
			}
		}
		if ( ! $ratios ) {
			return false;
		}
		$cover     = 'stretch' !== $fit;
		$size_tol  = $cover ? 0.15 : 0.05;
		$image_tol = $cover ? 0.15 : 0.03;
		$common    = $ratios[0];
		$best      = 0;
		foreach ( $ratios as $ratio ) {
			$near = 0;
			foreach ( $ratios as $other ) {
				$near += abs( $other / $ratio - 1 ) < $size_tol ? 1 : 0;
			}
			if ( $near > $best ) {
				$best   = $near;
				$common = $ratio;
			}
		}
		if ( $best < count( $ratios ) ) {
			return true;
		}
		$aspect = SeeOnWall_Products_Api::image_aspect( $status );
		return $aspect > 0 && abs( $aspect / $common - 1 ) >= $image_tol;
	}

	/**
	 * Products with a featured image and no declared image, newest first.
	 *
	 * A product with gallery images only is not included: without a featured image the
	 * storefront shows no button for it (SeeOnWall_Product_Status::resolve_image()).
	 *
	 * @param int $limit The most ids to return.
	 * @return array{ids: int[], total: int}
	 */
	private static function unprepared_ids( $limit ) {
		$query = new WP_Query(
			array(
				'post_type'      => 'product',
				'post_status'    => SeeOnWall_Products_Api::STATUSES,
				'posts_per_page' => $limit,
				'fields'         => 'ids',
				'orderby'        => 'date',
				'order'          => 'DESC',
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- One query in place of one per product.
				'meta_query'     => array(
					array(
						'key'     => '_thumbnail_id',
						'compare' => 'EXISTS',
					),
					array(
						'key'     => SeeOnWall_Product_Meta::IMAGE_ID_KEY,
						'compare' => 'NOT EXISTS',
					),
					array(
						'key'     => SeeOnWall_Product_Meta::IMAGE_URL_KEY,
						'compare' => 'NOT EXISTS',
					),
				),
			)
		);
		return array(
			'ids'   => array_map( 'intval', $query->posts ),
			'total' => (int) $query->found_posts,
		);
	}

	/**
	 * The ids of the products that the merchant hid. Only products with the enabled meta are
	 * loaded, thus the meta of the full catalogue does not go into memory.
	 *
	 * @return int[]
	 */
	private static function hidden_ids() {
		$query = new WP_Query(
			array(
				'post_type'      => 'product',
				'post_status'    => SeeOnWall_Products_Api::STATUSES,
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- One query in place of one per product.
				'meta_query'     => array(
					array(
						'key'     => SeeOnWall_Product_Meta::ENABLED_KEY,
						'compare' => 'EXISTS',
					),
				),
			)
		);
		$ids   = array_map( 'intval', $query->posts );
		update_meta_cache( 'post', $ids );
		return array_values(
			array_filter(
				$ids,
				function ( $id ) {
					return 'no' === SeeOnWall_Product_Meta::enabled( $id );
				}
			)
		);
	}

	/**
	 * The distinct product ids of a body's `productIds`, or an empty array when there are
	 * none or more than 100.
	 *
	 * @param array $body The request body.
	 * @return int[]
	 */
	private static function product_ids( array $body ) {
		$raw = isset( $body['productIds'] ) && is_array( $body['productIds'] ) ? $body['productIds'] : array();
		$ids = array_values( array_unique( array_filter( array_map( 'absint', $raw ) ) ) );
		return count( $ids ) > self::MAX_PRODUCTS ? array() : $ids;
	}

	/**
	 * GET a backend path with the store token.
	 *
	 * @param string $path  Path after the prefix.
	 * @param array  $query Query arguments.
	 * @return WP_REST_Response
	 */
	private static function get( $path, array $query = array() ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return new WP_REST_Response( null, 400 );
		}
		$result = SeeOnWall_Api::get_authed( self::BACKEND . $path, $token, $query );
		return is_wp_error( $result ) ? self::error( $result ) : new WP_REST_Response( $result, 200 );
	}

	/**
	 * POST to a backend path with the store token.
	 *
	 * @param string $path    Path after the prefix.
	 * @param array  $body    Request body.
	 * @param int    $status  Status of the answer on success.
	 * @param int    $timeout Seconds to wait.
	 * @return WP_REST_Response
	 */
	private static function post( $path, array $body, $status, $timeout = SeeOnWall_Api::TIMEOUT_SECONDS ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return new WP_REST_Response( null, 400 );
		}
		$result = SeeOnWall_Api::post_authed( self::BACKEND . $path, $body, $token, $timeout );
		if ( is_wp_error( $result ) ) {
			return self::error( $result );
		}
		return new WP_REST_Response( 204 === $status ? null : $result, $status );
	}

	/**
	 * A backend error with its status. The ADR 197 `code` goes through to the SPA unchanged.
	 *
	 * @param WP_Error $error What SeeOnWall_Api returned.
	 * @return WP_REST_Response
	 */
	private static function error( WP_Error $error ) {
		$data = $error->get_error_data();
		$code = is_array( $data ) && isset( $data['body']['code'] ) && is_string( $data['body']['code'] ) ? $data['body']['code'] : '';
		return new WP_REST_Response( '' === $code ? null : array( 'code' => $code ), SeeOnWall_Api::status_of( $error ) );
	}
}
