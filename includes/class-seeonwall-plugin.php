<?php
/**
 * Main plugin singleton — wires up the connect handshake, admin settings page, the product
 * tab and list surfaces, and storefront button injection. See seeonwall.php for the load order (only booted once WooCommerce is
 * confirmed active).
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Main plugin singleton — wires up the connect handshake, admin settings page, and storefront
 * button injection.
 */
class SeeOnWall_Plugin {

	/**
	 * The single shared instance.
	 *
	 * @var SeeOnWall_Plugin|null
	 */
	private static $instance = null;

	/**
	 * Return the shared instance, creating it on first call.
	 *
	 * @return SeeOnWall_Plugin
	 */
	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Private constructor — use {@see self::instance()}.
	 */
	private function __construct() {}

	/**
	 * Initialize the plugin's subsystems.
	 */
	public function boot() {
		SeeOnWall_Connect::init();
		SeeOnWall_Settings::init();
		SeeOnWall_Account_Api::init();
		SeeOnWall_Button_Settings::init();
		SeeOnWall_Preview::init();
		SeeOnWall_Frame_Presets::init();
		SeeOnWall_Product_Status::init();
		SeeOnWall_Storefront::init();
		SeeOnWall_Catalogue_Preview::init();
		SeeOnWall_Catalogue_Api::init();
		SeeOnWall_Product_Panel::init();
		SeeOnWall_Product_List::init();
		SeeOnWall_Product_CSV::init();
		SeeOnWall_Dimension_Presets::init();
		SeeOnWall_Products_Api::init();
		SeeOnWall_Setup::init();
		SeeOnWall_Catalogue_Prep_Api::init();
		SeeOnWall_Inset_Checks_Api::init();
		SeeOnWall_Size_Reading_Api::init();
		SeeOnWall_Block::init();
		SeeOnWall_Elementor::init();
		SeeOnWall_Privacy::init();
		SeeOnWall_Order_Analytics::init();
	}
}
