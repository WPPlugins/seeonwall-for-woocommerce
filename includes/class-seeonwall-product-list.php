<?php
/**
 * SeeOnWall on the products list: a status column, and the preview state in quick edit
 * and bulk edit (ADR 208).
 *
 * The product tab answers "why does this product have no button" one product at a time.
 * A poster catalogue is hundreds of products, and the merchant's question there is "which
 * of them have one" — which the list answers with one column, computed by the same resolver
 * the storefront renders from. Quick edit and bulk edit carry the one per-product setting
 * that makes sense without seeing the product: whether it gets the button at all.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The status column and the quick-edit / bulk-edit fields on Products → All products.
 */
class SeeOnWall_Product_List {

	/** The column key. */
	const COLUMN = 'seeonwall';

	/**
	 * The quick-edit field. Carries '', 'yes' or 'no' once the row's own value has been copied
	 * in, and {@see self::QUICK_KEEP} until then — so a row that never got its value (the
	 * column removed by another plugin, the script not loaded) saves nothing rather than
	 * clearing the product's decision by submitting the blank the template starts with.
	 */
	const QUICK_FIELD = 'seeonwall_preview_enabled';

	/** The quick-edit value that means "leave the product as it is". */
	const QUICK_KEEP = 'keep';

	/**
	 * The bulk-edit field. Carries '' for no change, and {@see self::BULK_UNSET} for "follow
	 * the store setting", since '' already means "leave every selected product as it is".
	 */
	const BULK_FIELD = 'seeonwall_bulk_preview_enabled';

	/** The bulk-edit value that clears the per-product decision. */
	const BULK_UNSET = 'unset';

	/** Script and style handle of the list assets. */
	const ASSET_HANDLE = 'seeonwall-product-list';

