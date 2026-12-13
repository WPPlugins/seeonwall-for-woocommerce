<?php
/**
 * Poster dimensions that carry their own unit (ADR 094), in PHP.
 *
 * PORT. The canonical version is integration-snippet/src/sizeParser.ts. This file is the
 * fourth language to hold the same grammar, and the only one WordPress can run, because the
 * plugin has to store and re-read what a merchant typed rather than a number a browser
 * resolved for it.
 *
 * `tests/test-size-parser.php` runs shared/sizeParser.vectors.json — the same cases the three
 * TypeScript copies run — so a change made in one language and not carried across fails here
 * rather than drifting silently. Edit the canonical file first.
 *
 * A value states its own unit: `"24cm"`, `"10in"`, `"a4"`. The unit passed in is only the
 * fallback for a value that carries none.
 *
 * @package SeeOnWall
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The declared-unit size grammar. Stateless; every method is static.
 */
class SeeOnWall_Size_Parser {

	/**
	 * A longer label of the merchant is cut to this length, so that it fits on a size pill
	 * (ADR 284). The same as MAX_SIZE_LABEL_LENGTH in the snippet parser.
	 */
	const MAX_LABEL_LENGTH = 32;

	/**
	 * ISO 216 A- and B-series and US Letter and Tabloid, in portrait orientation, centimetres.
	 *
	 * Portrait because that is how prints are sold and how the codes are quoted. A shop
	 * selling A4 landscape writes `29.7cm` x `21cm` — naming a format is a shorthand, not a
	 * way to express rotation.
	 *
	 * A constant, so the array is built once and not on each parse.
	 *
	 * @var array<string, array{widthCm: float, heightCm: float, label: string}>
	 */
	const NAMED_SIZES = array(
		'a0'      => array(
			'widthCm'  => 84.1,
			'heightCm' => 118.9,
			'label'    => 'A0',
		),
		'a1'      => array(
			'widthCm'  => 59.4,
			'heightCm' => 84.1,
			'label'    => 'A1',
		),
		'a2'      => array(
			'widthCm'  => 42.0,
			'heightCm' => 59.4,
			'label'    => 'A2',
		),
		'a3'      => array(
			'widthCm'  => 29.7,
			'heightCm' => 42.0,
			'label'    => 'A3',
		),
		'a4'      => array(
			'widthCm'  => 21.0,
			'heightCm' => 29.7,
			'label'    => 'A4',
		),
		'a5'      => array(
			'widthCm'  => 14.8,
			'heightCm' => 21.0,
			'label'    => 'A5',
		),
		'a6'      => array(
			'widthCm'  => 10.5,
			'heightCm' => 14.8,
			'label'    => 'A6',
		),
		'b0'      => array(
			'widthCm'  => 100.0,
			'heightCm' => 141.4,
			'label'    => 'B0',
		),
		'b1'      => array(
			'widthCm'  => 70.7,
			'heightCm' => 100.0,
			'label'    => 'B1',
		),
		'b2'      => array(
			'widthCm'  => 50.0,
			'heightCm' => 70.7,
			'label'    => 'B2',
		),
		'b3'      => array(
			'widthCm'  => 35.3,
			'heightCm' => 50.0,
			'label'    => 'B3',
		),
		'b4'      => array(
			'widthCm'  => 25.0,
			'heightCm' => 35.3,
			'label'    => 'B4',
		),
		'b5'      => array(
			'widthCm'  => 17.6,
			'heightCm' => 25.0,
			'label'    => 'B5',
		),
		'b6'      => array(
			'widthCm'  => 12.5,
			'heightCm' => 17.6,
			'label'    => 'B6',
		),
		'letter'  => array(
			'widthCm'  => 21.59,
			'heightCm' => 27.94,
			'label'    => 'Letter',
		),
		'tabloid' => array(
			'widthCm'  => 27.94,
			'heightCm' => 43.18,
			'label'    => 'Tabloid',
		),
	);

	/** Every unit accepted on a value, and what one of it is in centimetres. */
	const TO_CM = array(
		'mm' => 0.1,
		'cm' => 1.0,
		'm'  => 100.0,
		'in' => 2.54,
		'ft' => 30.48,
	);

	/**
	 * The unit a value is *displayed* in, once parsed. Millimetres and metres are accepted on
	 * the way in but collapse to centimetres: they are metric spellings of the same thing, and
	 * a size selector offering "500mm" beside "70cm" would read as two different systems.
	 * Feet display as inches for the same reason.
	 */
	const DISPLAY_UNIT = array(
		'mm' => 'cm',
		'cm' => 'cm',
		'm'  => 'cm',
		'in' => 'in',
		'ft' => 'in',
	);

