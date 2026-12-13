<?php
/**
 * Why a product does or does not get the button (ADR 208).
 *
 * The storefront decides whether to print a button from four facts: the store is connected,
 * the product is not excluded, there is an image, and where the size comes from — the
 * product, or the size control on its page (ADR 303). As an addition, not a condition, there
 * may be a frame. Before this class those facts were read inside
 * {@see SeeOnWall_Storefront::mount_html()} and nowhere else, so the only way to learn why a
 * product had no button was to read the code.
 *
 * This class reads the same facts once and says what it found. The storefront renders from
 * the answer, and the product tab, the products list and the CSV export show the answer, so
 * the three cannot disagree: a product the tab calls "Live" is a product the storefront
 * prints a button for, because the tab asked the same function the storefront did. That is
 * the lesson of the Shopify admin block (ADR 111), which bundles the app's own status module
 * for exactly this reason.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Resolves the storefront verdict for one product, with the facts behind it.
 */
class SeeOnWall_Product_Status {

	/** The button is printed. */
	const LIVE = 'live';

	/** The button is not printed; `reason` says why. */
	const BLOCKED = 'blocked';

	/** The store is not connected to SeeOnWall. */
	const REASON_NOT_CONNECTED = 'not_connected';

	/** The merchant hid the button on this product. */
	const REASON_DISABLED = 'disabled';

	/** The store shows the button only on products that opt in, and this one has not. */
	const REASON_NOT_OPTED_IN = 'not_opted_in';

	/** The store shows the button only in some categories or tags, and this product is in none of them (ADR 361). */
	const REASON_NOT_TARGETED = 'not_targeted';

	/** No image to preview. */
	const REASON_NO_IMAGE = 'no_image';

	/**
	 * Every reason, in the order the storefront checks them. The tab lists its checks in
	 * this order too, so the first failing check on screen is the reason the storefront
	 * gives.
	 */
	const REASONS = array(
		self::REASON_NOT_CONNECTED,
		self::REASON_DISABLED,
		self::REASON_NOT_OPTED_IN,
		self::REASON_NOT_TARGETED,
		self::REASON_NO_IMAGE,
	);

	/** The `aspect` gallery rule: the aspect ratios differ by at most this fraction (GalleryImageRule.ASPECT_TOLERANCE). */
	const ASPECT_TOLERANCE = 0.02;

	/**
	 * Memoised results, keyed by product ID. The enqueue pass and the render pass on a
	 * product page both ask, and the products list asks once per row.
	 *
	 * @var array<int, array>
	 */
	private static $cache = array();

	/**
	 * The chosen terms with their translations and subcategories, keyed by taxonomy and IDs.
	 *
	 * @var array<string, int[]>
	 */
	private static $category_cache = array();

	/**
	 * Whether the category that is saved now gets a new parent.
	 *
	 * @var bool
	 */
	private static $moved = false;

	/**
	 * The gallery image that the rule picked, keyed by product ID. The product tab asks after
	 * resolve(), and `aspect` reads the metadata of every image.
	 *
	 * @var array<int, int>
	 */
	private static $gallery_ids = array();

