<?php
/**
 * The per-product settings, and the post meta they live in (ADR 208).
 *
 * Three things are decided per product and not per store: whether this product gets the
 * button, which image the wall preview shows, and — when that image is a mockup — which
 * rectangle of it is the print (ADR 092). Each is one post meta key, and this class is the
 * only place those keys are read or written. The product tab, the quick-edit and bulk-edit
 * panels, the CSV columns and the storefront all go through it, so a value written on one
 * surface means the same thing on every other.
 *
 * The two keys that predate the tab, `seeonwall_preview_enabled` and `seeonwall_image_url`,
 * keep their names and stay unprefixed. A merchant who set them by hand in the Custom Fields
 * panel, or with `update_post_meta()` from a script, keeps what they set. The attachment ID
 * the media picker writes is new and prefixed, since a number chosen in a picker is not a
 * value anyone edits by hand.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Reads and writes the per-product SeeOnWall settings.
 */
class SeeOnWall_Product_Meta {

	/**
	 * Whether this product gets the button: 'yes', 'no', or '' to follow the store setting.
	 *
	 * Three states, not two (ADR 208, following the Shopify override of ADR 084). '' defers
	 * to the store's product-visibility setting; 'yes' shows the button whatever that
	 * setting says; 'no' hides it whatever that setting says. The store setting decides what
	 * '' means: under "all products where a size can be found" it shows, under "only products
	 * with the preview enabled" it does not.
	 */
	const ENABLED_KEY = 'seeonwall_preview_enabled';

	/** An image URL the merchant typed or imported. Honoured as the poster image when set. */
	const IMAGE_URL_KEY = 'seeonwall_image_url';

	/** A media-library attachment the merchant picked. Wins over the URL when both are set. */
	const IMAGE_ID_KEY = '_seeonwall_image_id';

	/** The artwork rectangle inside the poster image, as "left,top,width,height" (ADR 092). */
	const INSET_KEY = '_seeonwall_poster_inset';

	/**
	 * The sizes a product is sold in, as "WxH,WxH" in the store's dimension unit (ADR 208).
	 *
	 * For a product that has no variations to carry its sizes: a simple product sold in three
	 * sizes through an add-on, or one whose Shipping dimensions describe the box and not the
	 * print. In the store's unit and not in centimetres, so it reads like the Dimensions fields
	 * beside it and moves with them if the store changes its unit. The resolver converts.
	 */
	const SIZES_KEY = '_seeonwall_poster_sizes';

	/** The most sizes one product declares. Past this a size picker stops being a picker. */
	const MAX_SIZES = 20;

	/** The three values {@see self::ENABLED_KEY} can hold. */
	const ENABLED_STATES = array( '', 'yes', 'no' );

	/**
	 * Read the preview state of a product, normalised to one of {@see self::ENABLED_STATES}.
	 *
	 * The meta was a plain string in the Custom Fields panel before the tab existed, so any
	 * of the common truthy spellings count as 'yes' and the common falsy ones as 'no'. A
	 * value that is neither — a typo, a word — is treated as unset rather than as 'no': a
	 * merchant who wrote "maybe" did not decide, and the store setting is the answer for a
	 * product that did not decide.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string '', 'yes' or 'no'.
	 */
	public static function enabled( $product ) {
		return self::normalize_enabled( self::read( $product, self::ENABLED_KEY ) );
	}

	/**
	 * Map any stored or submitted spelling of the preview state onto the three states.
	 *
	 * @param mixed $value A raw value.
	 * @return string '', 'yes' or 'no'.
	 */
	public static function normalize_enabled( $value ) {
		if ( is_bool( $value ) ) {
			return $value ? 'yes' : 'no';
		}
		if ( ! is_scalar( $value ) ) {
			return '';
		}
		$value = strtolower( trim( (string) $value ) );
		if ( in_array( $value, array( 'yes', '1', 'true', 'on', 'show' ), true ) ) {
			return 'yes';
		}
		if ( in_array( $value, array( 'no', '0', 'false', 'off', 'hide' ), true ) ) {
			return 'no';
		}
		return '';
	}

	/**
	 * Write the preview state. '' deletes the meta rather than storing an empty string, so
	 * "follow the store setting" is the absence of a decision, the same as it was before the
	 * tab existed.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $value   Any spelling; see {@see self::normalize_enabled()}.
	 */
	public static function set_enabled( WC_Product $product, $value ) {
		$state = self::normalize_enabled( $value );
		if ( '' === $state ) {
			$product->delete_meta_data( self::ENABLED_KEY );
		} else {
			$product->update_meta_data( self::ENABLED_KEY, $state );
		}
		SeeOnWall_Product_Status::flush();
	}

