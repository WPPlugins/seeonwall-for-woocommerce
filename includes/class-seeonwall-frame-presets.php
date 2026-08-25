<?php
/**
 * The frame preset that a product names (ADR 162, ADR 164).
 *
 * A poster shop sells one artwork in several frames. In WooCommerce each frame is an
 * attribute value: "Frame colour: Oak". The preview shows the frames of the shop as chips,
 * and `data-frame-preset` on the button tells it which of those frames the shopper looks at.
 *
 * This class finds that name. It does not read the name of the attribute. It compares the
 * values of the attribute with the names in the frame catalogue of the shop, and the value
 * that matches a name is the frame. The catalogue is thus the dictionary. A word list in this
 * file would be a second copy of the list in the backend, in six languages, with no test that
 * keeps the two the same (ADR 164).
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Matches product attribute values against the frame catalogue of the shop.
 */
class SeeOnWall_Frame_Presets {

	/**
	 * Where the names of the catalogue are kept between requests.
	 */
	const TRANSIENT_KEY = 'seeonwall_frame_preset_names';

	/**
	 * Which request reads the catalogue again when the names get old.
	 *
	 * The other requests keep the old names while that one request reads (see
	 * {@see self::names()}).
	 */
	const LOCK_KEY = 'seeonwall_frame_presets_refresh';

	/**
	 * How long a fetched catalogue stays new.
	 *
	 * A merchant who adds a frame sees it on the storefront after this time. Longer is
	 * cheaper, but a merchant who does not see the change thinks the plugin is broken.
	 */
	const CACHE_SECONDS = 900;

	/**
	 * How much longer old names are kept after they stop being new.
	 *
	 * They are given to a shopper while one other request reads the catalogue again. Names
	 * from an hour ago are almost always the same names, and they are much better than no
	 * frame at all on a page that a shopper is looking at now.
	 */
	const STALE_SECONDS = 3600;

	/**
	 * How long the names stay new after the backend does not answer.
	 *
	 * Shorter than a good answer, because this is a fault. It must be long enough that a
	 * backend which is down does not get a request for each page view.
	 */
	const FAILED_CACHE_SECONDS = 180;

	/**
	 * How long one request keeps the task of reading the catalogue again.
	 *
	 * Longer than the timeout below, so the request that holds it has ended before the lock
	 * ends.
	 */
	const LOCK_SECONDS = 30;

	/**
	 * How long to wait for the catalogue.
	 *
	 * This request is in the render path of a product page. The default timeout of the API
	 * client is 15 seconds, which is a 15 second page for a shopper if the backend is slow.
	 * The frame is an addition to the preview, so it is correct to go without it.
	 */
	const TIMEOUT_SECONDS = 3;

	/**
	 * The longest name that the integration snippet sends on.
	 *
	 * The backend applies the same limit to a name, so a longer name can only come from a
	 * catalogue that a newer backend wrote. Such a name is dropped here, because the snippet
	 * drops the attribute that holds it.
	 */
	const MAX_NAME_LENGTH = 50;

	/**
	 * Memoised {@see self::for_product()} results, keyed by product ID.
	 *
	 * The enqueue pass and the render pass both ask for the same product.
	 *
	 * @var array<int, array>
	 */
	private static $cache = array();

	/**
	 * Resolve the frames a product is sold in.
	 *
	 * @param WC_Product $product The product being rendered.
	 * @return array{default: string, map: array<int, string>, names: array<int, string>}
	 *               `default` is the name to put on the button, or '' when the shopper must
	 *               first select a variation. `map` is variation id -> name. `names` is the
	 *               distinct names, in the order the variations give them.
	 */
	public static function for_product( WC_Product $product ) {
		$product_id = $product->get_id();
		if ( isset( self::$cache[ $product_id ] ) ) {
			return self::$cache[ $product_id ];
		}

		$result = array(
			'default' => '',
			'map'     => array(),
			'names'   => array(),
		);

		$names = self::names();
		if ( ! empty( $names ) ) {
			$result = $product->is_type( 'variable' )
				? self::collect_variations( $product, $names )
				: self::collect_simple( $product, $names );
		}

		self::$cache[ $product_id ] = $result;
		return $result;
	}

