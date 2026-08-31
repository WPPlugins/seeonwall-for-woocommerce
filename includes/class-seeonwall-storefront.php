<?php
/**
 * Injects the existing seeonwall integration snippet + a `.seeonwall-button` div on
 * WooCommerce product pages — reusing the same `<script data-shop-id>` / `data-*` contract
 * already consumed by every other seeonwall integration (Shopify, direct script tag).
 * No snippet changes, no new backend rendering path.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Injects the seeonwall integration snippet and a `.seeonwall-button` placeholder on
 * WooCommerce product pages.
 */
class SeeOnWall_Storefront {

	const SNIPPET_HANDLE = 'seeonwall-snippet';

	/** Carries the one inline rule in {@see self::enqueue_spacing_rule()}. */
	const SPACING_HANDLE = 'seeonwall-spacing';

	/** Handle of the variation-tracking script (ADR 102). */
	const VARIATIONS_HANDLE = 'seeonwall-variations';

	/**
	 * Register the storefront hooks. The button's position on the product page is
	 * merchant-configurable (see SeeOnWall_Button_Settings::POSITIONS) — resolved once here
	 * at boot rather than inside render_button(), since add_action() needs the hook name
	 * up front.
	 */
	public static function init() {
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue_snippet' ) );
		add_filter( 'script_loader_tag', array( __CLASS__, 'add_snippet_attributes' ), 10, 2 );

		switch ( SeeOnWall_Button_Settings::get()['position'] ) {
			case 'before_add_to_cart':
				add_action( 'woocommerce_before_add_to_cart_button', array( __CLASS__, 'render_button' ) );
				break;
			case 'after_summary':
				// Priority 35: after the add-to-cart form (30), before product meta (40).
				add_action( 'woocommerce_single_product_summary', array( __CLASS__, 'render_button' ), 35 );
				break;
			case 'after_add_to_cart':
			default:
				add_action( 'woocommerce_after_add_to_cart_button', array( __CLASS__, 'render_button' ) );
				break;
		}
	}

	/**
	 * Enqueue the seeonwall snippet on a connected store's product pages.
	 */
	public static function enqueue_snippet() {
		if ( ! is_product() || ! SeeOnWall_Connect::is_connected() ) {
			return;
		}

		wp_enqueue_script(
			self::SNIPPET_HANDLE,
			seeonwall_api_base_url() . '/seeonwall.js',
			array(),
			SEEONWALL_VERSION,
			array( 'in_footer' => false )
		);

		self::enqueue_spacing_rule();
		self::enqueue_variations_script();
	}

	/**
	 * Give the spacing back to a mount that really has a button (ADR 185).
	 *
	 * A mount whose size only the page can state may or may not become a button, and
	 * button_html() therefore reserves no space for it. This rule adds the space once the
	 * button is in the mount, so the two cases look the same to the shopper.
	 *
	 * `:has()` is what makes that conditional, and a browser too old for it simply keeps the
	 * mount with no margin. That is the safe half of the trade: a button sitting closer to Add
	 * to cart than intended is not noticeable, while a gap held open beside Add to cart for a
	 * button that never appears is.
	 *
	 * Registered with no source, which is how WordPress carries inline CSS that belongs to no
	 * stylesheet.
	 */
	private static function enqueue_spacing_rule() {
		if ( ! self::sizes_from() ) {
			return;
		}

		wp_register_style( self::SPACING_HANDLE, false, array(), SEEONWALL_VERSION );
		wp_enqueue_style( self::SPACING_HANDLE );
		wp_add_inline_style(
			self::SPACING_HANDLE,
			'.seeonwall-button-spacing--when-shown:has(.seeonwall-btn){margin:14px 0;}'
		);
	}

