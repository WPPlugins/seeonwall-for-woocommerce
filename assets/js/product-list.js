/**
 * Fills the SeeOnWall select in quick edit from the row being edited (ADR 208).
 *
 * WordPress builds the quick-edit row by cloning one hidden template, so a field in it starts
 * empty for every product. The value for this product is printed into the row by
 * SeeOnWall_Product_List::render_column(), under #seeonwall_inline_{id} — the same pattern
 * WooCommerce uses for its own quick-edit fields — and this copies it across when the row opens.
 */
( function ( $ ) {
	'use strict';

	if ( typeof inlineEditPost === 'undefined' ) {
		return;
	}

	var wpInlineEdit = inlineEditPost.edit;

	inlineEditPost.edit = function ( id ) {
		wpInlineEdit.apply( this, arguments );

		var postId = 0;
		if ( typeof id === 'object' ) {
			postId = parseInt( this.getId( id ), 10 );
		}
		if ( ! postId ) {
			return;
		}

		// Without the row's value the select stays on "No change", which the save ignores —
		// better than submitting a blank that would clear the product's decision.
		var data = $( '#seeonwall_inline_' + postId );
		if ( ! data.length || ! data.find( '.enabled' ).length ) {
			return;
		}

		$( 'select.seeonwall_preview_enabled', '#edit-' + postId ).val( data.find( '.enabled' ).text().trim() );
	};
} )( jQuery );
