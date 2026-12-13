<?php
/**
 * What the store sells of a poster, for the action at the end of the preview (ADR 235).
 *
 * The snippet ends a finished preview with "Add to cart" when the store has said, on the mount,
 * which thing it sells in the size and the frame the shopper is looking at. This class says it:
 * one offer per purchasable simple product or variation, with the size the plugin already
 * resolves (ADR 102), the frame the catalogue already names (ADR 164), and the two URLs
 * WooCommerce already has — the permalink, and the add-to-cart URL of the cart page.
 *
 * Every WooCommerce concept stays in this file. The offer the mount carries names an opaque
 * key, a size, a frame preset or `null`, and two URLs; the snippet matches and never guesses.
 * What cannot be tied to exactly one variation is left out, and the product tab says why.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Builds the `data-poster-offers` list of a product, and the reason each variation is or is
 * not in it.
 */
class SeeOnWall_Offers {

	/** The most offers one mount carries. The snippet refuses a longer list whole, so none is written. */
	const MAX_OFFERS = 250;

	/** An offer was produced for this product or variation. */
	const VERDICT_OFFER = 'offer';

	/** Not purchasable, out of stock, or hidden. */
	const VERDICT_UNAVAILABLE = 'unavailable';

	/** No size of its own, or a size that is not one size. */
	const VERDICT_NO_SIZE = 'no_size';

	/** The product reads its size off the page (ADR 185), which the server cannot resolve. */
	const VERDICT_PAGE_SIZED = 'page_sized';

	/** A frame value that names no frame of the catalogue. */
	const VERDICT_UNKNOWN_FRAME = 'unknown_frame';

	/** The store's raw frame default applies, which names no frame the catalogue sells. */
	const VERDICT_CUSTOM_FRAME = 'custom_frame';

	/** An "Any …" attribute: the variation covers several things and identifies none. */
	const VERDICT_ANY_ATTRIBUTE = 'any_attribute';

	/** Two variations describe the same size and frame, so neither is the one to add. */
	const VERDICT_AMBIGUOUS = 'ambiguous';

	/** More offers than the mount may carry: none are written. */
	const VERDICT_TOO_MANY = 'too_many';

	/**
	 * Memoised {@see self::for_product()} results, keyed by product ID.
	 *
	 * @var array<int, array>
	 */
	private static $cache = array();

	/**
	 * Forget the memo. Tests roll products back between cases; the memo must follow.
	 */
	public static function flush() {
		self::$cache = array();
	}

	/**
	 * Resolve the offers of one product, and the verdict of every candidate.
	 *
	 * @param WC_Product $product The product of the mount.
	 * @return array{offers: array<int, array>, verdicts: array<int, array{id: int, label: string, verdict: string}>, reason: string}
	 *               `offers` is what the mount carries, in the snippet's shape. `verdicts` is
	 *               one row per product or variation, for the product tab. `reason` is set when
	 *               the whole product produces nothing, and names why.
	 */
	public static function for_product( WC_Product $product ) {
		$product_id = $product->get_id();
		if ( isset( self::$cache[ $product_id ] ) ) {
			return self::$cache[ $product_id ];
		}

		$result = self::collect( $product );

		self::$cache[ $product_id ] = $result;
		return $result;
	}

	/**
	 * The list as the mount attribute carries it, or '' when there is nothing to carry.
	 *
	 * @param WC_Product $product The product of the mount.
	 * @return string JSON, for `esc_attr()` by the caller.
	 */
	public static function to_attribute( WC_Product $product ) {
		$offers = self::for_shopper( $product );
		return $offers ? (string) wp_json_encode( $offers ) : '';
	}

	/**
	 * The offers that a shopper gets: on the mount, and for a catalogue poster (ADR 322).
	 *
	 * @param WC_Product $product The product.
	 * @return array<int, array>
	 */
	public static function for_shopper( WC_Product $product ) {
		$offers = array_values( self::for_product( $product )['offers'] );
		// The cart is off: an offer without a purchase URL gives View product (ADR 326).
		if ( ! SeeOnWall_Button_Settings::get()['previewCart'] ) {
			foreach ( $offers as &$offer ) {
				unset( $offer['purchaseUrl'] );
			}
			unset( $offer );
		}
		return $offers;
	}

