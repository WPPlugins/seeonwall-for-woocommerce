<?php
/**
 * The Elementor widget class (ADR 209). Loaded by SeeOnWall_Elementor::register() only once
 * Elementor's base class exists.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * "SeeOnWall button" in Elementor's widget panel.
 */
class SeeOnWall_Elementor_Widget extends \Elementor\Widget_Base {

	/**
	 * The widget's machine name.
	 *
	 * @return string
	 */
	public function get_name() {
		return 'seeonwall_button';
	}

	/**
	 * The widget's title in the panel.
	 *
	 * @return string
	 */
	public function get_title() {
		return __( 'seeonwall.com button', 'seeonwall-for-woocommerce' );
	}

	/**
	 * The widget's icon in the panel.
	 *
	 * @return string
	 */
	public function get_icon() {
		return 'eicon-image';
	}

	/**
	 * Where the widget is listed. WooCommerce's own category when Elementor Pro provides it,
	 * the general one otherwise.
	 *
	 * @return string[]
	 */
	public function get_categories() {
		return array( 'woocommerce-elements', 'general' );
	}

	/**
	 * Search terms in the panel.
	 *
	 * @return string[]
	 */
	public function get_keywords() {
		return array( 'seeonwall', 'wall', 'preview', 'poster', 'button' );
	}

	/**
	 * One control: the product, for a page that is not a product page.
	 */
	protected function register_controls() {
		$this->start_controls_section(
			'seeonwall_section',
			array( 'label' => __( 'Product', 'seeonwall-for-woocommerce' ) )
		);

		$this->add_control(
			'product_id',
			array(
				'label'       => __( 'Product ID', 'seeonwall-for-woocommerce' ),
				'type'        => \Elementor\Controls_Manager::NUMBER,
				'min'         => 0,
				'default'     => 0,
				'description' => __( 'Leave at 0 on a product page or in a single-product template; the product being viewed is used.', 'seeonwall-for-woocommerce' ),
			)
		);

		$this->end_controls_section();
	}

	/**
	 * Print the mount, or a note in the editor when there is nothing to print.
	 */
	protected function render() {
		$settings = $this->get_settings_for_display();
		$product  = SeeOnWall_Elementor::resolve_product( isset( $settings['product_id'] ) ? $settings['product_id'] : 0 );

		// The widget names one product, so its mount carries the offers wherever it is placed (ADR 235).
		$mount = $product ? SeeOnWall_Storefront::mount_html( $product, true ) : '';

		if ( '' !== $mount ) {
			echo '<div class="seeonwall-elementor">' . $mount . '</div>'; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- mount_html() escapes every attribute value individually.
			return;
		}

		// Only in the editor: the storefront prints nothing for a product with no button.
		if ( \Elementor\Plugin::$instance->editor->is_edit_mode() ) {
			echo '<p class="seeonwall-elementor seeonwall-elementor--empty">'
				. esc_html__( 'seeonwall.com button — shown on the storefront for the product being viewed, when it has an image and a size.', 'seeonwall-for-woocommerce' )
				. '</p>';
		}
	}
}
