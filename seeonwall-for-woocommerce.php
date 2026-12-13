<?php
/**
 * Plugin Name:       seeonwall.com – Wall Art Preview for WooCommerce
 * Plugin URI:        https://seeonwall.com/guides/wordpress-setup
 * Description:       Let shoppers preview posters on their own wall, at true physical scale, directly on your product pages.
 * Version:           3.13.0
 * Requires at least: 6.6
 * Requires PHP:      7.4
 * Requires Plugins:  woocommerce
 * WC requires at least: 8.0
 * WC tested up to:   11.2
 * Author:            Mateusz Dziurdziak
 * Author URI:        https://profiles.wordpress.org/mateuszdziurdziak/
 * Developer:         Mateusz Dziurdziak
 * Developer URI:     https://seeonwall.com
 * License:           GPL v2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       seeonwall-for-woocommerce
 * Domain Path:       /languages
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'SEEONWALL_VERSION', '3.13.0' );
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
 * Register the bundled translations in languages/.
 *
 * WordPress auto-loads only the catalogs translate.wordpress.org delivers into WP_LANG_DIR;
 * the ones shipped inside a plugin have to be registered explicitly. Those delivered catalogs
 * still win when present, so a locale later translated on wordpress.org overrides ours.
 *
 * Hooked on `init` rather than `plugins_loaded`: since WP 6.7 a text domain loaded any earlier
 * triggers a `_load_textdomain_just_in_time` doing-it-wrong notice. Every `__()` call in this
 * plugin runs on `admin_menu`, `admin_notices`, `rest_api_init` or a WooCommerce product hook,
 * all of which fire later, so nothing is translated before the catalog is in place.
 */
add_action(
	'init',
	function () {
		load_plugin_textdomain(
			'seeonwall-for-woocommerce',
			false,
			dirname( plugin_basename( __FILE__ ) ) . '/languages'
		);
	}
);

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
		<p><?php esc_html_e( 'seeonwall.com requires WooCommerce to be installed and active.', 'seeonwall-for-woocommerce' ); ?></p>
	</div>
	<?php
}

// Deactivating removes the WP-Cron events of the plugin: the read of the frame catalogue
// (ADR 212) and the daily Auto setup (ADR 352). Thus WP-Cron finds no event without its callback.
register_deactivation_hook(
	__FILE__,
	function () {
		wp_clear_scheduled_hook( 'seeonwall_refresh_frame_presets' );
		wp_clear_scheduled_hook( 'seeonwall_auto_setup' );
	}
);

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
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-account-api.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-button-settings.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-preview.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-size-parser.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-product-meta.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-variations.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-frame-presets.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-product-status.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-offers.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-storefront.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-dimension-presets.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-catalogue-preview.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-catalogue-api.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-product-panel.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-product-list.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-product-csv.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-products-api.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-setup.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-catalogue-prep-api.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-inset-checks-api.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-size-reading-api.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-block.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-elementor.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-privacy.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-order-analytics.php';
		require_once SEEONWALL_PLUGIN_DIR . 'includes/class-seeonwall-plugin.php';

		SeeOnWall_Plugin::instance()->boot();
	}
);
