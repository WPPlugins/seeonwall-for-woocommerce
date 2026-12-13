<?php
/**
 * Size reading from the product text (ADR 281): the route that sends the text of the products
 * to the backend, and the route that writes the sizes that the merchant approved.
 *
 * The SPA sends product ids only. The text is made here, so the browser never has the store token.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * `/seeonwall/v1/products/sizes/read` → `/api/woocommerce/size-reading`, and
 * `/seeonwall/v1/products/sizes/apply`.
 */
class SeeOnWall_Size_Reading_Api {

	/** Backend path. */
	const BACKEND = '/api/woocommerce/size-reading';

	/** The most products in one backend request. */
	const MAX_READ = 8;

	/** The most products in one write. */
	const MAX_APPLY = 100;

	/** Seconds to wait for the backend. Its model calls stop at 45 s. */
	const READ_TIMEOUT = 60;

	/** The limits of ADR 281 on the text of one product. */
	const MAX_DESCRIPTION = 3000;
	const MAX_OPTIONS     = 5;
	const MAX_VALUES      = 50;
	const MAX_VARIANTS    = 100;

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
			'/products/sizes/read'  => 'handle_read',
			'/products/sizes/apply' => 'handle_apply',
		);
		foreach ( $routes as $route => $callback ) {
			register_rest_route(
				'seeonwall/v1',
				$route,
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, $callback ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				)
			);
		}
	}

	/**
	 * POST /products/sizes/read — `{productIds, includeVariations}`, 1 to 8. A product that the
	 * server has a size for, or that is not a product, is not sent. Its id is in `skippedIds`.
	 * A product sized only by the control on its page has no size on the server and is sent.
	 * With `includeVariations`, a product sized by the attributes of its variations is sent
	 * too. `unit` is the unit that the backend used for a size whose text states no unit.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_read( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		$body  = (array) $request->get_json_params();
		$raw   = isset( $body['productIds'] ) && is_array( $body['productIds'] ) ? $body['productIds'] : array();
		$ids   = array_values( array_unique( array_filter( array_map( 'absint', $raw ) ) ) );
		$read  = ! empty( $body['includeVariations'] ) ? array( 'page', 'variations' ) : array( 'page' );
		if ( ! $token || ! $ids || count( $ids ) > self::MAX_READ ) {
			return new WP_REST_Response( null, 400 );
		}

		$products = array();
		$skipped  = array();
		foreach ( $ids as $id ) {
			$product = wc_get_product( $id );
			$status  = $product instanceof WC_Product && ! $product->is_type( 'variation' ) ? SeeOnWall_Product_Status::resolve( $product ) : null;
			if ( ! $status || ! in_array( $status['size']['source'], $read, true ) ) {
				$skipped[] = $id;
				continue;
			}
			$products[] = self::size_product( $product );
		}
		if ( ! $products ) {
			return new WP_REST_Response(
				array(
					'items'      => array(),
					'skippedIds' => $skipped,
					'unit'       => self::unit(),
				),
				200
			);
		}

		// Many hosts stop PHP after 30 s.
		wc_set_time_limit( self::READ_TIMEOUT + 20 );
		$result = SeeOnWall_Api::require_fields(
			SeeOnWall_Api::post_authed(
				self::BACKEND,
				array(
					'unit'     => self::unit(),
					'products' => $products,
				),
				$token,
				self::READ_TIMEOUT
			),
			array( 'items' )
		);
		if ( is_wp_error( $result ) ) {
			$data = $result->get_error_data();
			$code = is_array( $data ) && isset( $data['body']['code'] ) && is_string( $data['body']['code'] ) ? $data['body']['code'] : '';
			return new WP_REST_Response( '' === $code ? null : array( 'code' => $code ), SeeOnWall_Api::status_of( $result ) );
		}
		return new WP_REST_Response(
			array(
				'items'      => $result['items'],
				'skippedIds' => $skipped,
				'unit'       => self::unit(),
			),
			200
		);
	}

	/**
	 * POST /products/sizes/apply — `{items: [{id, sizes: ["50x70cm", …]}]}`, at most 100. The
	 * sizes are added to the sizes list of the product. Each entry states its unit, so the store
	 * unit does not change it (ADR 237). The Shipping dimensions of WooCommerce are not written
	 * (ADR 236).
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_apply( WP_REST_Request $request ) {
		$body  = (array) $request->get_json_params();
		$items = isset( $body['items'] ) && is_array( $body['items'] ) ? $body['items'] : array();
		if ( ! $items || count( $items ) > self::MAX_APPLY ) {
			return new WP_REST_Response( null, 400 );
		}

		$changed     = 0;
		$skipped_ids = array();
		foreach ( $items as $item ) {
			$item    = is_array( $item ) ? $item : array();
			$id      = isset( $item['id'] ) ? absint( $item['id'] ) : 0;
			$product = wc_get_product( $id );
			$sizes   = isset( $item['sizes'] ) && is_array( $item['sizes'] ) ? array_filter( $item['sizes'], 'is_string' ) : array();
			// A comma would split one entry into two.
			$sizes = array_filter(
				$sizes,
				function ( $size ) {
					return false === strpos( $size, ',' );
				}
			);
			$new   = SeeOnWall_Product_Meta::sanitize_sizes( implode( ',', $sizes ) );
			if ( '' === $new || ! $product instanceof WC_Product || $product->is_type( 'variation' ) ) {
				$skipped_ids[] = $id;
				continue;
			}
			$old = (string) $product->get_meta( SeeOnWall_Product_Meta::SIZES_KEY );
			SeeOnWall_Product_Meta::set_sizes( $product, '' === $old ? $new : $old . ',' . $new );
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
	 * The text of a product, in the `SizeProduct` shape of the backend.
	 *
	 * @param WC_Product $product The product.
	 * @return array
	 */
	public static function size_product( WC_Product $product ) {
		$text = wp_strip_all_tags( $product->get_short_description() . ' ' . $product->get_description() );
		$text = trim( preg_replace( '/\s+/u', ' ', html_entity_decode( $text, ENT_QUOTES, 'UTF-8' ) ) );

		$options = array();
		foreach ( array_slice( $product->get_attributes(), 0, self::MAX_OPTIONS ) as $attribute ) {
			if ( ! $attribute instanceof WC_Product_Attribute ) {
				continue;
			}
			$values    = $attribute->is_taxonomy()
				? wc_get_product_terms( $product->get_id(), $attribute->get_name(), array( 'fields' => 'names' ) )
				: $attribute->get_options();
			$options[] = array(
				'name'   => wc_attribute_label( $attribute->get_name(), $product ),
				'values' => array_slice( array_map( 'strval', $values ), 0, self::MAX_VALUES ),
			);
		}

		$variants = array();
		if ( $product->is_type( 'variable' ) ) {
			foreach ( array_slice( $product->get_children(), 0, self::MAX_VARIANTS ) as $child_id ) {
				$variation = wc_get_product( $child_id );
				if ( ! $variation ) {
					continue;
				}
				$values = array();
				foreach ( $variation->get_attributes() as $taxonomy => $value ) {
					$term     = taxonomy_exists( $taxonomy ) ? get_term_by( 'slug', $value, $taxonomy ) : null;
					$values[] = $term ? $term->name : (string) $value;
				}
				$variants[] = array(
					'variantRef' => (string) $child_id,
					'options'    => $values,
				);
			}
		}

		// The Shipping dimensions as the Additional information tab shows them. The backend reads
		// them only when the rest gives no size: many stores write the package there (ADR 402).
		// The model knows no m or yd, so a store in those units sends none.
		$unit       = get_option( 'woocommerce_dimension_unit', 'cm' );
		$dimensions = in_array( $unit, array( 'mm', 'cm', 'in' ), true )
			? array_filter(
				array_map( 'strval', $product->get_dimensions( false ) ),
				// The tab leaves out empty and zero values too.
				function ( $value ) {
					return (float) $value > 0;
				}
			)
			: array();

		$categories = wp_get_post_terms( $product->get_id(), 'product_cat', array( 'fields' => 'names' ) );
		return array(
			'productRef'         => (string) $product->get_id(),
			'title'              => $product->get_name(),
			'productType'        => is_array( $categories ) ? implode( ', ', $categories ) : '',
			'description'        => mb_substr( $text, 0, self::MAX_DESCRIPTION ),
			'options'            => $options,
			'variants'           => $variants,
			'shippingDimensions' => $dimensions
				? implode( ' × ', $dimensions ) . ' ' . $unit
				: null,
		);
	}

	/**
	 * The store unit as the backend reads it: `in` for an inch store, else `cm`, as the SPA shows sizes.
	 *
	 * @return string
	 */
	private static function unit() {
		return 'in' === get_option( 'woocommerce_dimension_unit', 'cm' ) ? 'in' : 'cm';
	}
}