	/**
	 * Whether the frame changes with the variation the shopper selects.
	 *
	 * Only then does the storefront script have work to do. A product sold in one frame gets
	 * that frame at render time, and a product that names no frame gets no attribute at all.
	 *
	 * @param array{default: string, map: array, names: array} $frames Result of {@see self::for_product()}.
	 * @return bool
	 */
	public static function varies( array $frames ) {
		return '' === $frames['default'] && ! empty( $frames['map'] );
	}

	/**
	 * The variation id -> frame name map in the shape the storefront script consumes:
	 * `{ "42": "Oak" }`.
	 *
	 * @param array<int, string> $map Variation id -> frame name.
	 * @return array<string, string>
	 */
	public static function to_script_map( array $map ) {
		$out = array();
		foreach ( $map as $variation_id => $name ) {
			$out[ (string) $variation_id ] = $name;
		}
		return $out;
	}

	/**
	 * The names in the frame catalogue of the shop, as the merchant wrote them.
	 *
	 * The catalogue is public: it holds the names, colours and widths that the preview draws
	 * for every shopper (ADR 162 section 2). So this reads it without the store token.
	 *
	 * The names are read again when they get old, but the shopper does not wait for that: one
	 * request reads while the other requests keep the old names. This is a request to another
	 * host in the middle of a product page, so it must be made as few times as possible. Two
	 * requests can still take the lock together, because WordPress gives no operation that
	 * sets a transient only when it is not set. That makes two requests where there were many,
	 * which is what this is for.
	 *
	 * @return array<int, string> Empty when the shop has no catalogue, or when the backend
	 *                            does not answer and no names were kept.
	 */
	public static function names() {
		$cached = get_transient( self::TRANSIENT_KEY );
		$names  = ( is_array( $cached ) && isset( $cached['names'] ) && is_array( $cached['names'] ) )
			? $cached['names']
			: null;

		if ( null !== $names && time() < (int) $cached['fresh_until'] ) {
			return $names;
		}

		$shop_id = SeeOnWall_Connect::get_shop_id();
		if ( ! $shop_id || ! SeeOnWall_Connect::is_connected() ) {
			return array();
		}

		// Another request is already reading the catalogue. Give the old names, or none when
		// there are none yet.
		if ( get_transient( self::LOCK_KEY ) ) {
			return null === $names ? array() : $names;
		}
		set_transient( self::LOCK_KEY, 1, self::LOCK_SECONDS );

		$response = SeeOnWall_Api::get_public(
			'/api/shops/' . rawurlencode( $shop_id ) . '/frame-presets/published',
			array(),
			self::TIMEOUT_SECONDS
		);

		if ( is_wp_error( $response ) ) {
			// Keep the names that are there. They are old, but the fault is ours and not a
			// change the merchant made.
			$kept = null === $names ? array() : $names;
			self::store( $kept, self::FAILED_CACHE_SECONDS );
			return $kept;
		}

		$fetched = array();
		$presets = isset( $response['presets'] ) && is_array( $response['presets'] ) ? $response['presets'] : array();
		foreach ( $presets as $preset ) {
			if ( ! is_array( $preset ) || ! isset( $preset['name'] ) ) {
				continue;
			}
			$name = trim( (string) $preset['name'] );
			if ( '' === $name || mb_strlen( $name ) > self::MAX_NAME_LENGTH ) {
				continue;
			}
			$fetched[] = $name;
		}

		self::store( $fetched, self::CACHE_SECONDS );
		return $fetched;
	}

	/**
	 * Forget the catalogue, so the next storefront request reads it again.
	 *
	 * Three things call this. The settings screen, because the merchant comes to it from the
	 * dashboard where the catalogue is edited. The connect flow and the disconnect flow,
	 * because the names of one shop must never be given to another shop.
	 */
	public static function flush() {
		delete_transient( self::TRANSIENT_KEY );
		delete_transient( self::LOCK_KEY );
	}

