<?php
/**
 * The frame preset that a product names (ADR 162, ADR 164).
 *
 * A poster shop sells one artwork in several frames. In WooCommerce each frame is an
 * attribute value: "Frame colour: Oak". The preview shows the frames of the shop as chips,
 * and `data-frame-preset` on the button tells it which of those frames the shopper looks at.
 *
 * This class finds that frame. It does not read the name of the attribute. It compares the
 * values of the attribute with the terms of each preset in the frame catalogue of the shop:
 * the key, the name, the translated names and the aliases. The value that matches a term is
 * the frame, and the plugin sends the key of that preset. The catalogue is thus the dictionary. A word list in this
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
	 * {@see self::presets()}).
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
	 * They are given to a shopper while the catalogue is read again in the background. Names
	 * from yesterday are almost always the same names, and they are much better than no frame
	 * at all on a page that a shopper is looking at now. A day, so that a shop with no visitor
	 * overnight still has names for its first visitor in the morning (ADR 212).
	 */
	const STALE_SECONDS = DAY_IN_SECONDS;

	/**
	 * The cron event that reads the catalogue again.
	 *
	 * The storefront never reads the catalogue itself (ADR 212): a stale or empty cache
	 * schedules this event, and WP-Cron runs it in a request of its own, so no shopper waits
	 * on the backend.
	 */
	const CRON_HOOK = 'seeonwall_refresh_frame_presets';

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
	 * The read happens in a cron request or in an admin request (ADR 212), never in a product
	 * page, so nothing a shopper sees waits on it. Still short: a merchant pressing Connect is
	 * waiting, and the frame is an addition to the preview, so it is correct to go without it.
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
	 * Hook the cron event that reads the catalogue.
	 */
	public static function init() {
		add_action( self::CRON_HOOK, array( __CLASS__, 'refresh_from_cron' ) );
	}

	/**
	 * The cron event's callback: a read whose result nobody is waiting for.
	 */
	public static function refresh_from_cron() {
		self::refresh();
	}

	/**
	 * Start WP-Cron now, at the end of the request that asked for a read.
	 *
	 * A wrapper rather than spawn_cron() itself on the hook: an action callback returns
	 * nothing, and spawn_cron() returns whether it spawned.
	 */
	public static function spawn() {
		spawn_cron();
	}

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
	 *               Each name is the key of a preset. `default` is the name to put on the button, or '' when the shopper must
	 *               first select a variation. `map` is variation id -> name. `names` is the
	 *               distinct names, in the order the variations give them. `unframed` is the
	 *               ids of the variations whose frame value means no frame ("No Frame").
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

		$names = self::presets();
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
	 * The keys stay integers here — PHP turns a numeric string key back into an int — and
	 * become the strings the script reads when wp_json_encode() writes the object.
	 *
	 * @param array<int, string> $map Variation id -> frame name.
	 * @return array<int, string>
	 */
	public static function to_script_map( array $map ) {
		$out = array();
		foreach ( $map as $variation_id => $name ) {
			$out[ $variation_id ] = $name;
		}
		return $out;
	}

	/**
	 * The presets in the frame catalogue of the shop: `key`, `name` and `terms`.
	 *
	 * Reads the cache and nothing else. This runs in the render path of a product page, and a
	 * product page must not wait on another host (ADR 212): when the names are old, they are
	 * given as they are and a background read is asked for; when there are none yet, none are
	 * given and the read is asked for all the same. The next page has them.
	 *
	 * @return array<int, array{key: string, name: string, terms: array<int, string>}> Empty
	 *         when the shop has no catalogue, or when nothing has been read yet.
	 */
	public static function presets() {
		$cached = get_transient( self::TRANSIENT_KEY );
		$names  = self::cached_presets( $cached );

		if ( null !== $names && time() < (int) $cached['fresh_until'] ) {
			return $names;
		}

		if ( ! SeeOnWall_Connect::get_shop_id() || ! SeeOnWall_Connect::is_connected() ) {
			return array();
		}

		self::request_refresh();
		return null === $names ? array() : $names;
	}

	/**
	 * Whether the cache holds a read of the catalogue, old or new.
	 *
	 * @return bool
	 */
	public static function is_known() {
		return null !== self::cached_presets( get_transient( self::TRANSIENT_KEY ) );
	}

	/**
	 * The presets for the merchant UI: the key to store and the name to show.
	 *
	 * @return array<int, array{key: string, name: string}>
	 */
	public static function catalogue() {
		return array_map(
			function ( $preset ) {
				return array(
					'key'  => $preset['key'],
					'name' => $preset['name'],
				);
			},
			self::presets()
		);
	}

	/**
	 * The name to show the merchant for a key. A key that is not in the catalogue shows as it is.
	 *
	 * @param string $key The key of a preset.
	 * @return string
	 */
	public static function label( $key ) {
		foreach ( self::presets() as $preset ) {
			if ( $preset['key'] === $key ) {
				return $preset['name'];
			}
		}
		return $key;
	}

	/**
	 * The presets in a cached value, or null when it holds none.
	 *
	 * A cache from an older plugin holds only `names`. Each of these names is also the key of its
	 * preset, so the frames stay on the storefront until the next read.
	 *
	 * @param mixed $cached The value of the transient.
	 * @return array|null
	 */
	private static function cached_presets( $cached ) {
		if ( ! is_array( $cached ) ) {
			return null;
		}
		if ( isset( $cached['presets'] ) && is_array( $cached['presets'] ) ) {
			return $cached['presets'];
		}
		if ( isset( $cached['names'] ) && is_array( $cached['names'] ) ) {
			return array_map(
				function ( $name ) {
					return array(
						'key'   => $name,
						'name'  => $name,
						'terms' => array( self::comparison_key( $name ) ),
					);
				},
				$cached['names']
			);
		}
		return null;
	}

	/**
	 * Ask for the catalogue to be read again, in a request of its own.
	 *
	 * One cron event, however many pages ask. WP-Cron runs due events from a non-blocking
	 * loopback request that WordPress spawns at the start of a page load; the spawn is also
	 * hooked to the end of this request, so the read starts now rather than on the next
	 * visitor's page. Under ALTERNATE_WP_CRON that spawn is a redirect, which cannot be issued
	 * after the page is sent, so there the next page load runs it.
	 */
	public static function request_refresh() {
		if ( ! wp_next_scheduled( self::CRON_HOOK ) ) {
			wp_schedule_single_event( time(), self::CRON_HOOK );
		}
		if ( ! ( defined( 'ALTERNATE_WP_CRON' ) && ALTERNATE_WP_CRON ) ) {
			add_action( 'shutdown', array( __CLASS__, 'spawn' ) );
		}
	}

	/**
	 * Read the catalogue from the backend and keep what it says.
	 *
	 * The cron event calls this, and so does the connect flow, in the merchant's own request,
	 * so that the first product page after a connect already carries the frames. The catalogue
	 * is public: it holds the names, colours and widths that the preview draws for every
	 * shopper (ADR 162 section 2). So this reads it without the store token.
	 *
	 * One read at a time: a second caller while one is reading gets the old names. WordPress
	 * gives no operation that sets a transient only when it is not set, so two can still read
	 * together — two reads where there were many, which is what the lock is for.
	 *
	 * @return array<int, array> The presets now kept.
	 */
	public static function refresh() {
		$names = self::cached_presets( get_transient( self::TRANSIENT_KEY ) ) ?? array();

		$shop_id = SeeOnWall_Connect::get_shop_id();
		if ( ! $shop_id || ! SeeOnWall_Connect::is_connected() ) {
			return array();
		}

		if ( get_transient( self::LOCK_KEY ) ) {
			return $names;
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
			self::store( $names, self::FAILED_CACHE_SECONDS );
			delete_transient( self::LOCK_KEY );
			return $names;
		}

		$fetched = array();
		$presets = isset( $response['presets'] ) && is_array( $response['presets'] ) ? $response['presets'] : array();
		foreach ( $presets as $preset ) {
			if ( ! is_array( $preset ) || ! isset( $preset['name'] ) ) {
				continue;
			}
			$name = trim( (string) $preset['name'] );
			// An older backend sends no key. Its name is the key.
			$key = isset( $preset['key'] ) ? trim( (string) $preset['key'] ) : $name;
			if ( '' === $key || mb_strlen( $key ) > self::MAX_NAME_LENGTH ) {
				continue;
			}
			$words = array_merge(
				array( $key, $name ),
				isset( $preset['names'] ) && is_array( $preset['names'] ) ? array_values( $preset['names'] ) : array(),
				isset( $preset['aliases'] ) && is_array( $preset['aliases'] ) ? $preset['aliases'] : array()
			);
			$terms = array();
			foreach ( $words as $word ) {
				$term = is_string( $word ) ? self::comparison_key( $word ) : '';
				if ( '' !== $term ) {
					$terms[ $term ] = $term;
				}
			}
			$fetched[] = array(
				'key'   => $key,
				'name'  => '' === $name ? $key : $name,
				'terms' => array_values( $terms ),
			);
		}

		self::store( $fetched, self::CACHE_SECONDS );
		delete_transient( self::LOCK_KEY );
		return $fetched;
	}

	/**
	 * Mark the kept names old, and ask for the catalogue to be read again.
	 *
	 * The settings screen calls this, because the merchant comes to it from the dashboard
	 * where the catalogue is edited. The names are kept, not dropped: a shopper on a product
	 * page in the seconds before the read lands sees the frames of a minute ago, not none.
	 */
	public static function expire() {
		$cached = self::cached_presets( get_transient( self::TRANSIENT_KEY ) );
		if ( null !== $cached ) {
			self::store( $cached, 0 );
		}
		self::request_refresh();
	}

	/**
	 * Forget the catalogue.
	 *
	 * The connect flow and the disconnect flow call this, because the names of one shop must
	 * never be given to another shop. A pending read is cancelled with it: it would read the
	 * catalogue of a shop this site no longer belongs to.
	 */
	public static function flush() {
		delete_transient( self::TRANSIENT_KEY );
		delete_transient( self::LOCK_KEY );
		wp_clear_scheduled_hook( self::CRON_HOOK );
		self::flush_memo();
	}

	/**
	 * Forget the memoised frame of each product, and keep the catalogue.
	 */
	public static function flush_memo() {
		self::$cache = array();
	}

	/**
	 * Keep the presets, and record for how long they stay new.
	 *
	 * The transient itself lives longer than that, so that {@see self::presets()} can give old
	 * presets to a shopper while one request reads the catalogue again.
	 *
	 * @param array<int, array> $presets       The presets to keep.
	 * @param int               $fresh_seconds How long they stay new.
	 */
	private static function store( array $presets, $fresh_seconds ) {
		set_transient(
			self::TRANSIENT_KEY,
			array(
				'presets'     => $presets,
				'fresh_until' => time() + $fresh_seconds,
			),
			$fresh_seconds + self::STALE_SECONDS
		);
	}

	/**
	 * Walk the variations and find the frame that each one names.
	 *
	 * @param WC_Product        $product The variable product.
	 * @param array<int, array> $names   The presets in the catalogue.
	 * @return array{default: string, map: array<int, string>, names: array<int, string>}
	 */
	private static function collect_variations( WC_Product $product, array $names ) {
		$rows    = array(); // Variation id -> attribute -> the name it gives, or ''.
		$values  = array(); // Attribute -> value -> the name it gives, or ''.
		$bare    = array(); // Variation id -> attribute -> whether the value means no frame.
		$visible = 0;

		// The variations the size pass loaded, and the same visibility rule: a variation the
		// shopper cannot select must not name the frame of the preview.
		foreach ( SeeOnWall_Variations::visible( $product ) as $child_id => $variation ) {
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
				$bare[ (int) $child_id ][ $attribute ]                  = '' === $match && self::means_no_frame( $attribute, $value );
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
		$unframed = array();
		foreach ( $rows as $variation_id => $matches ) {
			$name = isset( $matches[ $attribute ] ) ? $matches[ $attribute ] : '';
			if ( '' === $name ) {
				if ( ! empty( $bare[ $variation_id ][ $attribute ] ) ) {
					$unframed[] = $variation_id;
				}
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
			'default'  => $default,
			'map'      => $map,
			'names'    => $distinct_names,
			'unframed' => $unframed,
		);
	}

	/**
	 * Attribute values that mean a bare print. The same list as NO_FRAME_VALUES in the backend
	 * FramePresetDerivation: the scan makes no preset of these, so they cannot match a name.
	 */
	const NO_FRAME_VALUES = array(
		'no frame',
		'without frame',
		'unframed',
		'print only',
		'ohne rahmen',
		'kein rahmen',
		'ungerahmt',
		'bez ramy',
		'brak ramy',
		'bez oprawy',
		'sin marco',
		'sin enmarcar',
		'sans cadre',
		'non encadre',
		'non encadré',
		'senza cornice',
	);

	/**
	 * Words that say a frame is there. FRAME_OPTION_WORDS and FRAMED_WORDS of the backend.
	 */
	const FRAME_WORDS = array(
		'frame',
		'frames',
		'framed',
		'framing',
		'rahmen',
		'rahmung',
		'gerahmt',
		'rama',
		'ramka',
		'oprawa',
		'oprawiony',
		'oprawiona',
		'oprawione',
		'marco',
		'marcos',
		'enmarcado',
		'enmarcada',
		'enmarcados',
		'enmarcadas',
		'cadre',
		'encadrement',
		'encadre',
		'encadré',
		'encadree',
		'encadrée',
		'cornice',
		'cornici',
		'incorniciato',
		'incorniciata',
	);

	/**
	 * Whether one value of one attribute means no frame. A global attribute is read by its term name.
	 *
	 * @param string $attribute The attribute name.
	 * @param string $value     The value, or the term slug of a global attribute.
	 * @return bool
	 */
	private static function means_no_frame( $attribute, $value ) {
		if ( taxonomy_exists( $attribute ) ) {
			$term = get_term_by( 'slug', $value, $attribute );
			if ( $term instanceof WP_Term ) {
				$value = $term->name;
			}
		}
		// The backend match: a phrase in whole words, and no frame word beside it. "Unframed Print"
		// counts. "Walnut frame, print only" does not. "None" counts only as the first word: "None
		// (poster only)" is a bare print, and "Oak, mat: none" is a frame. An offer for such a value
		// would sell a frame as a bare print.
		$key          = trim( (string) preg_replace( '/[^\p{L}\p{N}]+/u', ' ', self::comparison_key( $value ) ) );
		$leading_none = 'none' === $key || 0 === strpos( $key, 'none ' );
		$rest         = ' ' . ( $leading_none ? substr( $key, 4 ) : $key ) . ' ';
		$found        = $leading_none;
		foreach ( self::NO_FRAME_VALUES as $phrase ) {
			while ( false !== strpos( $rest, ' ' . $phrase . ' ' ) ) {
				$rest  = str_replace( ' ' . $phrase . ' ', ' ', $rest );
				$found = true;
			}
		}
		return $found && array() === array_intersect( explode( ' ', $rest ), self::FRAME_WORDS );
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
	 * @param WC_Product        $product The product.
	 * @param array<int, array> $names   The presets in the catalogue.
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
	 * @param string            $attribute The attribute name, which is a taxonomy for a
	 *                                     global attribute.
	 * @param string            $value     The value, which is a term slug for a global
	 *                                     attribute.
	 * @param array<int, array> $names     The presets in the catalogue.
	 * @return string The key of the preset, or '' when the value matches none.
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
	 * The key of the preset that an attribute value names, or '' when it names none.
	 *
	 * The value matches a term of the preset. The comparison ignores case, as the backend does
	 * (ADR 162 section 6). The backend keeps the terms of two presets apart, so one preset at
	 * most matches.
	 *
	 * @param string            $value   An attribute value.
	 * @param array<int, array> $presets The presets in the catalogue.
	 * @return string
	 */
	private static function match_value( $value, array $presets ) {
		$term = self::comparison_key( $value );
		if ( '' === $term ) {
			return '';
		}

		foreach ( $presets as $preset ) {
			if ( in_array( $term, $preset['terms'], true ) ) {
				return $preset['key'];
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
