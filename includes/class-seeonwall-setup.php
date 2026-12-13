<?php
/**
 * The setup wizard state and its publish step (ADR 320).
 *
 * The wizard keeps the store settings it changes as a draft in one option. Nothing in the
 * draft reaches the storefront until `setup/finish` applies it. The dry run of `setup/finish`
 * compares the verdict of every product now and after, from the verdict index of the Products
 * tab, so the counts come from the same rule the storefront uses.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * REST routes `setup` and `setup/finish`.
 */
class SeeOnWall_Setup {

	const OPTION_KEY = 'seeonwall_setup';

	/** The number of the last step. */
	const STEPS = 5;

	/**
	 * The draft key that holds the number of steps of the wizard that saved the draft. A draft
	 * without it is from the three-step wizard.
	 */
	const LAYOUT_KEY = 'steps';

	/**
	 * Where each step of an older wizard is now, by the number of steps of that wizard. A step not
	 * listed keeps its number. Product photos came in as step 2 (ADR 335), and Your goals as step
	 * 3 of the four-step wizard.
	 */
	const STEP_MOVES = array(
		// The four-step wizard wrote a publish in progress back without the layout key, so a
		// draft without it on step 4 is one of those.
		3 => array(
			2 => 3,
			3 => 5,
			4 => 5,
		),
		4 => array(
			2 => 3,
			3 => 4,
			4 => 5,
		),
	);

	/** The answers of the Product photos step. */
	const PHOTO_ANSWERS = array( 'clean', 'gallery', 'mockup' );

	/** The most product saves one apply request does. The wizard sends the request again until `done`. */
	const WRITES_PER_REQUEST = 100;

	/** The most products the wizard checks the page of. A larger catalogue uses the Products tab. */
	const MAX_PAGE_CHECKS = 200;

	/** The most product names the dry run returns as examples of products that lose the button. */
	const LOSE_SAMPLE = 5;

