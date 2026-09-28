<?php
/**
 * Per-variation poster sizes (ADR 102).
 *
 * A poster shop on WooCommerce sells one artwork in several sizes as variations of a
 * variable product. WooCommerce puts dimensions on the variation, not the parent — so
 * reading only the parent, as this plugin did, found nothing and the button never
 * rendered on exactly the products that need it most.
 *
 * This class turns a variable product's variations into the two things the preview
 * wants: the full list of sizes it is sold in (the shopper's size pills) and a
 * variation-id -> size map for the storefront script to resolve the currently selected
 * one against.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Collects the distinct physical sizes a variable product is sold in.
 */
class SeeOnWall_Variations {

	/**
	 * Memoised {@see self::for_product()} results, keyed by product ID.
	 *
	 * Both the enqueue pass and the render pass need this, and it costs one
	 * wc_get_product() per variation to build.
	 *
	 * @var array<int, array>
	 */
	private static $cache = array();

	/**
	 * The product ID and the result of the last {@see self::visible()} call.
	 *
	 * One entry only. The size, frame and offer passes ask for the same product one after the
	 * other, and the products index resolves the whole catalogue in one request, where a memo
	 * per product would keep every variation object.
	 *
	 * @var array{0: int, 1: array<int, WC_Product_Variation>}
	 */
	private static $visible = array( 0, array() );

	/**
	 * Forget the memoised results.
	 */
	public static function flush() {
		self::$cache   = array();
		self::$visible = array( 0, array() );
	}

	/**
	 * The variations of a product that a shopper can select, keyed by variation ID.
	 *
	 * WooCommerce's own visibility rule, the one get_available_variations() applies, so a
	 * disabled or unpublished variation is never a size, a frame or an offer. Stock is not a
	 * part of the rule: WooCommerce still lists out-of-stock variations in its picker.
	 *
	 * @param WC_Product $product The product.
	 * @return array<int, WC_Product_Variation>
	 */
	public static function visible( WC_Product $product ) {
		$product_id = $product->get_id();
		if ( $product_id && self::$visible[0] === $product_id ) {
			return self::$visible[1];
		}

		$variations = array();
		foreach ( $product->get_children() as $child_id ) {
			$variation = wc_get_product( $child_id );
			if ( $variation instanceof WC_Product_Variation && $variation->variation_is_visible() ) {
				$variations[ (int) $child_id ] = $variation;
			}
		}

		self::$visible = array( $product_id, $variations );
		return $variations;
	}

	/**
	 * Resolve a product's variation sizes.
	 *
	 * @param WC_Product $product The product being rendered.
	 * @return array{map: array<int, array{w: float, h: float}>, sizes: array<int, array{w: float, h: float}>}
	 *               `map` is variation id -> size, the size WooCommerce reports for each
	 *               variation, inherited from the parent or not; `sizes` is the distinct
	 *               sizes the variations state themselves, smallest area first. `map` is
	 *               empty for non-variable products and for variable products whose
	 *               variations carry no usable dimensions, `sizes` also for those whose
	 *               variations all inherit.
	 */
	public static function for_product( WC_Product $product ) {
		$product_id = $product->get_id();
		if ( isset( self::$cache[ $product_id ] ) ) {
			return self::$cache[ $product_id ];
		}

		$result = array(
			'map'   => array(),
			'sizes' => array(),
		);

		if ( $product->is_type( 'variable' ) ) {
			$result = self::collect( $product );
		}

		self::$cache[ $product_id ] = $result;
		return $result;
	}

