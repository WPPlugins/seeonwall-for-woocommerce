<?php
/**
 * Fires only on actual plugin deletion (not deactivation) via the WP-Admin "Delete" action.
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
delete_transient( 'seeonwall_pending_challenge' );
delete_transient( 'seeonwall_pending_link_code' );
delete_transient( 'seeonwall_frame_preset_names' );
delete_transient( 'seeonwall_frame_presets_refresh' );
delete_transient( 'seeonwall_product_index' );
delete_transient( 'seeonwall_product_index_lock' );
wp_clear_scheduled_hook( 'seeonwall_refresh_frame_presets' );

// The per-user dismissal of the setup notice. Deleted for every user, since a reinstall
// starts over from an unconnected store and the prompt is due again.
delete_metadata( 'user', 0, 'seeonwall_setup_notice_dismissed', '', true );
