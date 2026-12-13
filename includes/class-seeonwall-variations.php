<?php
/**
 * Per-variation poster sizes (ADR 102).
 *
 * A poster shop on WooCommerce sells one artwork in several sizes as variations of a
 * variable product, with an attribute such as "Size: 30x40 cm". The size is read from that
 * attribute value and not from the Shipping dimensions of the variation (ADR 303).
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
	 *               `map` is variation id -> the size its attributes name; `sizes` is the
	 *               distinct sizes, smallest area first. Both are empty for non-variable
	 *               products and for variable products whose attributes name no size.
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
			// Only an attribute value that names a size, such as "30x40 cm" or "A4", is a size
			// (ADR 303). The Shipping dimensions are not read: they often measure the box.
			$size = self::attribute_size( self::attribute_names( $variation ) );
			if ( null === $size ) {
				continue;
			}

			$map[ (int) $child_id ] = $size;
			// Size x Frame-colour gives four variations per size. The shopper sees each size once.
			$distinct[ SeeOnWall_Size_Parser::size_key( $size['w'], $size['h'] ) ] = $size;
		}

		$sizes = SeeOnWall_Size_Parser::sort_by_area( array_values( $distinct ), 'w', 'h' );

		return array(
			'map'   => $map,
			'sizes' => $sizes,
		);
	}

	/**
	 * The shown value of each attribute of a variation: the term name of a global attribute, the
	 * text of a custom one. An attribute that is "any" is left out.
	 *
	 * @param WC_Product_Variation $variation The variation.
	 * @return array<string, string> Attribute key -> shown value.
	 */
	private static function attribute_names( WC_Product_Variation $variation ) {
		$names = array();
		foreach ( $variation->get_attributes() as $key => $value ) {
			$value = (string) $value;
			if ( '' === $value ) {
				continue;
			}
			if ( taxonomy_exists( $key ) ) {
				$term  = get_term_by( 'slug', $value, $key );
				$value = $term ? $term->name : $value;
			}
			$names[ $key ] = $value;
		}
		return $names;
	}

	/**
	 * The size that the first attribute value naming a size names, or null.
	 *
	 * @param array<string, string> $attributes Attribute key -> shown value.
	 * @return array{w: float, h: float}|null In centimetres.
	 */
	private static function attribute_size( array $attributes ) {
		foreach ( $attributes as $value ) {
			$size = self::value_size( $value );
			if ( null !== $size ) {
				return $size;
			}
		}
		return null;
	}

	/**
	 * The size an attribute value names, in centimetres, or null. A value with no unit is in
	 * the store's dimension unit.
	 *
	 * @param string $value Shown attribute value.
	 * @return array{w: float, h: float, written?: string}|null
	 */
	private static function value_size( $value ) {
		$parsed = null;
		foreach ( self::size_forms( $value ) as $form ) {
			$parsed = SeeOnWall_Size_Parser::parse_entry( $form, 'cm' );
			if ( $parsed ) {
				$value = $form;
				break;
			}
		}
		if ( ! $parsed ) {
			return null;
		}
		$declared = SeeOnWall_Size_Parser::declares_unit( $value );
		$w        = $declared ? $parsed['widthCm'] : SeeOnWall_Storefront::convert_to_cm( $parsed['widthCm'] );
		$h        = $declared ? $parsed['heightCm'] : SeeOnWall_Storefront::convert_to_cm( $parsed['heightCm'] );
		if ( ! $w || ! $h ) {
			return null;
		}
		$size = array(
			'w' => (float) $w,
			'h' => (float) $h,
		);
		// Keep the name of a format, so that the pill shows "A4" and not "21 x 29.7 cm".
		// Other values keep the cm form: "29,7x42 cm" has a comma and would break the list.
		$format = strtolower( $value );
		if ( isset( SeeOnWall_Size_Parser::NAMED_SIZES[ $format ] ) ) {
			$size['written'] = $format;
		}
		return $size;
	}

	/**
	 * The parts of an attribute value that can be the size, in the order they are tried (ADR 185).
	 * The same forms as sizeForms() in the snippet's sizeSource.ts, without `wordsAround`, so
	 * that the plugin and the page read a value the same way. Text before a size is never
	 * removed: `Hanging plate 10 x 10 cm` is not a size.
	 *
	 * @param string $value Shown attribute value.
	 * @return string[]
	 */
	private static function size_forms( $value ) {
		$text  = trim( $value );
		$forms = array( $text );
		// Before a group at the end: `50 x 75cm (staand)`.
		$forms[] = preg_replace( '/\s*[([{][^()[\]{}]*[)\]}]\s*$/u', '', $text );
		// Inside a group: `Medium (50x70cm)`.
		if ( preg_match_all( '/[([{]([^()[\]{}]*)[)\]}]/u', $text, $groups ) ) {
			array_push( $forms, ...$groups[1] );
		}
		// Either end of a separated label: `13cm x 18cm - plakat/papier`, `Small - 30x40cm`.
		$parts = preg_split( '/\s*[-—–|\/]\s*/u', $text );
		if ( is_array( $parts ) && count( $parts ) > 1 ) {
			$forms[] = $parts[0];
			$forms[] = end( $parts );
		}
		// Before an added price with no separator: `30x40cm +€10`.
		$forms[] = preg_replace( '/\s*\+.*$/u', '', $text );

		$unique = array();
		foreach ( $forms as $form ) {
			$form = trim( (string) $form );
			if ( '' !== $form && ! in_array( $form, $unique, true ) ) {
				$unique[] = $form;
			}
		}
		return $unique;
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
	 * Sizes read off variation attributes keep the name of a format (`a4`). Other sizes
	 * read off attributes take the `cm` form.
	 *
	 * @param array<int, array{w: float, h: float, written?: string, label?: string}> $sizes Distinct sizes.
	 * @return string Empty string when there is nothing to list.
	 */
	public static function to_csv( array $sizes ) {
		$labelled = self::csv_entries( $sizes, true );
		// The backend drops a list of more than 1000 characters (ADR 284), and the shopper then gets
		// no sizes at all. The labels go first: the sizes alone are short.
		return strlen( $labelled ) <= self::MAX_SIZES_LIST_LENGTH ? $labelled : self::csv_entries( $sizes, false );
	}

	/** MAX_POSTER_SIZES_LENGTH of the backend (ADR 284). */
	const MAX_SIZES_LIST_LENGTH = 1000;

	/**
	 * The entries of {@see self::to_csv()}, joined.
	 *
	 * @param array<int, array{w: float, h: float, written?: string, label?: string}> $sizes  Distinct sizes.
	 * @param bool                                                                    $labels Whether the labels stay.
	 * @return string
	 */
	private static function csv_entries( array $sizes, $labels ) {
		$entries = array();
		foreach ( $sizes as $size ) {
			// A typed entry keeps its label (ADR 284); the unit rule applies to its size.
			list( $label, $body ) = empty( $size['written'] )
				? array( isset( $size['label'] ) ? (string) $size['label'] : '', '' )
				: SeeOnWall_Size_Parser::split_label( $size['written'] );
			$declared             = '' !== $body && SeeOnWall_Size_Parser::declares_unit( $body );
			$entry                = $declared ? $body : SeeOnWall_Size_Parser::size_key( $size['w'], $size['h'] ) . 'cm';
			$entries[]            = '' === $label || ! $labels ? $entry : $label . '=' . $entry;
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