	/**
	 * Enqueue the variation-tracking script, but only for a product where the variation
	 * changes something the button says: the size (ADR 102) or the frame (ADR 164). A simple
	 * product, or a variable one whose variations all measure the same and name the same
	 * frame, has nothing for it to do.
	 *
	 * Queried object rather than `global $product`, since that is not yet set this early
	 * in the request — on a single product page the two are the same product.
	 */
	private static function enqueue_variations_script() {
		$product = wc_get_product( get_queried_object_id() );
		if ( ! $product instanceof WC_Product ) {
			return;
		}

		// The same gates render_button() applies. Without them a product the merchant has
		// excluded, or one with no poster image, would still pay for the script and its
		// inline size map with no button on the page for it to act on.
		if ( ! self::is_eligible( $product ) || ! self::resolve_poster_url( $product ) ) {
			return;
		}

		$variations = SeeOnWall_Variations::for_product( $product );

		// The last gate of render_button(): a product with no size at all gets no button, and
		// a script that keeps a button in step with the variations has nothing to keep. Until
		// the frame gave a second reason to enqueue, the two-sizes test below said this too.
		//
		// `sizes_from` satisfies this gate for the same reason it satisfies the one in
		// render_button() (ADR 185): the size is on the page, so the product has a button
		// even with no dimensions of its own. The frame of a variation still has to reach
		// that button, and this script is what carries it.
		if ( ! self::sizes_from()
			&& ! $variations['sizes']
			&& ! ( self::poster_width_cm( $product ) && self::poster_height_cm( $product ) ) ) {
			return;
		}

		$frames = SeeOnWall_Frame_Presets::for_product( $product );
		// Still written under `sizes_from` (ADR 185), and never in competition with it: a
		// product whose variations state sizes is one the server can size, and render_button()
		// does not ask such a product to read the page at all. A catalogue can therefore hold
		// both kinds of product, each sized the way it is measured.
		$sizes_vary  = count( $variations['sizes'] ) > 1;
		$frames_vary = SeeOnWall_Frame_Presets::varies( $frames );

		if ( ! $sizes_vary && ! $frames_vary ) {
			return;
		}

		wp_enqueue_script(
			self::VARIATIONS_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/variations.js',
			array( 'jquery' ),
			SEEONWALL_VERSION,
			array( 'in_footer' => true )
		);

		// A map goes to the script only when its own value can change with the variation.
		// render_button() has already written the value that does not change, and a script
		// that rewrites it can only write it wrong for a variation the map does not hold.
		$data = array();
		if ( $sizes_vary ) {
			$data['sizes'] = SeeOnWall_Variations::to_script_map( $variations['map'] );
		}
		if ( $frames_vary ) {
			$data['frames'] = SeeOnWall_Frame_Presets::to_script_map( $frames['map'] );
		}

		wp_localize_script( self::VARIATIONS_HANDLE, 'seeonwallVariations', $data );
	}

	/**
	 * Add the snippet's data-* attributes to its `<script>` tag.
	 *
	 * The `wp_enqueue_script()` API has no first-class support for arbitrary data-* attributes,
	 * so the shop-id / embed-url the snippet needs are injected via this `script_loader_tag` filter.
	 *
	 * @param string $tag    The full `<script>` HTML tag.
	 * @param string $handle The registered script handle.
	 * @return string The (possibly modified) `<script>` tag.
	 */
	public static function add_snippet_attributes( $tag, $handle ) {
		if ( self::SNIPPET_HANDLE !== $handle ) {
			return $tag;
		}

		$shop_id   = esc_attr( SeeOnWall_Connect::get_shop_id() );
		$embed_url = esc_url( seeonwall_api_base_url() . '/visualizer/embed' );

		return str_replace(
			' src=',
			sprintf( ' data-shop-id="%s" data-embed-url="%s" src=', $shop_id, $embed_url ),
			$tag
		);
	}

