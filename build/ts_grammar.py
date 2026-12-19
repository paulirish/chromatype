"""Declarative TypeScript/JavaScript color palette and OpenType .fea generator."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class ColorBucket:
    """Canonical syntax highlighting bucket shared across COLR, CPAL, and GSUB."""

    suffix: str
    palette_index: int
    label: str
    dark_hex: str
    light_hex: str


# Canonical 8-bucket contract (palette indices 0..7).
# Palette 0 targets dark backgrounds (#0d1117 / #1e1e2e).
# Palette 1 targets light backgrounds (#ffffff / #fafafa).
BUCKETS: tuple[ColorBucket, ...] = (
    ColorBucket("cmt", 0, "Comment", "#8b949e", "#656d76"),
    ColorBucket("str", 1, "String", "#7ee787", "#116329"),
    ColorBucket("kw", 2, "Keyword", "#ff7b72", "#cf222e"),
    ColorBucket("num", 3, "Number", "#ffa657", "#bc4c00"),
    ColorBucket("fn", 4, "Function", "#79c0ff", "#0550ae"),
    ColorBucket("type", 5, "Type", "#f2cc60", "#0e7490"),
    ColorBucket("op", 6, "Operator", "#72a8b8", "#3b6475"),
    ColorBucket("dec", 7, "Decorator", "#d2a8ff", "#8250df"),
)

# Buckets that include `space` (0x20) and extra Unicode glyphs for FSM continuity.
LEX_BUCKETS: frozenset[str] = frozenset({"cmt", "str"})

# Transient internal FSM state suffixes (normalized to .cmt / .str / base / .num before output).
LEX_TRANSIENT_SUFFIXES: tuple[str, ...] = ("_lc", "_bc", "_dq", "_sq", "_bt", "_te")
BLOCK_COMMENT_OPEN_SUFFIX = "_bc_open"
TEMPLATE_EXPR_OPEN_SUFFIX = "_te_open"
HEX_TRANSIENT_SUFFIX = "_hex"

ASCII_START = 0x20
ASCII_PRINT_START = 0x21
ASCII_END = 0x7E

# Extra Unicode codepoint ranges (inclusive) carried through comment/string FSMs when present
# in the input font's cmap with matching monospace advanceWidth.
LEX_EXTRA_RANGES: tuple[tuple[int, int], ...] = (
    (0x0009, 0x0009),  # Tab (if mapped)
    (0x00A0, 0x00FF),  # Latin-1 Supplement (é, ü, ñ, NBSP, etc.)
    (0x2010, 0x2026),  # General Punctuation (–, —, ‘, ’, “, ”, •, …)
    (0x2190, 0x2199),  # Common Arrows (←, ↑, →, ↓, ↔)
)

KEYWORDS: tuple[str, ...] = (
    # Length 10
    "implements",
    "instanceof",
    # Length 9
    "interface",
    "namespace",
    "protected",
    "satisfies",
    # Length 8
    "abstract",
    "continue",
    "debugger",
    "function",
    "override",
    "readonly",
    # Length 7
    "declare",
    "default",
    "extends",
    "finally",
    "private",
    # Length 6
    "delete",
    "export",
    "import",
    "public",
    "return",
    "static",
    "switch",
    "typeof",
    # Length 5
    "async",
    "await",
    "break",
    "catch",
    "class",
    "const",
    "infer",
    "keyof",
    "throw",
    "while",
    "yield",
    # Length 4
    "case",
    "else",
    "enum",
    "from",
    "type",
    "with",
    # Length 3
    "for",
    "get",
    "let",
    "new",
    "set",
    "try",
    "var",
    # Length 2
    "as",
    "do",
    "if",
    "in",
    "is",
    "of",
)

# Contextual keywords that frequently appear as receivers, function calls, or property keys.
CONTEXTUAL_KEYWORDS: frozenset[str] = frozenset(
    {
        "abstract",
        "as",
        "declare",
        "from",
        "get",
        "infer",
        "is",
        "keyof",
        "namespace",
        "of",
        "override",
        "readonly",
        "satisfies",
        "set",
        "type",
    }
)

# Accessor keywords that only act as keywords before a member name (not in destructuring/exprs).
ACCESSOR_KEYWORDS: frozenset[str] = frozenset({"get", "set"})

THIS_SUPER_WORDS: tuple[str, ...] = ("super", "this")

BOOL_NULL_LITERALS: tuple[str, ...] = (
    "undefined",
    "Infinity",
    "false",
    "true",
    "null",
    "NaN",
)

PRIMITIVE_TYPES: tuple[str, ...] = (
    "boolean",
    "unknown",
    "string",
    "number",
    "object",
    "symbol",
    "bigint",
    "never",
    "void",
    "any",
)

BUILTIN_UPPER_TYPES: tuple[str, ...] = (
    "URL",
    "JSX",
)

OPERATOR_CHARS: str = "=+-*/!?:|&<>%^~.,;()[]{}"
HEX_CHARS: str = "0123456789abcdefABCDEFxX_"
HEX_CONT_CHARS: str = "0123456789abcdefABCDEF_"
HEX_DIGIT_CHARS: str = "0123456789abcdefABCDEF"
UPPER_CHARS: str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
LOWER_CHARS: str = "abcdefghijklmnopqrstuvwxyz"
DIGIT_CHARS: str = "0123456789"
BIN_DIGIT_CHARS: str = "01"
OCT_DIGIT_CHARS: str = "01234567"
IDENT_START_CHARS: str = UPPER_CHARS + LOWER_CHARS + "_$"
IDENT_CHARS: str = IDENT_START_CHARS + DIGIT_CHARS

# Function call cascade: 12 passes x 5 chars = up to 60-char function/method names.
FN_CASCADE_PASSES = 12
FN_CASCADE_CHUNK = 5
MAX_ACRONYM_UPPERS = 6


def hex_to_rgba(hex_color: str) -> tuple[float, float, float, float]:
    """Convert `#RRGGBB` or `#RRGGBBAA` to normalized RGBA floats in [0.0, 1.0]."""
    raw = hex_color.lstrip("#")
    if len(raw) not in (6, 8):
        raise ValueError(f"Expected 6 or 8 hex digits, got {hex_color!r}")
    r = int(raw[0:2], 16) / 255.0
    g = int(raw[2:4], 16) / 255.0
    b = int(raw[4:6], 16) / 255.0
    a = int(raw[6:8], 16) / 255.0 if len(raw) == 8 else 1.0
    return (r, g, b, a)


def build_palettes() -> tuple[
    list[list[tuple[float, float, float, float]]],
    list[str],
]:
    """Return CPAL palettes `[dark, light]` and palette entry labels."""
    dark = [hex_to_rgba(bucket.dark_hex) for bucket in BUCKETS]
    light = [hex_to_rgba(bucket.light_hex) for bucket in BUCKETS]
    labels = [bucket.label for bucket in BUCKETS]
    return ([dark, light], labels)


def required_extra_glyphs(
    ascii_glyphs: Mapping[int, str],
    *,
    lex_extra_glyphs: Sequence[str] = (),
    empty_contour_glyphs: frozenset[str] = frozenset(),
    include_notdef: bool = True,
) -> tuple[list[tuple[str, str]], dict[str, list[tuple[str, int]]]]:
    """Compute all empty glyphs to append and the COLR v0 layer mapping.

    Returns:
        extra_glyphs: ordered list of `(new_glyph_name, base_glyph_name)`.
        color_glyphs: COLR v0 mapping `{colored_glyph_name: [(base_glyph_name, palette_idx)]}`.
    """
    extra_glyphs: list[tuple[str, str]] = []
    color_glyphs: dict[str, list[tuple[str, int]]] = {}

    all_ascii = [ascii_glyphs[cp] for cp in range(ASCII_START, ASCII_END + 1)]
    lex_colorable = [*all_ascii, *lex_extra_glyphs]
    lex_all = [*lex_colorable, ".notdef"] if include_notdef else list(lex_colorable)

    for bucket in BUCKETS:
        if bucket.suffix in LEX_BUCKETS:
            bases = lex_colorable
        else:
            bases = [ascii_glyphs[cp] for cp in range(ASCII_PRINT_START, ASCII_END + 1)]
        for base in bases:
            name = f"{base}.{bucket.suffix}"
            extra_glyphs.append((name, base))
            if base not in empty_contour_glyphs:
                color_glyphs[name] = [(base, bucket.palette_index)]

    # Transient FSM glyphs for unified comment/string/template-expr lexing.
    for suffix in LEX_TRANSIENT_SUFFIXES:
        for base in lex_all:
            extra_glyphs.append((f"{base}.{suffix}", base))

    # Dedicated opening `*` inside `/*` so `/*/` never closes on its own asterisk.
    asterisk_base = ascii_glyphs[ord("*")]
    extra_glyphs.append((f"{asterisk_base}.{BLOCK_COMMENT_OPEN_SUFFIX}", asterisk_base))

    # Dedicated opening `{` of `${` inside template literals (normalizes to braceleft.str).
    braceleft_base = ascii_glyphs[ord("{")]
    extra_glyphs.append((f"{braceleft_base}.{TEMPLATE_EXPR_OPEN_SUFFIX}", braceleft_base))

    # Transient hex state glyphs so `0xFF` accepts A-F without affecting decimal literals.
    for ch in HEX_CHARS:
        base = ascii_glyphs[ord(ch)]
        extra_glyphs.append((f"{base}.{HEX_TRANSIENT_SUFFIX}", base))

    return extra_glyphs, color_glyphs


def _glyphs_for_chars(ascii_glyphs: Mapping[int, str], chars: str, suffix: str = "") -> list[str]:
    if suffix:
        return [f"{ascii_glyphs[ord(ch)]}.{suffix}" for ch in chars]
    return [ascii_glyphs[ord(ch)] for ch in chars]


def _glyphs_for_range(
    ascii_glyphs: Mapping[int, str],
    start_cp: int,
    end_cp: int,
    suffix: str = "",
) -> list[str]:
    if suffix:
        return [f"{ascii_glyphs[cp]}.{suffix}" for cp in range(start_cp, end_cp + 1)]
    return [ascii_glyphs[cp] for cp in range(start_cp, end_cp + 1)]


def _fmt_class(name: str, glyphs: Sequence[str]) -> str:
    return f"@{name} = [{' '.join(glyphs)}];"


def _word_marked(ascii_glyphs: Mapping[int, str], word: str) -> str:
    return " ".join(f"{ascii_glyphs[ord(ch)]}'" for ch in word)


def _word_sub(ascii_glyphs: Mapping[int, str], word: str, lookup_name: str) -> str:
    return " ".join(f"{ascii_glyphs[ord(ch)]}' lookup {lookup_name}" for ch in word)


def _emit_word_length_lookups(
    lines: list[str],
    calt_lookups: list[str],
    prefix: str,
    words: Sequence[str],
    target_lookup: str,
    ascii_glyphs: Mapping[int, str],
    *,
    contextual_words: frozenset[str] = frozenset(),
    accessor_words: frozenset[str] = frozenset(),
    guard_member_dot: bool = True,
    guard_call_and_colon_all: bool = False,
) -> None:
    """Emit length-grouped word lookups (longest first) to eliminate prefix interference."""
    by_len: dict[int, list[str]] = defaultdict(list)
    for word in words:
        by_len[len(word)].append(word)

    period = ascii_glyphs[ord(".")]
    question = ascii_glyphs[ord("?")]
    parenleft = ascii_glyphs[ord("(")]
    parenright = ascii_glyphs[ord(")")]
    bracketright = ascii_glyphs[ord("]")]
    braceright = ascii_glyphs[ord("}")]
    colon = ascii_glyphs[ord(":")]
    semicolon = ascii_glyphs[ord(";")]
    comma = ascii_glyphs[ord(",")]
    space = ascii_glyphs[ord(" ")]
    equal = ascii_glyphs[ord("=")]

    for length in sorted(by_len.keys(), reverse=True):
        lookup_name = f"{prefix}_len_{length}"
        calt_lookups.append(lookup_name)
        lines.append(f"lookup {lookup_name} useExtension {{")
        for word in sorted(by_len[length]):
            marked = _word_marked(ascii_glyphs, word)
            lines.append(f"  ignore sub @Ident {marked};")
            lines.append(f"  ignore sub {marked} @Ident;")
            if guard_member_dot:
                lines.append(f"  ignore sub @BeforeMemberDot {period} {marked};")
            if guard_call_and_colon_all or word in contextual_words:
                lines.append(f"  ignore sub {marked} [{parenleft} {colon}];")
            if word in contextual_words:
                lines.append(f"  ignore sub {marked} [{period} {equal}];")
                lines.append(f"  ignore sub {marked} {question} {period};")
                lines.append(f"  ignore sub {marked} {space} {equal};")
            if word in accessor_words:
                lines.append(
                    f"  ignore sub {marked} "
                    f"[{semicolon} {comma} {parenright} {braceright} {bracketright}];"
                )
                lines.append(f"  ignore sub {marked} {space} [{braceright} {comma}];")
            lines.append(f"  sub {_word_sub(ascii_glyphs, word, target_lookup)};")
        lines.append(f"}} {lookup_name};")
        lines.append("")


def generate_fea(
    ascii_glyphs: Mapping[int, str],
    *,
    lex_extra_glyphs: Sequence[str] = (),
    include_notdef: bool = True,
) -> str:
    """Generate the full OpenType .fea source for TypeScript/JavaScript highlighting."""
    g = ascii_glyphs
    slash = g[ord("/")]
    asterisk = g[ord("*")]
    quotedbl = g[ord('"')]
    quotesingle = g[ord("'")]
    grave = g[ord("`")]
    backslash = g[ord("\\")]
    at = g[ord("@")]
    dollar = g[ord("$")]
    zero = g[ord("0")]
    period = g[ord(".")]
    underscore = g[ord("_")]
    plus = g[ord("+")]
    hyphen = g[ord("-")]
    parenleft = g[ord("(")]
    parenright = g[ord(")")]
    bracketleft = g[ord("[")]
    bracketright = g[ord("]")]
    braceleft = g[ord("{")]
    braceright = g[ord("}")]
    question = g[ord("?")]
    exclam = g[ord("!")]
    colon = g[ord(":")]
    semicolon = g[ord(";")]
    bar = g[ord("|")]
    ampersand = g[ord("&")]
    less = g[ord("<")]
    greater = g[ord(">")]
    comma = g[ord(",")]
    equal = g[ord("=")]
    space = g[ord(" ")]
    n_glyph = g[ord("n")]
    x_lower = g[ord("x")]
    x_upper = g[ord("X")]
    b_lower = g[ord("b")]
    b_upper = g[ord("B")]
    o_lower = g[ord("o")]
    o_upper = g[ord("O")]
    e_lower = g[ord("e")]
    e_upper = g[ord("E")]

    all_ascii = _glyphs_for_range(g, ASCII_START, ASCII_END)
    lex_colorable = [*all_ascii, *lex_extra_glyphs]
    lex_all = [*lex_colorable, ".notdef"] if include_notdef else list(lex_colorable)
    lex_cmt_norm = [
        ".notdef" if base == ".notdef" else f"{base}.cmt" for base in lex_all
    ]
    lex_str_norm = [
        ".notdef" if base == ".notdef" else f"{base}.str" for base in lex_all
    ]

    all_print = _glyphs_for_range(g, ASCII_PRINT_START, ASCII_END)
    ident = _glyphs_for_chars(g, IDENT_CHARS)
    ident_start = _glyphs_for_chars(g, IDENT_START_CHARS)
    upper = _glyphs_for_chars(g, UPPER_CHARS)
    lower = _glyphs_for_chars(g, LOWER_CHARS)
    digits = _glyphs_for_chars(g, DIGIT_CHARS)
    bin_digits = _glyphs_for_chars(g, BIN_DIGIT_CHARS)
    oct_digits = _glyphs_for_chars(g, OCT_DIGIT_CHARS)
    hex_base = _glyphs_for_chars(g, HEX_CHARS)
    hex_cont = _glyphs_for_chars(g, HEX_CONT_CHARS)
    hex_digits = _glyphs_for_chars(g, HEX_DIGIT_CHARS)
    op_glyphs = _glyphs_for_chars(g, OPERATOR_CHARS)

    # Glyphs that can precede `.` in member access (`a.b`, `f().b`, `a[0].b`, `a?.b`, `a!.b`).
    # Excludes `.` itself so `[...new Set()]` still highlights `new` as a keyword.
    before_member_dot = [
        *ident,
        *_glyphs_for_chars(g, IDENT_CHARS, "dec"),
        *_glyphs_for_chars(g, IDENT_CHARS, "type"),
        *_glyphs_for_chars(g, IDENT_CHARS, "fn"),
        parenright,
        bracketright,
        question,
        exclam,
    ]

    num_digits = _glyphs_for_chars(g, DIGIT_CHARS, "num")
    num_cont = [
        *num_digits,
        f"{period}.num",
        f"{underscore}.num",
        f"{e_lower}.num",
        f"{e_upper}.num",
        f"{plus}.num",
        f"{hyphen}.num",
        f"{b_lower}.num",
        f"{b_upper}.num",
        f"{o_lower}.num",
        f"{o_upper}.num",
    ]

    type_follow = (
        f"[{semicolon} {comma} {parenright} {greater} "
        f"{bracketleft} {braceright} {space} {bar} {ampersand}]"
    )

    lines: list[str] = [
        "languagesystem DFLT dflt;",
        "languagesystem latn dflt;",
        "",
        "# --- Glyph Classes ---",
        _fmt_class("LexAll", lex_all),
        _fmt_class("AllPrint", all_print),
        _fmt_class("LC", [f"{base}._lc" for base in lex_all]),
        _fmt_class("BC", [f"{base}._bc" for base in lex_all]),
        _fmt_class(
            "InBC",
            [
                *[f"{base}._bc" for base in lex_all],
                f"{asterisk}.{BLOCK_COMMENT_OPEN_SUFFIX}",
            ],
        ),
        _fmt_class("DQ", [f"{base}._dq" for base in lex_all]),
        _fmt_class("SQ", [f"{base}._sq" for base in lex_all]),
        _fmt_class("BT", [f"{base}._bt" for base in lex_all]),
        _fmt_class("TE", [f"{base}._te" for base in lex_all]),
        _fmt_class(
            "InTE",
            [
                *[f"{base}._te" for base in lex_all],
                f"{braceleft}.{TEMPLATE_EXPR_OPEN_SUFFIX}",
            ],
        ),
        _fmt_class("CMTNorm", lex_cmt_norm),
        _fmt_class("STRNorm", lex_str_norm),
        _fmt_class("Ident", ident),
        _fmt_class("IdentStart", ident_start),
        _fmt_class("Upper", upper),
        _fmt_class("Lower", lower),
        _fmt_class("Digit", digits),
        _fmt_class("BinDigit", bin_digits),
        _fmt_class("OctDigit", oct_digits),
        _fmt_class("HexBase", hex_base),
        _fmt_class("Hex", _glyphs_for_chars(g, HEX_CHARS, HEX_TRANSIENT_SUFFIX)),
        _fmt_class("HexCont", hex_cont),
        _fmt_class("HexDigit", hex_digits),
        _fmt_class("HexNum", _glyphs_for_chars(g, HEX_CHARS, "num")),
        _fmt_class("NumDigit", num_digits),
        _fmt_class("NumCont", num_cont),
        _fmt_class("DecBase", [at, *ident]),
        _fmt_class("DecIdent", [f"{at}.dec", *_glyphs_for_chars(g, IDENT_CHARS, "dec")]),
        _fmt_class("KwIdent", _glyphs_for_chars(g, IDENT_CHARS, "kw")),
        _fmt_class("NumPrint", _glyphs_for_range(g, ASCII_PRINT_START, ASCII_END, "num")),
        _fmt_class("FnIdent", _glyphs_for_chars(g, IDENT_CHARS, "fn")),
        _fmt_class("TypeIdent", _glyphs_for_chars(g, IDENT_CHARS, "type")),
        _fmt_class("OpBase", op_glyphs),
        _fmt_class("OpColor", _glyphs_for_chars(g, OPERATOR_CHARS, "op")),
        _fmt_class("BeforeMemberDot", before_member_dot),
        "",
        "# --- Helper Single-Substitution Lookups ---",
        "lookup to_lc useExtension { sub @LexAll by @LC; } to_lc;",
        "lookup to_bc useExtension { sub @LexAll by @BC; } to_bc;",
        (
            f"lookup to_bc_open useExtension "
            f"{{ sub {asterisk} by {asterisk}.{BLOCK_COMMENT_OPEN_SUFFIX}; }} to_bc_open;"
        ),
        "lookup to_dq useExtension { sub @LexAll by @DQ; } to_dq;",
        "lookup to_sq useExtension { sub @LexAll by @SQ; } to_sq;",
        "lookup to_bt useExtension { sub @LexAll by @BT; } to_bt;",
        "lookup to_te useExtension { sub @LexAll by @TE; } to_te;",
        (
            f"lookup to_te_open useExtension "
            f"{{ sub {braceleft} by {braceleft}.{TEMPLATE_EXPR_OPEN_SUFFIX}; }} to_te_open;"
        ),
        "lookup to_cmt useExtension { sub @LexAll by @CMTNorm; } to_cmt;",
        "lookup to_str useExtension { sub @LexAll by @STRNorm; } to_str;",
        "lookup to_hex useExtension { sub @HexBase by @Hex; } to_hex;",
        "lookup to_kw useExtension { sub @Ident by @KwIdent; } to_kw;",
        "lookup to_num useExtension { sub @AllPrint by @NumPrint; } to_num;",
        "lookup to_fn useExtension { sub @Ident by @FnIdent; } to_fn;",
        "lookup to_type useExtension { sub @Ident by @TypeIdent; } to_type;",
        "lookup to_dec useExtension { sub @DecBase by @DecIdent; } to_dec;",
        "",
    ]

    calt_lookups: list[str] = []

    # 1. Unified single-pass left-to-right lexical FSM for comments, strings, and ${...}.
    calt_lookups.append("lex_comments_and_strings")
    lines.extend(
        [
            "# 1. Unified single-pass lexical FSM: comments, strings, and depth-1 ${...}",
            "lookup lex_comments_and_strings useExtension {",
            "  # Active line comment consumes everything until end of line",
            "  sub @LC @LexAll' lookup to_lc;",
            "",
            "  # Active block comment: close on */ (never on opening /*/), else continue",
            f"  sub @InBC {asterisk}' lookup to_cmt {slash}' lookup to_cmt;",
            "  sub @InBC @LexAll' lookup to_bc;",
            "",
            "  # Active double-quoted string: consume \\X escape pairs, close on \", else continue",
            f"  sub @DQ {backslash}' lookup to_dq @LexAll' lookup to_dq;",
            f"  sub @DQ {quotedbl}' lookup to_str;",
            "  sub @DQ @LexAll' lookup to_dq;",
            "",
            "  # Active single-quoted string: consume \\X escape pairs, close on ', else continue",
            f"  sub @SQ {backslash}' lookup to_sq @LexAll' lookup to_sq;",
            f"  sub @SQ {quotesingle}' lookup to_str;",
            "  sub @SQ @LexAll' lookup to_sq;",
            "",
            "  # Active template interpolation ${ ... }: resume @BT on }, else stay in @TE",
            f"  sub @InTE {braceright}' lookup to_bt;",
            "  sub @InTE @LexAll' lookup to_te;",
            "",
            "  # Active template literal: escapes, ${ interpolation, close on `, else continue",
            f"  sub @BT {backslash}' lookup to_bt @LexAll' lookup to_bt;",
            f"  sub @BT {dollar}' lookup to_bt {braceleft}' lookup to_te_open;",
            f"  sub @BT {grave}' lookup to_str;",
            "  sub @BT @LexAll' lookup to_bt;",
            "",
            "  # Ground-state entry transitions (skip escaped \\/ before // or /* in regexes)",
            f"  ignore sub {backslash} {slash}' {slash}';",
            f"  ignore sub {backslash} {slash}' {asterisk}';",
            f"  sub {slash}' lookup to_lc {slash}' lookup to_lc;",
            f"  sub {slash}' lookup to_bc {asterisk}' lookup to_bc_open;",
            f"  sub {quotedbl}' lookup to_dq;",
            f"  sub {quotesingle}' lookup to_sq;",
            f"  sub {grave}' lookup to_bt;",
            "} lex_comments_and_strings;",
            "",
        ]
    )

    # 2. Normalize transient states: comments -> .cmt, strings -> .str, ${...} -> plain base.
    calt_lookups.append("normalize_lex_states")
    lines.extend(
        [
            "# 2. Normalize transient lex states (.cmt, .str, and restore ${...} to base glyphs)",
            "lookup normalize_lex_states useExtension {",
            "  sub @LC by @CMTNorm;",
            "  sub @BC by @CMTNorm;",
            f"  sub {asterisk}.{BLOCK_COMMENT_OPEN_SUFFIX} by {asterisk}.cmt;",
            "  sub @DQ by @STRNorm;",
            "  sub @SQ by @STRNorm;",
            "  sub @BT by @STRNorm;",
            f"  sub {braceleft}.{TEMPLATE_EXPR_OPEN_SUFFIX} by {braceleft}.str;",
            "  sub @TE by @LexAll;",
            "} normalize_lex_states;",
            "",
        ]
    )

    # 2b. Highlight quoted strings exposed inside template literal ${...} expressions.
    calt_lookups.append("lex_inner_strings")
    calt_lookups.append("normalize_inner_strings")
    lines.extend(
        [
            "# 2b. Highlight quoted strings exposed inside ${...} template expressions",
            "lookup lex_inner_strings useExtension {",
            f"  sub @DQ {backslash}' lookup to_dq @LexAll' lookup to_dq;",
            f"  sub @DQ {quotedbl}' lookup to_str;",
            "  sub @DQ @LexAll' lookup to_dq;",
            f"  sub @SQ {backslash}' lookup to_sq @LexAll' lookup to_sq;",
            f"  sub @SQ {quotesingle}' lookup to_str;",
            "  sub @SQ @LexAll' lookup to_sq;",
            f"  sub {quotedbl}' lookup to_dq;",
            f"  sub {quotesingle}' lookup to_sq;",
            "} lex_inner_strings;",
            "",
            "lookup normalize_inner_strings useExtension {",
            "  sub @DQ by @STRNorm;",
            "  sub @SQ by @STRNorm;",
            "} normalize_inner_strings;",
            "",
        ]
    )

    # 3. Decorators (@Component) and this / super -> .dec.
    calt_lookups.append("highlight_decorators")
    lines.extend(
        [
            "# 3a. Decorators (@Ident...)",
            "lookup highlight_decorators useExtension {",
            "  sub @DecIdent @Ident' lookup to_dec;",
            f"  ignore sub @Ident {at}';",
            f"  sub {at}' lookup to_dec @IdentStart;",
            "} highlight_decorators;",
            "",
        ]
    )
    _emit_word_length_lookups(
        lines,
        calt_lookups,
        "highlight_this_super",
        THIS_SUPER_WORDS,
        "to_dec",
        g,
    )

    # 4. JS & TS Keywords -> .kw (grouped by length, longest first).
    lines.append("# 4. JS & TS Keywords")
    _emit_word_length_lookups(
        lines,
        calt_lookups,
        "highlight_kw",
        KEYWORDS,
        "to_kw",
        g,
        contextual_words=CONTEXTUAL_KEYWORDS,
        accessor_words=ACCESSOR_KEYWORDS,
    )

    # 5. Boolean & Nullish Literals -> .num (before PascalCase types so NaN/Infinity stay .num).
    lines.append("# 5. Boolean & Nullish Literals")
    _emit_word_length_lookups(
        lines,
        calt_lookups,
        "highlight_bool_null",
        BOOL_NULL_LITERALS,
        "to_num",
        g,
    )

    # 6. Numeric Literals FSM -> .num.
    calt_lookups.append("lex_numbers")
    calt_lookups.append("normalize_hex")
    lines.extend(
        [
            "# 6. Numeric Literals (42, 0xFF, 0b101, 0o755, 1_000, 3.14, .5, 1e-5, 10n)",
            "lookup lex_numbers useExtension {",
            "  # Hex literal continuation and BigInt suffix",
            "  sub @Hex @HexCont' lookup to_hex;",
            f"  ignore sub @Hex {n_glyph}' @Ident;",
            f"  sub @Hex {n_glyph}' lookup to_num;",
            "",
            "  # Decimal literal continuations: exponent, dot, separator, BigInt, digits",
            (
                f"  sub @NumDigit [{e_lower} {e_upper}]' lookup to_num "
                f"[{plus} {hyphen}]' lookup to_num @Digit;"
            ),
            f"  sub @NumDigit [{e_lower} {e_upper}]' lookup to_num @Digit;",
            f"  sub @NumDigit {period}' lookup to_num @Digit;",
            f"  sub @NumDigit {underscore}' lookup to_num @Digit;",
            f"  ignore sub @NumDigit {n_glyph}' @Ident;",
            f"  sub @NumDigit {n_glyph}' lookup to_num;",
            "  sub @NumCont @Digit' lookup to_num;",
            "",
            "  # Guard: digits preceded by an identifier char belong to the identifier (foo1, v2)",
            "  ignore sub @Ident @Digit';",
            "",
            "  # Start hex / binary / octal / leading-dot / decimal literals",
            f"  sub {zero}' lookup to_hex [{x_lower} {x_upper}]' lookup to_hex @HexDigit;",
            f"  sub {zero}' lookup to_num [{b_lower} {b_upper}]' lookup to_num @BinDigit;",
            f"  sub {zero}' lookup to_num [{o_lower} {o_upper}]' lookup to_num @OctDigit;",
            f"  ignore sub @Ident {period}' @Digit;",
            f"  ignore sub {period} {period}' @Digit;",
            f"  sub {period}' lookup to_num @Digit;",
            "  sub @Digit' lookup to_num;",
            "} lex_numbers;",
            "",
            "lookup normalize_hex useExtension {",
            "  sub @Hex by @HexNum;",
            "} normalize_hex;",
            "",
        ]
    )

    # 7. Primitive TS types & known uppercase built-in types -> .type.
    lines.append("# 7a. Primitive TS Types & Built-in Uppercase Types")
    _emit_word_length_lookups(
        lines,
        calt_lookups,
        "highlight_prim_type",
        PRIMITIVE_TYPES,
        "to_type",
        g,
        guard_call_and_colon_all=True,
    )
    _emit_word_length_lookups(
        lines,
        calt_lookups,
        "highlight_builtin_type",
        BUILTIN_UPPER_TYPES,
        "to_type",
        g,
    )

    # 7b. PascalCase types/classes/components + generic single-letter type params.
    kw_keyof = " ".join(f"{g[ord(ch)]}.kw" for ch in "keyof")
    kw_infer = " ".join(f"{g[ord(ch)]}.kw" for ch in "infer")
    kw_extends = " ".join(f"{g[ord(ch)]}.kw" for ch in "extends")
    kw_as = " ".join(f"{g[ord(ch)]}.kw" for ch in "as")
    kw_is = " ".join(f"{g[ord(ch)]}.kw" for ch in "is")

    calt_lookups.append("highlight_pascal_types")
    lines.extend(
        [
            "# 7b. PascalCase Types, Classes, Components & Generic Type Params",
            "lookup highlight_pascal_types useExtension {",
            "  sub @TypeIdent @Ident' lookup to_type;",
            f"  ignore sub @BeforeMemberDot {period} {_word_marked(g, 'NaN')};",
            f"  ignore sub @BeforeMemberDot {period} {_word_marked(g, 'Infinity')};",
            "  ignore sub @Ident @Upper';",
            "  sub @Upper' lookup to_type @Lower;",
        ]
    )
    for extra_uppers in range(1, MAX_ACRONYM_UPPERS):
        uppers = " ".join(["@Upper"] * extra_uppers)
        lines.append(f"  sub @Upper' lookup to_type {uppers} @Lower;")
    lines.extend(
        [
            "  # Remaining multi-char uppercase identifiers (e.g. MAX_RETRIES) stay plain",
            "  ignore sub @Upper' @Ident;",
            "",
            "  # Single-letter generic type parameters (<T, U, V>, a: T, keyof T, infer U)",
            f"  sub {less} @Upper' lookup to_type [{greater} {comma} {space} {equal}];",
            f"  sub {comma} {space} @Upper' lookup to_type [{greater} {comma} {space} {equal}];",
            f"  sub @TypeIdent {bracketleft} @Upper' lookup to_type {bracketright};",
            f"  sub {colon} {space} @Upper' lookup to_type {type_follow};",
            f"  sub {equal} {greater} {space} @Upper' lookup to_type {type_follow};",
            f"  sub {bar} {space} @Upper' lookup to_type {type_follow};",
            f"  sub {ampersand} {space} @Upper' lookup to_type {type_follow};",
            f"  sub {question} {space} @Upper' lookup to_type {space} {colon};",
            f"  sub @Upper' lookup to_type {space} {kw_extends};",
            f"  sub {kw_keyof} {space} @Upper' lookup to_type;",
            f"  sub {kw_infer} {space} @Upper' lookup to_type;",
            f"  sub {kw_extends} {space} @Upper' lookup to_type;",
            f"  sub {kw_as} {space} @Upper' lookup to_type;",
            f"  sub {kw_is} {space} @Upper' lookup to_type;",
            "} highlight_pascal_types;",
            "",
        ]
    )

    # 8. Function & method calls: 12-pass x 5-char right-to-left cascade (up to 60 chars).
    lines.append("# 8. Function & Method Calls (right-to-left cascade up to 60 chars)")
    for pass_idx in range(1, FN_CASCADE_PASSES + 1):
        lookup_name = f"highlight_fn_{pass_idx}"
        calt_lookups.append(lookup_name)
        lines.append(f"lookup {lookup_name} useExtension {{")
        if pass_idx == 1:
            for chunk in range(FN_CASCADE_CHUNK, 0, -1):
                chain = " ".join(["@Ident' lookup to_fn"] * chunk)
                lines.append(f"  sub {chain} {parenleft};")
            for chunk in range(FN_CASCADE_CHUNK, 0, -1):
                chain = " ".join(["@Ident' lookup to_fn"] * chunk)
                lines.append(f"  sub {chain} {question} {period} {parenleft};")
            for chunk in range(FN_CASCADE_CHUNK, 0, -1):
                chain = " ".join(["@Ident' lookup to_fn"] * chunk)
                lines.append(f"  sub {chain} {less} @TypeIdent;")
        else:
            for chunk in range(FN_CASCADE_CHUNK, 0, -1):
                chain = " ".join(["@Ident' lookup to_fn"] * chunk)
                lines.append(f"  sub {chain} @FnIdent;")
        lines.append(f"}} {lookup_name};")
        lines.append("")

    # 9. Operators & Punctuation -> .op (all remaining base operator glyphs).
    calt_lookups.append("highlight_operators")
    lines.extend(
        [
            "# 9. Operators & Punctuation",
            "lookup highlight_operators useExtension {",
            "  sub @OpBase by @OpColor;",
            "} highlight_operators;",
            "",
        ]
    )

    # Feature registration.
    lines.append("feature calt {")
    for lookup_name in calt_lookups:
        lines.append(f"  lookup {lookup_name};")
    lines.append("} calt;")
    lines.append("")

    return "\n".join(lines)
