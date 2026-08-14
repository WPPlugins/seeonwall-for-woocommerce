<?php
/**
 * Plugin Name:       SeeOnWall – Wall Art Preview for WooCommerce
 * Plugin URI:        https://seeonwall.com
 * Description:       Let shoppers preview posters on their own wall, at true physical scale, directly on your product pages.
 * Version:           1.4.0
 * Requires at least: 6.6
 * Requires PHP:      7.4
 * Requires Plugins:  woocommerce
 * WC requires at least: 8.0
 * WC tested up to:   10.9
 * Author:            Mateusz Dziurdziak
 * Author URI:        https://profiles.wordpress.org/mateuszdziurdziak/
 * License:           GPL v2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:        seeonwall-for-woocommerce
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'SEEONWALL_VERSION', '1.4.0' );
define( 'SEEONWALL_PLUGIN_FILE', __FILE__ );
define( 'SEEONWALL_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'SEEONWALL_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

/**
 * Base URL of the seeonwall backend. Filterable so a staging/local backend can be targeted
 * during development without touching plugin code:
 *   add_filter( 'seeonwall_api_base_url', fn() => 'https://staging.seeonwall.com' );
 */
function seeonwall_api_base_url() {
	return untrailingslashit( apply_filters( 'seeonwall_api_base_url', 'https://seeonwall.com' ) );
}

/**
 * HPOS (High-Performance Order Storage) compatibility declaration.
 * SeeOnWall never reads or writes order data, so it is trivially compatible.
 */
add_action(
	'before_woocommerce_init',
	function () {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility(
				'custom_order_tables',
				__FILE__,
				true
			);
		}
	}
);

/**
 * WooCommerce must be active. Show an admin notice and bail rather than fatal-erroring
 * when it isn't (e.g. deactivated after this plugin was already active). Checked at
 * `plugins_loaded`, by which point an active WooCommerce has defined its main class.
 *
 * @return bool
 */
function seeonwall_is_woocommerce_active() {
	return class_exists( 'WooCommerce' );
}

/**
 * Render the "WooCommerce required" admin notice.
 */
function seeonwall_missing_woocommerce_notice() {
	?>
	<div class="notice notice-error">
		<p><?php esc_html_e( 'SeeOnWall requires WooCommerce to be installed and active.', 'seeonwall-for-woocommerce' ); ?></p>
	</div>
	<?php
}

add_action(
	'plugins_loaded',
	function () {
		if ( ! seeonwall_is_woocommerce_active() ) {
			add_action( 'admin_notices', 'seeonwall_missing_woocommerce_notice' );
			return;
		}

		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-api.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-connect.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-settings.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-button-settings.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-product-inset.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-variations.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-storefront.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-plugin.php';

		SeeOnWall_Plugin::instance()->boot();
	}
);
