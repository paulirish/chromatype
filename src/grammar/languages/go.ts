import type { ChainRuleSpec, GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import {
  BLOCK_COMMENT_OPEN_SUFFIX,
  DIGIT_CHARS,
  HEX_CHARS,
  HEX_TRANSIENT_SUFFIX,
  LOWER_CHARS,
  OPERATOR_CHARS,
  UPPER_CHARS,
  buildCallCascadeLookups,
  buildWordLengthLookups,
  normalizeTransientPairs,
} from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

// Go keywords from The Go Programming Language Specification
const GO_KEYWORDS: readonly string[] = [
  "fallthrough",
  "interface",
  "continue",
  "package",
  "default",
  "switch",
  "select",
  "return",
  "import",
  "struct",
  "defer",
  "break",
  "const",
  "range",
  "case",
  "chan",
  "else",
  "func",
  "goto",
  "type",
  "for",
  "map",
  "var",
  "go",
  "if",
];

// Predeclared types from the universe block
const GO_BUILTIN_TYPES: readonly string[] = [
  "complex128",
  "comparable",
  "complex64",
  "float32",
  "float64",
  "uintptr",
  "string",
  "uint16",
  "uint32",
  "uint64",
  "error",
  "int16",
  "int32",
  "int64",
  "uint8",
  "bool",
  "byte",
  "int8",
  "rune",
  "uint",
  "any",
  "int",
];

// Predeclared constants and zero value from the universe block
const GO_CONSTANTS: readonly string[] = ["false", "true", "iota", "nil"];

const GO_IDENT_START_CHARS = `${UPPER_CHARS}${LOWER_CHARS}_`;
const GO_IDENT_CHARS = `${GO_IDENT_START_CHARS}${DIGIT_CHARS}`;
const HEX_DIGIT_CHARS = "0123456789abcdefABCDEF";
const HEX_CONT_CHARS = `${HEX_DIGIT_CHARS}_`;
const BIN_DIGIT_CHARS = "01";
const OCT_DIGIT_CHARS = "01234567";

const GO_SAMPLE_CODE = `// OpenType syntax highlighting for Go — zero runtime JS
package main

import "fmt"

type FontArtifact struct {
\tName      string
\tSizeBytes int
\tOK        bool
}

func (f FontArtifact) Summary() string {
\traw := \`bytes: %d\`
\treturn fmt.Sprintf("%s -> "+raw+" (%.1f KB)", f.Name, f.SizeBytes, float64(f.SizeBytes)/1024.0)
}

func main() {
\tscale := 0x1p-2 + 2i
\tf := FontArtifact{Name: "Mono", SizeBytes: 105_472, OK: scale != 0}
\tif f.OK && f.Name != "" {
\t\tfmt.Println(f.Summary())
\t}
}`;

function buildGoLexLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; names: string[] } {
  const lexAll = atlas.lexAllGids;
  const lc = lexAll.map((g) => atlas.variantGid(g, "_lc")); // // line comment
  const bc = lexAll.map((g) => atlas.variantGid(g, "_bc")); // /* ... */ comment
  const bcOpen = atlas.charVariant("*", BLOCK_COMMENT_OPEN_SUFFIX);
  const inBc = [...bc, bcOpen];
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq")); // "..." interpreted string
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq")); // '...' rune literal
  const bt = lexAll.map((g) => atlas.variantGid(g, "_bt")); // `...` raw string (no escapes)

  const slash: GlyphSet = [atlas.charGid("/")];
  const asterisk: GlyphSet = [atlas.charGid("*")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const grave: GlyphSet = [atlas.charGid("`")];
  const backslash: GlyphSet = [atlas.charGid("\\")];

  const rules: ChainRuleSpec[] = [
    // Active // line comment
    { backtrack: [lc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_lc" }] },
    // Active /* ... */ general comment
    {
      backtrack: [inBc],
      input: [asterisk, slash],
      actions: [
        { sequenceIndex: 0, lookupName: "to_cmt" },
        { sequenceIndex: 1, lookupName: "to_cmt" },
      ],
    },
    { backtrack: [inBc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bc" }] },
    // Active "..." interpreted string literal (supports backslash escapes)
    {
      backtrack: [dq],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_dq" },
        { sequenceIndex: 1, lookupName: "to_dq" },
      ],
    },
    { backtrack: [dq], input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_str" }] },
    { backtrack: [dq], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
    // Active '...' rune literal (supports backslash escapes)
    {
      backtrack: [sq],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_sq" },
        { sequenceIndex: 1, lookupName: "to_sq" },
      ],
    },
    { backtrack: [sq], input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_str" }] },
    { backtrack: [sq], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },
    // Active `...` raw string literal (backslashes have NO special meaning in Go)
    { backtrack: [bt], input: [grave], actions: [{ sequenceIndex: 0, lookupName: "to_str" }] },
    { backtrack: [bt], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },
    // Ground-state entries
    {
      input: [slash, slash],
      actions: [
        { sequenceIndex: 0, lookupName: "to_lc" },
        { sequenceIndex: 1, lookupName: "to_lc" },
      ],
    },
    {
      input: [slash, asterisk],
      actions: [
        { sequenceIndex: 0, lookupName: "to_bc" },
        { sequenceIndex: 1, lookupName: "to_bc_open" },
      ],
    },
    { input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
    { input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },
    { input: [grave], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },
  ];

  const lexMain: GsubLookupSpec = { kind: "chain", name: "go_lex_main", rules };
  const normalizeLex: GsubLookupSpec = {
    kind: "single",
    name: "go_normalize_lex",
    pairs: [
      ...normalizeTransientPairs(atlas, "_lc", "cmt"),
      ...normalizeTransientPairs(atlas, "_bc", "cmt"),
      [bcOpen, atlas.charVariant("*", "cmt")],
      ...normalizeTransientPairs(atlas, "_dq", "str"),
      ...normalizeTransientPairs(atlas, "_sq", "str"),
      ...normalizeTransientPairs(atlas, "_bt", "str"),
    ],
  };

  return { lookups: [lexMain, normalizeLex], names: [lexMain.name, normalizeLex.name] };
}

function buildGoNumberLookups(
  atlas: GlyphAtlas,
  ident: GlyphSet,
): { lookups: GsubLookupSpec[]; names: string[] } {
  const digits = atlas.charsGids(DIGIT_CHARS);
  const binDigits = atlas.charsGids(BIN_DIGIT_CHARS);
  const octDigits = atlas.charsGids(OCT_DIGIT_CHARS);
  const hexDigits = atlas.charsGids(HEX_DIGIT_CHARS);
  const hexCont = atlas.charsGids(HEX_CONT_CHARS);
  const hex = atlas.charsGids(HEX_CHARS, HEX_TRANSIENT_SUFFIX);
  const hexDot = atlas.charVariant(".", HEX_TRANSIENT_SUFFIX);
  const hexState = [...hex, hexDot];
  const hexNum = atlas.charsGids(HEX_CHARS, "num");
  const numDot = atlas.charVariant(".", "num");

  const numDigits = atlas.charsGids(DIGIT_CHARS, "num");
  const numDigitsOrDot: GlyphSet = [...numDigits, numDot];
  const numCont: GlyphSet = atlas.charsGids(`${DIGIT_CHARS}._eEpP+-bBoO`, "num");

  const zero: GlyphSet = [atlas.charGid("0")];
  const period: GlyphSet = [atlas.charGid(".")];
  const underscore: GlyphSet = [atlas.charGid("_")];
  const xGlyphs: GlyphSet = [atlas.charGid("x"), atlas.charGid("X")];
  const bGlyphs: GlyphSet = [atlas.charGid("b"), atlas.charGid("B")];
  const oGlyphs: GlyphSet = [atlas.charGid("o"), atlas.charGid("O")];
  const expGlyphs: GlyphSet = [atlas.charGid("e"), atlas.charGid("E")];
  const hexExpGlyphs: GlyphSet = [atlas.charGid("p"), atlas.charGid("P")];
  const signGlyphs: GlyphSet = [atlas.charGid("+"), atlas.charGid("-")];
  const imagGlyph: GlyphSet = [atlas.charGid("i")];

  const lexNumbers: GsubLookupSpec = {
    kind: "chain",
    name: "go_lex_numbers",
    rules: [
      // Hex float exponent: p/P [+-] decimal_digits (switches to decimal .num state)
      {
        backtrack: [hexState],
        input: [hexExpGlyphs, signGlyphs],
        lookahead: [digits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      {
        backtrack: [hexState],
        input: [hexExpGlyphs],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      // Hex mantissa radix point (e.g. 0x2.p10, 0x1.Fp+0, 0X.8p-0)
      {
        backtrack: [hex],
        input: [period],
        lookahead: [[...hexDigits, ...hexExpGlyphs]],
        actions: [{ sequenceIndex: 0, lookupName: "go_to_hex_dot" }],
      },
      // Hex digits / underscores inside hex literal (including after hex radix point)
      {
        backtrack: [hexState],
        input: [hexCont],
        actions: [{ sequenceIndex: 0, lookupName: "to_hex" }],
      },
      // Imaginary suffix 'i' after hex literal (e.g. 0xabci)
      { backtrack: [hex], input: [imagGlyph], lookahead: [ident], actions: [] },
      {
        backtrack: [hex],
        input: [imagGlyph],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },

      // Decimal exponent: e/E [+-] decimal_digits (allows 1e6 and 1.e+0)
      {
        backtrack: [numDigitsOrDot],
        input: [expGlyphs, signGlyphs],
        lookahead: [digits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      {
        backtrack: [numDigitsOrDot],
        input: [expGlyphs],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      // Decimal point (Go allows trailing dot like 0. or 1_5. and 0.i or 1.e+0)
      {
        backtrack: [numDigits],
        input: [period],
        lookahead: [period],
        actions: [],
      },
      {
        backtrack: [numDigits],
        input: [period],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      // Digit separator underscore (e.g. 1_000, 0b_10, 0o_77, 0_600)
      {
        backtrack: [numCont],
        input: [underscore],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      // Imaginary suffix 'i' after decimal / float / binary / octal literal (e.g. 2i, 0.i, 0o123i)
      {
        backtrack: [numDigitsOrDot],
        input: [imagGlyph],
        lookahead: [ident],
        actions: [],
      },
      {
        backtrack: [numDigitsOrDot],
        input: [imagGlyph],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      // Continue decimal / binary / octal / exponent digits
      {
        backtrack: [numCont],
        input: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },

      // Guard digits inside identifiers
      { backtrack: [ident], input: [digits], actions: [] },

      // Hex literal starts: 0x/0X followed by hex digit, '_', or '.'
      {
        input: [zero, xGlyphs],
        lookahead: [[...hexDigits, ...underscore, ...period]],
        actions: [
          { sequenceIndex: 0, lookupName: "to_hex" },
          { sequenceIndex: 1, lookupName: "to_hex" },
        ],
      },
      // Binary literal starts: 0b/0B followed by binary digit or '_'
      {
        input: [zero, bGlyphs],
        lookahead: [[...binDigits, ...underscore]],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      // Octal literal starts: 0o/0O followed by octal digit or '_'
      {
        input: [zero, oGlyphs],
        lookahead: [[...octDigits, ...underscore]],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      // Leading-dot decimal float: .25, .12345E+5 (guard ident.1 and ..1)
      { backtrack: [ident], input: [period], lookahead: [digits], actions: [] },
      { backtrack: [period], input: [period], lookahead: [digits], actions: [] },
      {
        input: [period],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      // Decimal integer start
      { input: [digits], actions: [{ sequenceIndex: 0, lookupName: "to_num" }] },
    ],
  };

  const toHexDot: GsubLookupSpec = {
    kind: "single",
    name: "go_to_hex_dot",
    pairs: [[atlas.charGid("."), hexDot]],
  };

  const normalizeHex: GsubLookupSpec = {
    kind: "single",
    name: "go_normalize_hex",
    pairs: [...hex.map((g, i) => [g, hexNum[i] ?? g] as [number, number]), [hexDot, numDot]],
  };

  return {
    lookups: [toHexDot, lexNumbers, normalizeHex],
    names: [lexNumbers.name, normalizeHex.name],
  };
}

const kwWord = (atlas: GlyphAtlas, word: string): GlyphSet[] =>
  [...word].map((ch) => [atlas.charVariant(ch, "kw")]);

function buildGoFunctionLookups(
  atlas: GlyphAtlas,
  ident: GlyphSet,
): { lookups: GsubLookupSpec[]; names: string[] } {
  const identStart = atlas.charsGids(GO_IDENT_START_CHARS);
  const space: GlyphSet = [atlas.charGid(" ")];
  const kwFunc = kwWord(atlas, "func");
  const fnIdent = atlas.charsGids(GO_IDENT_CHARS, "fn");

  // Highlight `func <name>` (including generic `func Map[T any](...)`)
  const funcDeclNames: GsubLookupSpec = {
    kind: "chain",
    name: "go_func_decl_names",
    rules: [
      {
        backtrack: [...kwFunc, space],
        input: [identStart],
        actions: [{ sequenceIndex: 0, lookupName: "to_fn" }],
      },
      {
        backtrack: [fnIdent],
        input: [ident],
        actions: [{ sequenceIndex: 0, lookupName: "to_fn" }],
      },
    ],
  };

  // Highlight function & method calls `<name>(` up to 40 chars
  const calls = buildCallCascadeLookups({
    atlas,
    prefix: "go_calls",
    identChars: GO_IDENT_CHARS,
  });

  return {
    lookups: [funcDeclNames, ...calls.lookups],
    names: [funcDeclNames.name, ...calls.names],
  };
}

function buildGoTypeLookups(
  atlas: GlyphAtlas,
  ident: GlyphSet,
): { lookups: GsubLookupSpec[]; names: string[] } {
  const identStart = atlas.charsGids(GO_IDENT_START_CHARS);
  const upper = atlas.charsGids(UPPER_CHARS);
  const typeIdent = atlas.charsGids(GO_IDENT_CHARS, "type");
  const fnIdent = atlas.charsGids(GO_IDENT_CHARS, "fn");
  const space: GlyphSet = [atlas.charGid(" ")];
  const asterisk: GlyphSet = [atlas.charGid("*")];
  const ampersand: GlyphSet = [atlas.charGid("&")];
  const period: GlyphSet = [atlas.charGid(".")];
  const bracketLeft: GlyphSet = [atlas.charGid("[")];
  const bracketRight: GlyphSet = [atlas.charGid("]")];
  const braceLeft: GlyphSet = [atlas.charGid("{")];
  const parenLeft: GlyphSet = [atlas.charGid("(")];
  const parenRight: GlyphSet = [atlas.charGid(")")];
  const comma: GlyphSet = [atlas.charGid(",")];
  const lt: GlyphSet = [atlas.charGid("<")];
  const minus: GlyphSet = [atlas.charGid("-")];

  const kwType = kwWord(atlas, "type");
  const kwReturn = kwWord(atlas, "return");
  const kwFunc = kwWord(atlas, "func");
  const kwMap = kwWord(atlas, "map");
  const kwChan = kwWord(atlas, "chan");

  const contextTypes: GsubLookupSpec = {
    kind: "chain",
    name: "go_context_types",
    rules: [
      // Continue already-colored type identifier
      {
        backtrack: [typeIdent],
        input: [ident],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // `type <Name>` declaration
      {
        backtrack: [...kwType, space],
        input: [identStart],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // `map[<KeyType>]` (restricted to uppercase-initial so package prefixes like `map[time.Time]V` stay plain)
      {
        backtrack: [...kwMap, bracketLeft],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Slice/array/map element type: `[]T`, `[N]T`, `map[K]V` (no space after `]`)
      {
        backtrack: [bracketRight],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Channel element type: `chan T`, `chan<- T`
      {
        backtrack: [...kwChan, space],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [...kwChan, lt, minus, space],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Variadic parameter type: `...T`
      {
        backtrack: [period, period, period],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Unqualified type assertion: `v.(FontArtifact)`
      {
        backtrack: [period, parenLeft],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Pointer types: `*FontArtifact` after space, `(`, or `]` (e.g. `[]*T`, `(f *T)`, `, *T`, `) *T`)
      {
        backtrack: [space, asterisk],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [parenLeft, asterisk],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [bracketRight, asterisk],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Address-of composite literals: `return &CacheStore[K, V]{}`, `(&T{})`, `, &T{}`
      // Scoped to non-bitwise-AND contexts so `a & FlagMask` stays plain.
      {
        backtrack: [...kwReturn, space, ampersand],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [parenLeft, ampersand],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [braceLeft, ampersand],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [comma, space, ampersand],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Return types after parameter list: `) Result`, `) T {`, `) (FontArtifact, error)`
      // Method names (`func (f T) Summary()`) are already colored `.fn` before this pass.
      {
        backtrack: [parenRight, space, parenLeft],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [parenRight, space],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Unnamed uppercase parameter types in function types: `func(T) R`, `func(Context) error`
      {
        backtrack: [...kwFunc, parenLeft],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Generic type parameters & arguments: `CacheStore[K, V]`, `NewCacheStore[K comparable, V any]`
      {
        backtrack: [typeIdent, bracketLeft],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [fnIdent, bracketLeft],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        backtrack: [typeIdent, comma, space],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Type constraints & type aliases: `[T Numeric]`, `type MyID UserID`
      {
        backtrack: [typeIdent, space],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      // Declaration types after identifier + space: `(f FontArtifact)`, `(key K)`, `var total T`
      // Restricted to uppercase-initial so package prefixes (`ctx context.Context`) stay plain.
      {
        backtrack: [ident, space],
        input: [upper],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
    ],
  };

  // Composite literals: `<Type>{...}` (no space before `{`, up to 40 chars)
  const composite = buildCallCascadeLookups({
    atlas,
    prefix: "go_composite_types",
    identChars: GO_IDENT_CHARS,
    triggerChar: "{",
    targetLookup: "to_type",
    targetBucket: "type",
  });

  return {
    lookups: [contextTypes, ...composite.lookups],
    names: [contextTypes.name, ...composite.names],
  };
}

export const GO_GRAMMAR: LanguageGrammar = {
  id: "go",
  name: "Go",
  shortName: "Go",
  sampleCode: GO_SAMPLE_CODE,
  extraSingleCharStates: [{ char: ".", suffix: HEX_TRANSIENT_SUFFIX }],
  buildLookups(atlas: GlyphAtlas) {
    const lookups: GsubLookupSpec[] = [];
    const featureLookups: string[] = [];

    const ident = atlas.charsGids(GO_IDENT_CHARS);
    const beforeMemberDot: GlyphSet = [
      ...ident,
      ...atlas.charsGids(GO_IDENT_CHARS, "type"),
      atlas.charGid(")"),
      atlas.charGid("]"),
    ];

    // 1. Comments (//, /* */), interpreted strings ("..."), runes ('...'), raw strings (`...`)
    const lex = buildGoLexLookups(atlas);
    lookups.push(...lex.lookups);
    featureLookups.push(...lex.names);

    // Mark adjacent identifier glyphs UNSAFE_TO_BREAK for incremental <textarea> shaping
    featureLookups.push("mark_ident_unsafe");

    // 2. Keywords -> .kw
    const kw = buildWordLengthLookups({
      atlas,
      prefix: "go_kw",
      words: GO_KEYWORDS,
      targetLookup: "to_kw",
      identSet: ident,
      beforeMemberDot,
      guardMemberDot: true,
    });
    lookups.push(...kw.lookups);
    featureLookups.push(...kw.lookupNames);

    // 3. Predeclared constants (true, false, iota, nil) -> .num
    const constants = buildWordLengthLookups({
      atlas,
      prefix: "go_const",
      words: GO_CONSTANTS,
      targetLookup: "to_num",
      identSet: ident,
      beforeMemberDot,
      guardMemberDot: true,
    });
    lookups.push(...constants.lookups);
    featureLookups.push(...constants.lookupNames);

    // 4. Predeclared types -> .type
    const builtinTypes = buildWordLengthLookups({
      atlas,
      prefix: "go_types",
      words: GO_BUILTIN_TYPES,
      targetLookup: "to_type",
      identSet: ident,
      beforeMemberDot,
      guardMemberDot: true,
    });
    lookups.push(...builtinTypes.lookups);
    featureLookups.push(...builtinTypes.lookupNames);

    // 5. Numeric literals (int, binary, octal, hex, float, hex float, imaginary) -> .num
    const nums = buildGoNumberLookups(atlas, ident);
    lookups.push(...nums.lookups);
    featureLookups.push(...nums.names);

    // 6. Function declarations (`func Foo`) and calls (`foo(`) -> .fn
    const fns = buildGoFunctionLookups(atlas, ident);
    lookups.push(...fns.lookups);
    featureLookups.push(...fns.names);

    // 7. Syntax-aware Go types (`type T`, `[]T`, `map[K]V`, `chan T`, `...T`, `*T`, `x T`, `T{}`) -> .type
    const types = buildGoTypeLookups(atlas, ident);
    lookups.push(...types.lookups);
    featureLookups.push(...types.names);

    // 8. Operators & punctuation -> .op
    const opBase = atlas.charsGids(OPERATOR_CHARS);
    const opColor = atlas.charsGids(OPERATOR_CHARS, "op");
    const ops: GsubLookupSpec = {
      kind: "single",
      name: "go_ops",
      pairs: opBase.map((g, i) => [g, opColor[i] ?? g]),
    };
    lookups.push(ops);
    featureLookups.push(ops.name);

    return { lookups, featureLookups };
  },
};
