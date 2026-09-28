<?php
/**
 * The SeeOnWall button as an Elementor widget (ADR 209).
 *
 * An Elementor single-product template is built from Elementor's own widgets, and the
 * classic product-template actions (ADR 199) fire only inside the few WooCommerce widgets
 * that wrap classic template functions. The shortcode already works in Elementor's Shortcode
 * widget; this widget is the same thing found by name in the panel, with the product the
 * template is about resolved the way Elementor resolves it.
 *
 * Registered only once Elementor has loaded, and written against the handful of Elementor
 * classes every widget uses. Elementor is not a dependency of the plugin.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the widget with Elementor when Elementor is active.
 */
class SeeOnWall_Elementor {

	/**
	 * Hook the registration. Nothing runs on a site without Elementor.
	 */
	public static function init() {
		add_action( 'elementor/widgets/register', array( __CLASS__, 'register' ) );
	}

	/**
	 * Define and register the widget class.
	 *
	 * Defined here and not at file scope, because `\Elementor\Widget_Base` only exists once
	 * Elementor has loaded, and a class that extends a missing class is a fatal error at parse
	 * time. The action guarantees the parent exists.
	 *
	 * @param object $widgets_manager Elementor's widgets manager.
	 */
	public static function register( $widgets_manager ) {
		if ( ! class_exists( '\Elementor\Widget_Base' ) ) {
			return;
		}

		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-elementor-widget.php';

		if ( is_callable( array( $widgets_manager, 'register' ) ) ) {
			$widgets_manager->register( new SeeOnWall_Elementor_Widget() );
		}
	}

	/**
	 * The product an Elementor template or page is about, or null.
	 *
	 * A product page is about its product. An Elementor theme-builder template is previewed
	 * and rendered against a post, which Elementor exposes as the current post, and the
	 * `product_id` control overrides both for a page that is about one product.
	 *
	 * @param int $product_id The widget's own product control, or 0.
	 * @return WC_Product|null
	 */
	public static function resolve_product( $product_id ) {
		$product_id = absint( $product_id );

		if ( ! $product_id ) {
			$post_id = get_the_ID();
			if ( $post_id && 'product' === get_post_type( $post_id ) ) {
				$product_id = (int) $post_id;
			}
		}

		if ( ! $product_id && is_product() ) {
			$product_id = get_queried_object_id();
		}

		if ( ! $product_id ) {
			return null;
		}

		// Published products only, as the shortcode and the block do. Without this test, the
		// `product_id` control puts the title and the image of a draft product into a public page.
		$product = wc_get_product( $product_id );
		return $product instanceof WC_Product && 'publish' === get_post_status( $product_id ) ? $product : null;
	}
}