	/**
	 * Trailing unit token. Anchored to the end so it cannot match inside a number, and quote
	 * marks are included because catalogues write 11" and 11" for inches. The single marks '
	 * and ′ are feet, as in 2'x3'.
	 * Two single marks are inches, as in 16x20''.
	 */
	const UNIT_SUFFIX = '/^(.*?)\s*(millimet(?:er|re)s?|centimet(?:er|re)s?|inch(?:es)?|mm|cm|m|in|\'\'|["”″\'′])\s*$/iu';

	/** The separator between the two halves of a pair: "x" or "×", with or without spaces. */
	const PAIR_SEPARATOR = '/\s*[x×]\s*/iu';

	/**
	 * A trailing axis letter, "h" or "w", as in 36"H. The letter must not follow another
	 * letter, so the "h" of "inch" is not an axis.
	 */
	const AXIS_SUFFIX = '/^(|.*[^a-z])\s*([hw])$/iu';

	/**
	 * A fragment that is a lone number, with or without a unit — never a valid entry on its
	 * own, since an entry is a WxH pair or a format name.
	 */
	const BARE_NUMBER = '/^\s*\d+(?:[.,]\d+)?\s*(?:millimet(?:er|re)s?|centimet(?:er|re)s?|inch(?:es)?|mm|cm|m|in|\'\'|["”″\'′])?\s*$/iu';

	/**
	 * Canonical unit key for whatever the suffix regex matched.
	 *
	 * @param string $raw Matched token.
	 * @return string One of mm, cm, m, in, ft.
	 */
	private static function unit_key( $raw ) {
		$t = strtolower( $raw );
		if ( 0 === strpos( $t, 'millimet' ) || 'mm' === $t ) {
			return 'mm';
		}
		if ( 0 === strpos( $t, 'centimet' ) || 'cm' === $t ) {
			return 'cm';
		}
		if ( 'm' === $t ) {
			return 'm';
		}
		if ( "'" === $t || '′' === $t ) {
			return 'ft';
		}
		return 'in'; // inch, inches, in, and the double quote marks.
	}

	/**
	 * A decimal written with either separator, or null.
	 *
	 * Deliberately not a bare cast, which stops at the first character it cannot read and
	 * returns whatever it got: (float) "24x" is 24. That silently turns "24xm" — the unit
	 * suffix matching the trailing "m" — into 24 metres, a 100x error reported as a valid
	 * dimension. Refusing anything that is not wholly numeric is the point of parsing here.
	 *
	 * @param string $raw Raw text.
	 * @return float|null
	 */
	private static function to_number( $raw ) {
		$t = str_replace( ',', '.', trim( $raw ) );
		return preg_match( '/^\d*\.?\d+$/', $t ) ? (float) $t : null;
	}

	/**
	 * Parses one dimension: `"24cm"`, `"10in"`, `"29,7 cm"`, `"11""`, a bare `"24"` read in
	 * $default_unit, or a named format like `"a4"`.
	 *
	 * A named format resolves to the $axis dimension of that format, so a poster is declared
	 * by writing it in both fields — width "a4" and height "a4" is 21 x 29.7 cm. Each field
	 * stays independently parseable that way; no field has to look at another to know what it
	 * means.
	 *
	 * @param string|int|float|null $raw          Raw value.
	 * @param string                $axis         'width' or 'height'.
	 * @param string                $default_unit Unit a value with none of its own is read in.
	 * @return array{cm: float, unit: string, label: string}|null
	 */
	public static function parse_length( $raw, $axis, $default_unit = 'cm' ) {
		if ( null === $raw ) {
			return null;
		}
		if ( is_int( $raw ) || is_float( $raw ) ) {
			return is_finite( (float) $raw ) && $raw > 0
				? array(
					'cm'    => (float) $raw * self::TO_CM[ $default_unit ],
					'unit'  => self::DISPLAY_UNIT[ $default_unit ],
					'label' => '',
				)
				: null;
		}
		if ( ! is_string( $raw ) ) {
			return null;
		}

		$text = trim( $raw );
		if ( '' === $text ) {
			return null;
		}

		$named = self::NAMED_SIZES;
		$key   = strtolower( $text );
		if ( isset( $named[ $key ] ) ) {
			return array(
				'cm'    => 'width' === $axis ? $named[ $key ]['widthCm'] : $named[ $key ]['heightCm'],
				'unit'  => 'cm',
				'label' => $named[ $key ]['label'],
			);
		}

		$matched = preg_match( self::UNIT_SUFFIX, $text, $m );
		$value   = self::to_number( $matched ? $m[1] : $text );
		if ( null === $value || $value <= 0 ) {
			return null;
		}

		$unit = $matched ? self::unit_key( $m[2] ) : $default_unit;
		return array(
			'cm'    => $value * self::TO_CM[ $unit ],
			'unit'  => self::DISPLAY_UNIT[ $unit ],
			'label' => '',
		);
	}