	/**
	 * The attachment ID of the picked poster image, or 0.
	 *
	 * An ID whose attachment is gone counts as 0: the merchant deleted the image from the
	 * media library, and a preview of a missing file is a broken preview. The meta itself is
	 * left in place, so the tab can say what happened instead of showing nothing.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return int
	 */
	public static function image_id( $product ) {
		$id = absint( self::read( $product, self::IMAGE_ID_KEY ) );
		return $id && wp_attachment_is_image( $id ) ? $id : 0;
	}

	/**
	 * The stored attachment ID, whether or not the attachment still exists.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return int
	 */
	public static function raw_image_id( $product ) {
		return absint( self::read( $product, self::IMAGE_ID_KEY ) );
	}

	/**
	 * The typed poster image URL, validated as a URL, or ''.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function image_url( $product ) {
		return self::sanitize_image_url( self::read( $product, self::IMAGE_URL_KEY ) );
	}

	/**
	 * Validate a poster image URL. Anything `esc_url_raw()` will not vouch for is ''.
	 *
	 * @param mixed $value A raw value.
	 * @return string
	 */
	public static function sanitize_image_url( $value ) {
		if ( ! is_scalar( $value ) ) {
			return '';
		}
		$value = trim( (string) $value );
		if ( '' === $value ) {
			return '';
		}
		$url = esc_url_raw( $value, array( 'http', 'https' ) );
		return $url ? $url : '';
	}

	/**
	 * The poster image the merchant declared for this product, or null when they declared
	 * none and the storefront falls back to the product's own image.
	 *
	 * The picked attachment wins over the typed URL. The tab clears one when the merchant
	 * sets the other, so the two only coexist when a script or an import wrote them, and
	 * the picker is the more deliberate of the two.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return array{source: string, url: string, id: int}|null `source` is 'library' or 'url'.
	 */
	public static function declared_image( $product ) {
		$id = self::image_id( $product );
		if ( $id ) {
			$url = wp_get_attachment_image_url( $id, 'full' );
			if ( $url ) {
				return array(
					'source' => 'library',
					'url'    => $url,
					'id'     => $id,
				);
			}
		}

		$url = self::image_url( $product );
		if ( '' !== $url ) {
			return array(
				'source' => 'url',
				'url'    => $url,
				'id'     => 0,
			);
		}

		return null;
	}

	/**
	 * Point the product at a media-library image. Clears the typed URL, since the picker
	 * replaces it, and clears the inset, since a rectangle measured on the previous image
	 * says nothing about this one (ADR 092) — unless the image is the one already set.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param int        $id      Attachment ID, or 0 to clear.
	 */
	public static function set_image_id( WC_Product $product, $id ) {
		$id = absint( $id );
		if ( self::raw_image_id( $product ) === $id ) {
			return;
		}
		if ( $id ) {
			$product->update_meta_data( self::IMAGE_ID_KEY, (string) $id );
			$product->delete_meta_data( self::IMAGE_URL_KEY );
		} else {
			$product->delete_meta_data( self::IMAGE_ID_KEY );
		}
		$product->delete_meta_data( self::INSET_KEY );
		SeeOnWall_Product_Status::flush();
	}

	/**
	 * Point the product at an image URL. Clears the picked attachment and the inset for the
	 * reasons {@see self::set_image_id()} gives — unless the URL is the one already set.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $url     The URL, or '' to clear.
	 */
	public static function set_image_url( WC_Product $product, $url ) {
		$url = self::sanitize_image_url( $url );
		if ( self::image_url( $product ) === $url ) {
			return;
		}
		if ( '' !== $url ) {
			$product->update_meta_data( self::IMAGE_URL_KEY, $url );
			$product->delete_meta_data( self::IMAGE_ID_KEY );
		} else {
			$product->delete_meta_data( self::IMAGE_URL_KEY );
		}
		$product->delete_meta_data( self::INSET_KEY );
		SeeOnWall_Product_Status::flush();
	}

