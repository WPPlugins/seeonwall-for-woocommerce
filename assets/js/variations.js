/**
 * Keeps the SeeOnWall button's poster dimensions in step with the variation the shopper
 * has selected (ADR 102).
 *
 * The button already carries `data-poster-sizes` — every size this product is sold in —
 * so the preview shows a size pill per variation whatever this script does. What this
 * adds is *which* pill opens selected: it rewrites `data-poster-width`/`-height` as the
 * shopper changes the variation, and the integration snippet re-reads those attributes at
 * click time.
 *
 * Unlike the Shopify theme extension, which has to poll the hidden `[name="id"]` field
 * because no theme fires a dependable event, WooCommerce publishes `found_variation` and
 * `reset_data` on `form.variations_form`. `found_variation` also fires during the form's
 * own init when default attributes preselect a variation, so first paint needs no
 * separate path.
 */
( function () {
	'use strict';

	var data = window.seeonwallVariations;
	if ( ! data || ! data.sizes || ! window.jQuery ) {
		return;
	}

	var $ = window.jQuery;

	/**
	 * The buttons belonging to one variations form.
	 *
	 * Scoped to the form's own product wrapper rather than to the whole page: a page can
	 * carry several products with their own forms — the `[product_page]` shortcode, a
	 * quick-view modal — while the size map describes only the product being viewed. A
	 * document-wide write would stamp one product's size onto another product's button.
	 * Without a recognisable wrapper there is nothing to scope to, and the whole page is
	 * the single-product case this started as.
	 *
	 * @param {Element} form The variations form the event came from.
	 * @return {jQuery} The buttons that form speaks for.
	 */
	function buttonsFor( form ) {
		var $scope = $( form ).closest( '.product' );
		return $scope.length ? $scope.find( '.seeonwall-button' ) : $( '.seeonwall-button' );
	}

	/**
	 * Write (or clear) the selected size on the buttons of one product.
	 *
	 * The value states its own unit, so it is read as centimetres whatever unit the
	 * shopper is shown measurements in (ADR 094).
	 *
	 * @param {Element}                     form The variations form the event came from.
	 * @param {{w: string, h: string}|null} size Selected size in centimetres, or null.
	 */
	function apply( form, size ) {
		buttonsFor( form ).each( function () {
			if ( size ) {
				this.setAttribute( 'data-poster-width', size.w + 'cm' );
				this.setAttribute( 'data-poster-height', size.h + 'cm' );
			} else {
				this.removeAttribute( 'data-poster-width' );
				this.removeAttribute( 'data-poster-height' );
			}
		} );
	}

	// Delegated from `document`, and bound as this script runs rather than on ready.
	// jQuery custom events bubble, so this covers forms WooCommerce inserts later (quick
	// view, AJAX-rendered blocks) and does not depend on being registered before
	// wc_variation_form() fires `found_variation` during its own init — an ordering that
	// holds today only because this script is enqueued earlier than the one WooCommerce
	// adds while rendering the add-to-cart template.
	$( document )
		.on( 'found_variation', 'form.variations_form', function ( event, variation ) {
			if ( ! variation || ! variation.variation_id ) {
				return;
			}
			// A variation with no dimensions of its own is absent from the map. Clear
			// rather than leave the previous selection's size showing, which would be
			// a size the shopper is no longer buying.
			apply( this, data.sizes[ String( variation.variation_id ) ] || null );
		} )
		.on( 'reset_data', 'form.variations_form', function () {
			apply( this, null );
		} );
}() );
