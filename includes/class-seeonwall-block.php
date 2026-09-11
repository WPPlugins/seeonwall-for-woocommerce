<?php
/**
 * The SeeOnWall button as a block (ADR 209).
 *
 * The storefront button attaches to WooCommerce's classic product-template actions (ADR 199).
 * A block theme's Single Product template fires those actions only where it keeps the classic
 * template block or the add-to-cart form block; a merchant who has rebuilt the template from
 * product blocks in the Site Editor has nowhere for "after the price" to land. This block is
 * that place: put it in the template, and it prints the same mount the actions would.
 *
 * Dynamic, rendered by PHP: the mount depends on the product being viewed and on the store's
 * settings, none of which the editor should copy into saved markup.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the `seeonwall/button` block.
 */
class SeeOnWall_Block {

	/** Script handle of the editor-side registration, named in block.json. */
	const EDITOR_HANDLE = 'seeonwall-block-editor';

	/**
	 * Register the block and its editor script.
	 */
	public static function init() {
		add_action( 'init', array( __CLASS__, 'register' ) );
	}

	/**
	 * Register on `init`, after the text domain is loaded.
	 */
	public static function register() {
		wp_register_script(
			self::EDITOR_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/block.js',
			array( 'wp-blocks', 'wp-element', 'wp-i18n', 'wp-block-editor', 'wp-components' ),
			SEEONWALL_VERSION,
			true
		);
		wp_set_script_translations( self::EDITOR_HANDLE, 'seeonwall-for-woocommerce', SEEONWALL_PLUGIN_DIR . 'languages' );

		register_block_type(
			SEEONWALL_PLUGIN_DIR . 'blocks/button',
			array(
				'render_callback' => array( __CLASS__, 'render' ),
			)
		);
	}

	/**
	 * Print the mount for the product the block is about.
	 *
	 * The `productId` attribute names one outright; otherwise the block's post context — the
	 * product of a Single Product template, or of a product page — is the product. A page that
	 * is neither, and names none, prints nothing: there is no product to preview.
	 *
	 * The mount is the same one the actions and the shortcode print, built by mount_html(),
	 * which also enqueues the snippet for it (ADR 208). A product that gets no button prints
	 * nothing, whatever the block says.
	 *
	 * @param array    $attributes Block attributes.
	 * @param string   $content    Unused; the block is dynamic.
	 * @param WP_Block $block      The block, for its context.
	 * @return string
	 */
	public static function render( $attributes, $content, $block ) {
		$product_id = isset( $attributes['productId'] ) ? absint( $attributes['productId'] ) : 0;

		if ( ! $product_id && isset( $block->context['postId'] ) && isset( $block->context['postType'] ) && 'product' === $block->context['postType'] ) {
			$product_id = absint( $block->context['postId'] );
		}

		if ( ! $product_id && is_product() ) {
			$product_id = get_queried_object_id();
		}

		if ( ! $product_id ) {
			return '';
		}

		$product = wc_get_product( $product_id );
		if ( ! $product instanceof WC_Product || 'publish' !== get_post_status( $product_id ) ) {
			return '';
		}

		// The block names one product, so its mount carries the offers wherever it is placed (ADR 235).
		$mount = SeeOnWall_Storefront::mount_html( $product, true );
		if ( '' === $mount ) {
			return '';
		}

		$wrapper = get_block_wrapper_attributes( array( 'class' => 'seeonwall-block' ) );
		return '<div ' . $wrapper . '>' . $mount . '</div>';
	}
}