	/**
	 * The stored artwork inset, or '' when unset.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function inset( $product ) {
		$value = self::read( $product, self::INSET_KEY );
		return is_string( $value ) ? $value : '';
	}

	/**
	 * Store an artwork inset. Anything malformed clears the field rather than persisting a
	 * value the visualizer and the compositor would silently ignore at render time.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $value   Raw "left,top,width,height".
	 */
	public static function set_inset( WC_Product $product, $value ) {
		$clean = SeeOnWall_Button_Settings::sanitize_inset( $value );
		if ( '' === $clean ) {
			$product->delete_meta_data( self::INSET_KEY );
		} else {
			$product->update_meta_data( self::INSET_KEY, $clean );
		}
		SeeOnWall_Product_Status::flush();
	}

	/**
	 * The declared sizes, or an empty array. See {@see self::parse_sizes()} for what each
	 * entry reports: the store's unit, the real centimetres, and the merchant's own spelling.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return array<int, array{w: float, h: float, cmW: float, cmH: float, written: string, label: string}>
	 */
	public static function sizes( $product ) {
		return self::parse_sizes( self::read( $product, self::SIZES_KEY ) );
	}

	/**
	 * Store the declared sizes. Anything malformed is dropped rather than persisted; an empty
	 * result clears the field.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $value   Raw "WxH,WxH".
	 */
	public static function set_sizes( WC_Product $product, $value ) {
		$clean = self::sanitize_sizes( $value );
		if ( '' === $clean ) {
			$product->delete_meta_data( self::SIZES_KEY );
		} else {
			$product->update_meta_data( self::SIZES_KEY, $clean );
		}
		SeeOnWall_Product_Status::flush();
	}

	/**
	 * Normalise a sizes list, keeping each entry as the merchant wrote it.
	 *
	 * The unit sign is tolerated either way (`x`, `×`, `X`), duplicates are dropped, smallest
	 * real area first, at most {@see self::MAX_SIZES}. An entry that names a format or states
	 * a unit keeps that spelling — `a4` is stored as `a4`, not as the centimetres it works out
	 * to — because the shopper is shown the name, and a number cannot be turned back into one.
	 *
	 * @param mixed $value Raw value.
	 * @return string '' when nothing usable, else the canonical list.
	 */
	public static function sanitize_sizes( $value ) {
		$pairs = self::parse_sizes( $value );
		if ( ! $pairs ) {
			return '';
		}
		$entries = array();
		foreach ( $pairs as $pair ) {
			$entries[] = $pair['written'];
		}
		return implode( ',', $entries );
	}

	/**
	 * Parse a sizes list into entries. Total: a malformed entry is skipped, never fatal.
	 *
	 * Every entry reports three things, because three different callers need three different
	 * answers. `w`/`h` are in the store's WooCommerce dimension unit, which is what the admin
	 * screens show and what this list has always held. `cmW`/`cmH` are the real size, which is
	 * what the preview needs. `written` is the merchant's own spelling, which is what goes
	 * back into the meta and out to the storefront so a name survives the round trip.
	 *
	 * A bare pair means the store's unit, as it always has. An entry that declares itself —
	 * `a4`, `12x16in`, `430x510mm` — is absolute and is converted *into* the store's unit for
	 * `w`/`h` rather than being read as if it were already in it (ADR 094).
	 *
	 * @param mixed $value Raw value.
	 * @return array<int, array{w: float, h: float, cmW: float, cmH: float, written: string, label: string}>
	 *         Distinct, smallest real area first.
	 */
	public static function parse_sizes( $value ) {
		if ( ! is_scalar( $value ) ) {
			return array();
		}
		$value = str_replace( array( '×', 'X' ), array( 'x', 'x' ), (string) $value );

		// A decimal comma splits the list into halves that cannot be put back together, and the
		// half left behind looks like a valid size. Refuse the list rather than store a wrong one.
		if ( SeeOnWall_Size_Parser::looks_like_split_decimal( $value ) ) {
			return array();
		}

		// Read each entry on its own, then decide what the list keeps: whether an entry is a
		// size is a question about that entry, while duplicates and the cap are questions
		// about the list around it.
		$pairs = array();
		foreach ( explode( ',', $value ) as $entry ) {
			$size = self::read_entry( trim( $entry ) );
			if ( ! $size ) {
				continue;
			}

			// Keyed on the real size, so `a4` and the centimetres it works out to are one
			// entry rather than two identical pills. The first spelling seen is the one kept.
			$key = SeeOnWall_Variations::format_number( $size['cmW'] ) . 'x' . SeeOnWall_Variations::format_number( $size['cmH'] );
			if ( isset( $pairs[ $key ] ) ) {
				continue;
			}
			$pairs[ $key ] = $size;
			if ( count( $pairs ) >= self::MAX_SIZES ) {
				break;
			}
		}

		$pairs = array_values( $pairs );
		usort(
			$pairs,
			function ( $a, $b ) {
				$area_a = $a['cmW'] * $a['cmH'];
				$area_b = $b['cmW'] * $b['cmH'];
				if ( $area_a === $area_b ) {
					return 0;
				}
				return ( $area_a < $area_b ) ? -1 : 1;
			}
		);
		return $pairs;
	}