	/**
	 * Build the offers of a product.
	 *
	 * @param WC_Product $product The product.
	 * @return array{offers: array, verdicts: array, reason: string}
	 */
	private static function collect( WC_Product $product ) {
		$status = SeeOnWall_Product_Status::resolve( $product );

		$empty = array(
			'offers'   => array(),
			'verdicts' => array(),
			'reason'   => '',
		);

		if ( SeeOnWall_Product_Status::LIVE !== $status['verdict'] ) {
			return $empty;
		}

		// A product sized by a control on the page (ADR 185) has no size the server can tie
		// an offer to: the control holds what the shopper picked, and it is not in the record.
		if ( 'page' === $status['size']['source'] ) {
			$empty['reason'] = self::VERDICT_PAGE_SIZED;
			return $empty;
		}

		$candidates = $product->is_type( 'variable' )
			? self::variation_candidates( $product )
			: self::simple_candidates( $product, $status );

		return self::finish( $candidates );
	}

	/**
	 * The one candidate a simple product is.
	 *
	 * @param WC_Product $product The product.
	 * @param array      $status  Its resolved status.
	 * @return array<int, array> One candidate row.
	 */
	private static function simple_candidates( WC_Product $product, array $status ) {
		$row = self::candidate( $product, $product->get_name() );

		if ( ! self::purchasable( $product ) ) {
			return array( self::refuse( $row, self::VERDICT_UNAVAILABLE ) );
		}

		// One size, or nothing to add. A declared list of several sizes (ADR 208) belongs to
		// one product with one price: the size is a choice the cart cannot record, so no offer
		// can name it.
		$size = $status['size'];
		if ( ! $size['widthCm'] || ! $size['heightCm'] || count( $size['sizes'] ) > 1 ) {
			return array( self::refuse( $row, self::VERDICT_NO_SIZE ) );
		}

		$frame = self::frame_of( $status['frame']['name'] );
		if ( is_array( $frame ) ) {
			return array( self::refuse( $row, $frame['verdict'] ) );
		}

		$row['framePreset'] = $frame;
		$row['widthCm']     = (float) $size['widthCm'];
		$row['heightCm']    = (float) $size['heightCm'];
		$row['url']         = $product->get_permalink();
		$row['verdict']     = self::VERDICT_OFFER;
		return array( $row );
	}

	/**
	 * One candidate per visible variation.
	 *
	 * @param WC_Product $product The variable product.
	 * @return array<int, array>
	 */
	private static function variation_candidates( WC_Product $product ) {
		$sizes  = SeeOnWall_Variations::for_product( $product )['map'];
		$frames = SeeOnWall_Frame_Presets::for_product( $product );
		$rows   = array();

		// The same rule as the size pills: a variation the shopper cannot pick is not a thing
		// they can buy from the preview either.
		foreach ( SeeOnWall_Variations::visible( $product ) as $child_id => $variation ) {
			$row = self::candidate( $variation, self::variation_label( $variation ) );

			if ( ! self::purchasable( $variation ) ) {
				$rows[] = self::refuse( $row, self::VERDICT_UNAVAILABLE );
				continue;
			}

			// "Any …" covers every value of that attribute. Such a variation is several things
			// at once, and the cart would ask the shopper which — nothing here can answer.
			if ( self::has_any_attribute( $variation ) ) {
				$rows[] = self::refuse( $row, self::VERDICT_ANY_ATTRIBUTE );
				continue;
			}

			if ( ! isset( $sizes[ (int) $child_id ] ) ) {
				$rows[] = self::refuse( $row, self::VERDICT_NO_SIZE );
				continue;
			}

			// A fixed frame is every variation's; a frame that varies is the one this variation
			// names, and a variation whose value names no frame of the catalogue is left out
			// rather than sold as unframed — "Walnut" that the catalogue does not know is still
			// a frame. With no frame attribute at all, the store's raw default decides.
			if ( '' !== $frames['default'] ) {
				$frame = $frames['default'];
			} elseif ( ! empty( $frames['map'] ) ) {
				if ( isset( $frames['map'][ (int) $child_id ] ) ) {
					$frame = $frames['map'][ (int) $child_id ];
				} elseif ( in_array( (int) $child_id, $frames['unframed'] ?? array(), true ) ) {
					$frame = null; // "No Frame": a bare print, not an unknown frame.
				} else {
					$frame = array( 'verdict' => self::VERDICT_UNKNOWN_FRAME );
				}
			} else {
				$frame = self::frame_of( '' );
			}
			if ( is_array( $frame ) ) {
				$rows[] = self::refuse( $row, $frame['verdict'] );
				continue;
			}

			$row['framePreset'] = $frame;
			$row['widthCm']     = (float) $sizes[ (int) $child_id ]['w'];
			$row['heightCm']    = (float) $sizes[ (int) $child_id ]['h'];
			$row['url']         = $variation->get_permalink();
			$row['verdict']     = self::VERDICT_OFFER;
			$rows[]             = $row;
		}

		return $rows;
	}