	/**
	 * Walk the variations and build the id -> size map plus the distinct size list.
	 *
	 * @param WC_Product $product The variable product.
	 * @return array{map: array, sizes: array}
	 */
	private static function collect( WC_Product $product ) {
		$map      = array();
		$distinct = array();

		foreach ( self::visible( $product ) as $child_id => $variation ) {
			// Routed through the storefront's resolvers so the store's dimension unit is
			// honoured and the seeonwall_poster_*_cm filters apply to variations exactly
			// as they already do to simple products.
			$width  = SeeOnWall_Storefront::poster_width_cm( $variation );
			$height = SeeOnWall_Storefront::poster_height_cm( $variation );
			if ( ! $width || ! $height ) {
				continue;
			}

			$size = array(
				'w' => (float) $width,
				'h' => (float) $height,
			);

			$map[ (int) $child_id ] = $size;

			// Only a variation that measures the print itself states a size. One that
			// inherits reported the parent's numbers just above, and a size list built
			// from those says the store sizes its variations when it does not.
			if ( ! self::states_own_size( $variation ) ) {
				continue;
			}

			// Size x Frame-colour gives four variations per size, so several can still
			// collapse onto one measurement. The shopper should see each size once.
			$distinct[ SeeOnWall_Size_Parser::size_key( $size['w'], $size['h'] ) ] = $size;
		}

		$sizes = SeeOnWall_Size_Parser::sort_by_area( array_values( $distinct ), 'w', 'h' );

		return array(
			'map'   => $map,
			'sizes' => $sizes,
		);
	}

	/**
	 * Whether the variation measures the print itself.
	 *
	 * WooCommerce gives a variation with no dimensions of its own the parent's, so five
	 * variations that state nothing all read as the parent's box. That is not a statement
	 * about the print, and it must not outrank the store's Poster size setting (ADR 231):
	 * a store that reads the size control on the product page needs the control for
	 * exactly these products, which state their size in an attribute and nowhere else.
	 *
	 * The edit context is the variation's own value, empty where it inherits.
	 *
	 * @param WC_Product_Variation $variation The variation.
	 * @return bool
	 */
	private static function states_own_size( WC_Product_Variation $variation ) {
		return '' !== (string) $variation->get_width( 'edit' ) && '' !== (string) $variation->get_height( 'edit' );
	}


	/**
	 * Render the size list as the snippet's `data-poster-sizes` CSV, e.g.
	 * `21x29.7cm,50x70cm` — or `a4,50x70cm` where the merchant named a format.
	 *
	 * An entry that states its own unit or names a format goes out as the merchant wrote it,
	 * because the snippet reads the same grammar this was stored in and the visualizer prints
	 * the format name on the pill. A bare pair does not: its numbers are in the store's
	 * WooCommerce dimension unit, and only `in` is ever declared to the shopper, so a naked
	 * `300x400` from a millimetre store would be read as centimetres. Those entries state `cm`
	 * explicitly, which is what they have already been converted to, and saying so keeps them
	 * immune to `data-size-unit` — that declares what the *shopper* reads rather than what
	 * these numbers are in (ADR 094).
	 *
	 * Sizes read off variations carry no spelling of their own — they are measurements, not
	 * something anybody typed — so they always take the `cm` form.
	 *
	 * @param array<int, array{w: float, h: float, written?: string}> $sizes Distinct sizes.
	 * @return string Empty string when there is nothing to list.
	 */
	public static function to_csv( array $sizes ) {
		$entries = array();
		foreach ( $sizes as $size ) {
			$declared  = ! empty( $size['written'] ) && SeeOnWall_Size_Parser::declares_unit( $size['written'] );
			$entries[] = $declared ? $size['written'] : SeeOnWall_Size_Parser::size_key( $size['w'], $size['h'] ) . 'cm';
		}
		return implode( ',', $entries );
	}


	/**
	 * The variation id -> size map in the shape the storefront script consumes:
	 * `{ "42": { "w": "30", "h": "40" } }`, dimensions pre-formatted as centimetre
	 * strings so the JS never has to think about number formatting either.
	 *
	 * The keys stay integers here — PHP turns a numeric string key back into an int — and
	 * become the strings the script reads when wp_json_encode() writes the object.
	 *
	 * @param array<int, array{w: float, h: float}> $map Variation id -> size.
	 * @return array<int, array{w: string, h: string}>
	 */
	public static function to_script_map( array $map ) {
		$out = array();
		foreach ( $map as $variation_id => $size ) {
			$out[ $variation_id ] = array(
				'w' => SeeOnWall_Size_Parser::format_number( $size['w'] ),
				'h' => SeeOnWall_Size_Parser::format_number( $size['h'] ),
			);
		}
		return $out;
	}
}