	/**
	 * One entry of a sizes list, or null when it is not a size this plugin can store.
	 *
	 * A bare pair means the store's WooCommerce dimension unit; an entry that names a format
	 * or states a unit is absolute and is converted into that unit instead (ADR 094). An entry
	 * that is half of each — `a4x30`, absolute on the width and store-relative on the height —
	 * is refused, because no single conversion is right for both of its axes.
	 *
	 * @param string $entry Raw entry, already trimmed.
	 * @return array{w: float, h: float, cmW: float, cmH: float, written: string, label: string}|null
	 */
	private static function read_entry( $entry ) {
		if ( '' === $entry ) {
			return null;
		}
		$parsed = SeeOnWall_Size_Parser::parse_entry( $entry, 'cm' );
		if ( ! $parsed ) {
			return null;
		}

		// Asked of the entry with its spaces taken out: the grammar tolerates `50 x 70`, and
		// this list has accepted `50 × 70` since before it had a grammar at all. Matching the
		// spelled-out form would refuse both and silently drop a size a merchant already has.
		$declared = SeeOnWall_Size_Parser::declares_unit( $entry );
		$compact  = preg_replace( '/\s+/', '', $entry );
		if ( ! $declared && ! preg_match( '/^\d+(?:\.\d+)?x\d+(?:\.\d+)?$/', $compact ) ) {
			return null;
		}

		if ( $declared ) {
			// Absolute already. Its numbers in the store's unit are what the admin shows.
			$cm_w = $parsed['widthCm'];
			$cm_h = $parsed['heightCm'];
			$w    = SeeOnWall_Storefront::convert_from_cm( $cm_w );
			$h    = SeeOnWall_Storefront::convert_from_cm( $cm_h );
		} else {
			// Bare numbers are the store's unit. Its own converter does this, because the
			// store may be set to a unit the ADR 094 grammar cannot spell, such as yards.
			$w    = $parsed['widthCm'];
			$h    = $parsed['heightCm'];
			$cm_w = SeeOnWall_Storefront::convert_to_cm( $w );
			$cm_h = SeeOnWall_Storefront::convert_to_cm( $h );
		}
		if ( ! $w || ! $h || ! $cm_w || ! $cm_h ) {
			return null;
		}

		return array(
			'w'       => (float) $w,
			'h'       => (float) $h,
			'cmW'     => (float) $cm_w,
			'cmH'     => (float) $cm_h,
			'written' => self::written_form( $entry, $w, $h ),
			'label'   => $parsed['label'],
		);
	}

	/**
	 * The spelling an entry is stored and re-displayed as.
	 *
	 * A declared entry keeps what the merchant typed, lowercased so `A4` and `a4` are one
	 * thing in the meta; a bare pair is rewritten from its numbers, which is what trims
	 * `50 × 70` down to `50x70` and drops trailing zeros.
	 *
	 * @param string $entry Raw entry, already trimmed.
	 * @param float  $w     Width in the store's unit.
	 * @param float  $h     Height in the store's unit.
	 * @return string
	 */
	private static function written_form( $entry, $w, $h ) {
		if ( SeeOnWall_Size_Parser::declares_unit( $entry ) ) {
			return strtolower( preg_replace( '/\s+/', '', $entry ) );
		}
		return SeeOnWall_Variations::format_number( $w ) . 'x' . SeeOnWall_Variations::format_number( $h );
	}

	/**
	 * Read one meta value from a product object or a product ID.
	 *
	 * Through the product object where there is one, so a value set on the object and not
	 * yet saved is what the caller sees — the save handlers set several keys in a row and
	 * the later ones read the earlier ones.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @param string         $key     Meta key.
	 * @return mixed
	 */
	private static function read( $product, $key ) {
		if ( $product instanceof WC_Product ) {
			return $product->get_meta( $key, true );
		}
		$product_id = (int) $product;
		return $product_id ? get_post_meta( $product_id, $key, true ) : '';
	}
}