	/**
	 * Mark the duplicate commercial identities, drop what was refused, cap the list, and shape
	 * the offers.
	 *
	 * Two variations that measure the same and name the same frame differ in something the offer
	 * cannot say — a paper, a finish, an edition. Both stay in the list on purpose: the snippet
	 * sees two candidates for one selection and refuses to guess, which is what "ambiguous"
	 * means here. The tab shows the same word.
	 *
	 * @param array<int, array> $rows The candidates.
	 * @return array{offers: array, verdicts: array, reason: string}
	 */
	private static function finish( array $rows ) {
		$identities = array();
		foreach ( $rows as $row ) {
			if ( self::VERDICT_OFFER === $row['verdict'] ) {
				$key                = self::identity( $row );
				$identities[ $key ] = isset( $identities[ $key ] ) ? $identities[ $key ] + 1 : 1;
			}
		}

		$offers   = array();
		$verdicts = array();
		foreach ( $rows as $row ) {
			$verdict = $row['verdict'];
			if ( self::VERDICT_OFFER === $verdict && $identities[ self::identity( $row ) ] > 1 ) {
				$verdict = self::VERDICT_AMBIGUOUS;
			}
			$verdicts[] = array(
				'id'      => $row['id'],
				'label'   => $row['label'],
				'verdict' => $verdict,
			);
			if ( self::VERDICT_OFFER === $row['verdict'] ) {
				$offers[] = self::offer( $row );
			}
		}

		$reason = '';
		if ( count( $offers ) > self::MAX_OFFERS ) {
			// None rather than the first 250: a partial catalogue gives arbitrary sizes a cart
			// action and the rest none, and the merchant could not see which.
			$offers = array();
			$reason = self::VERDICT_TOO_MANY;
			foreach ( $verdicts as &$row ) {
				if ( self::VERDICT_OFFER === $row['verdict'] || self::VERDICT_AMBIGUOUS === $row['verdict'] ) {
					$row['verdict'] = self::VERDICT_TOO_MANY;
				}
			}
			unset( $row );
		}

		return array(
			'offers'   => $offers,
			'verdicts' => $verdicts,
			'reason'   => $reason,
		);
	}

	/**
	 * The offer in the snippet's shape.
	 *
	 * The size states its own unit, as every size the plugin writes does (ADR 094). The key is
	 * the product or variation ID: the Ajax adapter posts it as `product_id`, and WooCommerce
	 * derives the parent and the attributes of a variation from it.
	 *
	 * @param array $row A candidate that produced an offer.
	 * @return array
	 */
	private static function offer( array $row ) {
		return array(
			'key'         => (string) $row['id'],
			'width'       => SeeOnWall_Size_Parser::format_number( $row['widthCm'] ) . 'cm',
			'height'      => SeeOnWall_Size_Parser::format_number( $row['heightCm'] ) . 'cm',
			'framePreset' => $row['framePreset'],
			'productUrl'  => $row['url'],
			'purchaseUrl' => self::purchase_url( $row['id'] ),
		);
	}