	/**
	 * Forget the memoised results when a store setting the verdict depends on changes.
	 *
	 * The settings screen saves and the Products tab asks again in the same process only
	 * in tests, but a memo that outlives the facts it was computed from is wrong wherever
	 * that happens.
	 */
	public static function init() {
		foreach ( array(
			'update_option_' . SeeOnWall_Button_Settings::OPTION_KEY,
			'add_option_' . SeeOnWall_Button_Settings::OPTION_KEY,
			'update_option_' . SeeOnWall_Connect::OPTION_STORE_TOKEN,
			'add_option_' . SeeOnWall_Connect::OPTION_STORE_TOKEN,
			'delete_option_' . SeeOnWall_Connect::OPTION_STORE_TOKEN,
		) as $hook ) {
			add_action( $hook, array( __CLASS__, 'flush' ) );
		}
		add_action(
			'set_object_terms',
			function ( $object_id, $terms, $tt_ids, $taxonomy ) {
				if ( self::reads_terms( $taxonomy ) ) {
					self::flush();
				}
			},
			10,
			4
		);
		// A category that moves changes the verdict of every product in it. A new name does not.
		add_filter(
			'wp_update_term_parent',
			function ( $parent_id, $term_id, $taxonomy ) {
				$term = get_term( $term_id, $taxonomy );
				if ( self::reads_terms( $taxonomy ) && 'product_cat' === $taxonomy && $term instanceof WP_Term && (int) $term->parent !== (int) $parent_id ) {
					self::$moved = true;
				}
				return $parent_id;
			},
			10,
			3
		);
		add_action(
			'edited_product_cat',
			function () {
				if ( self::$moved ) {
					self::$moved = false;
					self::flush();
					SeeOnWall_Products_Api::flush_index();
				}
			}
		);
	}

	/**
	 * Whether a change of the terms of this taxonomy can change a verdict: only in the `targeted`
	 * mode, and only for categories and tags (ADR 361). A deleted term needs no hook of its own:
	 * WordPress sets the terms of each of its products again, and the settings forget it.
	 *
	 * @param string $taxonomy The taxonomy.
	 * @return bool
	 */
	public static function reads_terms( $taxonomy ) {
		return in_array( $taxonomy, array( 'product_cat', 'product_tag' ), true )
			&& 'targeted' === SeeOnWall_Button_Settings::get()['attachmentMode'];
	}

	/**
	 * Forget every memoised result. Meta setters and setting changes call this, and tests
	 * write meta and ask again within one request.
	 */
	public static function flush() {
		self::$cache          = array();
		self::$gallery_ids    = array();
		self::$category_cache = array();
		// The verdict is computed from these, and the offers from the verdict (ADR 235).
		SeeOnWall_Variations::flush();
		SeeOnWall_Frame_Presets::flush_memo();
		SeeOnWall_Offers::flush();
	}

	/**
	 * Resolve the verdict and the facts for one product.
	 *
	 * Every facet is filled in whatever the verdict, because the tab shows them all: a
	 * product that is blocked for want of an image still has a size the merchant wants to
	 * see confirmed. Only the verdict follows the storefront's short-circuit order.
	 *
	 * @param WC_Product $product The product.
	 * @return array{
	 *   verdict: string,
	 *   reason: string,
	 *   connected: bool,
	 *   enabled: string,
	 *   attachmentMode: string,
	 *   targeted: bool,
	 *   imageSource: string,
	 *   image: array{source: string, url: string, id: int, declared: bool},
	 *   size: array{source: string, widthCm: float|null, heightCm: float|null, sizes: array, sizesFrom: string, unit: string, declared: array},
	 *   frame: array{source: string, name: string, names: array, catalogue: array},
	 *   inset: string,
	 *   insetApplies: bool
	 * }
	 */
	public static function resolve( WC_Product $product ) {
		$product_id = $product->get_id();
		if ( isset( self::$cache[ $product_id ] ) ) {
			return self::$cache[ $product_id ];
		}

		$settings  = SeeOnWall_Button_Settings::get();
		$connected = SeeOnWall_Connect::is_connected();
		$enabled   = SeeOnWall_Product_Meta::enabled( $product );
		$size      = self::resolve_size( $product );
		$image     = self::resolve_image( $product, $settings, $size );
		$frame     = self::resolve_frame( $product );
		$targeted  = 'targeted' === $settings['attachmentMode'] && self::targeted( $product, $settings );

		// The inset is only valid for the image it was measured against, so it rides along
		// only when the poster is the merchant's own declared image. The product's gallery
		// image is the theme's to change, and a rectangle measured on a previous one would
		// crop the wrong picture (ADR 092).
		$inset         = SeeOnWall_Product_Meta::inset( $product );
		$inset_applies = $image['declared'] && '' !== $inset;

		$reason = '';
		if ( ! $connected ) {
			$reason = self::REASON_NOT_CONNECTED;
		} elseif ( 'no' === $enabled ) {
			$reason = self::REASON_DISABLED;
		} elseif ( '' === $enabled && 'custom_field' === $settings['attachmentMode'] ) {
			$reason = self::REASON_NOT_OPTED_IN;
		} elseif ( '' === $enabled && 'targeted' === $settings['attachmentMode'] && ! $targeted ) {
			$reason = self::REASON_NOT_TARGETED;
		} elseif ( 'none' === $image['source'] ) {
			$reason = self::REASON_NO_IMAGE;
		}

		$result = array(
			'verdict'        => '' === $reason ? self::LIVE : self::BLOCKED,
			'reason'         => $reason,
			'connected'      => $connected,
			'enabled'        => $enabled,
			'attachmentMode' => $settings['attachmentMode'],
			'targeted'       => $targeted,
			'imageSource'    => $settings['imageSource'],
			'image'          => $image,
			'size'           => $size,
			'frame'          => $frame,
			'inset'          => $inset,
			'insetApplies'   => $inset_applies,
		);

		self::$cache[ $product_id ] = $result;
		return $result;
	}