	/**
	 * Parses one entry of a sizes list: `"30x40"`, `"18x24in"`, `"50 × 70 cm"`, `"11"x14""`,
	 * or a bare named format like `"a4"`.
	 *
	 * A unit written once applies to both numbers — `"18x24in"` and `"30cm x 40"` are each two
	 * measurements in one unit. Where an entry is a whole size, a named format means that
	 * whole size, so `"a4"` here is 21 x 29.7 cm.
	 *
	 * The text before the first `=` is a label of the merchant: `"Large (3P)=192.9x91.4cm"`
	 * (ADR 284). It goes in `name`, and `label` keeps the name of a format. An empty label is no
	 * label.
	 *
	 * @param string|null $raw          Raw entry.
	 * @param string      $default_unit Unit an entry with none of its own is read in.
	 * @return array{widthCm: float, heightCm: float, unit: string, label: string, name?: string}|null
	 */
	public static function parse_entry( $raw, $default_unit = 'cm' ) {
		if ( ! is_string( $raw ) ) {
			return null;
		}
		list( $label, $text ) = self::split_label( $raw );
		$size                 = self::parse_unlabelled_entry( $text, $default_unit );
		if ( null !== $size && '' !== $label ) {
			$size['name'] = $label;
		}
		return $size;
	}

	/**
	 * The label of the merchant and the size of one entry: `"Large=50x70"` gives
	 * `array( 'Large', '50x70' )`. Without `=` the label is ''. The label is cut to
	 * {@see self::MAX_LABEL_LENGTH} characters.
	 *
	 * @param string $raw Raw entry.
	 * @return array{0: string, 1: string} The trimmed label and the trimmed size.
	 */
	public static function split_label( $raw ) {
		$text = trim( $raw );
		$eq   = strpos( $text, '=' );
		if ( false === $eq ) {
			return array( '', $text );
		}
		return array(
			trim( mb_substr( trim( substr( $text, 0, $eq ) ), 0, self::MAX_LABEL_LENGTH ) ),
			trim( substr( $text, $eq + 1 ) ),
		);
	}

	/**
	 * {@see self::parse_entry()} for an entry without a label.
	 *
	 * @param string $text         Trimmed entry.
	 * @param string $default_unit Unit an entry with none of its own is read in.
	 * @return array{widthCm: float, heightCm: float, unit: string, label: string}|null
	 */
	private static function parse_unlabelled_entry( $text, $default_unit ) {
		if ( '' === $text ) {
			return null;
		}

		$named = self::NAMED_SIZES;
		$key   = strtolower( $text );
		if ( isset( $named[ $key ] ) ) {
			return array(
				'widthCm'  => $named[ $key ]['widthCm'],
				'heightCm' => $named[ $key ]['heightCm'],
				'unit'     => 'cm',
				'label'    => $named[ $key ]['label'],
			);
		}

		$halves = preg_split( self::PAIR_SEPARATOR, $text );
		if ( 2 !== count( $halves ) ) {
			return null;
		}

		// Width comes first, unless an axis letter says that the first half is the height:
		// 36"H x 24"W.
		list( $first, $first_axis )   = self::split_axis( $halves[0] );
		list( $second, $second_axis ) = self::split_axis( $halves[1] );
		$height_first                 = $first_axis ? 'h' === $first_axis : 'w' === $second_axis;
		$parts                        = $height_first ? array( $second, $first ) : array( $first, $second );

		// A half that states a unit keeps it. A half without one takes the unit of the other
		// half ("18x24in", "30cm x 40"), and else the default. The height unit wins when both
		// halves state one, for the reported display unit.
		//
		// Use the written unit, not the parsed display unit: "430x510mm" would hand the width
		// "cm" and read 430 as 430 cm instead of 43 cm.
		if ( preg_match( self::UNIT_SUFFIX, trim( $parts[1] ), $m ) ) {
			$pair_unit = self::unit_key( $m[2] );
		} elseif ( preg_match( self::UNIT_SUFFIX, trim( $parts[0] ), $m ) ) {
			$pair_unit = self::unit_key( $m[2] );
		} else {
			$pair_unit = $default_unit;
		}

		$height = self::parse_length( $parts[1], 'height', $pair_unit );
		if ( ! $height ) {
			return null;
		}
		$width = self::parse_length( $parts[0], 'width', $pair_unit );
		if ( ! $width ) {
			return null;
		}

		return array(
			'widthCm'  => $width['cm'],
			'heightCm' => $height['cm'],
			'unit'     => $height['unit'],
			'label'    => '',
		);
	}

	/**
	 * One half of a pair without its axis letter, and the letter in lowercase or null.
	 *
	 * @param string $half One half of a pair.
	 * @return array{0: string, 1: string|null}
	 */
	private static function split_axis( $half ) {
		if ( preg_match( self::AXIS_SUFFIX, trim( $half ), $m ) ) {
			return array( $m[1], strtolower( $m[2] ) );
		}
		return array( $half, null );
	}

