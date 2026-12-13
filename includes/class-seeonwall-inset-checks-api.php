<?php
/**
 * Preview fixes (ADR 333): the products that the previews show wrongly, because the image is a
 * mockup with no artwork area or shows no straight artwork. The backend finds them. These
 * routes read the list, find the product of each row in this store, and write the suggested
 * artwork area to the product.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * `/seeonwall/v1/inset-checks*` → `/api/woocommerce/inset-checks*`.
 */
class SeeOnWall_Inset_Checks_Api {

	/** Backend path prefix. */
	const BACKEND = '/api/woocommerce/inset-checks';

	/** A check id. */
	const UUID = '[0-9a-fA-F-]{36}';

	/** The product shows the checked image. Apply can write. */
	const APPLY_OK = 'ok';

	/** No product of this store has the product page of the row. */
	const APPLY_NOT_FOUND = 'not_found';

	/** The product shows another image now. The suggested area is for the old one. */
	const APPLY_IMAGE_CHANGED = 'image_changed';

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
			'/inset-checks' => array( 'GET', 'handle_list' ),
			'/inset-checks/(?P<id>' . self::UUID . ')/apply' => array( 'POST', 'handle_apply' ),
			'/inset-checks/(?P<id>' . self::UUID . ')/ignore' => array( 'POST', 'handle_ignore' ),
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
	 * GET /inset-checks — the flagged products. Each row also has `productId` and `editUrl`
	 * (0 and '' when no product is found) and `apply`, one of the APPLY_* values.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_list() {
		$items = self::fetch();
		if ( $items instanceof WP_REST_Response ) {
			return $items;
		}
		$rows = array();
		foreach ( $items as $item ) {
			$match  = self::match( $item );
			$edit   = $match['product'] ? get_edit_post_link( $match['product']->get_id(), 'raw' ) : '';
			$rows[] = array_merge(
				$item,
				array(
					'productId' => $match['product'] ? $match['product']->get_id() : 0,
					// Opens the SeeOnWall tab of the product at its image and artwork area. '' when the
					// user cannot edit the product: get_edit_post_link() then gives null.
					'editUrl'   => $edit ? add_query_arg( 'seeonwall', 'image', $edit ) : '',
					'apply'     => $match['apply'],
				)
			);
		}
		return new WP_REST_Response( array( 'items' => $rows ), 200 );
	}

