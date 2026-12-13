<?php
/**
 * WP-Admin settings page: mounts the `frontend-woocommerce` React SPA. The backend calls the
 * SPA makes go through the named routes in class-seeonwall-account-api.php, which attach the
 * store token server-side so it never appears in front-end JS or admin HTML.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * WP-Admin settings page: mounts the frontend-woocommerce React SPA.
 */
class SeeOnWall_Settings {

	const PAGE_SLUG = 'seeonwall';

	/**
	 * User meta that records a merchant dismissing the setup notice.
	 *
	 * Per user, not per site: a store with several administrators has one of them do the
	 * connecting, and the notice is the prompt to do it. Dismissing it is a statement about
	 * that person's own screen, not an instruction to hide the prompt from colleagues.
	 */
	const DISMISS_META = 'seeonwall_setup_notice_dismissed';

	/** User meta that hides the "Continue setup" notice of the setup wizard (ADR 320). */
	const CONTINUE_DISMISS_META = 'seeonwall_setup_continue_dismissed';

	/**
	 * Query argument and nonce action for the dismiss link.
	 */
	const DISMISS_ACTION = 'seeonwall_dismiss_setup_notice';

	/**
	 * Register the admin-menu, asset-enqueue and notice hooks.
	 */
	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'register_menu' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue_assets' ) );
		add_action( 'admin_notices', array( __CLASS__, 'render_setup_notice' ) );
		add_action( 'admin_init', array( __CLASS__, 'maybe_dismiss_setup_notice' ) );
		add_filter(
			'plugin_action_links_' . plugin_basename( SEEONWALL_PLUGIN_FILE ),
			array( __CLASS__, 'add_action_links' )
		);
	}

	/**
	 * The admin URL of this plugin's settings page, or of one of its tabs.
	 *
	 * @param string $tab  A tab slug from {@see self::tabs()}; the overview needs none.
	 * @param string $view A view inside the tab, such as `rules` on the Products tab, or ''.
	 * @return string
	 */
	public static function page_url( $tab = '', $view = '' ) {
		$url = admin_url( 'admin.php?page=' . self::PAGE_SLUG );
		if ( '' !== $tab && 'overview' !== $tab ) {
			$url = add_query_arg( 'tab', $tab, $url );
		}
		return '' !== $view ? add_query_arg( 'view', $view, $url ) : $url;
	}

	/**
	 * Put a link to the settings page on the plugin's row on the Plugins screen.
	 *
	 * The label follows the state, because the two are different errands: a store that has
	 * never connected is being sent to a one-click handshake, not to a screen of settings.
	 *
	 * @param string[] $links The plugin's existing action links.
	 * @return string[] The links, with ours first.
	 */
	public static function add_action_links( $links ) {
		$label = SeeOnWall_Connect::is_connected()
			? __( 'Settings', 'seeonwall-for-woocommerce' )
			: __( 'Connect', 'seeonwall-for-woocommerce' );

		array_unshift(
			$links,
			sprintf(
				'<a href="%s">%s</a>',
				esc_url( self::page_url() ),
				esc_html( $label )
			)
		);

		return $links;
	}

	/**
	 * Prompt a merchant who has activated the plugin but not yet connected the store.
	 *
	 * Shown on the two screens an activation lands on, and nowhere else: the plugin's own
	 * page already says all of this, and every other screen belongs to some other errand.
	 * The notice retires itself once the store is connected, so most merchants never need
	 * the dismiss link at all.
	 */
	public static function render_setup_notice() {
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}

		$screen = get_current_screen();
		if ( ! $screen || ! in_array( $screen->id, array( 'plugins', 'dashboard', 'woocommerce_page_' . self::PAGE_SLUG ), true ) ) {
			return;
		}
		// The plugin's own page says this already before the connection.
		if ( 'woocommerce_page_' . self::PAGE_SLUG === $screen->id && ! SeeOnWall_Connect::is_connected() ) {
			return;
		}

		if ( SeeOnWall_Connect::is_connected() ) {
			self::render_continue_notice();
			return;
		}

		if ( get_user_meta( get_current_user_id(), self::DISMISS_META, true ) ) {
			return;
		}

		$dismiss_url = wp_nonce_url(
			add_query_arg( self::DISMISS_ACTION, '1', self::current_admin_url() ),
			self::DISMISS_ACTION
		);

		$message = sprintf(
			'<p><strong>%s</strong> %s</p><p><a class="button button-primary" href="%s">%s</a> <a href="%s">%s</a></p>',
			esc_html__( 'seeonwall.com is active.', 'seeonwall-for-woocommerce' ),
			esc_html__( 'Connect your store to put a "See on your wall" button on your product pages. It takes one click — there is no signup and no API key to copy.', 'seeonwall-for-woocommerce' ),
			esc_url( self::page_url() ),
			esc_html__( 'Connect to seeonwall.com', 'seeonwall-for-woocommerce' ),
			esc_url( $dismiss_url ),
			esc_html__( 'Dismiss', 'seeonwall-for-woocommerce' )
		);

		wp_admin_notice(
			$message,
			array(
				'type'           => 'info',
				'paragraph_wrap' => false,
			)
		);
	}

	/**
	 * Tell a merchant who connected and left the setup wizard where to continue (ADR 320).
	 *
	 * Not on the wizard itself, and not on the Overview tab, which has its own "Continue setup"
	 * link. Dismissing hides it for this user and leaves the setup state as it is: that link
	 * still opens the wizard.
	 */
	private static function render_continue_notice() {
		if ( SeeOnWall_Setup::is_done() || ( in_array( self::current_tab(), array( 'setup', 'overview' ), true ) && self::on_own_page() ) ) {
			return;
		}
		if ( get_user_meta( get_current_user_id(), self::CONTINUE_DISMISS_META, true ) ) {
			return;
		}

		$steps = array(
			1 => __( 'Choose products', 'seeonwall-for-woocommerce' ),
			2 => __( 'Product photos', 'seeonwall-for-woocommerce' ),
			3 => __( 'Make it fit', 'seeonwall-for-woocommerce' ),
			4 => __( 'Your goals', 'seeonwall-for-woocommerce' ),
			5 => __( 'Review and publish', 'seeonwall-for-woocommerce' ),
		);
		$step  = SeeOnWall_Setup::get()['step'];

		$dismiss_url = wp_nonce_url(
			add_query_arg( self::DISMISS_ACTION, 'continue', self::current_admin_url() ),
			self::DISMISS_ACTION
		);

		$message = sprintf(
			'<p>%s</p><p><a class="button button-primary" href="%s">%s</a> <a href="%s">%s</a></p>',
			esc_html(
				sprintf(
					/* translators: %s: name of a setup step, such as "Choose products". */
					__( 'Setup isn’t finished. Continue with %s.', 'seeonwall-for-woocommerce' ),
					$steps[ $step ] ?? $steps[1]
				)
			),
			esc_url( self::page_url( 'setup' ) ),
			esc_html__( 'Continue setup', 'seeonwall-for-woocommerce' ),
			esc_url( $dismiss_url ),
			esc_html__( 'Dismiss', 'seeonwall-for-woocommerce' )
		);

		wp_admin_notice(
			$message,
			array(
				'type'           => 'info',
				'paragraph_wrap' => false,
			)
		);
	}

	/**
	 * Whether the current screen is the plugin's own page.
	 *
	 * @return bool
	 */
	private static function on_own_page() {
		$screen = get_current_screen();
		return $screen && 'woocommerce_page_' . self::PAGE_SLUG === $screen->id;
	}

	/**
	 * Record a dismissal, then reload the screen without the dismiss arguments in the URL.
	 */
	public static function maybe_dismiss_setup_notice() {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the nonce is checked below, once this is known to be a dismissal at all.
		if ( ! isset( $_GET[ self::DISMISS_ACTION ] ) ) {
			return;
		}

		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}

		check_admin_referer( self::DISMISS_ACTION );

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- check_admin_referer() ran above.
		$meta = 'continue' === sanitize_key( wp_unslash( $_GET[ self::DISMISS_ACTION ] ) ) ? self::CONTINUE_DISMISS_META : self::DISMISS_META;
		update_user_meta( get_current_user_id(), $meta, 1 );

		wp_safe_redirect(
			remove_query_arg( array( self::DISMISS_ACTION, '_wpnonce' ), self::current_admin_url() )
		);
		exit;
	}

	/**
	 * The admin URL of the request being served.
	 *
	 * Built from the referer where there is one, so a dismissal returns to the screen the
	 * link was clicked on, and from REQUEST_URI otherwise. `admin_url()` is the last resort,
	 * which keeps the redirect on this site whatever the request carried.
	 *
	 * @return string
	 */
	private static function current_admin_url() {
		$referer = wp_get_referer();
		if ( $referer ) {
			return $referer;
		}

		$uri = isset( $_SERVER['REQUEST_URI'] )
			? esc_url_raw( wp_unslash( $_SERVER['REQUEST_URI'] ) )
			: '';

		return $uri ? $uri : admin_url();
	}

	/**
	 * Add the SeeOnWall page under the WooCommerce admin menu.
	 */
	public static function register_menu() {
		add_submenu_page(
			'woocommerce',
			__( 'seeonwall.com', 'seeonwall-for-woocommerce' ),
			__( 'seeonwall.com', 'seeonwall-for-woocommerce' ),
			'manage_woocommerce',
			self::PAGE_SLUG,
			array( __CLASS__, 'render_page' )
		);
	}

	/**
	 * Render the mount point for the settings React SPA.
	 */
	public static function render_page() {
		// This page holds the link to the frame catalogue, which the merchant edits in the
		// dashboard. A merchant who comes back to this page has possibly changed the frames,
		// so the catalogue is read again now — in the background, with the old names kept
		// until the new ones land (ADR 212).
		SeeOnWall_Frame_Presets::expire();

		// The standard wp-admin page shell: `.wrap` plus the page title, so the screen sits in
		// WordPress' own chrome and admin notices land where merchants expect them.
		echo '<div class="wrap"><h1>' . esc_html__( 'seeonwall.com', 'seeonwall-for-woocommerce' ) . '</h1>';

		// The tabs of a connected store (ADR 208, ADR 323): one task each. wp-admin's own tab
		// strip, the one WooCommerce → Settings uses. Printed for every store and hidden for one that is not connected, because the
		// store connects — and disconnects — inside this page without a reload, and the SPA
		// shows or hides the strip as that happens (#seeonwall-tabs).
		$connected = SeeOnWall_Connect::is_connected();
		$current   = $connected ? self::current_tab() : 'overview';
		echo '<nav id="seeonwall-tabs" class="nav-tab-wrapper woo-nav-tab-wrapper"' . ( $connected ? '' : ' hidden' ) . '>';
		foreach ( self::tabs() as $slug => $label ) {
			printf(
				'<a href="%s" class="nav-tab%s"%s>%s</a>',
				esc_url( self::page_url( $slug ) ),
				$slug === $current ? ' nav-tab-active' : '',
				$slug === $current ? ' aria-current="page"' : '',
				esc_html( $label )
			);
		}
		echo '</nav>';

		echo '<div id="seeonwall-settings-root"></div></div>';
	}

	/**
	 * The tabs of the page, slug -> label.
	 *
	 * @return array<string, string>
	 */
	public static function tabs() {
		return array(
			'overview'  => __( 'Overview', 'seeonwall-for-woocommerce' ),
			'products'  => __( 'Products', 'seeonwall-for-woocommerce' ),
			'button'    => __( 'Button', 'seeonwall-for-woocommerce' ),
			'plan'      => __( 'Plan & usage', 'seeonwall-for-woocommerce' ),
			'analytics' => __( 'Analytics', 'seeonwall-for-woocommerce' ),
			'settings'  => __( 'Settings', 'seeonwall-for-woocommerce' ),
		);
	}

	/**
	 * The tab the request asks for, or the settings tab.
	 *
	 * @return string
	 */
	public static function current_tab() {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- reading which tab to show changes nothing.
		$tab = isset( $_GET['tab'] ) ? sanitize_key( wp_unslash( $_GET['tab'] ) ) : '';
		// The setup wizard (ADR 320) is a page of its own and not a tab in the strip.
		return array_key_exists( $tab, self::tabs() ) || 'setup' === $tab ? $tab : 'overview';
	}

	/**
	 * The view inside the current tab, or '' for the first one.
	 *
	 * @return string
	 */
	public static function current_view() {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- reading which view to show changes nothing.
		return isset( $_GET['view'] ) ? sanitize_key( wp_unslash( $_GET['view'] ) ) : '';
	}

	/**
	 * Enqueue the settings SPA's JS/CSS assets on its admin page only.
	 *
	 * @param string $hook The current admin page hook suffix.
	 */
	public static function enqueue_assets( $hook ) {
		if ( 'woocommerce_page_' . self::PAGE_SLUG !== $hook ) {
			return;
		}

		$asset_file = SEEONWALL_PLUGIN_DIR . 'assets/js/settings.js';
		if ( ! file_exists( $asset_file ) ) {
			return;
		}

		wp_enqueue_style(
			'seeonwall-settings',
			SEEONWALL_PLUGIN_URL . 'assets/css/settings.css',
			array(),
			SEEONWALL_VERSION
		);

		// Depends on WordPress' bundled React (globals `window.React` / `window.ReactDOM` /
		// `window.ReactJSXRuntime`) rather than shipping our own copy — the settings bundle is built
		// with React marked external. `react-jsx-runtime` (WP 6.6+) backs the automatic JSX runtime.
		wp_enqueue_script(
			'seeonwall-settings',
			SEEONWALL_PLUGIN_URL . 'assets/js/settings.js',
			array( 'react', 'react-dom', 'react-jsx-runtime' ),
			SEEONWALL_VERSION,
			true
		);

		wp_localize_script(
			'seeonwall-settings',
			'seeonwallSettings',
			array(
				'restUrl'           => esc_url_raw( rest_url( 'seeonwall/v1/' ) ),
				'nonce'             => wp_create_nonce( 'wp_rest' ),
				'connected'         => SeeOnWall_Connect::is_connected(),
				'needsRebind'       => SeeOnWall_Connect::needs_rebind(),
				'shopId'            => SeeOnWall_Connect::get_shop_id(),
				'siteUrl'           => untrailingslashit( home_url() ),
				'preferredLanguage' => substr( get_locale(), 0, 2 ),
				'tab'               => SeeOnWall_Connect::is_connected() ? self::current_tab() : 'overview',
				// The view inside a tab, such as the rules on the Products tab.
				'view'              => self::current_view(),
				'productsUrl'       => self::page_url( 'products' ),
				'dimensionUnit'     => (string) get_option( 'woocommerce_dimension_unit', 'cm' ),
				'posterFit'         => SeeOnWall_Button_Settings::get()['posterFit'],
				'attachmentMode'    => SeeOnWall_Button_Settings::get()['attachmentMode'],
				// The setup wizard adds this to a product URL for the admin preview (ADR 320).
				'previewNonce'      => wp_create_nonce( SeeOnWall_Preview::NONCE_ACTION ),
				'overviewUrl'       => self::page_url(),
				'rulesUrl'          => self::page_url( 'products', 'rules' ),
				'buttonUrl'         => self::page_url( 'button' ),
				'planUrl'           => self::page_url( 'plan' ),
				'settingsUrl'       => self::page_url( 'settings' ),
				'setupUrl'          => self::page_url( 'setup' ),
				'setupDone'         => SeeOnWall_Setup::is_done(),
				// A block theme places the button with a block, not with a hook (ADR 209).
				'blockTheme'        => wp_is_block_theme(),
				'siteEditorUrl'     => admin_url( 'site-editor.php' ),
			)
		);

		// The quick edit on the Products tab chooses images with wp.media.
		if ( 'products' === self::current_tab() ) {
			wp_enqueue_media();
		}

		// The real snippet, so the Button tab's live preview is the storefront button itself and
		// not a second drawing of it in admin CSS. wp-admin is on the store's own domain, which
		// is the domain the shop's buttons are allowed on.
		if ( SeeOnWall_Connect::is_connected() && 'button' === self::current_tab() ) {
			SeeOnWall_Storefront::enqueue_snippet_script();
		}
	}
}
