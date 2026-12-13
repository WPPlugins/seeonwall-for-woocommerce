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
	 * with the preview enabled" it does not, and under "only products in chosen categories or
	 * tags" it shows when the product is in one of them (ADR 361).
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
	 * For a product that has no variations to carry its sizes, such as a simple product sold
	 * in three sizes through an add-on. In the store's unit and not in centimetres, so it moves
	 * with the unit if the store changes it. The resolver converts.
	 */
	const SIZES_KEY = '_seeonwall_poster_sizes';

	/** The most sizes one product declares. Past this a size picker stops being a picker. */
	const MAX_SIZES = 20;

	/**
	 * A mat that is part of the product (ADR 250), as the merchant typed it in the store's
	 * dimension unit: `3`, `50x70:5`, `21x30:30x40`.
	 *
	 * Not tied to the poster image, unlike the inset. The mat is part of what the shop sells,
	 * not of the picture, so a new image keeps it.
	 */
	const MAT_KEY = '_seeonwall_poster_mat';

	/** The colour of that mat, `#RRGGBB`. Kept only with a list, as the backend keeps it. */
	const MAT_COLOR_KEY = '_seeonwall_poster_mat_color';

	/** The longest list the backend keeps (`PosterMat.MAX_SPEC_LENGTH`). */
	const MAX_MAT_LENGTH = 1024;

	/**
	 * The frames that the shopper can pick (ADR 282), as the JSON text of `data-frame-options`:
	 * names of frame presets, and `null` for no frame.
	 */
	const FRAME_OPTIONS_KEY = '_seeonwall_frame_options';

	/** The most entries of the list: 35 presets and `null` (ADR 282 section 1). */
	const MAX_FRAME_OPTIONS = 36;

	/** The longest preset name. The width of the `frame_preset.name` column. */
	const MAX_FRAME_OPTION_LENGTH = 50;

	/**
	 * 'yes' when the declared size is the outer size of the print and its frame (ADR 282). The
	 * preview then draws the print smaller by two frame widths. Kept only with a list that
	 * names a preset, because a frame of no width changes nothing.
	 */
	const FRAME_SIZE_INCLUDED_KEY = '_seeonwall_frame_size_included';

	/** 'off' when the product always hangs alone on a wall (ADR 294). Unset: it can share a wall. */
	const GALLERY_WALL_KEY = '_seeonwall_gallery_wall';

	/**
	 * 'off': the preview shows no 3D and no AR for the product (ADR 341 section 7). 'on': it shows
	 * them also when the shop shows them on chosen products only (section 15). Unset: the shop
	 * setting applies.
	 */
	const AR_KEY = '_seeonwall_ar';

	/**
	 * The depth of the print (ADR 341 section 14): a number in the dimension unit of the store.
	 * For a canvas, it is the depth of the stretcher. Unset: a paper print.
	 */
	const PRINT_DEPTH_KEY = '_seeonwall_print_depth';

	/** The largest depth, in centimetres. The frame engine has the same limit. */
	const MAX_PRINT_DEPTH_CM = 10;

	/**
	 * The sides of the print (ADR 341 section 14): 'wrap', 'mirror' or a colour '#rrggbb'. Unset:
	 * the default of the shop applies.
	 */
	const PRINT_EDGE_KEY = '_seeonwall_print_edge';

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
	 * The stored mat list, or '' when unset.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function mat( $product ) {
		$value = self::read( $product, self::MAT_KEY );
		return is_string( $value ) ? $value : '';
	}

	/**
	 * The stored mat colour, or '' when unset.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function mat_color( $product ) {
		$value = self::read( $product, self::MAT_COLOR_KEY );
		return is_string( $value ) ? $value : '';
	}

	/**
	 * Store the mat and its colour. A list that is not stored clears the colour too, because
	 * a colour with no mat to paint means nothing.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $mat     Raw mat list.
	 * @param mixed      $color   Raw `#RRGGBB` colour.
	 */
	public static function set_mat( WC_Product $product, $mat, $color ) {
		$mat   = self::sanitize_mat( $mat );
		$color = is_scalar( $color ) ? strtoupper( trim( (string) $color ) ) : '';
		if ( '' === $mat ) {
			$product->delete_meta_data( self::MAT_KEY );
			$product->delete_meta_data( self::MAT_COLOR_KEY );
			return;
		}
		$product->update_meta_data( self::MAT_KEY, $mat );
		if ( preg_match( '/^#[0-9A-F]{6}$/', $color ) ) {
			$product->update_meta_data( self::MAT_COLOR_KEY, $color );
		} else {
			$product->delete_meta_data( self::MAT_COLOR_KEY );
		}
	}

	/**
	 * The stored list of frames, as JSON text, or '' when unset.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function frame_options( $product ) {
		$value = self::read( $product, self::FRAME_OPTIONS_KEY );
		return is_string( $value ) ? self::sanitize_frame_options( $value ) : '';
	}

	/**
	 * Store the list of frames. A value that the snippet would ignore clears the meta.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $value   Raw JSON text.
	 */
	public static function set_frame_options( WC_Product $product, $value ) {
		$clean = self::sanitize_frame_options( $value );
		if ( '' === $clean ) {
			$product->delete_meta_data( self::FRAME_OPTIONS_KEY );
		} else {
			$product->update_meta_data( self::FRAME_OPTIONS_KEY, $clean );
		}
		if ( ! self::names_a_preset( $clean ) ) {
			$product->delete_meta_data( self::FRAME_SIZE_INCLUDED_KEY );
		}
	}

	/**
	 * Whether the declared size includes the frame. True only while the list names a preset.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return bool
	 */
	public static function frame_size_included( $product ) {
		return 'yes' === self::read( $product, self::FRAME_SIZE_INCLUDED_KEY )
			&& self::names_a_preset( self::frame_options( $product ) );
	}

	/**
	 * Whether the product always hangs alone on a wall (ADR 294).
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return bool
	 */
	public static function gallery_wall_off( $product ) {
		return 'off' === self::read( $product, self::GALLERY_WALL_KEY );
	}

	/**
	 * The AR flag of the product (ADR 341 sections 7 and 15).
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string 'on', 'off', or '' when the shop setting applies.
	 */
	public static function ar( $product ) {
		$value = self::read( $product, self::AR_KEY );
		return in_array( $value, array( 'on', 'off' ), true ) ? $value : '';
	}

	/**
	 * Store the AR flag (ADR 341 sections 7 and 15).
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $value   'on' or 'off'. Anything else clears the flag.
	 */
	public static function set_ar( WC_Product $product, $value ) {
		if ( 'on' === $value || 'off' === $value ) {
			$product->update_meta_data( self::AR_KEY, $value );
		} else {
			$product->delete_meta_data( self::AR_KEY );
		}
	}

	/**
	 * A depth of the print as typed, with a decimal point, or '' when it is not a depth
	 * (ADR 341 section 14): a number that is more than 0 and at most 10 cm in the unit of the
	 * store. The button writes hundredths of a centimetre, so the check uses them too.
	 *
	 * @param mixed $value Raw depth, in the dimension unit of the store.
	 * @return string
	 */
	public static function sanitize_print_depth( $value ) {
		$value = is_scalar( $value ) ? str_replace( ',', '.', trim( (string) $value ) ) : '';
		if ( ! preg_match( '/^\d+(?:\.\d+)?$/', $value ) ) {
			return '';
		}
		$cm = round( (float) SeeOnWall_Storefront::convert_to_cm( $value ), 2 );
		return $cm > 0 && $cm <= self::MAX_PRINT_DEPTH_CM ? $value : '';
	}

	/**
	 * The depth of the print in the dimension unit of the store, or '' when unset. A stored depth
	 * that is not valid in the unit of the store now reads as unset.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function print_depth( $product ) {
		return self::sanitize_print_depth( self::read( $product, self::PRINT_DEPTH_KEY ) );
	}

	/**
	 * The depth of the print in centimetres, or null when unset.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return float|null
	 */
	public static function print_depth_cm( $product ) {
		$depth = self::print_depth( $product );
		return '' === $depth ? null : round( (float) SeeOnWall_Storefront::convert_to_cm( $depth ), 2 );
	}

	/**
	 * The sides of a print in lower case, or '' when the value is not 'wrap', 'mirror' or '#rrggbb'.
	 *
	 * @param mixed $value Raw sides.
	 * @return string
	 */
	public static function sanitize_print_edge( $value ) {
		$value = is_scalar( $value ) ? strtolower( trim( (string) $value ) ) : '';
		return preg_match( '/^(?:wrap|mirror|#[0-9a-f]{6})$/', $value ) ? $value : '';
	}

	/**
	 * The sides of the print, or '' when the default of the shop applies.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function print_edge( $product ) {
		return self::sanitize_print_edge( self::read( $product, self::PRINT_EDGE_KEY ) );
	}

	/**
	 * Store the depth and the sides of the print (ADR 341 section 14). A value that is not valid
	 * is not stored.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $depth   Raw depth, in the dimension unit of the store.
	 * @param mixed      $edge    Raw sides.
	 */
	public static function set_print( WC_Product $product, $depth, $edge ) {
		foreach ( array(
			self::PRINT_DEPTH_KEY => self::sanitize_print_depth( $depth ),
			self::PRINT_EDGE_KEY  => self::sanitize_print_edge( $edge ),
		) as $key => $value ) {
			if ( '' === $value ) {
				$product->delete_meta_data( $key );
			} else {
				$product->update_meta_data( $key, $value );
			}
		}
	}

	/**
	 * Store the gallery wall flag (ADR 294).
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $value   'off' to keep the product alone. Anything else clears the flag.
	 */
	public static function set_gallery_wall( WC_Product $product, $value ) {
		if ( 'off' === $value ) {
			$product->update_meta_data( self::GALLERY_WALL_KEY, 'off' );
		} else {
			$product->delete_meta_data( self::GALLERY_WALL_KEY );
		}
	}

	/**
	 * Store the flag. Call it after {@see self::set_frame_options()}, because the flag needs the
	 * new list.
	 *
	 * @param WC_Product $product The product. The caller saves it.
	 * @param mixed      $value   'yes' to set the flag. Anything else clears it.
	 */
	public static function set_frame_size_included( WC_Product $product, $value ) {
		$list = $product->get_meta( self::FRAME_OPTIONS_KEY, true );
		if ( 'yes' === $value && is_string( $list ) && self::names_a_preset( $list ) ) {
			$product->update_meta_data( self::FRAME_SIZE_INCLUDED_KEY, 'yes' );
		} else {
			$product->delete_meta_data( self::FRAME_SIZE_INCLUDED_KEY );
		}
	}

	/**
	 * Whether a stored list has an entry that is not `null`.
	 *
	 * @param string $json The list, as {@see self::sanitize_frame_options()} returns it.
	 * @return bool
	 */
	private static function names_a_preset( $json ) {
		$list = '' === $json ? null : json_decode( $json, true );
		return is_array( $list ) && count( array_filter( $list, 'is_string' ) ) > 0;
	}

	/**
	 * The list as compact JSON, or '' when it is not a JSON array that the snippet accepts.
	 *
	 * The rules are the rules of the snippet (ADR 282 section 1): 1 to 21 entries, and each entry
	 * is `null` or a name of 1 to 50 characters. A name is trimmed. The snippet ignores a list that
	 * breaks a rule, so the plugin does not store one.
	 *
	 * @param mixed $value Raw JSON text.
	 * @return string
	 */
	public static function sanitize_frame_options( $value ) {
		if ( ! is_string( $value ) ) {
			return '';
		}
		$list = json_decode( trim( $value ), true );
		if ( ! is_array( $list ) || array_values( $list ) !== $list ) {
			return '';
		}
		if ( count( $list ) < 1 || count( $list ) > self::MAX_FRAME_OPTIONS ) {
			return '';
		}
		foreach ( $list as $i => $entry ) {
			if ( null === $entry ) {
				continue;
			}
			if ( ! is_string( $entry ) ) {
				return '';
			}
			$entry = trim( $entry );
			if ( '' === $entry || mb_strlen( $entry ) > self::MAX_FRAME_OPTION_LENGTH ) {
				return '';
			}
			$list[ $i ] = $entry;
		}
		return (string) wp_json_encode( $list, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	}

	/**
	 * The mat list, trimmed, or '' when it is empty or holds anything outside the size grammar.
	 * The same bound and characters as `PosterMat.sanitizeSpec` on the backend, so a list this
	 * stores is one the backend keeps. The visualizer reads the entries.
	 *
	 * @param mixed $value Raw mat list.
	 * @return string
	 */
	public static function sanitize_mat( $value ) {
		$value = is_scalar( $value ) ? trim( (string) $value ) : '';
		if ( '' === $value || mb_strlen( $value ) > self::MAX_MAT_LENGTH ) {
			return '';
		}
		return preg_match( '/^[0-9A-Za-z.,:×\s"\'″′”-]+$/u', $value ) ? $value : '';
	}

	/**
	 * One mat value of a bulk size, trimmed, or ''. A decimal comma becomes a point, as the
	 * product tab writes it, so `2,5` is one width and not two entries. A colon would start a
	 * new key, so a value with one is refused.
	 *
	 * @param mixed $value Raw mat value: a width, or a size.
	 * @return string
	 */
	public static function sanitize_mat_value( $value ) {
		$value = is_scalar( $value ) ? str_replace( ',', '.', trim( (string) $value ) ) : '';
		if ( '' === $value || false !== strpos( $value, ':' ) ) {
			return '';
		}
		return self::sanitize_mat( $value );
	}

	/**
	 * The mat of each REST size object that has one (ADR 310), keyed on the size
	 * ({@see SeeOnWall_Size_Parser::size_key()} of its centimetres). Two spellings of one size
	 * are one size, and the first mat given for it is kept, so a mat on a duplicate row is not
	 * lost. A row whose size does not read has no mat to keep.
	 *
	 * The browser checks the same rule, but a REST call need not come from the browser.
	 *
	 * @param mixed $sizes   REST size objects: `written` or `w` and `h`, and an optional `mat`.
	 * @param bool  $lenient Drop a mat that does not read or fit, in place of a refusal. For a
	 *                       stored size set: a change of the store's unit can make a mat too wide.
	 * @return array<string, string>|null The mats, or null when a mat does not read or leaves
	 *                                    its size no opening.
	 */
	public static function size_mats( $sizes, $lenient = false ) {
		$mats = array();
		foreach ( is_array( $sizes ) ? $sizes : array() as $size ) {
			if ( ! is_array( $size ) || ! isset( $size['mat'] ) || ! is_scalar( $size['mat'] ) || '' === trim( (string) $size['mat'] ) ) {
				continue;
			}
			$parsed = self::parse_sizes( self::size_object_entry( $size ) );
			if ( 1 !== count( $parsed ) ) {
				continue;
			}
			$mat = self::sanitize_mat_value( $size['mat'] );
			if ( '' === $mat || ! self::mat_fits( $parsed[0], $mat ) ) {
				if ( $lenient ) {
					continue;
				}
				return null;
			}
			$key = SeeOnWall_Size_Parser::size_key( $parsed[0]['cmW'], $parsed[0]['cmH'] );
			if ( ! isset( $mats[ $key ] ) ) {
				$mats[ $key ] = $mat;
			}
		}
		return $mats;
	}

	/**
	 * One REST size object as a sizes list entry: the merchant's spelling, else the pair.
	 *
	 * @param mixed $size REST size object.
	 * @return string
	 */
	public static function size_object_entry( $size ) {
		if ( ! is_array( $size ) ) {
			return '';
		}
		if ( isset( $size['written'] ) && is_scalar( $size['written'] ) && '' !== trim( (string) $size['written'] ) ) {
			return trim( (string) $size['written'] );
		}
		if ( isset( $size['w'], $size['h'] ) && is_scalar( $size['w'] ) && is_scalar( $size['h'] ) ) {
			return trim( (string) $size['w'] ) . 'x' . trim( (string) $size['h'] );
		}
		return '';
	}

	/**
	 * Whether a mat value leaves its size an opening, with the rules of `resolvePosterMat` in
	 * the visualizer: a width on each side, a smaller size for the window, or a larger size for
	 * a mat around the print, at most 500 cm.
	 *
	 * @param array{cmW: float, cmH: float} $size The size, in centimetres.
	 * @param string                        $mat  The mat value, in the store's unit.
	 * @return bool
	 */
	private static function mat_fits( array $size, $mat ) {
		$value = self::read_mat_size( $mat );
		if ( $value ) {
			$outside = $value['cmW'] * $value['cmH'] > $size['cmW'] * $size['cmH'];
			if ( $outside ? $value['cmW'] < $size['cmW'] || $value['cmH'] < $size['cmH'] : $value['cmW'] > $size['cmW'] || $value['cmH'] > $size['cmH'] ) {
				return false;
			}
			if ( $outside && ( $value['cmW'] > 500 || $value['cmH'] > 500 ) ) {
				return false;
			}
			return abs( $value['cmW'] - $size['cmW'] ) + abs( $value['cmH'] - $size['cmH'] ) > 0;
		}
		$width = self::mat_length_cm( $mat );
		return null !== $width && $width > 0 && 2 * $width < $size['cmW'] && 2 * $width < $size['cmH'];
	}

	/**
	 * The mat list with the mat of each given size set (ADR 310). The entry of the size is
	 * replaced, else the entry of the size turned (ADR 213), the same order as the preview reads
	 * them. The entry of the size turned is not replaced when the product sells that size too:
	 * it is the mat of that size. A size with no entry gets one at the end. A size that has the
	 * mat already, from its entry, the entry of the size turned or the default width, does not
	 * change, and a list in which nothing changes is returned as stored.
	 *
	 * @param string                                                              $raw     Stored mat list.
	 * @param array<int, array{key: string, cmW: float, cmH: float, mat: string}> $mats    Sizes and their mats.
	 * @param array<int, array{cmW: float, cmH: float}>                           $offered The sizes of the product.
	 * @return array{mat: string, reason: string} The new list, or the stored list and why it
	 *                                            stays: `mat_unusable` when the preview does not
	 *                                            use the stored list, `mat_too_long` when the new
	 *                                            list is longer than the backend keeps,
	 *                                            `mat_invalid` when the stored list has a
	 *                                            character that a mat list cannot have.
	 */
	public static function merge_mat( $raw, array $mats, array $offered = array() ) {
		$raw = (string) $raw;
		if ( ! $mats ) {
			return array(
				'mat'    => $raw,
				'reason' => '',
			);
		}
		// A character that a mat list cannot have: the stored list came from an import or a
		// direct edit of the meta. The typed mats and the size keys use the mat grammar only.
		if ( '' !== $raw && mb_strlen( $raw ) <= self::MAX_MAT_LENGTH && self::sanitize_mat( $raw ) !== trim( $raw ) ) {
			return array(
				'mat'    => $raw,
				'reason' => 'mat_invalid',
			);
		}
		$entries  = array();
		$defaults = 0;
		$default  = null;
		foreach ( explode( ',', $raw ) as $entry ) {
			if ( '' !== trim( $entry ) ) {
				$entries[] = trim( $entry );
				if ( false === strpos( $entry, ':' ) ) {
					++$defaults;
					$default = trim( $entry );
				}
			}
		}
		// Two widths without a size: a decimal comma. The preview does not use the list.
		if ( $defaults > 1 ) {
			return array(
				'mat'    => $raw,
				'reason' => 'mat_unusable',
			);
		}
		$changed = false;
		foreach ( $mats as $mat ) {
			$found = null;
			foreach ( array( false, true ) as $turned ) {
				foreach ( $entries as $i => $entry ) {
					$colon = strrpos( $entry, ':' );
					$size  = false === $colon ? null : self::read_mat_size( trim( substr( $entry, 0, $colon ) ) );
					if ( ! $size || ! self::same_mat_size( $size, $mat, $turned ) ) {
						continue;
					}
					$owned = $turned && array_filter(
						$offered,
						function ( $other ) use ( $size ) {
							return self::same_mat_size( $size, $other, false );
						}
					);
					if ( ! $owned ) {
						$found = array( $i, $turned );
						break 2;
					}
				}
			}
			// The mat that the preview uses for the size now: its entry, or the default width. The
			// same mat is no change.
			$now = null === $found ? $default : substr( $entries[ $found[0] ], strrpos( $entries[ $found[0] ], ':' ) + 1 );
			if ( null !== $now && self::same_mat_value( trim( $now ), $mat['mat'], null !== $found && $found[1] ) ) {
				continue;
			}
			$line    = $mat['key'] . ':' . $mat['mat'];
			$changed = true;
			if ( null === $found ) {
				$entries[] = $line;
			} else {
				$entries[ $found[0] ] = $line;
			}
		}
		if ( ! $changed ) {
			return array(
				'mat'    => $raw,
				'reason' => '',
			);
		}
		// The backend keeps a list of MAX_MAT_LENGTH in the centimetre form that the snippet
		// sends, which is longer than the list as typed.
		$list = implode( ', ', $entries );
		if ( mb_strlen( $list ) > self::MAX_MAT_LENGTH || mb_strlen( self::cm_mat( $list ) ) > self::MAX_MAT_LENGTH ) {
			return array(
				'mat'    => $raw,
				'reason' => 'mat_too_long',
			);
		}
		return array(
			'mat'    => $list,
			'reason' => '',
		);
	}

	/**
	 * Whether two mat values give the same mat: two sizes, the second turned with $turned, or two
	 * widths, in centimetres within 0.05 cm.
	 *
	 * @param string $a      A mat value, as stored.
	 * @param string $b      A mat value, as typed for the size.
	 * @param bool   $turned The stored value is the entry of the size turned.
	 * @return bool
	 */
	private static function same_mat_value( $a, $b, $turned ) {
		$size_a = self::read_mat_size( $a );
		$size_b = self::read_mat_size( $b );
		if ( $size_a || $size_b ) {
			return $size_a && $size_b && self::same_mat_size( $size_a, $size_b, $turned );
		}
		$width_a = self::mat_length_cm( $a );
		$width_b = self::mat_length_cm( $b );
		return null !== $width_a && null !== $width_b && abs( $width_a - $width_b ) <= 0.05;
	}

	/**
	 * Whether two sizes in centimetres are the same, within the 0.05 cm of `sameSize`.
	 *
	 * @param array{cmW: float, cmH: float} $a      A size.
	 * @param array{cmW: float, cmH: float} $b      A size.
	 * @param bool                          $turned Compare $b lying the other way.
	 * @return bool
	 */
	private static function same_mat_size( array $a, array $b, $turned ) {
		$w = $turned ? $b['cmH'] : $b['cmW'];
		$h = $turned ? $b['cmW'] : $b['cmH'];
		return abs( $a['cmW'] - $w ) <= 0.05 && abs( $a['cmH'] - $h ) <= 0.05;
	}

	/**
	 * The mat list as the snippet takes it: every size and width in centimetres, with the unit
	 * written out (`3cm,21cmx30cm:30cmx40cm`), or '' for no mat.
	 *
	 * The merchant types the list in the store's unit, which can be mm, m or yd. The snippet
	 * reads a number without a unit in cm or in, so the list is converted here, with the rules
	 * the sizes list uses. An entry that does not read is left out, as the visualizer leaves it
	 * out. Two widths without a size refuse the list, because `3,5` is a decimal comma.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string
	 */
	public static function snippet_mat( $product ) {
		return self::cm_mat( self::mat( $product ) );
	}

	/**
	 * A mat list as typed, in the form of {@see self::snippet_mat()}.
	 *
	 * @param string $raw Mat list in the store's unit.
	 * @return string
	 */
	private static function cm_mat( $raw ) {
		if ( '' === $raw ) {
			return '';
		}
		$cm       = function ( $value ) {
			return SeeOnWall_Size_Parser::format_number( $value ) . 'cm';
		};
		$entries  = array();
		$defaults = 0;
		foreach ( explode( ',', $raw ) as $entry ) {
			$entry = trim( $entry );
			if ( '' === $entry ) {
				continue;
			}
			$colon = strrpos( $entry, ':' );
			if ( false === $colon ) {
				if ( ++$defaults > 1 ) {
					return '';
				}
				$width = self::mat_length_cm( $entry );
				if ( null !== $width ) {
					array_unshift( $entries, $cm( $width ) );
				}
				continue;
			}
			$key = self::read_mat_size( trim( substr( $entry, 0, $colon ) ) );
			if ( ! $key ) {
				continue;
			}
			$value_raw = trim( substr( $entry, $colon + 1 ) );
			$size      = self::read_mat_size( $value_raw );
			$width     = $size ? null : self::mat_length_cm( $value_raw );
			if ( ! $size && null === $width ) {
				continue;
			}
			$entries[] = $cm( $key['cmW'] ) . 'x' . $cm( $key['cmH'] ) . ':'
				. ( $size ? $cm( $size['cmW'] ) . 'x' . $cm( $size['cmH'] ) : $cm( $width ) );
		}
		return implode( ',', $entries );
	}

	/**
	 * One mat width in centimetres, or null. A number without a unit is in the store's unit.
	 *
	 * @param string $raw Raw width.
	 * @return float|null
	 */
	private static function mat_length_cm( $raw ) {
		$parsed = SeeOnWall_Size_Parser::parse_length( $raw, 'width', 'cm' );
		if ( ! $parsed || '' !== $parsed['label'] ) {
			return null;
		}
		return SeeOnWall_Size_Parser::declares_unit( $raw )
			? $parsed['cm']
			: SeeOnWall_Storefront::convert_to_cm( $parsed['cm'] );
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
		$value = (string) $value;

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
			$key = SeeOnWall_Size_Parser::size_key( $size['cmW'], $size['cmH'] );
			if ( isset( $pairs[ $key ] ) ) {
				continue;
			}
			$pairs[ $key ] = $size;
			if ( count( $pairs ) >= self::MAX_SIZES ) {
				break;
			}
		}

		return SeeOnWall_Size_Parser::sort_by_area( array_values( $pairs ), 'cmW', 'cmH' );
	}

	/**
	 * One size of a mat list, or null. A named format (`A4`) is a size in centimetres whatever the
	 * store's unit, as the visualizer reads it (ADR 250); any other size as {@see self::read_entry()}
	 * reads a size of the list, which does not take a named format.
	 *
	 * @param string $entry One size, as typed.
	 * @return array|null With `cmW` and `cmH`.
	 */
	private static function read_mat_size( $entry ) {
		if ( false !== strpos( $entry, '=' ) ) {
			return null;
		}
		$parsed = '' === $entry ? null : SeeOnWall_Size_Parser::parse_entry( $entry, 'cm' );
		if ( $parsed && '' !== $parsed['label'] ) {
			return array(
				'cmW' => $parsed['widthCm'],
				'cmH' => $parsed['heightCm'],
			);
		}
		return self::read_entry( $entry );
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
		// A label of the merchant (ADR 284) is kept as written. The rules below apply to the size.
		list( $label, $entry ) = SeeOnWall_Size_Parser::split_label( $entry );
		$entry                 = str_replace( array( '×', 'X' ), array( 'x', 'x' ), $entry );
		// Only the first `=` ends the label. A second one is no size, as every other parser reads it.
		if ( '' === $entry || false !== strpos( $entry, '=' ) ) {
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
		if ( ! $declared && ! preg_match( '/^\d+(?:\.\d+)?[hwHW]?[x×]\d+(?:\.\d+)?[hwHW]?$/u', $compact ) ) {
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
			'written' => ( '' === $label ? '' : $label . '=' ) . self::written_form( $entry, $w, $h ),
			'label'   => '' === $label ? $parsed['label'] : $label,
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
		return SeeOnWall_Size_Parser::size_key( $w, $h );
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
