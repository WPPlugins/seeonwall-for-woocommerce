<?php
/**
 * The SeeOnWall tab on the product edit screen (ADR 208).
 *
 * The three per-product settings used to be custom fields a merchant had to know the names
 * of, plus one text input for the inset hidden in the Shipping tab. This tab puts them where
 * WooCommerce puts every other product setting — a tab in the Product data box — and says,
 * next to them, whether the storefront will print a button for this product and why not.
 *
 * The tab is rendered twice over. PHP prints ordinary WooCommerce form fields, so the tab
 * works with no JavaScript and so that the product form's own Update button is what saves
 * it. The quick edit on the Products tab saves through the same apply(), so the two paths
 * cannot write the meta differently. The React bundle then mounts on top of those fields, hides them,
 * and drives the same inputs: the status card, the media-library picker, the artwork editor
 * and the frame summary are all ways of filling in the four fields underneath.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the product-data tab, its fields, its assets and its save handler.
 */
class SeeOnWall_Product_Panel {

	/** The `target` of the tab, which is also the id of the panel element. */
	const PANEL_ID = 'seeonwall_product_data';

	/** Script and style handle of the React bundle. */
	const ASSET_HANDLE = 'seeonwall-product-panel';

	/** A hidden field that says the tab was on the form, so its absence never wipes a product. */
	const PRESENT_FIELD = 'seeonwall_panel_present';

	/** The form fields, one per meta key in {@see SeeOnWall_Product_Meta}. */
	const FIELD_ENABLED   = 'seeonwall_preview_enabled';
	const FIELD_IMAGE_ID  = 'seeonwall_image_id';
	const FIELD_IMAGE_URL = 'seeonwall_image_url';
	const FIELD_INSET     = 'seeonwall_poster_inset';
	const FIELD_SIZES     = 'seeonwall_poster_sizes';
	const FIELD_MAT       = 'seeonwall_poster_mat';
	const FIELD_MAT_COLOR = 'seeonwall_poster_mat_color';
	const FIELD_FRAMES    = 'seeonwall_frame_options';
	const FIELD_FRAME_FIT = 'seeonwall_frame_size_included';
	const FIELD_GALLERY   = 'seeonwall_gallery_wall';
	const FIELD_AR        = 'seeonwall_ar';
	const FIELD_DEPTH     = 'seeonwall_print_depth';
	const FIELD_EDGE      = 'seeonwall_print_edge';

	/** The element the test button is printed into, which the bundle moves into its own layout. */
	const TEST_MOUNT_ID = 'seeonwall-product-test';