	/**
	 * Keep the names, and record for how long they stay new.
	 *
	 * The transient itself lives longer than that, so that {@see self::names()} can give old
	 * names to a shopper while one request reads the catalogue again.
	 *
	 * @param array<int, string> $names         The names to keep.
	 * @param int                $fresh_seconds How long they stay new.
	 */
	private static function store( array $names, $fresh_seconds ) {
		set_transient(
			self::TRANSIENT_KEY,
			array(
				'names'       => $names,
				'fresh_until' => time() + $fresh_seconds,
			),
			$fresh_seconds + self::STALE_SECONDS
		);
	}

	/**
	 * Walk the variations and find the frame that each one names.
	 *
	 * @param WC_Product         $product The variable product.
	 * @param array<int, string> $names   The names in the catalogue.
	 * @return array{default: string, map: array<int, string>, names: array<int, string>}
	 */
	private static function collect_variations( WC_Product $product, array $names ) {
		$rows    = array(); // Variation id -> attribute -> the name it gives, or ''.
		$values  = array(); // Attribute -> value -> the name it gives, or ''.
		$visible = 0;

		foreach ( $product->get_children() as $child_id ) {
			// wc_get_product() reads from the object cache that the size pass filled, so this
			// second walk over the variations does not repeat the queries of the first.
			$variation = wc_get_product( $child_id );
			if ( ! $variation instanceof WC_Product_Variation ) {
				continue;
			}

			// The same visibility rule as the size pass: a variation the shopper cannot
			// select must not name the frame of the preview.
			if ( ! $variation->variation_is_visible() ) {
				continue;
			}

			++$visible;

			foreach ( $variation->get_attributes() as $attribute => $value ) {
				$value = (string) $value;
				// An empty value is WooCommerce's "Any …": the variation covers every value
				// of that attribute, so it names none of them.
				if ( '' === $value ) {
					continue;
				}

				$match = self::match_attribute_value( $attribute, $value, $names );

				$rows[ (int) $child_id ][ $attribute ]                  = $match;
				$values[ $attribute ][ self::comparison_key( $value ) ] = $match;
			}
		}

		$attribute = self::frame_attribute( $values );
		if ( '' === $attribute ) {
			// No attribute that the variations vary is about frames. The product can still be
			// sold in one frame, through an attribute that every variation shares, so the
			// attributes of the product itself answer instead. WC_Product_Variation only
			// gives the attributes that make the variations, and a frame that never varies is
			// not one of them.
			return self::collect_simple( $product, $names );
		}

		$map      = array();
		$distinct = array();
		foreach ( $rows as $variation_id => $matches ) {
			$name = isset( $matches[ $attribute ] ) ? $matches[ $attribute ] : '';
			if ( '' === $name ) {
				continue;
			}
			$map[ $variation_id ]                      = $name;
			$distinct[ self::comparison_key( $name ) ] = $name;
		}

		// Only one frame, and every variation is sold in it: that is a property of the
		// product and not a choice, so the button can carry it from the first paint. In every
		// other case the button says nothing and variations.js writes the name when the
		// shopper selects a variation. Naming one here instead would show a frame that the
		// shopper is not buying.
		$distinct_names = array_values( $distinct );
		$default        = ( 1 === count( $distinct_names ) && count( $map ) === $visible ) ? $distinct_names[0] : '';

		return array(
			'default' => $default,
			'map'     => $map,
			'names'   => $distinct_names,
		);
	}

	/**
	 * Choose the one attribute that is about frames.
	 *
	 * A value alone does not tell: a shop that sells a black frame and also sells the artwork
	 * in black has the word "Black" in two attributes. The attribute is chosen, and not the
	 * value, and the whole product decides it. The attribute that gives the most frames wins,
	 * because a frame attribute names frames in all of its values while another attribute has
	 * the word by chance in one of them. Two attributes that give the same number of frames
	 * are then compared on the part of their values that are frames: "Black, Oak, Gold" is a
	 * list of frames, and "Black, Red, Blue" is not.
	 *
	 * Two attributes that are the same on both counts name no frame at all. The product does
	 * not say which one is the frame, and the preview is better with the frame of the shop
	 * settings than with a frame from the wrong attribute.
	 *
	 * @param array<string, array<string, string>> $values Attribute -> value -> name it gives.
	 * @return string The attribute, or '' when no attribute is about frames.
	 */
	private static function frame_attribute( array $values ) {
		$best         = '';
		$best_matched = 0;
		$best_share   = 0.0;
		$tied         = false;

		foreach ( $values as $attribute => $matches ) {
			$matched = count( array_filter( $matches ) );
			if ( 0 === $matched ) {
				continue;
			}

			$share = $matched / count( $matches );

			if ( $matched > $best_matched || ( $matched === $best_matched && $share > $best_share ) ) {
				$best         = $attribute;
				$best_matched = $matched;
				$best_share   = $share;
				$tied         = false;
			} elseif ( $matched === $best_matched && $share === $best_share ) {
				$tied = true;
			}
		}

		return $tied ? '' : $best;
	}