	/**
	 * Register the routes.
	 */
	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		// A new connection writes the token, where there was none before. A rebind updates it.
		add_action( 'add_option_' . SeeOnWall_Connect::OPTION_STORE_TOKEN, array( __CLASS__, 'start_after_connect' ) );
	}

	/**
	 * Mark a store that connects as not set up, unless it has a setup state already.
	 *
	 * A store that was connected before the wizard existed has no setup state, and
	 * {@see self::get()} counts it as set up: it must not get a notice for a setup it already
	 * did by hand. So the state of a new connection is written here, at the connection.
	 */
	public static function start_after_connect() {
		add_option( self::OPTION_KEY, array( 'state' => '' ), '', false );
	}

	/**
	 * Register `seeonwall/v1/setup` and `seeonwall/v1/setup/finish`.
	 */
	public static function register_routes() {
		register_rest_route(
			'seeonwall/v1',
			'/setup',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( __CLASS__, 'handle_get' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_save' ),
					'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
				),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/setup/readiness',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'handle_readiness' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);

		register_rest_route(
			'seeonwall/v1',
			'/setup/finish',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'handle_finish' ),
				'permission_callback' => array( 'SeeOnWall_Connect', 'require_manage_woocommerce' ),
			)
		);
	}

	/**
	 * The stored setup state, with defaults.
	 *
	 * A connected store with no setup state was connected before the wizard existed, and counts
	 * as set up. See {@see self::start_after_connect()}.
	 *
	 * @return array{state: string, step: int, mode: string, targetCategories: int[], targetTags: int[], allReady: bool, productIds: int[], untickedIds: int[], look: array, photos: string, cursor: int, steps: int}
	 */
	public static function get() {
		$stored = get_option( self::OPTION_KEY, null );
		if ( ! is_array( $stored ) ) {
			$stored = array( 'state' => SeeOnWall_Connect::is_connected() ? 'done' : '' );
		}
		$layout = isset( $stored[ self::LAYOUT_KEY ] ) ? (int) $stored[ self::LAYOUT_KEY ] : 3;
		if ( isset( $stored['step'], self::STEP_MOVES[ $layout ][ (int) $stored['step'] ] ) ) {
			$stored['step'] = self::STEP_MOVES[ $layout ][ (int) $stored['step'] ];
		}
		// The layout goes out with the state, so a state saved back as it is keeps its step.
		return self::sanitize( $stored ) + array(
			'state'          => 'done' === ( $stored['state'] ?? '' ) ? 'done' : '',
			self::LAYOUT_KEY => self::STEPS,
		);
	}

	/**
	 * Whether the store has finished setup.
	 *
	 * @return bool
	 */
	public static function is_done() {
		return 'done' === self::get()['state'];
	}

	/**
	 * REST callback: GET the setup state.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_get() {
		return new WP_REST_Response( self::get(), 200 );
	}

	/**
	 * REST callback: save the draft. The state does not change here; only `setup/finish` sets it.
	 *
	 * @param WP_REST_Request $request The request.
	 * @return WP_REST_Response
	 */
	public static function handle_save( WP_REST_Request $request ) {
		// A changed draft publishes from its first product again.
		$saved = array( 'cursor' => 0 ) + self::sanitize( (array) $request->get_json_params() ) + array(
			'state'          => self::get()['state'],
			self::LAYOUT_KEY => self::STEPS,
		);
		update_option( self::OPTION_KEY, $saved, false );
		return new WP_REST_Response( $saved, 200 );
	}

	/**
	 * Sanitize the draft fields. Unknown or invalid values become the defaults.
	 *
	 * @param array $input Raw draft.
	 * @return array{step: int, mode: string, targetCategories: int[], targetTags: int[], allReady: bool, productIds: int[], untickedIds: int[], look: array, photos: string, cursor: int}
	 */
	private static function sanitize( array $input ) {
		$step     = isset( $input['step'] ) && is_numeric( $input['step'] ) ? (int) $input['step'] : 1;
		$settings = SeeOnWall_Button_Settings::get();
		$mode     = isset( $input['mode'] ) && in_array( $input['mode'], SeeOnWall_Button_Settings::ATTACHMENT_MODES, true )
			? $input['mode']
			: $settings['attachmentMode'];

		// Only the keys the merchant changed are kept, so a look saved in step 3 does not
		// replace the settings of the Button tab that the wizard does not show.
		$look = array();
		if ( isset( $input['look'] ) && is_array( $input['look'] ) ) {
			$wanted = array_intersect_key( $input['look'], array_flip( SeeOnWall_Preview::LOOK_KEYS ) );
			$look   = array_intersect_key( SeeOnWall_Button_Settings::sanitize( $wanted + SeeOnWall_Button_Settings::get() ), $wanted );
		}

		return array(
			'step'             => min( self::STEPS, max( 1, $step ) ),
			'mode'             => $mode,
			// The categories and tags of the `targeted` mode (ADR 361). A new draft starts from the saved ones.
			'targetCategories' => SeeOnWall_Button_Settings::sanitize_terms( $input['targetCategories'] ?? $settings['targetCategories'], 'product_cat' ),
			'targetTags'       => SeeOnWall_Button_Settings::sanitize_terms( $input['targetTags'] ?? $settings['targetTags'], 'product_tag' ),
			// "Select all ready products". The server expands it at publish, so a large
			// catalogue does not send every id.
			'allReady'         => ! empty( $input['allReady'] ),
			'productIds'       => SeeOnWall_Button_Settings::ids( $input['productIds'] ?? array() ),
			'untickedIds'      => SeeOnWall_Button_Settings::ids( $input['untickedIds'] ?? array() ),
			'look'             => $look,
			// The answer of the Product photos step (ADR 335). Only the wizard reads it.
			'photos'           => isset( $input['photos'] ) && in_array( $input['photos'], self::PHOTO_ANSWERS, true ) ? $input['photos'] : '',
			// How many product writes of the publish are done. Only the publish sets it.
			'cursor'           => isset( $input['cursor'] ) && is_numeric( $input['cursor'] ) ? max( 0, (int) $input['cursor'] ) : 0,
		);
	}

	/**
	 * REST callback: POST setup/finish — compare the verdicts now and after the draft, or apply it.
	 *
	 * The dry run needs the complete verdict index. While the index is not complete, each call
	 * resolves one more chunk and answers 202 with the progress, and the wizard calls again.
	 *
	 * The apply works through a list of product writes, at most
	 * {@see self::WRITES_PER_REQUEST} per call, and keeps its place in `cursor`. It answers
	 * `done: false` while writes are left. The first call turns "all ready products" into a
	 * list of ids, so later calls need no index. A write that is already made is skipped, so a
	 * failed call is sent again as it is. The call with no write left writes the store settings
	 * and `state = done`, and resets the draft, so "Run setup again" starts from step 1.
	 *
	 * @param WP_REST_Request $request The request, with `dryRun` in its body.
	 * @return WP_REST_Response
	 */
	public static function handle_finish( WP_REST_Request $request ) {
		$body    = (array) $request->get_json_params();
		$draft   = self::get();
		$dry_run = ! empty( $body['dryRun'] );

		$index = null;
		if ( $dry_run || $draft['allReady'] ) {
			$index = SeeOnWall_Products_Api::index( true );
			if ( ! $index['complete'] ) {
				return self::indexing( $index );
			}
		}

		if ( $dry_run ) {
			return new WP_REST_Response( self::compare( (array) $index, $draft, self::chosen( $draft, $index ) ), 200 );
		}

		if ( $draft['allReady'] ) {
			$draft = array_merge(
				$draft,
				array(
					'allReady'   => false,
					'productIds' => self::chosen( $draft, $index ),
					'cursor'     => 0,
				)
			);
			update_option( self::OPTION_KEY, $draft, false );
		}

		$writes = self::writes( $draft );
		$end    = min( count( $writes ), $draft['cursor'] + self::WRITES_PER_REQUEST );
		for ( $i = $draft['cursor']; $i < $end; $i++ ) {
			list( $id, $state ) = $writes[ $i ];
			$product            = wc_get_product( $id );
			if ( $product instanceof WC_Product && ! $product->is_type( 'variation' )
				&& SeeOnWall_Product_Meta::enabled( $product ) === ( 'yes' === $state ? '' : 'yes' ) ) {
				SeeOnWall_Product_Meta::set_enabled( $product, $state );
				$product->save();
			}
		}
		if ( $end < count( $writes ) ) {
			update_option( self::OPTION_KEY, array_merge( $draft, array( 'cursor' => $end ) ), false );
			return new WP_REST_Response(
				array(
					'done' => false,
					'left' => count( $writes ) - $end,
				),
				200
			);
		}

		$settings                     = SeeOnWall_Button_Settings::get();
		$settings['attachmentMode']   = $draft['mode'];
		$settings['targetCategories'] = $draft['targetCategories'];
		$settings['targetTags']       = $draft['targetTags'];
		update_option( SeeOnWall_Button_Settings::OPTION_KEY, SeeOnWall_Button_Settings::sanitize( $draft['look'] + $settings ), false );
		update_option(
			self::OPTION_KEY,
			array(
				'state'  => 'done',
				'mode'   => $draft['mode'],
				'look'   => $draft['look'],
				'photos' => $draft['photos'],
			),
			false
		);

		return new WP_REST_Response(
			array(
				'done' => true,
				'left' => 0,
			),
			200
		);
	}

	/**
	 * The per-product writes of the draft, in order: `yes` for each chosen product, then `''`
	 * for each unticked product.
	 *
	 * Only under "Only products I choose". A chosen product with no decision of its own is
	 * switched on, and an unticked product that is switched on goes back to the store setting.
	 * A product the merchant switched off stays off. Under automatic visibility the draft writes
	 * no switch, because the store setting decides. The apply reads the current switch of each
	 * product when it comes to it.
	 *
	 * @param array $draft The setup state, with `allReady` already expanded.
	 * @return array<int, array{0: int, 1: string}>
	 */
	private static function writes( array $draft ) {
		if ( 'custom_field' !== $draft['mode'] ) {
			return array();
		}
		$writes = array();
		foreach ( self::chosen( $draft, null ) as $id ) {
			$writes[] = array( $id, 'yes' );
		}
		foreach ( $draft['untickedIds'] as $id ) {
			$writes[] = array( $id, '' );
		}
		return $writes;
	}

	/**
	 * Compare the verdict of every product now and after the draft.
	 *
	 * The verdict after follows {@see SeeOnWall_Product_Status::resolve()}: switched off, then
	 * not chosen or not in the chosen categories and tags, then no image. The store is connected here, because the wizard runs only after
	 * the connection.
	 *
	 * @param array $index  The complete verdict index.
	 * @param array $draft  The setup state.
	 * @param int[] $chosen The chosen products, from {@see self::chosen()}.
	 * @return array{liveNow: int, liveAfter: int, gain: int, lose: int, loseSample: string[], viewUrl: string}
	 */
	private static function compare( array $index, array $draft, array $chosen ) {
		$chosen   = array_flip( $chosen );
		$unticked = array_flip( $draft['untickedIds'] );
		$choose   = 'custom_field' === $draft['mode'];
		// Under `targeted`, a product with no switch of its own follows the categories and tags of the draft.
		$targeted = 'targeted' === $draft['mode']
			? array_flip( SeeOnWall_Product_Status::targeted_ids( $draft['targetCategories'], $draft['targetTags'] ) )
			: array();

		$result = array(
			'liveNow'    => 0,
			'liveAfter'  => 0,
			'gain'       => 0,
			'lose'       => 0,
			'loseSample' => array(),
			'viewUrl'    => '',
		);
		$after  = array();
		foreach ( $index['ids'] as $id ) {
			if ( ! isset( $index['verdicts'][ $id ] ) ) {
				continue;
			}
			$enabled = $index['enabled'][ $id ] ?? '';
			if ( $choose && '' === $enabled && isset( $chosen[ $id ] ) ) {
				$enabled = 'yes';
			} elseif ( $choose && 'yes' === $enabled && isset( $unticked[ $id ] ) ) {
				$enabled = '';
			}

			$follows = 'all_with_dimensions' === $draft['mode'] || isset( $targeted[ $id ] );
			$now     = SeeOnWall_Product_Status::LIVE === $index['verdicts'][ $id ];
			$live    = 'no' !== $enabled && ( 'yes' === $enabled || $follows ) && ! empty( $index['images'][ $id ] );

			$result['liveNow']   += $now ? 1 : 0;
			$result['liveAfter'] += $live ? 1 : 0;
			if ( $live && ! $now ) {
				++$result['gain'];
			} elseif ( $now && ! $live ) {
				++$result['lose'];
				if ( count( $result['loseSample'] ) < self::LOSE_SAMPLE ) {
					$product                = wc_get_product( $id );
					$result['loseSample'][] = $product instanceof WC_Product ? $product->get_name() : '';
				}
			}
			if ( $live ) {
				$after[] = $id;
			}
		}

		// The first product a shopper can open, to show the merchant the published button.
		foreach ( $after as $id ) {
			$product = wc_get_product( $id );
			if ( $product instanceof WC_Product && 'publish' === $product->get_status() && $product->is_visible() ) {
				$result['viewUrl'] = (string) get_permalink( $id );
				break;
			}
		}

		return $result;
	}

	/**
	 * The products the draft switches on: the ones the merchant ticked, and every ready product
	 * when the draft says so. An unticked product is never chosen.
	 *
	 * @param array      $draft The setup state.
	 * @param array|null $index The complete verdict index, needed only for `allReady`.
	 * @return int[]
	 */
	private static function chosen( array $draft, $index ) {
		$ids = $draft['productIds'];
		if ( $draft['allReady'] && is_array( $index ) ) {
			$ids = array_merge( $ids, self::ready_ids( $index ) );
		}
		return array_values( array_diff( array_unique( $ids ), $draft['untickedIds'] ) );
	}

	/**
	 * The published products that have an image and a size the server knows, and that the
	 * merchant did not switch off. A product sized from its page is ready only after the wizard
	 * checks the page, so it is not in this list.
	 *
	 * @param array $index The complete verdict index.
	 * @return int[]
	 */
	private static function ready_ids( array $index ) {
		$ids = array();
		foreach ( $index['ids'] as $id ) {
			if ( ! empty( $index['published'][ $id ] ) && ! empty( $index['images'][ $id ] )
				&& 'page' !== ( $index['sources'][ $id ] ?? 'page' ) && 'no' !== ( $index['enabled'][ $id ] ?? '' ) ) {
				$ids[] = (int) $id;
			}
		}
		return $ids;
	}

	/**
	 * The answer while the verdict index is not complete: 202 with the progress. The wizard
	 * calls again.
	 *
	 * @param array $index The verdict index.
	 * @return WP_REST_Response
	 */
	private static function indexing( array $index ) {
		return new WP_REST_Response(
			array(
				'code'    => 'indexing',
				'scanned' => count( $index['verdicts'] ),
				'total'   => count( $index['ids'] ),
			),
			202
		);
	}

	/**
	 * REST callback: GET setup/readiness — what the published catalogue needs before it can
	 * show the button.
	 *
	 * Each call resolves one more chunk of the verdict index, as the summary of the Products tab
	 * does. `pageIds` are the products whose size only their page can give, for the page checks
	 * in the wizard. `sample` is the first ready product, or else the first product sized from its
	 * page, for the first preview.
	 *
	 * @return WP_REST_Response
	 */
	public static function handle_readiness() {
		$index = SeeOnWall_Products_Api::index( true );
		if ( ! $index['complete'] ) {
			return self::indexing( $index );
		}

		$ready    = self::ready_ids( $index );
		$no_image = array();
		$page     = array();
		$excluded = 0;
		$live_now = 0;
		foreach ( $index['ids'] as $id ) {
			if ( SeeOnWall_Product_Status::LIVE === ( $index['verdicts'][ $id ] ?? '' ) ) {
				++$live_now;
			}
			if ( empty( $index['published'][ $id ] ) ) {
				continue;
			}
			if ( 'no' === ( $index['enabled'][ $id ] ?? '' ) ) {
				++$excluded;
			} elseif ( empty( $index['images'][ $id ] ) ) {
				$no_image[] = (int) $id;
			} elseif ( 'page' === ( $index['sources'][ $id ] ?? 'page' ) ) {
				$page[] = (int) $id;
			}
		}

		$sample = $ready ? $ready[0] : ( $page ? $page[0] : 0 );

		return new WP_REST_Response(
			array(
				'ready'           => count( $ready ),
				'noImage'         => count( $no_image ),
				// By name, because the Products tab files a product that is not switched on under
				// "Not enabled", whatever its image.
				'noImageProducts' => array_map( array( __CLASS__, 'page_entry' ), array_slice( $no_image, 0, 5 ) ),
				'pageSized'       => count( $page ),
				'pages'           => array_map( array( __CLASS__, 'page_entry' ), array_slice( $page, 0, self::MAX_PAGE_CHECKS ) ),
				'excluded'        => $excluded,
				'liveNow'         => $live_now,
				'sample'          => $sample ? self::page_entry( $sample ) + array( 'sizeKnown' => (bool) $ready ) : null,
			),
			200
		);
	}

	/**
	 * The fields the wizard needs to open and fix one product.
	 *
	 * @param int $id Product id.
	 * @return array{id: int, name: string, url: string, editUrl: string}
	 */
	private static function page_entry( $id ) {
		return array(
			'id'      => (int) $id,
			'name'    => get_the_title( $id ),
			'url'     => (string) get_permalink( $id ),
			'editUrl' => add_query_arg( 'seeonwall', '1', (string) get_edit_post_link( $id, 'raw' ) ),
		);
	}
}