	/**
	 * Hook the tab into WooCommerce's product data box.
	 */
	public static function init() {
		add_filter( 'woocommerce_product_data_tabs', array( __CLASS__, 'register_tab' ) );
		add_action( 'woocommerce_product_data_panels', array( __CLASS__, 'render_panel' ) );
		add_action( 'woocommerce_admin_process_product_object', array( __CLASS__, 'save' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue_assets' ) );
	}

	/**
	 * Add the SeeOnWall tab after WooCommerce's own tabs.
	 *
	 * No `show_if_*` class, so the tab is on every product type. The storefront prints a
	 * button for any product with an image and a size, and a tab that hides on the types
	 * it does not expect would hide the one place that says so.
	 *
	 * @param array $tabs The product data tabs.
	 * @return array
	 */
	public static function register_tab( array $tabs ) {
		$tabs['seeonwall'] = array(
			'label'    => __( 'seeonwall.com', 'seeonwall-for-woocommerce' ),
			'target'   => self::PANEL_ID,
			'class'    => array(),
			'priority' => 75,
		);
		return $tabs;
	}

	/**
	 * Print the panel: the plain fields, the React root, and the test mount.
	 */
	public static function render_panel() {
		// WooCommerce hands its own panels the product being edited through this global;
		// `$post` is the fallback for a caller that set only that.
		global $product_object, $post;

		$product = $product_object instanceof WC_Product
			? $product_object
			: ( $post ? wc_get_product( $post->ID ) : null );
		if ( ! $product instanceof WC_Product ) {
			return;
		}

		$status = SeeOnWall_Product_Status::resolve( $product );
		$image  = SeeOnWall_Product_Meta::declared_image( $product );

		echo '<div id="' . esc_attr( self::PANEL_ID ) . '" class="panel woocommerce_options_panel hidden">';
		echo '<input type="hidden" name="' . esc_attr( self::PRESENT_FIELD ) . '" value="1" />';
		echo '<input type="hidden" name="' . esc_attr( self::FIELD_IMAGE_ID ) . '" id="' . esc_attr( self::FIELD_IMAGE_ID ) . '" value="' . esc_attr( (string) SeeOnWall_Product_Meta::raw_image_id( $product ) ) . '" />';

		// The React bundle mounts here and hides the fallback below (ADR 208). Without the
		// bundle — JavaScript off, or an asset that failed to load — the fallback is the tab.
		echo '<div id="seeonwall-product-root" class="seeonwall-product" data-status="' . esc_attr( $status['verdict'] ) . '"></div>';

		echo '<div class="seeonwall-product__fallback">';
		echo '<div class="options_group">';

		woocommerce_wp_select(
			array(
				'id'          => self::FIELD_ENABLED,
				'value'       => SeeOnWall_Product_Meta::enabled( $product ),
				'label'       => __( 'Wall preview', 'seeonwall-for-woocommerce' ),
				'options'     => array(
					''    => __( 'Follow the store setting', 'seeonwall-for-woocommerce' ),
					'yes' => __( 'Always show the button', 'seeonwall-for-woocommerce' ),
					'no'  => __( 'Never show the button', 'seeonwall-for-woocommerce' ),
				),
				'desc_tip'    => true,
				'description' => __( 'Whether this product gets the "See on your wall" button. The store setting, under WooCommerce → seeonwall.com, decides what "Follow the store setting" means.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_SIZES,
				'value'       => implode(
					',',
					array_column( SeeOnWall_Product_Meta::sizes( $product ), 'written' )
				),
				'label'       => __( 'Print sizes', 'seeonwall-for-woocommerce' ),
				'placeholder' => '30x40, 50x70',
				'desc_tip'    => true,
				/* translators: %s: the store's dimension unit, e.g. "cm" */
				'description' => sprintf( __( 'Optional. The sizes this print is sold in, separated by commas — for a product that has no variations to carry them. A plain width x height is in %s; a size may also state its own unit or name a format, such as 12x16in or a4. A variable product uses the sizes its variations name instead. Leave blank to read the size field on the product page.', 'seeonwall-for-woocommerce' ), get_option( 'woocommerce_dimension_unit', 'cm' ) ),
			)
		);

		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_IMAGE_URL,
				'value'       => $image && 'url' === $image['source'] ? $image['url'] : '',
				'label'       => __( 'Poster image URL', 'seeonwall-for-woocommerce' ),
				'placeholder' => 'https://',
				'desc_tip'    => true,
				'description' => __( 'Optional. A clean, flat image of the print to preview instead of the product image. Leave blank to use the product image.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_INSET,
				'value'       => SeeOnWall_Product_Meta::inset( $product ),
				'label'       => __( 'Artwork area', 'seeonwall-for-woocommerce' ),
				'placeholder' => __( 'e.g. 14.07,23.6,70.07,50.2', 'seeonwall-for-woocommerce' ),
				'desc_tip'    => true,
				'description' => __( 'Only needed if the poster image is a mockup — the print on a background, or in a frame. Give the rectangle the print itself occupies as left,top,width,height percentages of the image. Requires a poster image chosen above; ignored otherwise. Leave blank to use the whole image.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_MAT,
				'value'       => SeeOnWall_Product_Meta::mat( $product ),
				'label'       => __( 'Mat (passe-partout)', 'seeonwall-for-woocommerce' ),
				'placeholder' => __( 'e.g. 21x30:30x40, 30x40:40x50', 'seeonwall-for-woocommerce' ),
				'desc_tip'    => true,
				/* translators: %s: the store's dimension unit, e.g. "cm" */
				'description' => sprintf( __( 'Only if the print is sold with a mat. Write each size, a colon and the mat. A larger size is the outer size of a mat around the print: 21x30:30x40 is a 21x30 print in a 30x40 mat. A smaller size is the window of a mat inside the size: 30x40:21x30. A width puts a mat of that width inside the size: 50x70:5. A width on its own applies to every size you do not name. Numbers without a unit are in %s. Leave blank for no mat.', 'seeonwall-for-woocommerce' ), get_option( 'woocommerce_dimension_unit', 'cm' ) ),
			)
		);

		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_MAT_COLOR,
				'value'       => SeeOnWall_Product_Meta::mat_color( $product ),
				'label'       => __( 'Mat colour', 'seeonwall-for-woocommerce' ),
				'placeholder' => '#FFFFFF',
				'desc_tip'    => true,
				'description' => __( 'The colour of the mat, as #RRGGBB. White when blank.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_FRAMES,
				'value'       => SeeOnWall_Product_Meta::frame_options( $product ),
				'label'       => __( 'Frames the shopper can pick', 'seeonwall-for-woocommerce' ),
				'placeholder' => '["Black", "Oak", null]',
				'desc_tip'    => true,
				'description' => __( 'Optional. A JSON list of frame names from your frame catalogue, and null for no frame. The preview offers only these frames. With one entry, the preview always shows that frame and hides the frame controls. Leave blank to use the frame setting of your shop in the seeonwall.com dashboard.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_select(
			array(
				'id'          => self::FIELD_FRAME_FIT,
				'value'       => SeeOnWall_Product_Meta::frame_size_included( $product ) ? 'yes' : '',
				'label'       => __( 'Size of the print', 'seeonwall-for-woocommerce' ),
				'options'     => array(
					''    => __( 'The size is the print without the frame', 'seeonwall-for-woocommerce' ),
					'yes' => __( 'The size includes the frame', 'seeonwall-for-woocommerce' ),
				),
				'desc_tip'    => true,
				'description' => __( 'Only applies when the frames above name at least one frame. With "The size includes the frame", the preview draws the print smaller by two frame widths, so the print and its frame together have the size of the product.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_select(
			array(
				'id'          => self::FIELD_GALLERY,
				'value'       => SeeOnWall_Product_Meta::gallery_wall_off( $product ) ? 'off' : '',
				'label'       => __( 'Gallery wall', 'seeonwall-for-woocommerce' ),
				'options'     => array(
					''    => __( 'Can share a wall with other artworks', 'seeonwall-for-woocommerce' ),
					'off' => __( 'Show this poster on its own only', 'seeonwall-for-woocommerce' ),
				),
				'desc_tip'    => true,
				'description' => __( 'The preview shows this poster alone on the wall. Shoppers cannot add other artworks beside it. This applies only when gallery walls are on in the shop settings.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_select(
			array(
				'id'          => self::FIELD_AR,
				'value'       => SeeOnWall_Product_Meta::ar( $product ),
				'label'       => __( '3D and AR', 'seeonwall-for-woocommerce' ),
				'options'     => array(
					''    => __( 'Follow the shop setting', 'seeonwall-for-woocommerce' ),
					'on'  => __( 'Show 3D and AR for this poster', 'seeonwall-for-woocommerce' ),
					'off' => __( 'No 3D or AR for this poster', 'seeonwall-for-woocommerce' ),
				),
				'desc_tip'    => true,
				'description' => __( 'Show 3D and AR for this poster is needed when the shop setting is On for chosen products. No 3D or AR for this poster wins over every shop setting, also when shoppers open the poster again from their history or bookmarks.', 'seeonwall-for-woocommerce' ),
			)
		);

		// The depth and the sides of the print (ADR 341 section 14). 3D and AR show them.
		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_DEPTH,
				'value'       => SeeOnWall_Product_Meta::print_depth( $product ),
				'label'       => __( 'Depth of the print', 'seeonwall-for-woocommerce' ) . ' (' . get_option( 'woocommerce_dimension_unit', 'cm' ) . ')',
				'desc_tip'    => true,
				'description' => __( 'For a canvas, the depth of the stretcher, for example 2 or 4 cm. Leave empty for a paper print.', 'seeonwall-for-woocommerce' ),
			)
		);

		woocommerce_wp_text_input(
			array(
				'id'          => self::FIELD_EDGE,
				'value'       => SeeOnWall_Product_Meta::print_edge( $product ),
				'label'       => __( 'Sides of the print', 'seeonwall-for-woocommerce' ),
				'placeholder' => 'wrap, mirror, #rrggbb',
				'desc_tip'    => true,
				'description' => __( 'Shows only on a print with no frame or in a float frame.', 'seeonwall-for-woocommerce' ),
			)
		);

		echo '</div>';
		echo '</div>';

		// The real button, printed from the same markup the storefront prints (ADR 208). The
		// bundle moves this element into its layout; the fallback leaves it where it is.
		//
		// Except for a product whose size is read from its own page (ADR 231): this screen is
		// not that page and carries no size control, so the snippet would find nothing here and
		// print no button. An empty box under "Test this product" reads as a fault in the
		// product, and the checklist above already says where the size comes from.
		$mount = 'page' === SeeOnWall_Product_Status::resolve( $product )['size']['source']
			? ''
			: SeeOnWall_Storefront::mount_html( $product );
		echo '<div id="' . esc_attr( self::TEST_MOUNT_ID ) . '" class="seeonwall-product__test"' . ( '' === $mount ? ' hidden' : '' ) . '>';
		if ( '' !== $mount ) {
			echo '<p class="seeonwall-product__test-label">' . esc_html__( 'Test this product', 'seeonwall-for-woocommerce' ) . '</p>';
			echo $mount; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- mount_html() escapes every attribute value individually.
		}
		echo '</div>';

		echo '</div>';
	}

	/**
	 * Persist the fields when the product form is saved.
	 *
	 * Only when the tab was on the form. A save from a form that does not carry the tab —
	 * a REST client, a form an older version printed — must not read four absent fields as
	 * four cleared ones.
	 *
	 * The image is settled first, since choosing a different image clears the inset (ADR
	 * 092), and the inset submitted alongside is the one measured on the image submitted
	 * alongside. WooCommerce verifies the product form's nonce before this hook fires.
	 *
	 * @param WC_Product $product Product being saved.
	 */
	public static function save( $product ) {
		// phpcs:disable WordPress.Security.NonceVerification.Missing -- WooCommerce verifies the product form nonce before this hook fires.
		if ( empty( $_POST[ self::PRESENT_FIELD ] ) ) {
			return;
		}

		$fields = array();
		foreach ( array(
			'enabled'    => self::FIELD_ENABLED,
			'imageId'    => self::FIELD_IMAGE_ID,
			'imageUrl'   => self::FIELD_IMAGE_URL,
			'inset'      => self::FIELD_INSET,
			'sizes'      => self::FIELD_SIZES,
			'mat'        => self::FIELD_MAT,
			'matColor'   => self::FIELD_MAT_COLOR,
			'printDepth' => self::FIELD_DEPTH,
			'printEdge'  => self::FIELD_EDGE,
		) as $key => $field ) {
			$fields[ $key ] = isset( $_POST[ $field ] ) ? sanitize_text_field( wp_unslash( $_POST[ $field ] ) ) : '';
		}
		// JSON, which sanitize_text_field() can change. The meta class checks it instead.
		$fields['frameOptions'] = isset( $_POST[ self::FIELD_FRAMES ] ) && is_string( $_POST[ self::FIELD_FRAMES ] )
			? SeeOnWall_Product_Meta::sanitize_frame_options( wp_unslash( $_POST[ self::FIELD_FRAMES ] ) ) // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- sanitize_frame_options() accepts only a JSON list of short strings and nulls.
			: '';

		$fields['frameSizeIncluded'] = isset( $_POST[ self::FIELD_FRAME_FIT ] ) && 'yes' === $_POST[ self::FIELD_FRAME_FIT ] ? 'yes' : '';
		$fields['galleryWall']       = isset( $_POST[ self::FIELD_GALLERY ] ) && 'off' === $_POST[ self::FIELD_GALLERY ] ? 'off' : '';
		$ar_field                    = isset( $_POST[ self::FIELD_AR ] ) ? sanitize_key( wp_unslash( $_POST[ self::FIELD_AR ] ) ) : '';
		$fields['ar']                = in_array( $ar_field, array( 'on', 'off' ), true ) ? $ar_field : '';
		// phpcs:enable WordPress.Security.NonceVerification.Missing

		self::apply( $product, $fields );
	}

	/**
	 * Write the fields onto the product, without saving it.
	 *
	 * The product form sends all the fields. The quick edit on the Products tab sends only
	 * the fields of its section. A field that is not in $fields is not changed: the image
	 * (`imageId`, `imageUrl`, `inset`), the sizes, the mat (`mat`, `matColor`), the print
	 * (`printDepth`, `printEdge`) and `enabled` are changed as groups.
	 *
	 * @param WC_Product $product Product to change.
	 * @param array      $fields  Sanitized field values, by the keys of script_data()['fields'].
	 */
	public static function apply( WC_Product $product, array $fields ) {
		$fields = array_map( 'strval', $fields );

		if ( isset( $fields['sizes'] ) ) {
			SeeOnWall_Product_Meta::set_sizes( $product, $fields['sizes'] );
		}

		// The mat is part of the product, not of the image (ADR 250), so it is saved before the
		// image and a new image does not clear it.
		if ( isset( $fields['mat'] ) || isset( $fields['matColor'] ) ) {
			SeeOnWall_Product_Meta::set_mat( $product, $fields['mat'] ?? '', $fields['matColor'] ?? '' );
		}

		if ( isset( $fields['enabled'] ) ) {
			SeeOnWall_Product_Meta::set_enabled( $product, $fields['enabled'] );
		}

		if ( isset( $fields['frameOptions'] ) ) {
			SeeOnWall_Product_Meta::set_frame_options( $product, $fields['frameOptions'] );
		}
		if ( isset( $fields['frameSizeIncluded'] ) ) {
			SeeOnWall_Product_Meta::set_frame_size_included( $product, $fields['frameSizeIncluded'] );
		}
		if ( isset( $fields['galleryWall'] ) ) {
			SeeOnWall_Product_Meta::set_gallery_wall( $product, $fields['galleryWall'] );
		}
		if ( isset( $fields['ar'] ) ) {
			SeeOnWall_Product_Meta::set_ar( $product, $fields['ar'] );
		}
		if ( isset( $fields['printDepth'] ) || isset( $fields['printEdge'] ) ) {
			SeeOnWall_Product_Meta::set_print( $product, $fields['printDepth'] ?? '', $fields['printEdge'] ?? '' );
		}

		if ( ! isset( $fields['imageId'] ) && ! isset( $fields['imageUrl'] ) && ! isset( $fields['inset'] ) ) {
			return;
		}

		$id  = absint( $fields['imageId'] ?? 0 );
		$url = $fields['imageUrl'] ?? '';
		if ( $id ) {
			SeeOnWall_Product_Meta::set_image_id( $product, $id );
		} elseif ( '' !== $url ) {
			SeeOnWall_Product_Meta::set_image_url( $product, $url );
		} else {
			SeeOnWall_Product_Meta::set_image_id( $product, 0 );
			SeeOnWall_Product_Meta::set_image_url( $product, '' );
		}

		// The inset is a rectangle on the declared image (ADR 092). With no declared image left
		// there is nothing it could describe, so it goes — whatever the submitted field still
		// holds. The tab clears the field when the image is cleared; the server does not rely
		// on the tab having done so.
		$inset = $fields['inset'] ?? '';
		if ( null === SeeOnWall_Product_Meta::declared_image( $product ) ) {
			$inset = '';
		}
		SeeOnWall_Product_Meta::set_inset( $product, $inset );
	}

	/**
	 * Enqueue the bundle, the media picker and the snippet on the product edit screen.
	 *
	 * @param string $hook The current admin page hook suffix.
	 */
	public static function enqueue_assets( $hook ) {
		if ( ! in_array( $hook, array( 'post.php', 'post-new.php' ), true ) ) {
			return;
		}

		$screen = get_current_screen();
		if ( ! $screen || 'product' !== $screen->post_type ) {
			return;
		}

		global $post;
		$product = $post ? wc_get_product( $post->ID ) : null;
		if ( ! $product instanceof WC_Product ) {
			return;
		}

		$asset_file = SEEONWALL_PLUGIN_DIR . 'assets/js/product-panel.js';
		if ( ! file_exists( $asset_file ) ) {
			return;
		}

		// The media-library picker is wp.media, which WordPress only loads on request.
		wp_enqueue_media( array( 'post' => $post->ID ) );

		wp_enqueue_style(
			self::ASSET_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/css/product-panel.css',
			array(),
			SEEONWALL_VERSION
		);

		// Built against WordPress' bundled React, like the settings bundle (ADR 069).
		wp_enqueue_script(
			self::ASSET_HANDLE,
			SEEONWALL_PLUGIN_URL . 'assets/js/product-panel.js',
			array( 'react', 'react-dom', 'react-jsx-runtime', 'media-editor' ),
			SEEONWALL_VERSION,
			true
		);

		wp_localize_script( self::ASSET_HANDLE, 'seeonwallProduct', self::script_data( $product ) );

		// The real snippet, so the test button opens the real visualizer. wp-admin is on the
		// store's own domain, which is the domain the shop's sessions are allowed from.
		$status = SeeOnWall_Product_Status::resolve( $product );
		if ( SeeOnWall_Product_Status::LIVE === $status['verdict'] ) {
			SeeOnWall_Storefront::enqueue_snippet_script();
		}
	}

	/**
	 * Everything the bundle needs to draw the tab, resolved once on the server.
	 *
	 * @param WC_Product $product The product being edited.
	 * @return array
	 */
	public static function script_data( WC_Product $product ) {
		$status   = SeeOnWall_Product_Status::resolve( $product );
		$settings = SeeOnWall_Button_Settings::get();

		$gallery_id = SeeOnWall_Product_Status::gallery_image_id( $product );
		$library_id = SeeOnWall_Product_Meta::image_id( $product );

		return array(
			'productId'         => $product->get_id(),
			'productType'       => $product->get_type(),
			'status'            => $status,
			// What the finished preview can add to the cart, and why each variation is or is
			// not in that list (ADR 235).
			'offers'            => SeeOnWall_Offers::for_product( $product ),
			'meta'              => array(
				'enabled'      => SeeOnWall_Product_Meta::enabled( $product ),
				'imageId'      => $library_id,
				'imageMissing' => SeeOnWall_Product_Meta::raw_image_id( $product ) > 0 && 0 === $library_id,
				'imageUrl'     => SeeOnWall_Product_Meta::image_url( $product ),
				'inset'        => SeeOnWall_Product_Meta::inset( $product ),
				// In the store's unit, as the merchant typed them.
				'sizes'        => SeeOnWall_Product_Meta::sizes( $product ),
				'mat'          => SeeOnWall_Product_Meta::mat( $product ),
				'matColor'     => SeeOnWall_Product_Meta::mat_color( $product ),
				'frameOptions' => SeeOnWall_Product_Meta::frame_options( $product ),
				'frameFit'     => SeeOnWall_Product_Meta::frame_size_included( $product ) ? 'yes' : '',
				'galleryWall'  => SeeOnWall_Product_Meta::gallery_wall_off( $product ) ? 'off' : '',
				'ar'           => SeeOnWall_Product_Meta::ar( $product ),
				// In the store's unit, as the merchant typed it.
				'printDepth'   => SeeOnWall_Product_Meta::print_depth( $product ),
				'printEdge'    => SeeOnWall_Product_Meta::print_edge( $product ),
			),
			'library'           => $library_id ? self::attachment_summary( $library_id ) : null,
			'gallery'           => $gallery_id ? self::attachment_summary( $gallery_id ) : null,
			'store'             => array(
				'attachmentMode' => $settings['attachmentMode'],
				'imageSource'    => $settings['imageSource'],
				'posterFit'      => $settings['posterFit'],
				'dimensionUnit'  => (string) get_option( 'woocommerce_dimension_unit', 'cm' ),
			),
			'fields'            => array(
				'present'      => self::PRESENT_FIELD,
				'enabled'      => self::FIELD_ENABLED,
				'imageId'      => self::FIELD_IMAGE_ID,
				'imageUrl'     => self::FIELD_IMAGE_URL,
				'inset'        => self::FIELD_INSET,
				'sizes'        => self::FIELD_SIZES,
				'mat'          => self::FIELD_MAT,
				'matColor'     => self::FIELD_MAT_COLOR,
				'frameOptions' => self::FIELD_FRAMES,
				'frameFit'     => self::FIELD_FRAME_FIT,
				'galleryWall'  => self::FIELD_GALLERY,
				'ar'           => self::FIELD_AR,
				'printDepth'   => self::FIELD_DEPTH,
				'printEdge'    => self::FIELD_EDGE,
			),
			'testMountId'       => self::TEST_MOUNT_ID,
			'settingsUrl'       => SeeOnWall_Settings::page_url(),
			// "Show the button on" is one of the rules on the Products tab.
			'rulesUrl'          => SeeOnWall_Settings::page_url( 'products', 'rules' ),
			// For "Manage frames", which asks account/admin-sso for a dashboard link (ADR 070).
			'restUrl'           => esc_url_raw( rest_url( 'seeonwall/v1/' ) ),
			'nonce'             => wp_create_nonce( 'wp_rest' ),
			'preferredLanguage' => substr( get_locale(), 0, 2 ),
		);
	}

	/**
	 * The parts of an attachment the tab shows: a thumbnail, the full URL, and the pixel size
	 * the artwork editor needs to draw proportions right.
	 *
	 * @param int $attachment_id The attachment.
	 * @return array{id: int, url: string, thumb: string, width: int, height: int, title: string}|null
	 */
	public static function attachment_summary( $attachment_id ) {
		$url = wp_get_attachment_image_url( $attachment_id, 'full' );
		if ( ! $url ) {
			return null;
		}
		$thumb = wp_get_attachment_image_url( $attachment_id, 'medium' );
		$meta  = wp_get_attachment_metadata( $attachment_id );

		return array(
			'id'     => (int) $attachment_id,
			'url'    => $url,
			'thumb'  => $thumb ? $thumb : $url,
			'width'  => is_array( $meta ) && isset( $meta['width'] ) ? (int) $meta['width'] : 0,
			'height' => is_array( $meta ) && isset( $meta['height'] ) ? (int) $meta['height'] : 0,
			'title'  => (string) get_the_title( $attachment_id ),
		);
	}
}
