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
	 *   size: array{source: string, widthCm: float|null, heightCm: float|null, sizes: array, sizesFrom: string, unit: string},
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
	 * A store that keeps its sizes in a control on the product page (ADR 185) names that
	 * control on every product, not only on the ones nothing else can size (ADR 231). The two
	 * answer different questions: everything resolved here reads WooCommerce's own Shipping
	 * fields, which hold the tube in a shop that posts its prints rolled, while the control
	 * holds the size the shopper picked. The snippet reads the control at the moment of the
	 * click and uses what is resolved here when it cannot.
	 *
	 * @param WC_Product $product The product.
	 * @return array{source: string, widthCm: float|null, heightCm: float|null, sizes: array, sizesFrom: string, unit: string, dimensions: array|null, declared: array}
	 */
	private static function resolve_size( WC_Product $product ) {
		$unit      = (string) get_option( 'woocommerce_dimension_unit', 'cm' );
		$width_cm  = SeeOnWall_Storefront::poster_width_cm( $product );
		$height_cm = SeeOnWall_Storefront::poster_height_cm( $product );

		// The declared list (ADR 208), converted from the store's unit the way the Dimensions
		// fields are, and kept in centimetres from here on like every other size.
		$declared = array();
		foreach ( SeeOnWall_Product_Meta::sizes( $product ) as $pair ) {
			$w = SeeOnWall_Storefront::convert_to_cm( $pair['w'] );
			$h = SeeOnWall_Storefront::convert_to_cm( $pair['h'] );
			if ( $w && $h ) {
				$declared[] = array(
					'w' => (float) $w,
					'h' => (float) $h,
				);
			}
		}

		$result = array(
			'source'     => 'none',
			'widthCm'    => null,
			'heightCm'   => null,
			'sizes'      => array(),
			'sizesFrom'  => '',
			'unit'       => $unit,
			// Every source the product carries, whichever one wins, so the tab can say what is
			// there now and what a list would replace.
			'dimensions' => $width_cm && $height_cm ? array(
				'widthCm'  => (float) $width_cm,
				'heightCm' => (float) $height_cm,
			) : null,
			'declared'   => $declared,
		);

		// The control the store reads its sizes from, whatever the product measures on its own
		// (ADR 231). It is not one of the sources below and does not compete with them: it wins
		// at the click, and they are what the button falls back to when it cannot be read.
		$result['sizesFrom'] = SeeOnWall_Storefront::sizes_from();

		$variations = SeeOnWall_Variations::for_product( $product );

		// Variations first, then the declared list, then the product's own dimensions: a
		// variation measures the print the shopper is buying; a list is what the merchant
		// wrote for this product; the dimensions are often the box.
		$list = $variations['sizes'] ? $variations['sizes'] : $declared;
		if ( $list ) {
			$result['source'] = $variations['sizes'] ? 'variations' : 'declared';
			$result['sizes']  = $list;
			if ( 1 === count( $list ) ) {
				$result['widthCm']  = $list[0]['w'];
				$result['heightCm'] = $list[0]['h'];
			}
			return $result;
		}

		if ( $width_cm && $height_cm ) {
			$result['source']   = 'dimensions';
			$result['widthCm']  = (float) $width_cm;
			$result['heightCm'] = (float) $height_cm;
			return $result;
		}

		// Nothing on the product measures it, so the control is not a preference here but the
		// only size there is. The verdict below turns on this: without it the product has none.
		if ( '' !== $result['sizesFrom'] ) {
			$result['source'] = 'page';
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
