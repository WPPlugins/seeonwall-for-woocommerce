<?php
/**
 * Thin HTTP client for the seeonwall backend (`/api/woocommerce/**`).
 *
 * All calls happen server-side (PHP), never from browser JS — the store token stored in
 * wp_options never reaches front-end or storefront code. See class-seeonwall-connect.php
 * (the public handshake) and class-seeonwall-settings.php (the admin-only, token-authed
 * proxy consumed by the settings SPA).
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Thin server-side HTTP client for the seeonwall backend. Every method returns the decoded JSON
 * body on success or a WP_Error carrying the HTTP status on failure.
 */
class SeeOnWall_Api {

	const TIMEOUT_SECONDS = 15;

	/**
	 * POST to a public (unauthenticated) backend endpoint.
	 *
	 * @param string $path Backend path beginning with '/api/'.
	 * @param array  $body Request body, JSON-encoded before sending.
	 * @return array|WP_Error Decoded JSON body on 2xx, or a WP_Error carrying the HTTP
	 *                        status in its error code (e.g. 'seeonwall_http_422') otherwise.
	 */
	public static function post_public( $path, $body = array() ) {
		return self::request( 'POST', $path, $body, null );
	}

	/**
	 * POST to a store-token-authenticated backend endpoint.
	 *
	 * @param string $path        Backend path beginning with '/api/'.
	 * @param array  $body        Request body, JSON-encoded before sending.
	 * @param string $store_token Bearer token issued to this installation.
	 * @param int    $timeout     Seconds to wait, for a backend call that takes longer than
	 *                            {@see self::TIMEOUT_SECONDS}.
	 * @return array|WP_Error Decoded JSON body on 2xx, or a WP_Error otherwise.
	 */
	public static function post_authed( $path, $body, $store_token, $timeout = self::TIMEOUT_SECONDS ) {
		return self::request( 'POST', $path, $body, $store_token, $timeout );
	}

	/**
	 * GET from a public (unauthenticated) backend endpoint.
	 *
	 * @param string $path       Backend path beginning with '/api/'.
	 * @param array  $query_args Optional query-string arguments appended to $path.
	 * @param int    $timeout    Seconds to wait, for a caller in the render path of a page
	 *                           that must not wait as long as {@see self::TIMEOUT_SECONDS}.
	 * @return array|WP_Error Decoded JSON body on 2xx, or a WP_Error otherwise.
	 */
	public static function get_public( $path, $query_args = array(), $timeout = self::TIMEOUT_SECONDS ) {
		if ( ! empty( $query_args ) ) {
			$path = add_query_arg( $query_args, $path );
		}
		return self::request( 'GET', $path, null, null, $timeout );
	}

	/**
	 * GET from a store-token-authenticated backend endpoint.
	 *
	 * @param string $path        Backend path beginning with '/api/'.
	 * @param string $store_token Bearer token issued to this installation.
	 * @param array  $query_args  Optional query-string arguments appended to $path.
	 * @return array|WP_Error Decoded JSON body on 2xx, or a WP_Error otherwise.
	 */
	public static function get_authed( $path, $store_token, $query_args = array() ) {
		if ( ! empty( $query_args ) ) {
			$path = add_query_arg( $query_args, $path );
		}
		return self::request( 'GET', $path, null, $store_token );
	}

	/**
	 * PATCH to a store-token-authenticated backend endpoint.
	 *
	 * @param string $path        Backend path beginning with '/api/'.
	 * @param array  $body        Request body, JSON-encoded before sending.
	 * @param string $store_token Bearer token issued to this installation.
	 * @return array|WP_Error Decoded JSON body on 2xx, or a WP_Error otherwise.
	 */
	public static function patch_authed( $path, $body, $store_token ) {
		return self::request( 'PATCH', $path, $body, $store_token );
	}

	/**
	 * Perform the actual HTTP request against the backend.
	 *
	 * @param string      $method      HTTP method (GET, POST, PATCH).
	 * @param string      $path        Backend path beginning with '/api/'.
	 * @param array|null  $body        Request body, or null to send no body.
	 * @param string|null $store_token Bearer token, or null for a public request.
	 * @param int         $timeout     Seconds to wait for the backend.
	 * @return array|WP_Error Decoded JSON body on 2xx, or a WP_Error otherwise.
	 */
	private static function request( $method, $path, $body, $store_token, $timeout = self::TIMEOUT_SECONDS ) {
		$url = seeonwall_api_base_url() . $path;

		$headers = array( 'Content-Type' => 'application/json' );
		if ( $store_token ) {
			$headers['Authorization'] = 'Bearer ' . $store_token;
		}

		$args = array(
			'method'  => $method,
			'headers' => $headers,
			'timeout' => $timeout,
		);
		if ( null !== $body ) {
			$args['body'] = wp_json_encode( $body );
		}

		$response = wp_remote_request( $url, $args );

		if ( is_wp_error( $response ) ) {
			return $response;
		}

		$status  = wp_remote_retrieve_response_code( $response );
		$raw     = wp_remote_retrieve_body( $response );
		$decoded = ! empty( $raw ) ? json_decode( $raw, true ) : null;

		if ( $status < 200 || $status >= 300 ) {
			return new WP_Error(
				'seeonwall_http_' . $status,
				sprintf(
					/* translators: %d: HTTP status code */
					__( 'seeonwall.com backend request failed (HTTP %d).', 'seeonwall-for-woocommerce' ),
					$status
				),
				array(
					'status' => $status,
					'body'   => $decoded,
					// Error responses from the backend carry no body by convention, so the few
					// that distinguish between causes say which one in this header.
					'reason' => wp_remote_retrieve_header( $response, 'x-rejection-reason' ),
				)
			);
		}

		return is_array( $decoded ) ? $decoded : array();
	}

	/**
	 * The HTTP status of a failed request, or 502 when there was no response.
	 *
	 * @param WP_Error $error An error from this class.
	 * @return int
	 */
	public static function status_of( WP_Error $error ) {
		$data = $error->get_error_data();
		return is_array( $data ) && isset( $data['status'] ) ? (int) $data['status'] : 502;
	}

	/**
	 * Make a 2xx result without the given fields into an error.
	 *
	 * A proxy or a captive portal can answer with a 200 and a page that is not JSON. The
	 * request above then returns an empty array, and a caller that reads a field from it stores
	 * null.
	 *
	 * @param array|WP_Error $result The result of a request. An error goes through unchanged.
	 * @param string[]       $fields The fields the caller reads.
	 * @return array|WP_Error The result, or a WP_Error with status 502.
	 */
	public static function require_fields( $result, array $fields ) {
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		foreach ( $fields as $field ) {
			if ( ! isset( $result[ $field ] ) || '' === $result[ $field ] ) {
				return new WP_Error(
					'seeonwall_bad_response',
					// Not shown to the merchant: the REST handlers answer with their own message.
					'seeonwall.com backend response is not complete.',
					array( 'status' => 502 )
				);
			}
		}
		return $result;
	}
}