	/**
	 * Whether the product is in a chosen category or one of its subcategories, or has a chosen tag
	 * (ADR 361). The same rule as {@see self::targeted_ids()}. Only the parent product has terms.
	 *
	 * @param WC_Product $product  The product.
	 * @param array      $settings The button settings.
	 * @return bool
	 */
	public static function targeted( WC_Product $product, array $settings ) {
		$id = $product->get_parent_id() ? $product->get_parent_id() : $product->get_id();
		return (bool) array_intersect( wc_get_product_term_ids( $id, 'product_cat' ), self::chosen( $settings['targetCategories'], 'product_cat' ) )
			|| (bool) array_intersect( wc_get_product_term_ids( $id, 'product_tag' ), self::chosen( $settings['targetTags'], 'product_tag' ) );
	}

	/**
	 * The IDs of the products in these categories or their subcategories, or with these tags. The
	 * same rule as {@see self::targeted()}, in one query, in all languages. The setup wizard and
	 * the catalogue use it.
	 *
	 * @param int[]    $categories Category IDs.
	 * @param int[]    $tags       Tag IDs.
	 * @param string[] $statuses   Post statuses.
	 * @return int[]
	 */
	public static function targeted_ids( array $categories, array $tags, array $statuses = SeeOnWall_Products_Api::STATUSES ) {
		$tax_query = array( 'relation' => 'OR' );
		if ( $categories ) {
			$tax_query[] = array(
				'taxonomy'         => 'product_cat',
				'field'            => 'term_id',
				'terms'            => self::chosen( $categories, 'product_cat' ),
				'include_children' => false,
			);
		}
		if ( $tags ) {
			$tax_query[] = array(
				'taxonomy' => 'product_tag',
				'field'    => 'term_id',
				'terms'    => self::chosen( $tags, 'product_tag' ),
			);
		}
		if ( 1 === count( $tax_query ) ) {
			return array();
		}
		// WPML: query all languages, then set the language back.
		$wpml_lang = apply_filters( 'wpml_current_language', null ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
		if ( $wpml_lang ) {
			do_action( 'wpml_switch_language', 'all' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
		}
		$query = new WP_Query(
			array(
				'post_type'      => 'product',
				'post_status'    => $statuses,
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				// Polylang: all languages.
				'lang'           => '',
				'tax_query'      => $tax_query, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- one query in place of one per product.
			)
		);
		if ( $wpml_lang ) {
			do_action( 'wpml_switch_language', $wpml_lang ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
		}
		return array_map( 'intval', $query->posts );
	}

	/**
	 * The chosen terms with their translations in each language of Polylang or WPML, and for
	 * categories all their subcategories. A translated product has the translated terms, and the
	 * merchant chooses the terms of one language (ADR 361).
	 *
	 * @param int[]  $ids      Term IDs.
	 * @param string $taxonomy `product_cat` or `product_tag`.
	 * @return int[]
	 */
	private static function chosen( array $ids, $taxonomy ) {
		$key = $taxonomy . ':' . implode( ',', $ids );
		if ( ! isset( self::$category_cache[ $key ] ) ) {
			$all = $ids;
			foreach ( $ids as $id ) {
				if ( function_exists( 'pll_get_term_translations' ) ) {
					$all = array_merge( $all, array_values( (array) pll_get_term_translations( $id ) ) );
				} elseif ( has_filter( 'wpml_object_id' ) ) {
					foreach ( array_keys( (array) apply_filters( 'wpml_active_languages', null ) ) as $lang ) { // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
						$all[] = apply_filters( 'wpml_object_id', $id, $taxonomy, false, $lang ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- the WPML API.
					}
				}
			}
			if ( 'product_cat' === $taxonomy ) {
				foreach ( $all as $id ) {
					$children = get_term_children( (int) $id, 'product_cat' );
					if ( is_array( $children ) ) {
						$all = array_merge( $all, $children );
					}
				}
			}
			self::$category_cache[ $key ] = array_values( array_unique( array_filter( array_map( 'intval', $all ) ) ) );
		}
		return self::$category_cache[ $key ];
	}

	/**
	 * Return the dimensions that can be copied into a local preset without reading a product page.
	 *
	 * The order matches {@see self::resolve_size()}: the list a merchant set by hand answers
	 * first, and the variations behind it.
	 *
	 * @param WC_Product $product Product to inspect.
	 * @return array{source: string, sizes: array<int, array{w: float, h: float}>}|null
	 */
	public static function preset_candidate( WC_Product $product ) {
		$declared = SeeOnWall_Product_Meta::sizes( $product );
		if ( $declared ) {
			return array(
				'source' => 'declared',
				'sizes'  => $declared,
			);
		}

		$variations = self::variation_sizes( $product );
		if ( $variations ) {
			return array(
				'source' => 'variations',
				'sizes'  => $variations,
			);
		}

		return null;
	}

	/**
	 * Visible variation sizes in the store's unit, or an empty list.
	 *
	 * @param WC_Product $product Product to inspect.
	 * @return array<int, array{w: float, h: float}>
	 */
	public static function variation_sizes( WC_Product $product ) {
		$sizes = array();
		foreach ( SeeOnWall_Variations::for_product( $product )['sizes'] as $size ) {
			$sizes[] = array(
				'w' => (float) SeeOnWall_Storefront::convert_from_cm( $size['w'] ),
				'h' => (float) SeeOnWall_Storefront::convert_from_cm( $size['h'] ),
			);
		}
		return $sizes;
	}

	/**
	 * Which image the preview shows, per the store's `imageSource` setting.
	 *
	 * `first_image`: the merchant's declared image when there is one, else the product image
	 * that the `galleryImage` rule picks. `custom_field`: the declared image only, and no
	 * button without one.
	 *
	 * @param WC_Product $product  The product.
	 * @param array      $settings The store settings.
	 * @param array      $size     The result of {@see self::resolve_size()}.
	 * @return array{source: string, url: string, id: int, declared: bool}
	 */
	private static function resolve_image( WC_Product $product, array $settings, array $size ) {
		$declared = SeeOnWall_Product_Meta::declared_image( $product );
		if ( $declared ) {
			$declared['declared'] = true;
			return $declared;
		}

		if ( 'custom_field' !== $settings['imageSource'] ) {
			$gallery_id                              = self::pick_gallery_image( $product, $settings['galleryImage'], $size );
			self::$gallery_ids[ $product->get_id() ] = $gallery_id;
			$url                                     = $gallery_id ? wp_get_attachment_image_url( $gallery_id, 'full' ) : '';
			if ( $url ) {
				return array(
					'source'   => 'gallery',
					'url'      => $url,
					'id'       => $gallery_id,
					'declared' => false,
				);
			}
		}

		return array(
			'source'   => 'none',
			'url'      => '',
			'id'       => 0,
			'declared' => false,
		);
	}

	/**
	 * The product image that the store's `galleryImage` rule picks, or 0. For the product tab.
	 *
	 * @param WC_Product $product The product.
	 * @return int
	 */
	public static function gallery_image_id( WC_Product $product ) {
		$size = self::resolve( $product )['size'];
		$id   = $product->get_id();
		if ( ! isset( self::$gallery_ids[ $id ] ) ) {
			self::$gallery_ids[ $id ] = self::pick_gallery_image( $product, SeeOnWall_Button_Settings::get()['galleryImage'], $size );
		}
		return self::$gallery_ids[ $id ];
	}

	/**
	 * The product image and the gallery images of a product, in that order, each once.
	 *
	 * @param WC_Product $product The product.
	 * @return int[]
	 */
	public static function image_ids( WC_Product $product ) {
		$ids = array_merge( array( (int) $product->get_image_id() ), array_map( 'intval', $product->get_gallery_image_ids() ) );
		return array_values( array_unique( array_filter( $ids ) ) );
	}

	/**
	 * Apply a gallery rule (ADR 335) to the featured image and the gallery images, in that order.
	 *
	 * The rule is the one of the Shopify app (GalleryImageRule.kt, ADR 257). Keep the two the
	 * same. A position past the end gives the last image. `aspect` gives the first image with
	 * the aspect ratio of the first size, or the first image when no image has it or the size
	 * is not known here.
	 *
	 * @param WC_Product $product The product.
	 * @param string     $rule    `first`, `last`, `aspect` or a 1-based position.
	 * @param array      $size    The result of {@see self::resolve_size()}.
	 * @return int The attachment id, or 0.
	 */
	private static function pick_gallery_image( WC_Product $product, $rule, array $size ) {
		if ( 'first' === $rule ) {
			// The common case reads no gallery.
			return (int) $product->get_image_id();
		}
		$ids = self::image_ids( $product );
		if ( ! $ids ) {
			return 0;
		}
		if ( 'last' === $rule ) {
			return end( $ids );
		}
		if ( 'aspect' === $rule ) {
			$first = $size['sizes'][0] ?? null;
			if ( $first && $first['w'] > 0 && $first['h'] > 0 ) {
				$target = $first['w'] / $first['h'];
				// One query for the metadata of every image, in place of one per image.
				update_meta_cache( 'post', $ids );
				foreach ( $ids as $id ) {
					$meta = wp_get_attachment_metadata( $id );
					if ( ! empty( $meta['width'] ) && ! empty( $meta['height'] )
						&& abs( $meta['width'] / $meta['height'] / $target - 1 ) <= self::ASPECT_TOLERANCE ) {
						return $id;
					}
				}
			}
			return $ids[0];
		}
		return $ids[ min( count( $ids ), max( 1, (int) $rule ) ) - 1 ];
	}

	/**
	 * Where the preview gets the size of the print.
	 *
	 * The list on the SeeOnWall tab first, then the sizes that the variations name in their
	 * attributes, then the size control on the product page (ADR 303). The Shipping dimensions
	 * of WooCommerce are not read: they often measure the box, and a merchant could not see
	 * that from the product tab.
	 *
	 * A variable product sold in several sizes lists them all and names none — WooCommerce
	 * preselects a variation only when the merchant set default attributes, and the
	 * storefront script reports that through `found_variation` on the form's own init.
	 * One distinct size is not a choice, so it is the poster's size outright.
	 *
	 * @param WC_Product $product The product.
	 * @return array{source: string, widthCm: float|null, heightCm: float|null, sizes: array, sizesFrom: string, unit: string, declared: array, variations: array}
	 */
	private static function resolve_size( WC_Product $product ) {
		// The declared list (ADR 208), kept in centimetres from here on like every other size.
		// The spelling the merchant used rides along: an entry written as `a4` reaches the
		// shopper as an A4 pill, and only the entry itself still knows that (ADR 094).
		$declared = array();
		foreach ( SeeOnWall_Product_Meta::sizes( $product ) as $pair ) {
			if ( $pair['cmW'] && $pair['cmH'] ) {
				$declared[] = array(
					'w'       => (float) $pair['cmW'],
					'h'       => (float) $pair['cmH'],
					'written' => $pair['written'],
					'label'   => $pair['label'],
				);
			}
		}

		$result = array(
			'source'     => 'page',
			'widthCm'    => null,
			'heightCm'   => null,
			'sizes'      => array(),
			'sizesFrom'  => '',
			'unit'       => (string) get_option( 'woocommerce_dimension_unit', 'cm' ),
			'declared'   => $declared,
			// Whichever source wins, so the tab can show what clearing the list falls back to.
			'variations' => SeeOnWall_Variations::for_product( $product )['sizes'],
		);

		// The list on the SeeOnWall tab wins. It is the one size a merchant set by hand *for
		// the preview*. A merchant who wants the variations back clears the list.
		$list = $declared ? $declared : $result['variations'];
		if ( $list ) {
			return self::with_sizes( $result, $declared ? 'declared' : 'variations', $list );
		}

		$result['sizesFrom'] = SeeOnWall_Storefront::sizes_from();
		return $result;
	}

	/**
	 * Record a resolved list of sizes.
	 *
	 * A list of one is the size of the poster outright. Several name none, and the shopper picks
	 * between them in the preview (ADR 102).
	 *
	 * @param array  $result The result being built.
	 * @param string $source Which source answered.
	 * @param array  $sizes  The sizes, in centimetres.
	 * @return array
	 */
	private static function with_sizes( array $result, $source, array $sizes ) {
		$result['source'] = $source;
		$result['sizes']  = $sizes;
		if ( 1 === count( $sizes ) ) {
			$result['widthCm']  = $sizes[0]['w'];
			$result['heightCm'] = $sizes[0]['h'];
		}
		return $result;
	}

	/**
	 * The frame the product is sold in (ADR 164), and the catalogue it was matched against.
	 *
	 * @param WC_Product $product The product.
	 * @return array{source: string, name: string, names: array, catalogue: array}
	 */
	private static function resolve_frame( WC_Product $product ) {
		$frames = SeeOnWall_Frame_Presets::for_product( $product );

		$source = 'none';
		if ( '' !== $frames['default'] ) {
			$source = 'fixed';
		} elseif ( SeeOnWall_Frame_Presets::varies( $frames ) ) {
			$source = 'varies';
		}

		return array(
			'source'    => $source,
			'name'      => $frames['default'],
			'names'     => array_values( $frames['names'] ),
			'catalogue' => SeeOnWall_Frame_Presets::catalogue(),
		);
	}

	/**
	 * A one-word label for a verdict, for the products list and the CSV export.
	 *
	 * @param array $status Result of {@see self::resolve()}.
	 * @return string
	 */
	public static function label( array $status ) {
		if ( self::LIVE === $status['verdict'] ) {
			return __( 'Live', 'seeonwall-for-woocommerce' );
		}
		switch ( $status['reason'] ) {
			case self::REASON_NOT_CONNECTED:
				return __( 'Not connected', 'seeonwall-for-woocommerce' );
			case self::REASON_DISABLED:
				return __( 'Hidden', 'seeonwall-for-woocommerce' );
			case self::REASON_NOT_OPTED_IN:
				return __( 'Not enabled', 'seeonwall-for-woocommerce' );
			case self::REASON_NOT_TARGETED:
				return __( 'Not in categories or tags', 'seeonwall-for-woocommerce' );
			case self::REASON_NO_IMAGE:
			default:
				return __( 'No image', 'seeonwall-for-woocommerce' );
		}
	}
}