	/**
	 * True when an entry states a unit of its own, or names a format.
	 *
	 * PHP-ONLY. The TypeScript copies have no use for this, so it is not in the shared
	 * vectors. WordPress needs it because a bare pair means the store's WooCommerce dimension
	 * unit — which may be yards, a unit this grammar has no spelling for — while a value that
	 * declares itself is absolute and must not be scaled by the store setting on top.
	 *
	 * @param string $raw Raw entry.
	 * @return bool
	 */
	public static function declares_unit( $raw ) {
		if ( ! is_string( $raw ) ) {
			return false;
		}
		$text = trim( $raw );
		if ( isset( self::NAMED_SIZES[ strtolower( $text ) ] ) ) {
			return true;
		}
		// A unit on either half declares the pair: "30cm x 40" is 30 x 40 cm.
		// preg_split gives false for text that is not valid UTF-8.
		$halves = preg_split( self::PAIR_SEPARATOR, $text );
		foreach ( false === $halves ? array() : $halves as $half ) {
			if ( preg_match( self::UNIT_SUFFIX, trim( self::split_axis( $half )[0] ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * True when a list looks like it was split through a decimal comma.
	 *
	 * Public so callers can say *why* a list was refused — the difference between "your sizes
	 * are unreadable" and "use a period, not a comma" is the difference between a merchant
	 * fixing it and a merchant filing a bug.
	 *
	 * @param string|null $raw Raw list.
	 * @return bool
	 */
	public static function looks_like_split_decimal( $raw ) {
		if ( ! is_string( $raw ) || '' === $raw ) {
			return false;
		}
		$fragments = explode( ',', $raw );
		if ( count( $fragments ) < 2 ) {
			return false;
		}
		foreach ( $fragments as $fragment ) {
			if ( preg_match( self::BARE_NUMBER, $fragment ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Parses a comma-separated sizes list, sorted by real area, smallest first. Unparseable
	 * entries are skipped rather than failing the list — one typo should cost the shop that
	 * size, not the whole size selector.
	 *
	 * Inside a list the comma is the delimiter and cannot also be a decimal separator: write
	 * "21x29.7cm", not "21x29,7cm". A lone-number fragment is the signature of that mistake —
	 * "21x29,7cm" splits into "21x29" and "7cm" — and the half left behind is the dangerous
	 * part, because "21x29" is a perfectly valid-looking size that is simply not the A4 the
	 * merchant meant. Which neighbour the fragment belonged to cannot be recovered from the
	 * string ("29,7x42cm" splits the other way), so the list is refused rather than guessed
	 * at: no size selector is a visible failure, a subtly wrong one is not.
	 *
	 * @param string|null $raw          Raw list.
	 * @param string      $default_unit Unit an entry with none of its own is read in.
	 * @return array<int, array{widthCm: float, heightCm: float, unit: string, label: string}>
	 */
	public static function parse_list( $raw, $default_unit = 'cm' ) {
		if ( ! is_string( $raw ) || '' === $raw ) {
			return array();
		}
		if ( self::looks_like_split_decimal( $raw ) ) {
			return array();
		}
		$sizes = array();
		foreach ( explode( ',', $raw ) as $entry ) {
			$parsed = self::parse_entry( $entry, $default_unit );
			if ( $parsed ) {
				$sizes[] = $parsed;
			}
		}
		return self::sort_by_area( $sizes, 'widthCm', 'heightCm' );
	}

	/**
	 * Sort sizes by area, the smallest first. Equal areas keep their order.
	 *
	 * @param array  $sizes  Sizes to sort.
	 * @param string $width  Key of the width in each size.
	 * @param string $height Key of the height in each size.
	 * @return array
	 */
	public static function sort_by_area( array $sizes, $width, $height ) {
		usort(
			$sizes,
			function ( $a, $b ) use ( $width, $height ) {
				return $a[ $width ] * $a[ $height ] <=> $b[ $width ] * $b[ $height ];
			}
		);
		return $sizes;
	}

	/**
	 * A size as `WxH`, for example `21x29.7`. Two sizes that print the same are one size.
	 *
	 * @param float $width  Width.
	 * @param float $height Height.
	 * @return string
	 */
	public static function size_key( $width, $height ) {
		return self::format_number( $width ) . 'x' . self::format_number( $height );
	}

	/**
	 * A number with at most two decimals and no trailing zeros: 30, 29.7, 12.25.
	 *
	 * @param float|int|string $value The number.
	 * @return string
	 */
	public static function format_number( $value ) {
		$formatted = number_format( (float) $value, 2, '.', '' );
		$formatted = rtrim( rtrim( $formatted, '0' ), '.' );
		return '' === $formatted ? '0' : $formatted;
	}
}
