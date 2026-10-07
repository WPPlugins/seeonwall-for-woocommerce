<?php
/**
 * SeeOnWall columns in WooCommerce's product CSV export and import (ADR 208).
 *
 * A poster catalogue is generated, not typed: the shop's mockup template puts the print in
 * the same rectangle on every product, and the merchant's spreadsheet already knows which
 * products are posters. Four named columns let that spreadsheet carry the per-product
 * settings in and out, with the same validation the product tab applies. WooCommerce would
 * carry the raw meta as "Meta: seeonwall_preview_enabled" columns on its own, but a column a
 * merchant can find by name and map with one click is the point.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The CSV columns and their import/export handlers.
 */
class SeeOnWall_Product_CSV {

	const COLUMN_PREVIEW = 'seeonwall_preview';
	const COLUMN_IMAGE   = 'seeonwall_image';
	const COLUMN_INSET   = 'seeonwall_inset';
	const COLUMN_SIZES   = 'seeonwall_sizes';

	/**
	 * Hook into the exporter and the importer.
	 */
	public static function init() {
		add_filter( 'woocommerce_product_export_column_names', array( __CLASS__, 'add_export_columns' ) );
		add_filter( 'woocommerce_product_export_product_default_columns', array( __CLASS__, 'add_export_columns' ) );
		add_filter( 'woocommerce_product_export_product_column_' . self::COLUMN_PREVIEW, array( __CLASS__, 'export_preview' ), 10, 2 );
		add_filter( 'woocommerce_product_export_product_column_' . self::COLUMN_IMAGE, array( __CLASS__, 'export_image' ), 10, 2 );
		add_filter( 'woocommerce_product_export_product_column_' . self::COLUMN_INSET, array( __CLASS__, 'export_inset' ), 10, 2 );
		add_filter( 'woocommerce_product_export_product_column_' . self::COLUMN_SIZES, array( __CLASS__, 'export_sizes' ), 10, 2 );

		add_filter( 'woocommerce_csv_product_import_mapping_options', array( __CLASS__, 'add_import_options' ) );
		add_filter( 'woocommerce_csv_product_import_mapping_default_columns', array( __CLASS__, 'add_import_defaults' ) );
		add_filter( 'woocommerce_product_import_pre_insert_product_object', array( __CLASS__, 'import' ), 10, 2 );
	}

	/**
	 * The column keys and their headings.
	 *
	 * @return array<string, string>
	 */
	public static function columns() {
		return array(
			self::COLUMN_PREVIEW => __( 'SeeOnWall preview', 'seeonwall-for-woocommerce' ),
			self::COLUMN_IMAGE   => __( 'SeeOnWall image', 'seeonwall-for-woocommerce' ),
			self::COLUMN_INSET   => __( 'SeeOnWall artwork area', 'seeonwall-for-woocommerce' ),
			self::COLUMN_SIZES   => __( 'SeeOnWall sizes', 'seeonwall-for-woocommerce' ),
		);
	}

	/**
	 * Offer the columns in the exporter, checked by default.
	 *
	 * @param array $columns Column key -> heading.
	 * @return array
	 */
	public static function add_export_columns( array $columns ) {
		return array_merge( $columns, self::columns() );
	}

	/**
	 * Export the preview state: `yes`, `no`, or blank for "follow the store setting".
	 *
	 * @param mixed      $value   Unused.
	 * @param WC_Product $product The product.
	 * @return string
	 */
	public static function export_preview( $value, $product ) {
		return SeeOnWall_Product_Meta::enabled( $product );
	}

	/**
	 * Export the declared poster image as a URL, whether it was picked or typed.
	 *
	 * @param mixed      $value   Unused.
	 * @param WC_Product $product The product.
	 * @return string
	 */
	public static function export_image( $value, $product ) {
		$image = SeeOnWall_Product_Meta::declared_image( $product );
		return $image ? $image['url'] : '';
	}