	/**
	 * Hook into the products list.
	 */
	public static function init() {
		add_filter( 'manage_edit-product_columns', array( __CLASS__, 'add_column' ), 20 );
		add_action( 'manage_product_posts_custom_column', array( __CLASS__, 'render_column' ), 10, 2 );
		add_action( 'woocommerce_product_quick_edit_end', array( __CLASS__, 'render_quick_edit' ) );
		add_action( 'woocommerce_product_bulk_edit_end', array( __CLASS__, 'render_bulk_edit' ) );
		add_action( 'woocommerce_product_quick_edit_save', array( __CLASS__, 'save_quick_edit' ) );
		add_action( 'woocommerce_product_bulk_edit_save', array( __CLASS__, 'save_bulk_edit' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue_assets' ) );
	}

	/**
	 * Put the column just before the date, at the end of what WooCommerce shows.
	 *
	 * @param array $columns The list columns.
	 * @return array
	 */
	public static function add_column( array $columns ) {
		$result = array();
		foreach ( $columns as $key => $label ) {
			if ( 'date' === $key ) {
				$result[ self::COLUMN ] = __( 'seeonwall.com', 'seeonwall-for-woocommerce' );
			}
			$result[ $key ] = $label;
		}
		if ( ! isset( $result[ self::COLUMN ] ) ) {
			$result[ self::COLUMN ] = __( 'seeonwall.com', 'seeonwall-for-woocommerce' );
		}
		return $result;
	}

	/**
	 * The list query whose variations are already in the object cache.
	 *
	 * @var WP_Query|null
	 */
	private static $primed_for = null;

	/**
	 * Load the variations of the listed products, with their meta, in two queries.
	 *
	 * The verdict of each row reads every variation of its product. Without this, each
	 * variation costs its own post and meta queries.
	 *
	 * @param int[] $product_ids The products on the page.
	 */
	private static function prime_variations( array $product_ids ) {
		if ( ! $product_ids ) {
			return;
		}
		get_posts(
			array(
				'post_type'       => 'product_variation',
				'post_parent__in' => $product_ids,
				'post_status'     => 'any',
				'numberposts'     => -1,
			)
		);
	}

	/**
	 * Print the verdict for one row, plus the hidden value quick edit reads.
	 *
	 * @param string $column  The column being rendered.
	 * @param int    $post_id The product.
	 */
	public static function render_column( $column, $post_id ) {
		if ( self::COLUMN !== $column ) {
			return;
		}

		global $wp_query;
		if ( $wp_query instanceof WP_Query && self::$primed_for !== $wp_query ) {
			self::$primed_for = $wp_query;
			self::prime_variations( wp_list_pluck( $wp_query->posts, 'ID' ) );
		}

		$product = wc_get_product( $post_id );
		if ( ! $product instanceof WC_Product ) {
			return;
		}

		$status = SeeOnWall_Product_Status::resolve( $product );
		$tone   = SeeOnWall_Product_Status::LIVE === $status['verdict'] ? 'live' : $status['reason'];

		printf(
			'<span class="seeonwall-status seeonwall-status--%s">%s</span>',
			esc_attr( $tone ),
			esc_html( SeeOnWall_Product_Status::label( $status ) )
		);

		// What quick edit fills its select from. The same pattern WooCommerce uses for its
		// own quick-edit fields, under `#woocommerce_inline_{id}`.
		printf(
			'<div class="hidden" id="seeonwall_inline_%d"><div class="enabled">%s</div></div>',
			(int) $post_id,
			esc_html( SeeOnWall_Product_Meta::enabled( $product ) )
		);
	}

	/**
	 * The preview field in quick edit.
	 */
	public static function render_quick_edit() {
		?>
		<br class="clear" />
		<label class="alignleft">
			<span class="title"><?php esc_html_e( 'seeonwall.com', 'seeonwall-for-woocommerce' ); ?></span>
			<span class="input-text-wrap">
				<select class="seeonwall_preview_enabled" name="<?php echo esc_attr( self::QUICK_FIELD ); ?>">
					<option value="<?php echo esc_attr( self::QUICK_KEEP ); ?>"><?php esc_html_e( '— No change —', 'seeonwall-for-woocommerce' ); ?></option>
					<?php foreach ( self::state_options() as $value => $label ) : ?>
						<option value="<?php echo esc_attr( $value ); ?>"><?php echo esc_html( $label ); ?></option>
					<?php endforeach; ?>
				</select>
			</span>
		</label>
		<?php
	}

	/**
	 * The preview field in bulk edit.
	 */
	public static function render_bulk_edit() {
		?>
		<label>
			<span class="title"><?php esc_html_e( 'seeonwall.com', 'seeonwall-for-woocommerce' ); ?></span>
			<span class="input-text-wrap">
				<select class="seeonwall_bulk_preview_enabled" name="<?php echo esc_attr( self::BULK_FIELD ); ?>">
					<option value=""><?php esc_html_e( '— No change —', 'seeonwall-for-woocommerce' ); ?></option>
					<?php foreach ( self::state_options() as $value => $label ) : ?>
						<option value="<?php echo esc_attr( '' === $value ? self::BULK_UNSET : $value ); ?>"><?php echo esc_html( $label ); ?></option>
					<?php endforeach; ?>
				</select>
			</span>
		</label>
		<?php
	}

	/**
	 * Persist the quick-edit field.
	 *
	 * WooCommerce has already saved the product and verified its quick-edit nonce when this
	 * fires, so the meta is saved again here.
	 *
	 * @param WC_Product $product The product.
	 */
	public static function save_quick_edit( $product ) {
		// phpcs:disable WordPress.Security.NonceVerification -- WooCommerce verifies the quick-edit nonce before this hook fires.
		if ( ! isset( $_REQUEST[ self::QUICK_FIELD ] ) ) {
			return;
		}
		$value = sanitize_text_field( wp_unslash( $_REQUEST[ self::QUICK_FIELD ] ) );
		// phpcs:enable WordPress.Security.NonceVerification

		if ( self::QUICK_KEEP === $value ) {
			return;
		}

		SeeOnWall_Product_Meta::set_enabled( $product, $value );
		$product->save();
	}

	/**
	 * Persist the bulk-edit field on each selected product.
	 *
	 * @param WC_Product $product One of the selected products.
	 */
	public static function save_bulk_edit( $product ) {
		// phpcs:disable WordPress.Security.NonceVerification -- WooCommerce verifies the bulk-edit nonce before this hook fires.
		if ( empty( $_REQUEST[ self::BULK_FIELD ] ) ) {
			return;
		}
		$value = sanitize_text_field( wp_unslash( $_REQUEST[ self::BULK_FIELD ] ) );
		// phpcs:enable WordPress.Security.NonceVerification

		SeeOnWall_Product_Meta::set_enabled( $product, self::BULK_UNSET === $value ? '' : $value );
		$product->save();
	}

	/**
	 * Style the column and wire quick edit, on the products list only.
	 *
	 * @param string $hook The current admin page hook suffix.
	 */
	public static function enqueue_assets( $hook ) {
		if ( 'edit.php' !== $hook ) {
			return;
		}
		$screen = get_current_screen();
		if ( ! $screen || 'product' !== $screen->post_type ) {
			return;
		}

		wp_enqueue_style(
			self::ASSET_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/css/product-list.css',
			array(),
			SEEONWALL_VERSION
		);

		wp_enqueue_script(
			self::ASSET_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/product-list.js',
			array( 'jquery', 'inline-edit-post' ),
			SEEONWALL_VERSION,
			array( 'in_footer' => true )
		);
	}

	/**
	 * The three states, labelled as the product tab labels them.
	 *
	 * @return array<string, string>
	 */
	private static function state_options() {
		return array(
			''    => __( 'Follow the store setting', 'seeonwall-for-woocommerce' ),
			'yes' => __( 'Always show the button', 'seeonwall-for-woocommerce' ),
			'no'  => __( 'Never show the button', 'seeonwall-for-woocommerce' ),
		);
	}
}
