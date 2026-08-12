<?php
/**
 * Per-product artwork inset (ADR 092).
 *
 * Shops sell with mockup images — the print centred on a coloured field, often framed.
 * Previewing the whole photo at the poster's size makes the print look smaller than it
 * will hang, which defeats the true-physical-scale premise of the preview. The inset
 * says which rectangle of that image is the artwork.
 *
 * It lives on the product, not in the plugin settings, because that is what it
 * describes: one rectangle inside one image. Catalogs generated from mockup templates
 * repeat the same few rectangles, but the way to exploit that is to write this field in
 * bulk, not to keep a shop-wide value and guess which products it applies to — the
 * image's own dimensions cannot tell you, since mockup generators emit a fixed square
 * canvas whatever shape the poster is.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Adds the artwork-inset field to the product data panel and persists it.
 */
class SeeOnWall_Product_Inset {

	/** Post meta key holding the canonical "left,top,width,height" string. */
	const META_KEY = '_seeonwall_poster_inset';

	/**
	 * Hook the field into WooCommerce's product data panel.
	 */
	public static function init() {
		add_action( 'woocommerce_product_options_dimensions', array( __CLASS__, 'render_field' ) );
		add_action( 'woocommerce_admin_process_product_object', array( __CLASS__, 'save_field' ) );
	}

	/**
	 * Renders the input inside the Shipping tab's dimensions group — next to the product's
	 * physical size, which is where the preview's own dimensions come from.
	 */
	public static function render_field() {
		woocommerce_wp_text_input(
			array(
				'id'          => '_seeonwall_poster_inset',
				'value'       => get_post_meta( get_the_ID(), self::META_KEY, true ),
				'label'       => __( 'SeeOnWall artwork inset', 'seeonwall-for-woocommerce' ),
				'placeholder' => __( 'e.g. 14.07,23.6,70.07,50.2', 'seeonwall-for-woocommerce' ),
				'desc_tip'    => true,
				'description' => __(
					'Only needed if this product\'s poster image is a mockup — the print on a background, or in a frame. Give the rectangle the print itself occupies as left,top,width,height percentages of the image, so the wall preview shows it at its true size. Requires the SeeOnWall image URL custom field to be set: the inset is measured against that specific image and is ignored without it. Leave blank to use the whole image.',
					'seeonwall-for-woocommerce'
				),
			)
		);
	}

	/**
	 * Validates and stores the submitted value.
	 *
	 * Reuses the shared sanitiser, so a value stored here is one the visualizer and the
	 * backend compositor will both honour; anything malformed clears the field rather
	 * than persisting something that would be silently ignored at render time.
	 *
	 * @param WC_Product $product Product being saved.
	 */
	public static function save_field( $product ) {
		// phpcs:ignore WordPress.Security.NonceVerification.Missing -- WooCommerce verifies the product form nonce before this hook fires.
		$raw   = isset( $_POST['_seeonwall_poster_inset'] ) ? sanitize_text_field( wp_unslash( $_POST['_seeonwall_poster_inset'] ) ) : '';
		$clean = SeeOnWall_Button_Settings::sanitize_inset( $raw );

		if ( '' === $clean ) {
			$product->delete_meta_data( self::META_KEY );
		} else {
			$product->update_meta_data( self::META_KEY, $clean );
		}
	}

	/**
	 * Reads the stored inset for a product.
	 *
	 * @param WC_Product|int $product Product or product ID.
	 * @return string Empty string when unset.
	 */
	public static function get( $product ) {
		$product_id = is_object( $product ) ? $product->get_id() : (int) $product;
		if ( ! $product_id ) {
			return '';
		}
		$value = get_post_meta( $product_id, self::META_KEY, true );
		return is_string( $value ) ? $value : '';
	}
}
