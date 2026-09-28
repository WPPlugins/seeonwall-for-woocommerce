<?php
/**
 * Why a product does or does not get the button (ADR 208).
 *
 * The storefront decides whether to print a button from five facts: the store is connected,
 * the product is not excluded, there is an image, there is a size, and — as an addition, not
 * a condition — there may be a frame. Before this class those facts were read inside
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

	/** No image to preview. */
	const REASON_NO_IMAGE = 'no_image';

	/** No size to preview at. */
	const REASON_NO_SIZE = 'no_size';

	/**
	 * Every reason, in the order the storefront checks them. The tab lists its checks in
	 * this order too, so the first failing check on screen is the reason the storefront
	 * gives.
	 */
	const REASONS = array(
		self::REASON_NOT_CONNECTED,
		self::REASON_DISABLED,
		self::REASON_NOT_OPTED_IN,
		self::REASON_NO_IMAGE,
		self::REASON_NO_SIZE,
	);

	/**
	 * Memoised results, keyed by product ID. The enqueue pass and the render pass on a
	 * product page both ask, and the products list asks once per row.
	 *
	 * @var array<int, array>
	 */
	private static $cache = array();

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
	}

	/**
	 * Forget every memoised result. Meta setters and setting changes call this, and tests
	 * write meta and ask again within one request.
	 */
	public static function flush() {
		self::$cache = array();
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
	 *   imageSource: string,
	 *   image: array{source: string, url: string, id: int, declared: bool},
	 *   size: array{source: string, widthCm: float|null, heightCm: float|null, sizes: array, sizesFrom: string, ignored: string, unit: string},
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
		$image     = self::resolve_image( $product, $settings['imageSource'] );
		$size      = self::resolve_size( $product );
		$frame     = self::resolve_frame( $product );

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
		} elseif ( 'none' === $image['source'] ) {
			$reason = self::REASON_NO_IMAGE;
		} elseif ( 'none' === $size['source'] ) {
			$reason = self::REASON_NO_SIZE;
		}

		$result = array(
			'verdict'        => '' === $reason ? self::LIVE : self::BLOCKED,
			'reason'         => $reason,
			'connected'      => $connected,
			'enabled'        => $enabled,
			'attachmentMode' => $settings['attachmentMode'],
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
	 * Return the dimensions that can be copied into a local preset without reading a product page.
	 *
	 * The order matches {@see self::resolve_size()}: the list a merchant set by hand answers
	 * first, and the variations behind it. Deliberately also under the strict page mode, which
	 * reads no variation size itself (ADR 239): seeding a list from the variations is how a
	 * store on that mode gives such a product a size, so the numbers are offered here.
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

		$width  = $product->get_width();
		$height = $product->get_height();
		if ( SeeOnWall_Storefront::convert_to_cm( $width ) && SeeOnWall_Storefront::convert_to_cm( $height ) ) {
			return array(
				'source' => SeeOnWall_Storefront::sizes_from() && ! SeeOnWall_Storefront::page_size_only() ? 'dimensions_fallback' : 'dimensions',
				'sizes'  => array(
					array(
						'w' => (float) $width,
						'h' => (float) $height,
					),
				),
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
	 * `first_image`: the merchant's declared image when there is one, else the product's
	 * own image. `custom_field`: the declared image only, and no button without one.
	 *
	 * @param WC_Product $product      The product.
	 * @param string     $image_source The store setting.
	 * @return array{source: string, url: string, id: int, declared: bool}
	 */
	private static function resolve_image( WC_Product $product, $image_source ) {
		$declared = SeeOnWall_Product_Meta::declared_image( $product );
		if ( $declared ) {
			$declared['declared'] = true;
			return $declared;
		}

		if ( 'custom_field' !== $image_source ) {
			$gallery_id = (int) $product->get_image_id();
			$url        = $gallery_id ? wp_get_attachment_image_url( $gallery_id, 'full' ) : '';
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
	 * Where the preview gets the size of the print.
	 *
	 * A variable product sold in several sizes lists them all and names none — WooCommerce
	 * preselects a variation only when the merchant set default attributes, and the
	 * storefront script reports that through `found_variation` on the form's own init.
	 * One distinct size is not a choice, so it is the poster's size outright. It wins over
	 * the parent's own dimensions: a variation measures the print, while a parent left
	 * filled in usually measures the shipping box.
	 *
	 * What a product states about itself outranks the store setting (ADR 231): the sizes on its
	 * variations, and the list on its SeeOnWall tab. Both are set per product and by hand, so
	 * they answer for that product whatever the store is configured to read.
	 *
	 * The setting decides the rest. It offers the product's Dimensions, or a control on the
	 * product page (ADR 185) with those Dimensions behind it, or that control alone. The last is
	 * for the shop whose Dimensions measure what the print is posted in: there the fallback would
	 * draw the postal tube at true scale, and no preview is better than a wrong one — and for the
	 * same reason it reads no variation size either, which leaves the list on the tab as the only
	 * size such a store can state on the server (ADR 239).
	 *
	 * @param WC_Product $product The product.
	 * @return array{source: string, widthCm: float|null, heightCm: float|null, sizes: array, sizesFrom: string, ignored: string, unit: string, dimensions: array|null, declared: array}
	 */
	private static function resolve_size( WC_Product $product ) {
		$unit      = (string) get_option( 'woocommerce_dimension_unit', 'cm' );
		$width_cm  = SeeOnWall_Storefront::poster_width_cm( $product );
		$height_cm = SeeOnWall_Storefront::poster_height_cm( $product );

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
			'source'     => 'none',
			'widthCm'    => null,
			'heightCm'   => null,
			'sizes'      => array(),
			'sizesFrom'  => '',
			// 'dimensions' when the store reads the page and refuses the fallback while the
			// product has one, for the screens that have to say the numbers are read by nobody.
			'ignored'    => '',
			'unit'       => $unit,
			// Every source the product carries, whichever one wins, so the tab can say what is
			// there now and what a list would replace.
			'dimensions' => $width_cm && $height_cm ? array(
				'widthCm'  => (float) $width_cm,
				'heightCm' => (float) $height_cm,
			) : null,
			'declared'   => $declared,
		);

		// What the product states about itself, before the store setting is consulted at all.
		// A variation measures the print the shopper is buying; a list is what the merchant
		// wrote for this one product.
		// The list on the SeeOnWall tab wins. It is the one size a merchant set by hand *for
		// the preview*, and it exists precisely for the product whose other measurements are
		// not the print — a variation sized as the mailer, a parent sized as the tube. A
		// merchant who wants the variations back clears the list.
		//
		// The strict page mode reads no variation size either (ADR 239). A store that says its
		// own measurements are not the print says it of every measurement it keeps, and a shop
		// that posts rolled carries the tube on the variation as readily as on the parent. The
		// list on the tab stays the exception: it is written for the preview and nothing else.
		$variations = SeeOnWall_Storefront::page_size_only()
			? array()
			: SeeOnWall_Variations::for_product( $product )['sizes'];

		$list = $declared ? $declared : $variations;
		if ( $list ) {
			return self::with_sizes( $result, $declared ? 'declared' : 'variations', $list );
		}

		// Then the setting. A control on the page answers for a product that states nothing,
		// and the Dimensions stand behind it unless the store has said they are not the print.
		$result['sizesFrom'] = SeeOnWall_Storefront::sizes_from();
		$has_dimensions      = (bool) ( $width_cm && $height_cm );

		if ( '' !== $result['sizesFrom'] && ( SeeOnWall_Storefront::page_size_only() || ! $has_dimensions ) ) {
			$result['source'] = 'page';
			if ( $has_dimensions ) {
				$result['ignored'] = 'dimensions';
			}
			return $result;
		}

		if ( $has_dimensions ) {
			$result['source']   = 'dimensions';
			$result['widthCm']  = (float) $width_cm;
			$result['heightCm'] = (float) $height_cm;
		}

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
			'catalogue' => array_values( SeeOnWall_Frame_Presets::names() ),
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
			case self::REASON_NO_IMAGE:
				return __( 'No image', 'seeonwall-for-woocommerce' );
			case self::REASON_NO_SIZE:
			default:
				return __( 'No size', 'seeonwall-for-woocommerce' );
		}
	}
}