	/**
	 * Render the `.seeonwall-button` placeholder after the add-to-cart button on product pages.
	 */
	public static function render_button() {
		if ( ! is_product() || ! SeeOnWall_Connect::is_connected() ) {
			return;
		}

		global $product;
		if ( ! $product instanceof WC_Product ) {
			return;
		}

		if ( ! self::is_eligible( $product ) ) {
			return;
		}

		$poster_url = self::resolve_poster_url( $product );
		// Matches the snippet's own "missing data-poster-url -> skip" behaviour: no image,
		// no button, rather than rendering a broken preview.
		if ( ! $poster_url ) {
			return;
		}

		$width_cm  = self::poster_width_cm( $product );
		$height_cm = self::poster_height_cm( $product );

		// A variable product sold in several sizes lists them all, and says nothing about
		// which one is selected — WooCommerce preselects a variation only when the
		// merchant set default attributes, and variations.js reports that through
		// `found_variation` on the form's own init. Naming a size here instead would
		// preselect a pill the shopper never picked. The preview opens on the smallest
		// size until they choose, which is the snippet's documented sizes-only behaviour.
		//
		// One distinct size is not a choice, so it is emitted as the poster's size
		// outright — that is the case where variations inherit the parent's dimensions,
		// and it lands exactly on the simple-product behaviour. It wins over the parent's
		// own dimensions for the same reason the multi-size branch does: a variation
		// measures the print, while a parent left filled in usually measures the shipping
		// box. A variation with nothing of its own inherits the parent anyway, so the two
		// only differ when the merchant deliberately measured the variation.
		$variations = SeeOnWall_Variations::for_product( $product );
		$sizes_csv  = '';

		if ( count( $variations['sizes'] ) > 1 ) {
			$sizes_csv = SeeOnWall_Variations::to_csv( $variations['sizes'] );
			$width_cm  = null;
			$height_cm = null;
		} elseif ( 1 === count( $variations['sizes'] ) ) {
			$only      = $variations['sizes'][0];
			$width_cm  = $only['w'];
			$height_cm = $only['h'];
		}

		// A product with no size gets no button, because the preview exists to show the print
		// at its true size. Reading the page is the third way to have one: the sizes are in
		// the control the shopper picks them with, and the snippet reads them there.
		//
		// Only for a product that has no size of its own, though. The setting is one choice
		// for the whole store, while a size belongs to a product — and where the two disagree
		// the product wins, because a merchant who measured a print measured the print, while
		// an option label is a name a shopper reads. A poster whose variations measure 32x42
		// and whose labels say "30x40cm" is sold at 32x42, and the snippet must not be told to
		// prefer the label. So a product the server can size is never asked to read the page.
		$knows_size = $sizes_csv || ( $width_cm && $height_cm );
		$sizes_from = $knows_size ? '' : self::sizes_from();

		if ( ! $sizes_from && ! $knows_size ) {
			return;
		}

		// The inset is only valid for the image it was measured against, so it rides along
		// only when the poster came from the merchant's own `seeonwall_image_url` meta. The
		// product's gallery image is the theme's to change, and a rectangle measured on a
		// previous one would crop the wrong picture (ADR 092).
		$inset = self::image_url_from_meta( $product ) ? SeeOnWall_Product_Inset::get( $product ) : '';

		// The frame the product is sold in, when every variation is sold in that one frame
		// (ADR 164). When the frame changes with the variation this is '', and variations.js
		// writes the name once the shopper selects one — the same rule as the size above.
		$frame_preset = SeeOnWall_Frame_Presets::for_product( $product )['default'];

		echo self::button_html( $poster_url, $product->get_name(), $width_cm, $height_cm, $inset, $sizes_csv, $frame_preset, $sizes_from ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- button_html() escapes every attribute value individually.
	}

	/**
	 * What the button tells the snippet to read the sizes from (ADR 185), or '' when the
	 * sizes come from the product record as they always have.
	 *
	 * An empty selector means "search the page": the snippet looks at the controls of the
	 * add-to-cart form and takes the one whose options are sizes. A selector names the
	 * control instead, which is the answer for a shop where the search finds nothing, or
	 * finds more than one control that offers sizes.
	 *
	 * @return string 'auto', a CSS selector, or ''.
	 */
	private static function sizes_from() {
		$settings = SeeOnWall_Button_Settings::get();

		if ( 'page_field' !== $settings['sizeSource'] ) {
			return '';
		}

		$selector = trim( (string) $settings['sizeSelector'] );
		return '' !== $selector ? $selector : 'auto';
	}

	/**
	 * Whether the button should be attached to this product at all, per the merchant's
	 * `attachmentMode` choice in SeeOnWall_Button_Settings. This gates *whether* the button is
	 * considered for a product — the width/height presence check in render_button() still
	 * applies afterwards regardless of mode, since the button always needs a physical size.
	 *
	 * @param WC_Product $product The product being rendered.
	 * @return bool
	 */
	private static function is_eligible( WC_Product $product ) {
		$mode = SeeOnWall_Button_Settings::get()['attachmentMode'];

		if ( 'custom_field' === $mode ) {
			return self::is_preview_enabled_via_meta( $product );
		}

		return true;
	}

	/**
	 * Reads the `seeonwall_preview_enabled` custom field/meta. Stored as a plain string when
	 * set via the WP-Admin "Custom fields" panel, so any of the common truthy spellings are
	 * accepted rather than requiring an exact boolean.
	 *
	 * @param WC_Product $product The product being checked.
	 * @return bool
	 */
	private static function is_preview_enabled_via_meta( WC_Product $product ) {
		$value = $product->get_meta( 'seeonwall_preview_enabled', true );
		if ( is_bool( $value ) ) {
			return $value;
		}
		return in_array( strtolower( trim( (string) $value ) ), array( '1', 'true', 'yes', 'on' ), true );
	}

	/**
	 * Resolves the poster image URL, per the merchant's `imageSource` choice in
	 * SeeOnWall_Button_Settings. `first_image`: the product's first gallery image, unless the
	 * `seeonwall_image_url` custom field/meta is set, in which case it wins — useful for the
	 * occasional product whose first image isn't a clean flat shot (e.g. a framed mockup or
	 * room scene). `custom_field`: only the meta is used, ignoring the gallery entirely.
	 *
	 * @param WC_Product $product The product being rendered.
	 * @return string|null Poster image URL, or null when none is available.
	 */
	private static function resolve_poster_url( WC_Product $product ) {
		$mode     = SeeOnWall_Button_Settings::get()['imageSource'];
		$meta_url = self::image_url_from_meta( $product );

		if ( 'custom_field' === $mode ) {
			return $meta_url;
		}

		return $meta_url ? $meta_url : wp_get_attachment_image_url( $product->get_image_id(), 'full' );
	}

	/**
	 * Reads the `seeonwall_image_url` custom field/meta, validated as a URL.
	 *
	 * @param WC_Product $product The product being checked.
	 * @return string|null
	 */
	private static function image_url_from_meta( WC_Product $product ) {
		$value = trim( (string) $product->get_meta( 'seeonwall_image_url', true ) );
		if ( '' === $value ) {
			return null;
		}
		$url = esc_url_raw( $value );
		return $url ? $url : null;
	}

	/**
	 * Build the `.seeonwall-button` mount point's HTML, including the merchant's optional
	 * color/border-radius/text overrides from SeeOnWall_Button_Settings — mirrors the
	 * `data-*` contract documented in the Shopify theme block
	 * (shopify/extensions/seeonwall-theme-extension/blocks/seeonwall-button.liquid) so both
	 * integrations behave identically for the same snippet code.
	 *
	 * @param string     $poster_url Poster image URL.
	 * @param string     $title      Product title.
	 * @param float|null $width_cm   Poster width in cm, or null when only a size list is known.
	 * @param float|null $height_cm  Poster height in cm, or null when only a size list is known.
	 * @param string     $inset      Artwork inset for this product's image, or '' (ADR 092).
	 * @param string     $sizes_csv  Every size this product is sold in, or '' (ADR 102).
	 * @param string     $frame      Name of the frame this product is sold in, or '' (ADR 164).
	 * @param string     $sizes_from Where the snippet reads the sizes, or '' (ADR 185).
	 * @return string
	 */
	private static function button_html( $poster_url, $title, $width_cm, $height_cm, $inset = '', $sizes_csv = '', $frame = '', $sizes_from = '' ) {
		$style = SeeOnWall_Button_Settings::get();

		// Values carry their own unit (ADR 094). convert_to_cm() has already turned
		// the store's dimensions into centimetres, and saying so on the value keeps
		// it immune to data-size-unit below — which declares what the *shopper*
		// reads, not what these numbers are in.
		$attributes = array(
			'data-poster-url'   => $poster_url,
			'data-poster-title' => $title,
		);

		// Absent together when the product is sold in several sizes and none is selected
		// yet; variations.js writes them once the shopper picks one (ADR 102).
		if ( $width_cm && $height_cm ) {
			$attributes['data-poster-width']  = SeeOnWall_Variations::format_number( $width_cm ) . 'cm';
			$attributes['data-poster-height'] = SeeOnWall_Variations::format_number( $height_cm ) . 'cm';
		}

		// The sizes the shopper can pick between in the preview. Entries state their own
		// unit, so this is unaffected by data-size-unit below.
		if ( $sizes_csv ) {
			$attributes['data-poster-sizes'] = $sizes_csv;
		}

		// The control on the page, when the sizes live there (ADR 185). It wins over the two
		// values above at the moment the shopper clicks, because it holds what the shopper
		// selected and they hold what the server knew when it rendered the page.
		if ( $sizes_from ) {
			$attributes['data-sizes-from'] = $sizes_from;
		}

		$size_unit = self::display_size_unit();
		if ( $size_unit ) {
			$attributes['data-size-unit'] = $size_unit;
		}

		// Only the colour settings the chosen shape can use (ADR 184). A shape says which parts
		// of the button are painted, so it also says which colours have somewhere to land: the
		// three chrome-free shapes paint no fill, and 'glyph' draws no box, so it has neither a
		// border nor corners. The snippet's stylesheet hard-codes those away, so the attribute
		// cannot win — it would only sit in the page source looking like the reason.
		//
		// The settings screen hides the same fields, and the Shopify mount drops the same
		// attributes. All three read one table, or the same shape looks different depending on
		// where the merchant set it up.
		$paints_fill = 'solid' === $style['buttonVariant'];
		$paints_box  = 'glyph' !== $style['buttonVariant'];

		if ( $style['bgColor'] && $paints_fill ) {
			$attributes['data-bg-color'] = $style['bgColor'];
		}
		// The text colour is in every shape. It paints the label, the mark, and — where the
		// merchant set no border colour — the outline's border through currentColor.
		if ( $style['textColor'] ) {
			$attributes['data-text-color'] = $style['textColor'];
		}
		if ( $style['borderColor'] && $paints_box ) {
			$attributes['data-border-color'] = $style['borderColor'];
		}
		if ( $style['borderRadius'] && $paints_box ) {
			$attributes['data-border-radius'] = $style['borderRadius'];
		}
		// Copy the theme's own Add to cart button (ADR 114). "auto" lets the snippet
		// resolve it — its selector ladder already carries .single_add_to_cart_button,
		// so WooCommerce needs no selector of its own. Colours are left to the settings
		// above unless the merchant asked for those too, which keeps the two buttons
		// tellable apart.
		if ( 'match' === $style['buttonStyle'] ) {
			$attributes['data-match-button'] = 'auto';
			if ( $style['matchColors'] ) {
				$attributes['data-match-colors'] = 'true';
			}
		}
		// Which parts of the button are painted (ADR 184). Declared only away from 'solid':
		// the snippet reads a missing attribute as 'solid', so a merchant who never picked a
		// shape keeps exactly the markup their product page has today.
		if ( 'solid' !== $style['buttonVariant'] ) {
			$attributes['data-button-variant'] = $style['buttonVariant'];
		}
		// Previews are unframed unless the merchant opted in (ADR 087). The colour is
		// meaningless without a width, so it only rides along with one.
		if ( $style['frameDefaultCm'] ) {
			$attributes['data-frame-default-cm'] = $style['frameDefaultCm'];
			if ( $style['frameDefaultColor'] ) {
				$attributes['data-frame-default-color'] = $style['frameDefaultColor'];
			}
		}
		// The frame of the shop that this product is sold in (ADR 162 section 6, ADR 164). It
		// names a frame in the catalogue of the shop, and the preview opens with that frame at
		// the width the merchant gave it. Both declarations can stand together: a name that
		// matches the catalogue beats the width and the colour above, and a name that matches
		// nothing is ignored, which leaves those two as they are.
		if ( $frame ) {
			$attributes['data-frame-preset'] = $frame;
		}
		// Artwork inset (ADR 092) — per product, because it describes one rectangle inside
		// one image. Omitted entirely when unset, so the whole image is used as before.
		if ( $inset ) {
			$attributes['data-poster-inset'] = $inset;
		}
		if ( $style['textEn'] ) {
			$attributes['data-button-text-en'] = $style['textEn'];
		}
		if ( $style['textPl'] ) {
			$attributes['data-button-text-pl'] = $style['textPl'];
		}
		if ( $style['textDe'] ) {
			$attributes['data-button-text-de'] = $style['textDe'];
		}
		if ( $style['textEs'] ) {
			$attributes['data-button-text-es'] = $style['textEs'];
		}
		if ( $style['textFr'] ) {
			$attributes['data-button-text-fr'] = $style['textFr'];
		}
		if ( $style['textIt'] ) {
			$attributes['data-button-text-it'] = $style['textIt'];
		}

		$html = '<div class="seeonwall-button"';
		foreach ( $attributes as $name => $value ) {
			$html .= ' ' . esc_attr( $name ) . '="' . esc_attr( $value ) . '"';
		}
		$html .= '></div>';

		// The integration snippet deliberately puts no margin on .seeonwall-button/.seeonwall-btn
		// (spacing is normally left to the host page's own layout) — but here WE choose the
		// injection point (before/after add-to-cart, or after the summary), so it's on us to
		// keep the button from sitting flush against neighbouring theme elements. Inline style
		// so it holds regardless of the active theme's CSS.
		//
		// Except when only the page can say whether there is a button at all (ADR 185). The
		// server has no size for such a product, so it cannot know that the snippet will find
		// one either, and a margin reserved for a button that never appears is a gap beside
		// Add to cart on every product the control does not describe. The rule that
		// enqueue_spacing_rule() adds gives the space back once a button is really there.
		if ( $sizes_from ) {
			return '<div class="seeonwall-button-spacing seeonwall-button-spacing--when-shown">' . $html . '</div>';
		}

		return '<div class="seeonwall-button-spacing" style="margin: 14px 0;">' . $html . '</div>';
	}

	/**
	 * Resolves the poster width in cm. Defaults to WooCommerce's own product Dimensions;
	 * store owners whose physical print size differs from shipping dimensions can override
	 * per-product via the `seeonwall_poster_width_cm` filter (e.g. a custom field/attribute).
	 *
	 * @param WC_Product $product The product being rendered.
	 * @return float|null Width in centimetres, or null when unavailable.
	 */
	public static function poster_width_cm( WC_Product $product ) {
		$cm = self::convert_to_cm( $product->get_width() );
		return apply_filters( 'seeonwall_poster_width_cm', $cm, $product );
	}

	/**
	 * Resolves the poster height in cm. Mirrors {@see self::poster_width_cm()}; overridable
	 * per-product via the `seeonwall_poster_height_cm` filter.
	 *
	 * @param WC_Product $product The product being rendered.
	 * @return float|null Height in centimetres, or null when unavailable.
	 */
	public static function poster_height_cm( WC_Product $product ) {
		$cm = self::convert_to_cm( $product->get_height() );
		return apply_filters( 'seeonwall_poster_height_cm', $cm, $product );
	}

	/**
	 * The unit the shopper should see measurements in, or '' to leave it to their browser.
	 *
	 * Only 'in' is declared: WooCommerce's other units (mm, m, yd) are all metric or
	 * vanishingly rare for posters, and mapping them onto the two units the visualizer
	 * understands would claim more than the store setting actually says.
	 *
	 * @return string 'in', or '' when the store is not configured in inches.
	 */
	private static function display_size_unit() {
		return 'in' === get_option( 'woocommerce_dimension_unit' ) ? 'in' : '';
	}

	/**
	 * Convert a WooCommerce dimension into centimetres. WooCommerce stores a single store-wide
	 * dimension unit (`woocommerce_dimension_unit`) — never assume cm.
	 *
	 * @param mixed $value Raw dimension value in the store's configured unit.
	 * @return float|null Value in centimetres, or null when empty or non-positive.
	 */
	private static function convert_to_cm( $value ) {
		if ( '' === $value || null === $value ) {
			return null;
		}
		$value = (float) $value;
		if ( $value <= 0 ) {
			return null;
		}

		switch ( get_option( 'woocommerce_dimension_unit' ) ) {
			case 'm':
				return $value * 100;
			case 'mm':
				return $value / 10;
			case 'in':
				return $value * 2.54;
			case 'yd':
				return $value * 91.44;
			case 'cm':
			default:
				return $value;
		}
	}
}
