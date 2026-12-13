<?php
/**
 * The catalogue route of the Shop rail (ADR 321 section 3): the products that the shopper can
 * add to a gallery wall, for the seeonwall.com backend.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * `GET seeonwall/v1/catalogue`, in the form of the catalogue endpoint contract, version 1.
 *
 * Only the backend calls it. It signs each call with the key `SHA-256(store token)`: the backend
 * keeps that hash, and this store keeps the token.
 */
class SeeOnWall_Catalogue_Api {

	/** The header of the signature. */
	const SIGNATURE_HEADER = 'x_seeonwall_signature';

	/** A signature older or newer than this, in seconds, is refused. */
	const MAX_SKEW = 300;

	/** The most items of a page. The backend asks for 24. */
	const MAX_LIMIT = 24;

	/** The option of the fields that the search reads in addition to the title. */
	const SEARCH_OPTION = 'seeonwall_catalogue_search';

	/** The fields that the merchant can add to the search. The title is always searched. */
	const SEARCH_FIELDS = array( 'categories', 'tags', 'attributes' );

	/**
	 * Hook the route.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	/**
	 * Register the route. The signature is the permission: the route has no user.
	 */
	public static function register_routes() {
		register_rest_route(
			'seeonwall/v1',
			'/catalogue',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_page' ),
				'permission_callback' => '__return_true',
			)
		);
		// The offers of one product of the catalogue (ADR 322 section 3), with the same signature.
		register_rest_route(
			'seeonwall/v1',
			'/offers',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_offers' ),
				'permission_callback' => '__return_true',
			)
		);
		// The categories and tags of one product, for the chips of the Shop rail (ADR 419 section 7).
		register_rest_route(
			'seeonwall/v1',
			'/collections',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_collections' ),
				'permission_callback' => '__return_true',
			)
		);
		// The search fields: the plugin searches, so the plugin keeps them. The backend does not.
		register_rest_route(
			'seeonwall/v1',
			'/catalogue-search',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_search_fields' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_search_fields_set' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
					'args'                => array(
						'fields' => array(
							'type'     => 'array',
							'items'    => array( 'type' => 'string' ),
							'required' => true,
						),
					),
				),
			)
		);
	}

	/**
	 * GET /catalogue-search: `fields`.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_search_fields() {
		return new WP_REST_Response( array( 'fields' => self::search_fields() ), 200 );
	}

	/**
	 * POST /catalogue-search. An unknown field is ignored.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_search_fields_set( WP_REST_Request $request ) {
		update_option( self::SEARCH_OPTION, array_values( array_intersect( self::SEARCH_FIELDS, (array) $request->get_param( 'fields' ) ) ) );
		return self::handle_search_fields();
	}

	/**
	 * The fields that the search reads in addition to the title. None by default.
	 *
	 * @return string[]
	 */
	public static function search_fields() {
		return array_values( array_intersect( self::SEARCH_FIELDS, (array) get_option( self::SEARCH_OPTION, array() ) ) );
	}

	/**
	 * REST callback: one page of the catalogue.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_page( WP_REST_Request $request ) {
		$refused = self::refusal( $request );
		if ( $refused ) {
			return $refused;
		}

		$limit = min( self::MAX_LIMIT, max( 1, (int) ( $request->get_param( 'limit' ) ?? self::MAX_LIMIT ) ) );
		$page  = max( 1, (int) ( $request->get_param( 'cursor' ) ?? 1 ) );
		$args  = array(
			'post_type'      => 'product',
			'post_status'    => 'publish',
			'has_password'   => false,
			// One row more than the page shows whether a next page exists, without a count of
			// every match.
			'posts_per_page' => $limit + 1,
			'offset'         => ( $page - 1 ) * $limit,
			'no_found_rows'  => true,
			'orderby'        => 'title',
			'order'          => 'ASC',
		);
		$q     = trim( (string) $request->get_param( 'q' ) );
		if ( '' !== $q ) {
			$args['s']              = $q;
			$args['search_columns'] = array( 'post_title' );
		}
		$args['tax_query'] = self::visibility_query( '' !== $q ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- the product_visibility terms, as the shop page of WooCommerce.
		$collection        = (int) $request->get_param( 'collection' );
		if ( $collection > 0 ) {
			// A chip is a category or a tag (ADR 419 section 7). A term ID is unique in all taxonomies.
			$term                = get_term( $collection );
			$args['tax_query'][] = array(
				'taxonomy' => $term instanceof WP_Term && 'product_tag' === $term->taxonomy ? 'product_tag' : 'product_cat',
				'field'    => 'term_id',
				'terms'    => $collection,
			);
		}
		// With "Only products I choose", most products are not switched on. The database leaves
		// out the products with no value or `no`, and the check below reads the other spellings
		// of the value. Else the pages before the chosen products are empty.
		$settings = SeeOnWall_Button_Settings::get();
		$switched = array(
			array(
				'key'     => SeeOnWall_Product_Meta::ENABLED_KEY,
				'value'   => 'no',
				'compare' => '!=',
			),
		);
		if ( 'custom_field' === $settings['attachmentMode'] ) {
			$args['meta_query'] = $switched; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- one key, on a paged query.
		} elseif ( 'targeted' === $settings['attachmentMode'] ) {
			// With "Only products in chosen categories or tags", the same reason: the products of
			// the terms and the products switched on. WP_Query cannot join a tax query and a meta
			// query with OR, thus the two sets of IDs (ADR 361). Both are in all languages: the main
			// query keeps the language of the request, which apply_locale() sets below.
			// ponytail: two unpaged ID queries per page; a posts_where subquery if large catalogues get slow.
			$ids              = array_merge(
				SeeOnWall_Product_Status::targeted_ids( $settings['targetCategories'], $settings['targetTags'], array( 'publish' ) ),
				get_posts(
					array(
						'post_type'      => 'product',
						'post_status'    => 'publish',
						'posts_per_page' => -1,
						'fields'         => 'ids',
						'lang'           => '',
						'meta_query'     => $switched, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- one key.
					)
				)
			);
			$args['post__in'] = $ids ? array_values( array_unique( $ids ) ) : array( 0 );
		}
		self::apply_locale( $args, (string) $request->get_param( 'locale' ) );
		// After apply_locale(): WPML then gives the terms in the language of the shopper.
		if ( '' !== $q ) {
			self::search_terms( $args, $q );
		}

		// Whole posts, not IDs: then WP_Query loads the meta and the terms of the page in one
		// query each, and not one query for each product.
		$query = new WP_Query( $args );
		$posts = array_slice( $query->posts, 0, $limit );
		$items = array();
		foreach ( $posts as $post ) {
			$product = wc_get_product( $post );
			// The fast wall preview has the same rule: a live product whose size the server
			// states. A product sized only by the control of its page has no size here.
			if ( $product instanceof WC_Product && SeeOnWall_Catalogue_Preview::is_eligible( $product ) ) {
				$item = self::item( $product );
				if ( null !== $item ) {
					$items[] = $item;
				}
			}
		}

		$response = new WP_REST_Response(
			array(
				'items'      => $items,
				'nextCursor' => count( $query->posts ) > $limit ? (string) ( $page + 1 ) : null,
			),
			200
		);
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	/**
	 * REST callback: the offers of one product that the catalogue lists, in the form of the offers
	 * endpoint contract, version 1. `404` for another product. `offers` is null when the product
	 * has none.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_offers( WP_REST_Request $request ) {
		$refused = self::refusal( $request );
		if ( $refused ) {
			return $refused;
		}
		$id      = (string) $request->get_param( 'productId' );
		$product = ctype_digit( $id ) ? wc_get_product( (int) $id ) : null;
		// A product that hangs alone is not in the catalogue: item() leaves it out.
		if ( ! $product instanceof WC_Product || ! self::is_listed( $product ) || SeeOnWall_Product_Meta::gallery_wall_off( $product ) ) {
			return SeeOnWall_Catalogue_Preview::refuse( 404 );
		}
		$offers   = SeeOnWall_Offers::for_shopper( $product );
		$response = new WP_REST_Response(
			array(
				'productId'      => (string) $product->get_id(),
				'productPageUrl' => $product->get_permalink(),
				'offers'         => ! empty( $offers ) ? $offers : null,
			),
			200
		);
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	/**
	 * REST callback: the categories and tags of the product at `productPageUrl`, with the number of
	 * products of each and of the store. The backend applies the chip rules (ADR 419 section 3).
	 * `collections` is null when the catalogue does not list the product.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_collections( WP_REST_Request $request ) {
		$refused = self::refusal( $request );
		if ( $refused ) {
			return $refused;
		}
		$product  = SeeOnWall_Inset_Checks_Api::product_for( (string) $request->get_param( 'productPageUrl' ) );
		$listed   = $product && self::is_listed( $product );
		$response = new WP_REST_Response(
			array(
				'storeProductCount' => $listed ? self::store_product_count( $product ) : null,
				'collections'       => $listed ? self::collections( $product ) : null,
			),
			200
		);
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	/**
	 * The published products of the store. With Polylang or WPML, only those in the language of
	 * the product: a term of a translation plugin counts the products of its language only. Else a
	 * category of all the products of one language does not look like a catch-all.
	 *
	 * @param WC_Product $product The product.
	 * @return int
	 */
	private static function store_product_count( WC_Product $product ) {
		if ( function_exists( 'pll_get_post_language' ) && function_exists( 'pll_count_posts' ) ) {
			// Polylang keeps this count in its cache.
			return (int) pll_count_posts( (string) pll_get_post_language( $product->get_id() ), array( 'post_type' => 'product' ) );
		}
		$wpml_lang = apply_filters( 'wpml_current_language', null ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
		if ( ! $wpml_lang ) {
			return (int) wp_count_posts( 'product' )->publish;
		}
		// WPML: count in the language of the product, then set the language back.
		$details = apply_filters( 'wpml_post_language_details', null, $product->get_id() ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
		do_action( 'wpml_switch_language', is_array( $details ) ? $details['language_code'] : $wpml_lang ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
		$count = ( new WP_Query(
			array(
				'post_type'      => 'product',
				'post_status'    => 'publish',
				'posts_per_page' => 1,
				'fields'         => 'ids',
			)
		) )->found_posts;
		do_action( 'wpml_switch_language', $wpml_lang ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
		return $count;
	}

	/**
	 * The categories and tags of a product. Not the default category: every product without a
	 * category is in it.
	 *
	 * @param WC_Product $product The product.
	 * @return array[]
	 */
	private static function collections( WC_Product $product ) {
		$terms = wp_get_post_terms( $product->get_id(), array( 'product_cat', 'product_tag' ) );
		if ( is_wp_error( $terms ) ) {
			return array();
		}
		$default = (int) get_option( 'default_product_cat' );
		$result  = array();
		foreach ( $terms as $term ) {
			if ( $default === $term->term_id ) {
				continue;
			}
			$result[] = array(
				'id'           => (string) $term->term_id,
				'title'        => html_entity_decode( $term->name, ENT_QUOTES, 'UTF-8' ),
				'productCount' => (int) $term->count,
			);
		}
		return $result;
	}

	/**
	 * The answer for a call that is not from the backend, or null for a valid call.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response|null
	 */
	private static function refusal( WP_REST_Request $request ) {
		$token = SeeOnWall_Connect::get_store_token();
		if ( ! $token ) {
			return SeeOnWall_Catalogue_Preview::refuse( 404 );
		}
		if ( ! self::signature_valid( (string) $request->get_header( self::SIGNATURE_HEADER ), hash( 'sha256', $token ) ) ) {
			return SeeOnWall_Catalogue_Preview::refuse( 401 );
		}
		return null;
	}

	/**
	 * Whether the catalogue can list the product, as the query of handle_page() and the check
	 * after it: a product and not a variation, published, without a password, not hidden, in
	 * stock, and eligible.
	 *
	 * @param WC_Product $product The product.
	 * @return bool
	 */
	private static function is_listed( WC_Product $product ) {
		return ! $product->is_type( 'variation' ) && 'publish' === $product->get_status() && '' === $product->get_post_password()
			&& 'hidden' !== $product->get_catalog_visibility() && $product->is_in_stock()
			&& SeeOnWall_Catalogue_Preview::is_eligible( $product );
	}

	/**
	 * Whether the signature header is valid for this request.
	 *
	 * The backend signs the host and the request target of the URL that it calls, which it
	 * builds from the store URL of the registration. The check builds them from the same URL
	 * (see store_url()) and the query string as received, not from the Host header and the
	 * path: a proxy in front of the store can change those, but it passes the query string on.
	 *
	 * @param string $header The header value, `t={unix seconds},v1={hex}`.
	 * @param string $key    The signing key.
	 * @return bool
	 */
	public static function signature_valid( $header, $key ) {
		if ( ! preg_match( '/^t=(\d+),v1=([0-9a-f]{64})$/', trim( $header ), $matches ) ) {
			return false;
		}
		$t = (int) $matches[1];
		if ( abs( time() - $t ) > self::MAX_SKEW ) {
			return false;
		}
		$expected = hash_hmac( 'sha256', "v1\n" . $t . "\nGET\n" . self::signed_host() . "\n" . self::request_target(), $key );
		return hash_equals( $expected, $matches[2] );
	}

	/**
	 * The store URL of the registration, which the backend signs. After a change of the site
	 * address it stays the old URL until the merchant reconnects the store, and the backend
	 * calls the old URL until then too. `home_url()` only when the option is missing.
	 *
	 * @return string
	 */
	public static function store_url() {
		$connected = get_option( SeeOnWall_Connect::OPTION_CONNECTED_URL );
		return is_string( $connected ) && '' !== $connected ? $connected : home_url();
	}

	/**
	 * The host of the store URL in lower case, with the port when it is not 443.
	 *
	 * @return string
	 */
	public static function signed_host() {
		$parts = wp_parse_url( self::store_url() );
		$host  = strtolower( $parts['host'] ?? '' );
		return isset( $parts['port'] ) && 443 !== (int) $parts['port'] ? $host . ':' . $parts['port'] : $host;
	}

	/**
	 * The request target as the backend sends it: the path of the store URL, `/`, and the raw
	 * query string.
	 *
	 * @return string
	 */
	public static function request_target() {
		$path  = untrailingslashit( (string) wp_parse_url( self::store_url(), PHP_URL_PATH ) );
		$query = isset( $_SERVER['QUERY_STRING'] ) ? wp_unslash( $_SERVER['QUERY_STRING'] ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- signed as received; sanitising would change it.
		return $path . '/?' . $query;
	}

	/**
	 * The products that the shop shows a shopper, as the shop page of WooCommerce: not hidden
	 * from the catalogue (from search, for a search). Never out of stock, also when the store
	 * shows those: the shopper cannot buy them.
	 *
	 * @param bool $search The request has search text.
	 * @return array A `tax_query`.
	 */
	public static function visibility_query( $search ) {
		$exclude = array( $search ? 'exclude-from-search' : 'exclude-from-catalog', 'outofstock' );
		return array(
			array(
				'taxonomy' => 'product_visibility',
				'field'    => 'slug',
				'terms'    => $exclude,
				'operator' => 'NOT IN',
			),
		);
	}

	/**
	 * Also find the products whose category, tag or attribute names contain the search text,
	 * when the merchant chose those fields. A shopper often knows the artist and not the title.
	 * WP_Query cannot join the title search and a tax query with OR, thus the two sets of IDs,
	 * as for targeted mode. Both are in all languages: the main query keeps the language.
	 *
	 * @param array  $args WP_Query arguments with the title search.
	 * @param string $q    The search text.
	 */
	private static function search_terms( array &$args, $q ) {
		$taxonomies = array();
		foreach ( self::search_fields() as $field ) {
			if ( 'categories' === $field ) {
				$taxonomies[] = 'product_cat';
			} elseif ( 'tags' === $field ) {
				$taxonomies[] = 'product_tag';
			} else {
				$taxonomies = array_merge( $taxonomies, wc_get_attribute_taxonomy_names() );
			}
		}
		// One taxonomy that is not registered makes get_terms() fail for all of them.
		$taxonomies = array_filter( $taxonomies, 'taxonomy_exists' );
		if ( ! $taxonomies ) {
			return;
		}
		$terms = get_terms(
			array(
				'taxonomy'   => $taxonomies,
				'name__like' => $q,
				'hide_empty' => true,
				'lang'       => '',
			)
		);
		if ( is_wp_error( $terms ) || ! $terms ) {
			return;
		}
		$tax_query = array( 'relation' => 'OR' );
		foreach ( $terms as $term ) {
			$tax_query[] = array(
				'taxonomy' => $term->taxonomy,
				'field'    => 'term_id',
				'terms'    => $term->term_id,
			);
		}
		$ids = array(
			'post_type'      => 'product',
			'post_status'    => 'publish',
			'posts_per_page' => -1,
			'fields'         => 'ids',
			'lang'           => '',
		);
		// ponytail: two unpaged ID queries per search; a posts_search filter if large catalogues get slow.
		$found = array_merge(
			get_posts( array_merge( $ids, array( 'tax_query' => $tax_query ) ) ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- the matched terms.
			get_posts(
				array_merge(
					$ids,
					array(
						's'              => $q,
						'search_columns' => array( 'post_title' ),
					)
				)
			)
		);
		if ( isset( $args['post__in'] ) ) {
			$found = array_intersect( $args['post__in'], $found );
		}
		unset( $args['s'], $args['search_columns'] );
		$args['post__in'] = $found ? array_values( array_unique( $found ) ) : array( 0 );
	}

	/**
	 * Ask for the products in the language of the shopper, when a translation plugin is active.
	 * Without one, the locale is ignored (ADR 321 section 1).
	 *
	 * @param array  $args   WP_Query arguments.
	 * @param string $locale The shopper language, such as `de`.
	 */
	private static function apply_locale( array &$args, $locale ) {
		if ( ! preg_match( '/^[a-z]{2}$/', $locale ) ) {
			return;
		}
		if ( function_exists( 'pll_languages_list' ) && in_array( $locale, (array) pll_languages_list(), true ) ) {
			$args['lang'] = $locale;
		} elseif ( has_action( 'wpml_switch_language' ) ) {
			do_action( 'wpml_switch_language', $locale ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API, not a hook of this plugin.
		}
	}

	/**
	 * One item of the contract (ADR 321 section 3), from the payload of the fast wall preview.
	 * Null for a product that hangs alone (ADR 294), as `poster_params()` says.
	 *
	 * @param WC_Product $product A product that `is_eligible()` accepts.
	 * @return array|null
	 */
	private static function item( WC_Product $product ) {
		$params = SeeOnWall_Catalogue_Preview::poster_params( $product );
		if ( isset( $params['galleryWall'] ) ) {
			return null;
		}
		$status  = SeeOnWall_Product_Status::resolve( $product );
		$inches  = 'in' === SeeOnWall_Storefront::display_size_unit();
		$divisor = $inches ? 2.54 : 1;

		$item = array(
			'productPageUrl' => $params['productPageUrl'],
			'posterTitle'    => $params['posterTitle'],
			'posterUrl'      => $params['posterUrl'],
			'sizeUnit'       => $inches ? 'in' : 'cm',
			'productId'      => (string) $product->get_id(),
		);
		// The contract has numbers in `sizeUnit`. The resolver gives the size in centimetres.
		if ( isset( $params['posterWidth'] ) ) {
			$item['posterWidth']  = $status['size']['widthCm'] / $divisor;
			$item['posterHeight'] = $status['size']['heightCm'] / $divisor;
		}
		foreach ( array( 'posterSizes', 'posterInset', 'posterMat', 'posterMatColor' ) as $field ) {
			if ( isset( $params[ $field ] ) ) {
				$item[ $field ] = $params[ $field ];
			}
		}
		$options = json_decode( SeeOnWall_Product_Meta::frame_options( $product ), true );
		if ( is_array( $options ) && $options ) {
			$item['frameOptions'] = $options;
		} elseif ( isset( $params['framePreset'] ) ) {
			// One frame for every variation: the preview always shows it.
			$item['frameOptions'] = array( $params['framePreset'] );
		}
		// The AR flag of the product (ADR 341 sections 7 and 15). A product with AR off stays in the rail.
		if ( isset( $params['ar'] ) ) {
			$item['ar'] = $params['ar'];
		}
		// The depth, in `sizeUnit`, and the sides of the print (ADR 341 section 14).
		$depth = SeeOnWall_Product_Meta::print_depth_cm( $product );
		if ( null !== $depth ) {
			$item['printDepth'] = round( $depth / $divisor, 4 );
		}
		if ( isset( $params['printEdge'] ) ) {
			$item['printEdge'] = $params['printEdge'];
		}
		// The tile image of the Products tab. Without a smaller size it is the poster image,
		// which the tile uses anyway.
		$thumbnail = SeeOnWall_Products_Api::scan_url( $status['image'] );
		if ( $thumbnail && $thumbnail !== $item['posterUrl'] ) {
			$item['thumbnailUrl'] = $thumbnail;
		}
		return $item;
	}
}
