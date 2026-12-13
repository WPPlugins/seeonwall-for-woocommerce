<?php
/**
 * Fires only on actual plugin deletion (not deactivation) via the WP-Admin "Delete" action.
 *
 * WordPress runs this file without the plugin's classes, so the keys are literals. The test
 * in tests/test-uninstall.php makes sure that they agree with the class constants.
 *
 * Product meta (`seeonwall_preview_enabled`, `_seeonwall_poster_sizes` and the others) is
 * kept. It is the merchant's product data, and a reinstall uses it again.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

$seeonwall_store_token = get_option( 'seeonwall_store_token' );
if ( $seeonwall_store_token ) {
	// Best-effort: let the backend know the plugin is gone so it can stop treating this
	// installation as active. Failure here must not block uninstall.
	wp_remote_post(
		untrailingslashit( apply_filters( 'seeonwall_api_base_url', 'https://seeonwall.com' ) ) . '/api/woocommerce/disconnect',
		array(
			'method'   => 'POST',
			'headers'  => array( 'Authorization' => 'Bearer ' . $seeonwall_store_token ),
			'timeout'  => 5,
			'blocking' => false,
		)
	);
}

delete_option( 'seeonwall_shop_id' );
delete_option( 'seeonwall_store_token' );
delete_option( 'seeonwall_connected_store_url' );
delete_option( 'seeonwall_button_settings' );
delete_option( 'seeonwall_attachment_default_decided' );
delete_option( 'seeonwall_dimension_presets' );
delete_option( 'seeonwall_order_analytics' );
delete_option( 'seeonwall_catalogue_search' );
delete_option( 'seeonwall_start_in_room' );
delete_option( 'seeonwall_start_room' );
delete_option( 'seeonwall_setup' );
wp_clear_scheduled_hook( 'seeonwall_refresh_order_analytics' );
delete_transient( 'seeonwall_pending_challenge' );
delete_transient( 'seeonwall_pending_link_code' );
delete_transient( 'seeonwall_frame_preset_names' );
delete_transient( 'seeonwall_frame_presets_refresh' );
delete_transient( 'seeonwall_product_index' );
delete_transient( 'seeonwall_product_index_lock' );
wp_clear_scheduled_hook( 'seeonwall_refresh_frame_presets' );
delete_option( 'seeonwall_auto_setup' );
wp_clear_scheduled_hook( 'seeonwall_auto_setup' );

// The per-address counters of the fast wall preview resolver (ADR 176). There is one
// transient for each address that made a request in the last minute. The transients expire
// in that minute. But a deletion must not leave rows behind for even one minute.
//
// This code reads the names from the options table, because no transient function finds them
// by prefix. Then it deletes each one with delete_transient(). A direct DELETE query removes
// the row but keeps the cached copy of it, and get_transient() then still finds the value.
// delete_transient() removes both. A store with a persistent object cache keeps no transient
// rows in this table, and those transients expire in one minute.
global $wpdb;
$seeonwall_preview_transients = $wpdb->get_col( // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Uninstall-time listing of transients by prefix, which the transient API cannot do.
	$wpdb->prepare(
		"SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE %s",
		$wpdb->esc_like( '_transient_seeonwall_cp_' ) . '%'
	)
);
foreach ( $seeonwall_preview_transients as $seeonwall_option_name ) {
	delete_transient( substr( $seeonwall_option_name, strlen( '_transient_' ) ) );
}

// The per-user dismissal of the setup notice. Deleted for every user, since a reinstall
// starts over from an unconnected store and the prompt is due again.
delete_metadata( 'user', 0, 'seeonwall_setup_notice_dismissed', '', true );
// Bookkeeping of the daily Auto setup, not product data.
delete_post_meta_by_key( '_seeonwall_auto_setup_tried' );
delete_metadata( 'user', 0, 'seeonwall_setup_continue_dismissed', '', true );
