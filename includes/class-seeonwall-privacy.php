<?php
/**
 * Suggested privacy policy text for the Privacy Policy Guide (Settings → Privacy).
 *
 * WordPress asks every plugin that sends data to a third party or enqueues a third-party
 * script to put copy-ready wording in front of the site owner, because only the site owner
 * can publish it. This plugin does both: it loads the viewer from seeonwall.com and passes
 * poster data to it, and shoppers can upload a photo of their wall to that service.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Adds the plugin's section to the Privacy Policy Guide.
 */
class SeeOnWall_Privacy {

	/**
	 * Register the hook.
	 */
	public static function init() {
		add_action( 'admin_init', array( __CLASS__, 'add_privacy_policy_content' ) );
	}

	/**
	 * Add the suggested text to the Privacy Policy Guide.
	 *
	 * The text is added whether or not the store is connected. An owner writes the privacy
	 * policy before the store goes live, which is before the first shopper ever opens a
	 * preview, so waiting for a connection would show the wording only after it was needed.
	 *
	 * Paragraphs marked `privacy-policy-tutorial` are instructions to the owner and are left
	 * behind when the suggested text is copied into the policy.
	 */
	public static function add_privacy_policy_content() {
		$content =
			'<p class="privacy-policy-tutorial">'
			. esc_html__( 'This plugin connects your store to seeonwall.com, a hosted service that draws your posters on a photo of the shopper\'s own wall. The plugin itself stores no personal data and sets no cookies, but it loads the viewer from seeonwall.com on your product pages, and shoppers who use the viewer send data to that service directly. The suggested text below covers what leaves your site and what the service does with it. Check it against the plan you are on and edit it to match how you describe other services in your policy.', 'seeonwall-for-woocommerce' )
			. '</p>'

			. '<p class="privacy-policy-tutorial">'
			. esc_html__( 'seeonwall.com acts as a processor for the wall photos your shoppers upload. Depending on where you and your shoppers are, you may need a data processing agreement with the service and an entry for it in your record of processing activities.', 'seeonwall-for-woocommerce' )
			. '</p>'

			. '<p><strong class="privacy-policy-tutorial">'
			. esc_html__( 'Suggested text:', 'seeonwall-for-woocommerce' )
			. ' </strong>'
			. esc_html__( 'Our product pages offer a "See on your wall" preview, provided by seeonwall.com. To make the preview work, your browser loads a script from seeonwall.com, and the poster image address and physical dimensions of the product you are looking at are passed to it. This happens on every product page that offers the preview, whether or not you open it.', 'seeonwall-for-woocommerce' )
			. '</p>'

			. '<p>'
			. esc_html__( 'If you open the preview, you interact with seeonwall.com directly rather than with this store. You can either pick a stock room scene, which uploads nothing at all, or upload or take a photo of your own wall. A wall photo you upload is stored by seeonwall.com in the European Union and analysed by an AI model in the EU to find the corners of the wall so the poster can be drawn at the right size. The photo stays within the EU for its whole lifetime and is never used to train models.', 'seeonwall-for-woocommerce' )
			. '</p>'

			. '<p>'
			. esc_html__( 'You do not need an account to use the preview. A preview session, including the wall photo, is deleted automatically seven days after it is created. A bot check makes sure that uploads come from a person rather than a bot.', 'seeonwall-for-woocommerce' )
			. '</p>'

			. '<p>'
			. sprintf(
				/* translators: 1: privacy policy URL, 2: sub-processor list URL. */
				esc_html__( 'What seeonwall.com collects and how long it keeps it is described in its privacy policy at %1$s, and the companies it relies on to run the service are listed at %2$s.', 'seeonwall-for-woocommerce' ),
				'<a href="https://seeonwall.com/privacy">https://seeonwall.com/privacy</a>',
				'<a href="https://seeonwall.com/subprocessors">https://seeonwall.com/subprocessors</a>'
			)
			. '</p>'

			. self::order_analytics_content()

			. '<p class="privacy-policy-tutorial">'
			. esc_html__( 'If you have connected the plugin to seeonwall.com, the email address of the WordPress administrator who clicked Connect was sent to the service to create the account, and is used for account notices and billing. That is your data as the store owner, not your shoppers\', so it does not belong in the text above.', 'seeonwall-for-woocommerce' )
			. '</p>';

		wp_add_privacy_policy_content( 'seeonwall.com', wp_kses_post( $content ) );
	}

	/**
	 * The text for order analytics (ADR 274), only while the merchant has it on.
	 *
	 * @return string
	 */
	private static function order_analytics_content() {
		if ( ! SeeOnWall_Order_Analytics::is_enabled() ) {
			return '';
		}
		return '<p class="privacy-policy-tutorial">'
			. esc_html__( 'You turned on order analytics. The paragraph below covers it. The plugin reads the analytics choice of the shopper through the WP Consent API, so your consent banner must support that API. Without it, nothing is reported.', 'seeonwall-for-woocommerce' )
			. '</p>'

			. '<p>'
			. esc_html__( 'If you agree to statistics in our consent banner, we also tell seeonwall.com when you add a poster that offers the preview to your cart, when you order it, and when it is refunded. Each report holds the poster image address, the quantity, and how far you got in the preview, for example whether you saw that poster on your wall. It holds no name, email address, postal address or price. The order number is kept by seeonwall.com only as a one-way code, for 30 days, to count each order once. Your browser keeps the addresses of the posters that you saw on your wall for as long as the preview session lasts, and this store keeps the preview step of each poster in your cart in a cookie that is deleted when you close your browser. seeonwall.com uses this only to give us combined statistics.', 'seeonwall-for-woocommerce' )
			. '</p>';
	}
}
