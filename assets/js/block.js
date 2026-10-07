/**
 * The SeeOnWall button block, editor side (ADR 209).
 *
 * Built against WordPress' own block-editor globals rather than bundled, for the same reason
 * the settings screen is (ADR 069): WordPress ships these scripts, and a block that only
 * needs a placeholder and one number field has no business carrying a build of its own.
 *
 * The block renders nothing of its own in the editor. What it prints on the storefront is the
 * same mount the product page prints, and that depends on the product being viewed — which
 * the editor does not know for a template. The placeholder says so, and the one control lets a
 * page that is not a product page name the product it is about.
 */
( function ( wp ) {
	'use strict';

	var registerBlockType = wp.blocks.registerBlockType;
	var el = wp.element.createElement;
	var __ = wp.i18n.__;
	var InspectorControls = wp.blockEditor.InspectorControls;
	var useBlockProps = wp.blockEditor.useBlockProps;
	var PanelBody = wp.components.PanelBody;
	var TextControl = wp.components.TextControl;
	var Placeholder = wp.components.Placeholder;

	registerBlockType( 'seeonwall/button', {
		edit: function ( props ) {
			var productId = props.attributes.productId || 0;
			var onProduct = props.context && props.context.postType === 'product';
			var blockProps = useBlockProps( { className: 'seeonwall-block-placeholder' } );

			var body = onProduct || productId
				? __( 'Shows the “See on your wall” button here — for the product being viewed, or the product named below.', 'seeonwall-for-woocommerce' )
				: __( 'Name a product below, or place this block in a product template. Nothing is shown until then.', 'seeonwall-for-woocommerce' );

			return el(
				'div',
				blockProps,
				el(
					InspectorControls,
					{},
					el(
						PanelBody,
						{ title: __( 'Product', 'seeonwall-for-woocommerce' ), initialOpen: true },
						el( TextControl, {
							label: __( 'Product ID', 'seeonwall-for-woocommerce' ),
							help: __( 'Leave at 0 on a product page or in a product template; the product being viewed is used.', 'seeonwall-for-woocommerce' ),
							type: 'number',
							min: 0,
							value: productId,
							onChange: function ( value ) {
								props.setAttributes( { productId: parseInt( value, 10 ) || 0 } );
							},
						} )
					)
				),
				el(
					Placeholder,
					{
						icon: 'format-image',
						label: __( 'seeonwall.com button', 'seeonwall-for-woocommerce' ),
						instructions: body,
					}
				)
			);
		},
		// A dynamic block: the markup is PHP's, per product, at render time.
		save: function () {
			return null;
		},
	} );
} )( window.wp );