	/**
	 * Export the artwork inset as stored.
	 *
	 * @param mixed      $value   Unused.
	 * @param WC_Product $product The product.
	 * @return string
	 */
	public static function export_inset( $value, $product ) {
		return SeeOnWall_Product_Meta::inset( $product );
	}

	/**
	 * Export the declared sizes exactly as stored, each entry in the spelling the merchant
	 * used: bare numbers mean the store's dimension unit, and `a4` or `12x16in` mean
	 * themselves (ADR 094). Re-importing the file gives back the list it came from.
	 *
	 * @param mixed      $value   Unused.
	 * @param WC_Product $product The product.
	 * @return string
	 */
	public static function export_sizes( $value, $product ) {
		return implode( ',', array_column( SeeOnWall_Product_Meta::sizes( $product ), 'written' ) );
	}

	/**
	 * Offer the columns in the importer's mapping dropdown, as one group.
	 *
	 * @param array $options The mapping options.
	 * @return array
	 */
	public static function add_import_options( array $options ) {
		$options['seeonwall'] = array(
			'name'    => __( 'seeonwall.com', 'seeonwall-for-woocommerce' ),
			'options' => self::columns(),
		);
		return $options;
	}

	/**
	 * Map the headings the exporter writes straight back to their columns, so a file this
	 * plugin exported needs no manual mapping. Both the English heading and the translated
	 * one, since a site that exported in German imports in German.
	 *
	 * @param array $columns Heading -> column key.
	 * @return array
	 */
	public static function add_import_defaults( array $columns ) {
		$english = array(
			'SeeOnWall preview'      => self::COLUMN_PREVIEW,
			'SeeOnWall image'        => self::COLUMN_IMAGE,
			'SeeOnWall artwork area' => self::COLUMN_INSET,
			'SeeOnWall sizes'        => self::COLUMN_SIZES,
		);
		foreach ( self::columns() as $key => $heading ) {
			$columns[ $heading ] = $key;
		}
		return array_merge( $columns, $english );
	}

	/**
	 * Apply the columns to a product before the importer saves it.
	 *
	 * A mapped column that is blank clears the value, which is what WooCommerce's own
	 * columns do on an update — an unmapped column leaves it alone. The image is settled
	 * before the inset for the reason the product tab gives: a rectangle belongs to the
	 * image it was measured on. A URL that names a file in this site's media library is
	 * stored as that attachment, so the export → import round trip lands on the picker's
	 * own state; any other URL is stored as a URL.
	 *
	 * @param WC_Product $product The product about to be saved.
	 * @param array      $data    The parsed row.
	 * @return WC_Product
	 */
	public static function import( $product, array $data ) {
		if ( ! $product instanceof WC_Product ) {
			return $product;
		}

		if ( array_key_exists( self::COLUMN_PREVIEW, $data ) ) {
			SeeOnWall_Product_Meta::set_enabled( $product, $data[ self::COLUMN_PREVIEW ] );
		}

		if ( array_key_exists( self::COLUMN_IMAGE, $data ) ) {
			$url = SeeOnWall_Product_Meta::sanitize_image_url( $data[ self::COLUMN_IMAGE ] );
			$id  = '' !== $url ? (int) attachment_url_to_postid( $url ) : 0;

			if ( $id && wp_attachment_is_image( $id ) ) {
				SeeOnWall_Product_Meta::set_image_id( $product, $id );
			} elseif ( '' !== $url ) {
				SeeOnWall_Product_Meta::set_image_url( $product, $url );
			} else {
				SeeOnWall_Product_Meta::set_image_id( $product, 0 );
				SeeOnWall_Product_Meta::set_image_url( $product, '' );
			}
		}

		if ( array_key_exists( self::COLUMN_INSET, $data ) ) {
			SeeOnWall_Product_Meta::set_inset( $product, $data[ self::COLUMN_INSET ] );
		}

		if ( array_key_exists( self::COLUMN_SIZES, $data ) ) {
			SeeOnWall_Product_Meta::set_sizes( $product, $data[ self::COLUMN_SIZES ] );
		}

		return $product;
	}
}