	/**
	 * Find the frame that a product with no variations names.
	 *
	 * Only an attribute with one value counts. "Frame: Oak" states what the product is.
	 * "Frame: Oak, Black" is a list, and a product with no variations gives the shopper no way
	 * to select from it, so it names no frame.
	 *
	 * @param WC_Product         $product The product.
	 * @param array<int, string> $names   The names in the catalogue.
	 * @return array{default: string, map: array<int, string>, names: array<int, string>}
	 */
	private static function collect_simple( WC_Product $product, array $names ) {
		$found = array();

		foreach ( array_keys( $product->get_attributes() ) as $attribute_name ) {
			// get_attribute() gives the labels, so a global attribute arrives as "Oak" and
			// not as the "oak" slug. Several values arrive as one joined string, which
			// matches no name — which is the rule this method wants.
			$match = self::match_value( (string) $product->get_attribute( $attribute_name ), $names );
			if ( $match ) {
				$found[ self::comparison_key( $match ) ] = $match;
			}
		}

		// Two attributes that name two different frames leave the product with no frame. It
		// says both, so it says neither, and the frame of the shop settings is the better
		// answer than one of the two. Two attributes that name the same frame agree, and that
		// frame is used.
		$default = ( 1 === count( $found ) ) ? array_values( $found )[0] : '';

		return array(
			'default' => $default,
			'map'     => array(),
			'names'   => $default ? array( $default ) : array(),
		);
	}

	/**
	 * The name that one value of one attribute gives.
	 *
	 * @param string             $attribute The attribute name, which is a taxonomy for a
	 *                                      global attribute.
	 * @param string             $value     The value, which is a term slug for a global
	 *                                      attribute.
	 * @param array<int, string> $names     The names in the catalogue.
	 * @return string The name as the merchant wrote it, or '' when the value matches none.
	 */
	private static function match_attribute_value( $attribute, $value, array $names ) {
		// A global attribute holds the slug of a term. The merchant named the frame in the
		// catalogue with the same words as the term, so the term name is what can match:
		// "Dąb" has the slug "dab".
		if ( taxonomy_exists( $attribute ) ) {
			$term = get_term_by( 'slug', $value, $attribute );
			if ( $term instanceof WP_Term ) {
				$match = self::match_value( $term->name, $names );
				if ( $match ) {
					return $match;
				}
			}
		}

		// A local attribute holds the value itself. The slug of a global attribute is tried
		// too, for a catalogue whose names are written as slugs.
		return self::match_value( $value, $names );
	}

	/**
	 * The catalogue name that an attribute value names, or '' when it names none.
	 *
	 * The comparison ignores case, as the backend does when it matches the attribute against
	 * the catalogue (ADR 162 section 6). The name is returned as the merchant wrote it, so the
	 * button carries the spelling of the catalogue.
	 *
	 * @param string             $value An attribute value.
	 * @param array<int, string> $names The names in the catalogue.
	 * @return string
	 */
	private static function match_value( $value, array $names ) {
		$key = self::comparison_key( $value );
		if ( '' === $key ) {
			return '';
		}

		foreach ( $names as $name ) {
			if ( self::comparison_key( $name ) === $key ) {
				return $name;
			}
		}

		return '';
	}

	/**
	 * The form of a name that two names are compared in.
	 *
	 * The comparison uses wc_strtolower(), because it lowercases the accented letters of the
	 * six languages of the product, which strtolower() leaves as they are.
	 *
	 * @param string $value A name or an attribute value.
	 * @return string
	 */
	private static function comparison_key( $value ) {
		return wc_strtolower( trim( (string) $value ) );
	}
}