	/**
	 * The cart page with the add-to-cart query WooCommerce documents for a simple product and
	 * a variation alike: `add-to-cart=<id>&quantity=1`.
	 *
	 * @param int $id Product or variation ID.
	 * @return string
	 */
	public static function purchase_url( $id ) {
		return add_query_arg(
			array(
				'add-to-cart' => (int) $id,
				'quantity'    => 1,
			),
			wc_get_cart_url()
		);
	}

	/**
	 * What the frame of a product with a fixed or absent frame name is for an offer.
	 *
	 * A name is the preset. No name and no raw frame default is explicitly unframed, which is
	 * a thing the store sells. No name with a raw frame default is a custom frame: the preview
	 * opens framed in something the catalogue does not sell, and no offer can name it.
	 *
	 * @param string $name The frame name the product resolved to, or ''.
	 * @return string|null|array{verdict: string} The preset name, null for unframed, or a refusal.
	 */
	private static function frame_of( $name ) {
		if ( '' !== $name ) {
			return $name;
		}
		$settings = SeeOnWall_Button_Settings::get();
		if ( (float) $settings['frameDefaultCm'] > 0 ) {
			return array( 'verdict' => self::VERDICT_CUSTOM_FRAME );
		}
		return null;
	}

	/**
	 * Whether the add-to-cart URL of this product can succeed.
	 *
	 * @param WC_Product $product A product or a variation.
	 * @return bool
	 */
	private static function purchasable( WC_Product $product ) {
		return $product->is_purchasable() && $product->is_in_stock();
	}

	/**
	 * Whether the variation leaves an attribute open ("Any Size").
	 *
	 * @param WC_Product_Variation $variation The variation.
	 * @return bool
	 */
	private static function has_any_attribute( WC_Product_Variation $variation ) {
		foreach ( $variation->get_attributes() as $value ) {
			if ( '' === (string) $value ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The label of a variation for the product tab: its attribute values, joined.
	 *
	 * @param WC_Product_Variation $variation The variation.
	 * @return string
	 */
	private static function variation_label( WC_Product_Variation $variation ) {
		$parts = array();
		foreach ( $variation->get_attributes() as $attribute => $value ) {
			$value = (string) $value;
			if ( '' === $value ) {
				// translators: an attribute the variation leaves open, in its label — "Any, Oak".
				$parts[] = __( 'Any', 'seeonwall-for-woocommerce' );
				continue;
			}
			if ( taxonomy_exists( $attribute ) ) {
				$term = get_term_by( 'slug', $value, $attribute );
				if ( $term instanceof WP_Term ) {
					$value = $term->name;
				}
			}
			$parts[] = $value;
		}
		$label = implode( ', ', $parts );
		return '' !== $label ? $label : '#' . $variation->get_id();
	}

	/**
	 * A fresh candidate row.
	 *
	 * @param WC_Product $product The product or variation.
	 * @param string     $label   Its name for the tab.
	 * @return array
	 */
	private static function candidate( WC_Product $product, $label ) {
		return array(
			'id'          => (int) $product->get_id(),
			'label'       => (string) $label,
			'verdict'     => '',
			'widthCm'     => null,
			'heightCm'    => null,
			'framePreset' => null,
			'url'         => '',
		);
	}

	/**
	 * A candidate with its refusal recorded.
	 *
	 * @param array  $row     The candidate.
	 * @param string $verdict Why it produces no offer.
	 * @return array
	 */
	private static function refuse( array $row, $verdict ) {
		$row['verdict'] = $verdict;
		return $row;
	}

	/**
	 * The commercial identity of an offer: size and frame, as the snippet compares them.
	 *
	 * @param array $row A candidate that produced an offer.
	 * @return string
	 */
	private static function identity( array $row ) {
		$frame = null === $row['framePreset'] ? '' : wc_strtolower( trim( $row['framePreset'] ) );
		return SeeOnWall_Size_Parser::size_key( $row['widthCm'], $row['heightCm'] ) . '|' . $frame;
	}
}