	/**
	 * POST /inset-checks/{id}/apply — write the suggested artwork area to the product, then
	 * close the flag. The row is read again from the backend, so the SPA cannot send an area or
	 * a product. 404 when the store has no such `needs_inset` row, 409 with `{code}` when the
	 * product cannot take the area (APPLY_NOT_FOUND or APPLY_IMAGE_CHANGED).
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_apply( WP_REST_Request $request ) {
		$items = self::fetch();
		if ( $items instanceof WP_REST_Response ) {
			return $items;
		}
		$id   = (string) $request['id'];
		$item = null;
		foreach ( $items as $candidate ) {
			if ( isset( $candidate['id'] ) && $id === $candidate['id'] ) {
				$item = $candidate;
			}
		}
		$inset = $item && 'needs_inset' === ( $item['result'] ?? '' )
			? SeeOnWall_Button_Settings::sanitize_inset( $item['suggestedInset'] ?? '' )
			: '';
		if ( '' === $inset ) {
			return new WP_REST_Response( null, 404 );
		}

		$match = self::match( $item );
		if ( self::APPLY_OK !== $match['apply'] ) {
			return new WP_REST_Response( array( 'code' => $match['apply'] ), 409 );
		}
		$product = $match['product'];
		// The storefront applies an area only to a declared image (ADR 092). A product that shows
		// its featured image gets that image declared. set_image_id() removes the area, so the
		// area is written after it.
		if ( ! $match['image']['declared'] ) {
			SeeOnWall_Product_Meta::set_image_id( $product, $match['image']['id'] );
		}
		SeeOnWall_Product_Meta::set_inset( $product, $inset );
		$product->save();
		SeeOnWall_Product_Status::flush();

		// The area is on the product now. A lost close only leaves the flag until the next view
		// with the area resolves it.
		SeeOnWall_Api::post_authed( self::BACKEND . '/' . rawurlencode( $id ) . '/applied', array(), SeeOnWall_Connect::get_store_token() );

		return new WP_REST_Response( array( 'productId' => $product->get_id() ), 200 );
	}

	/**
	 * POST /inset-checks/{id}/ignore — remove the product from the list for good.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_ignore( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return new WP_REST_Response( null, 400 );
		}
		$result = SeeOnWall_Api::post_authed( self::BACKEND . '/' . rawurlencode( (string) $request['id'] ) . '/ignore', array(), $token );
		return is_wp_error( $result )
			? new WP_REST_Response( null, SeeOnWall_Api::status_of( $result ) )
			: new WP_REST_Response( null, 204 );
	}

	/**
	 * The flagged rows from the backend, or the response to return.
	 *
	 * @return array|WP_REST_Response
	 */
	private static function fetch() {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return new WP_REST_Response( null, 400 );
		}
		$result = SeeOnWall_Api::require_fields( SeeOnWall_Api::get_authed( self::BACKEND, $token ), array( 'items' ) );
		if ( is_wp_error( $result ) ) {
			return new WP_REST_Response( null, SeeOnWall_Api::status_of( $result ) );
		}
		return array_values( array_filter( (array) $result['items'], 'is_array' ) );
	}

	/**
	 * The product of a row and whether it still shows the checked image.
	 *
	 * @param array $item A backend row.
	 * @return array{product: WC_Product|null, image: array|null, apply: string}
	 */
	private static function match( array $item ) {
		$product = self::product_for( (string) ( $item['productPageUrl'] ?? '' ) );
		if ( ! $product ) {
			return array(
				'product' => null,
				'image'   => null,
				'apply'   => self::APPLY_NOT_FOUND,
			);
		}
		$image = SeeOnWall_Product_Status::resolve( $product )['image'];
		return array(
			'product' => $product,
			'image'   => $image,
			'apply'   => self::same_image( $image, (string) ( $item['posterUrl'] ?? '' ) ) ? self::APPLY_OK : self::APPLY_IMAGE_CHANGED,
		);
	}

	/**
	 * The product of a product page URL, or null. url_to_postid() does not always find a
	 * permalink with the category in it, or a plain `?product=slug` permalink. Then the slug
	 * comes from the query or from the last part of the path.
	 *
	 * @param string $url The product page URL that the storefront sent.
	 * @return WC_Product|null
	 */
	public static function product_for( $url ) {
		if ( '' === $url ) {
			return null;
		}
		$id = url_to_postid( $url );
		if ( ! $id || 'product' !== get_post_type( $id ) ) {
			wp_parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
			$slug = isset( $query['product'] ) && is_string( $query['product'] )
				? $query['product']
				: basename( untrailingslashit( (string) wp_parse_url( $url, PHP_URL_PATH ) ) );
			$post = '' !== $slug ? get_page_by_path( $slug, OBJECT, 'product' ) : null;
			$id   = $post ? $post->ID : 0;
		}
		$product = $id ? wc_get_product( $id ) : null;
		return $product instanceof WC_Product && ! $product->is_type( 'variation' ) ? $product : null;
	}

	/**
	 * Whether the poster URL of a row is the image that the product shows now. For an attachment,
	 * the poster URL must be one of the files that WordPress made of it: the full size, the
	 * original or a registered size. A size in a file name, as in `forest-50x70.jpg`, is not taken
	 * for a resized copy. For a declared image URL, the two URLs must be the same.
	 *
	 * @param array  $image      The image of SeeOnWall_Product_Status::resolve().
	 * @param string $poster_url The image that the backend checked.
	 * @return bool
	 */
	public static function same_image( array $image, $poster_url ) {
		if ( '' === $poster_url || '' === $image['url'] ) {
			return false;
		}
		$urls = array( $image['url'] );
		if ( $image['id'] ) {
			$urls[] = (string) wp_get_attachment_url( $image['id'] );
			$urls[] = (string) wp_get_original_image_url( $image['id'] );
			$meta   = wp_get_attachment_metadata( $image['id'] );
			foreach ( array_keys( (array) ( $meta['sizes'] ?? array() ) ) as $size ) {
				$urls[] = (string) wp_get_attachment_image_url( $image['id'], $size );
			}
		}
		$key = self::url_key( $poster_url );
		foreach ( $urls as $url ) {
			if ( '' !== $url && self::url_key( $url ) === $key ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * A URL with no scheme and no query. For a file in the uploads folder, only the path after
	 * `/uploads/`: a CDN or an image service (Photon) serves the file from another host and path.
	 *
	 * @param string $url An image URL.
	 * @return string
	 */
	private static function url_key( $url ) {
		$url = preg_replace( '#^[a-z]+://#i', '', strtok( $url, '?#' ) );
		$at  = strpos( $url, '/uploads/' );
		return false === $at ? $url : substr( $url, $at );
	}
}
