import type { ChainRuleSpec, GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import {
  DIGIT_CHARS,
  HEX_CHARS,
  HEX_TRANSIENT_SUFFIX,
  IDENT_CHARS,
  IDENT_START_CHARS,
  LOWER_CHARS,
  OPERATOR_CHARS,
  UPPER_CHARS,
  buildCallLookaheadLookup,
  buildWordLengthLookups,
  normalizeTransientPairs,
} from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

const PY_KEYWORDS: readonly string[] = [
  "nonlocal",
  "continue",
  "finally",
  "lambda",
  "import",
  "global",
  "return",
  "except",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "match",
  "raise",
  "while",
  "yield",
  "case",
  "elif",
  "else",
  "from",
  "pass",
  "with",
  "and",
  "def",
  "del",
  "for",
  "not",
  "try",
  "as",
  "if",
  "in",
  "is",
  "or",
];

const PY_CONTEXTUAL_KEYWORDS: ReadonlySet<string> = new Set(["match", "case"]);

const PY_BOOL_NONE_LITERALS: readonly string[] = ["False", "True", "None"];

const PY_SPECIAL_VARS: readonly string[] = ["self", "cls"];

const PY_BUILTIN_TYPES: readonly string[] = [
  "memoryview",
  "bytearray",
  "frozenset",
  "complex",
  "object",
  "bytes",
  "float",
  "range",
  "slice",
  "tuple",
  "bool",
  "dict",
  "list",
  "int",
  "set",
  "str",
];

const PY_IDENT_START_CHARS = `${UPPER_CHARS}${LOWER_CHARS}_`;
const PY_IDENT_CHARS = `${PY_IDENT_START_CHARS}${DIGIT_CHARS}`;
const PY_STRING_PREFIX_SINGLE = "fFrRbBuU";
const PY_STRING_PREFIX_DOUBLE: readonly string[] = [
  "fr",
  "rf",
  "br",
  "rb",
  "FR",
  "RF",
  "BR",
  "RB",
  "fR",
  "rF",
  "Fr",
  "Rf",
  "bR",
  "rB",
  "Br",
  "Rb",
];

const PY_SAMPLE_CODE = `# OpenType syntax highlighting for Python — zero runtime JS
from dataclasses import dataclass

@dataclass(frozen=True)
class FontArtifact:
    family_name: str
    size_bytes: int
    ok: bool = True

    def summary(self) -> str:
        return f"{self.family_name}: {round(self.size_bytes / 1024.0, 1)} KB"`;

function buildPyLexLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; names: string[] } {
  const lexAll = atlas.lexAllGids;
  const lc = lexAll.map((g) => atlas.variantGid(g, "_lc"));
  const bc = lexAll.map((g) => atlas.variantGid(g, "_bc")); // triple double-quote """
  const bt = lexAll.map((g) => atlas.variantGid(g, "_bt")); // triple single-quote '''
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq")); // double quote "..."
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq")); // single quote '...'
  const te = lexAll.map((g) => atlas.variantGid(g, "_te")); // f-string "..." or '...'

  const hash: GlyphSet = [atlas.charGid("#")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const backslash: GlyphSet = [atlas.charGid("\\")];
  const braceLeft: GlyphSet = [atlas.charGid("{")];
  const braceRight: GlyphSet = [atlas.charGid("}")];
  const opBraceLeft = atlas.charVariant("{", "op");
  const opBraceRight = atlas.charVariant("}", "op");
  const fPrev: GlyphSet = [...te, opBraceLeft, opBraceRight];
  const ident = atlas.charsGids(PY_IDENT_CHARS);

  const fPrefixChars: GlyphSet = [atlas.charGid("f"), atlas.charGid("F")];
  const nonFPrefixChars: GlyphSet = atlas.charsGids("rRbBuU");
  const allPrefixSingle = atlas.charsGids(PY_STRING_PREFIX_SINGLE);

  const rules: ChainRuleSpec[] = [
    // 1. Inside # line comment
    { backtrack: [lc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_lc" }] },

    // 2. Inside single-line triple double-quoted string """..."""
    {
      backtrack: [bc],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_bc" },
        { sequenceIndex: 1, lookupName: "to_bc" },
      ],
    },
    {
      backtrack: [bc],
      input: [quoteDbl, quoteDbl, quoteDbl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_str" },
        { sequenceIndex: 2, lookupName: "to_str" },
      ],
    },
    { backtrack: [bc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bc" }] },

    // 3. Inside single-line triple single-quoted string '''...'''
    {
      backtrack: [bt],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_bt" },
        { sequenceIndex: 1, lookupName: "to_bt" },
      ],
    },
    {
      backtrack: [bt],
      input: [quoteSgl, quoteSgl, quoteSgl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_str" },
        { sequenceIndex: 2, lookupName: "to_str" },
      ],
    },
    { backtrack: [bt], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },

    // 4. Inside double-quoted f-string f"..." (braces colored op like Pierre punctuation.special)
    {
      backtrack: [fPrev],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_te" },
        { sequenceIndex: 1, lookupName: "to_te" },
      ],
    },
    {
      backtrack: [fPrev],
      input: [braceLeft, braceLeft],
      actions: [
        { sequenceIndex: 0, lookupName: "to_te" },
        { sequenceIndex: 1, lookupName: "to_te" },
      ],
    },
    {
      backtrack: [fPrev],
      input: [braceRight, braceRight],
      actions: [
        { sequenceIndex: 0, lookupName: "to_te" },
        { sequenceIndex: 1, lookupName: "to_te" },
      ],
    },
    {
      backtrack: [fPrev],
      input: [braceLeft],
      actions: [{ sequenceIndex: 0, lookupName: "to_op" }],
    },
    {
      backtrack: [fPrev],
      input: [braceRight],
      actions: [{ sequenceIndex: 0, lookupName: "to_op" }],
    },
    {
      backtrack: [fPrev],
      input: [quoteDbl],
      actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
    },
    { backtrack: [fPrev], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_te" }] },

    // 5. Inside regular double-quoted string "..."
    {
      backtrack: [dq],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_dq" },
        { sequenceIndex: 1, lookupName: "to_dq" },
      ],
    },
    {
      backtrack: [dq],
      input: [quoteDbl],
      actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
    },
    { backtrack: [dq], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },

    // 6. Inside regular single-quoted string '...'
    {
      backtrack: [sq],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_sq" },
        { sequenceIndex: 1, lookupName: "to_sq" },
      ],
    },
    {
      backtrack: [sq],
      input: [quoteSgl],
      actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
    },
    { backtrack: [sq], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },

    // 7. Entry triggers: # comment
    { input: [hash], actions: [{ sequenceIndex: 0, lookupName: "to_lc" }] },

    // 8. Entry triggers: 2-char string prefixes (fr"...", rf"...", br"...", rb"...")
    ...PY_STRING_PREFIX_DOUBLE.flatMap((pair): ChainRuleSpec[] => {
      const c0: GlyphSet = [atlas.charGid(pair[0] ?? "f")];
      const c1: GlyphSet = [atlas.charGid(pair[1] ?? "r")];
      const isF = pair.toLowerCase().includes("f");
      const dqTarget = isF ? "to_te" : "to_dq";
      return [
        { backtrack: [ident], input: [c0, c1, quoteDbl], actions: [] },
        { backtrack: [ident], input: [c0, c1, quoteSgl], actions: [] },
        {
          input: [c0, c1, quoteDbl, quoteDbl, quoteDbl],
          actions: [
            { sequenceIndex: 0, lookupName: "to_str" },
            { sequenceIndex: 1, lookupName: "to_str" },
            { sequenceIndex: 2, lookupName: "to_str" },
            { sequenceIndex: 3, lookupName: "to_str" },
            { sequenceIndex: 4, lookupName: "to_bc" },
          ],
        },
        {
          input: [c0, c1, quoteSgl, quoteSgl, quoteSgl],
          actions: [
            { sequenceIndex: 0, lookupName: "to_str" },
            { sequenceIndex: 1, lookupName: "to_str" },
            { sequenceIndex: 2, lookupName: "to_str" },
            { sequenceIndex: 3, lookupName: "to_str" },
            { sequenceIndex: 4, lookupName: "to_bt" },
          ],
        },
        {
          input: [c0, c1, quoteDbl],
          actions: [
            { sequenceIndex: 0, lookupName: "to_str" },
            { sequenceIndex: 1, lookupName: "to_str" },
            { sequenceIndex: 2, lookupName: dqTarget },
          ],
        },
        {
          input: [c0, c1, quoteSgl],
          actions: [
            { sequenceIndex: 0, lookupName: "to_str" },
            { sequenceIndex: 1, lookupName: "to_str" },
            { sequenceIndex: 2, lookupName: "to_sq" },
          ],
        },
      ];
    }),

    // 9. Entry triggers: 1-char string prefixes (f"...", r"...", b"...", u"...")
    { backtrack: [ident], input: [allPrefixSingle, quoteDbl], actions: [] },
    { backtrack: [ident], input: [allPrefixSingle, quoteSgl], actions: [] },
    {
      input: [allPrefixSingle, quoteDbl, quoteDbl, quoteDbl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_str" },
        { sequenceIndex: 2, lookupName: "to_str" },
        { sequenceIndex: 3, lookupName: "to_bc" },
      ],
    },
    {
      input: [allPrefixSingle, quoteSgl, quoteSgl, quoteSgl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_str" },
        { sequenceIndex: 2, lookupName: "to_str" },
        { sequenceIndex: 3, lookupName: "to_bt" },
      ],
    },
    {
      input: [fPrefixChars, quoteDbl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_te" },
      ],
    },
    {
      input: [nonFPrefixChars, quoteDbl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_dq" },
      ],
    },
    {
      input: [allPrefixSingle, quoteSgl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_sq" },
      ],
    },

    // 10. Entry triggers: unprefixed triple & single strings
    {
      input: [quoteDbl, quoteDbl, quoteDbl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_str" },
        { sequenceIndex: 2, lookupName: "to_bc" },
      ],
    },
    {
      input: [quoteSgl, quoteSgl, quoteSgl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_str" },
        { sequenceIndex: 1, lookupName: "to_str" },
        { sequenceIndex: 2, lookupName: "to_bt" },
      ],
    },
    { input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
    { input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },
  ];

  const lexMain: GsubLookupSpec = { kind: "chain", name: "py_lex_main", rules };

  const normalizeLex: GsubLookupSpec = {
    kind: "single",
    name: "py_normalize_lex",
    pairs: [
      ...normalizeTransientPairs(atlas, "_lc", "cmt"),
      ...normalizeTransientPairs(atlas, "_bc", "str"),
      ...normalizeTransientPairs(atlas, "_bt", "str"),
      ...normalizeTransientPairs(atlas, "_dq", "str"),
      ...normalizeTransientPairs(atlas, "_sq", "str"),
      ...normalizeTransientPairs(atlas, "_te", "str"),
    ],
  };

  return { lookups: [lexMain, normalizeLex], names: [lexMain.name, normalizeLex.name] };
}

function buildPyNumberLookups(
  atlas: GlyphAtlas,
  ident: GlyphSet,
): { lookups: GsubLookupSpec[]; names: string[] } {
  const digits = atlas.charsGids(DIGIT_CHARS);
  const numDigits = atlas.charsGids(DIGIT_CHARS, "num");
  const numUnderscore = atlas.charVariant("_", "num");
  const numDot = atlas.charVariant(".", "num");
  const numE = [atlas.charVariant("e", "num"), atlas.charVariant("E", "num")];
  const numPlus = atlas.charVariant("+", "num");
  const numMinus = atlas.charVariant("-", "num");
  const numCont: GlyphSet = [...numDigits, numUnderscore, numDot, ...numE, numPlus, numMinus];
  const hexState = atlas.charsGids(HEX_CHARS, HEX_TRANSIENT_SUFFIX);
  const hexDigits = atlas.charsGids("0123456789abcdefABCDEF");
  const hexCont: GlyphSet = [...hexDigits, atlas.charGid("_")];
  const zero: GlyphSet = [atlas.charGid("0")];
  const xGlyphs: GlyphSet = [atlas.charGid("x"), atlas.charGid("X")];
  const binOctGlyphs: GlyphSet = [
    atlas.charGid("b"),
    atlas.charGid("B"),
    atlas.charGid("o"),
    atlas.charGid("O"),
  ];
  const expGlyphs: GlyphSet = [atlas.charGid("e"), atlas.charGid("E")];
  const signGlyphs: GlyphSet = [atlas.charGid("+"), atlas.charGid("-")];
  const underscore: GlyphSet = [atlas.charGid("_")];
  const period: GlyphSet = [atlas.charGid(".")];
  const numSuffix: GlyphSet = [atlas.charGid("j"), atlas.charGid("J")];
  const nonDigitIdent = atlas.charsGids(PY_IDENT_START_CHARS);

  const lexNumbers: GsubLookupSpec = {
    kind: "chain",
    name: "py_lex_numbers",
    rules: [
      {
        backtrack: [hexState],
        input: [hexCont],
        actions: [{ sequenceIndex: 0, lookupName: "to_hex" }],
      },
      { backtrack: [ident], input: [zero, xGlyphs], actions: [] },
      {
        input: [zero, xGlyphs],
        lookahead: [hexDigits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_hex" },
          { sequenceIndex: 1, lookupName: "to_hex" },
        ],
      },
      { backtrack: [ident], input: [zero, binOctGlyphs], actions: [] },
      {
        input: [zero, binOctGlyphs],
        lookahead: [digits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      {
        backtrack: [numDigits],
        input: [expGlyphs, signGlyphs],
        lookahead: [digits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      {
        backtrack: [numDigits],
        input: [expGlyphs],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [numDigits],
        input: [period],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [numDigits],
        input: [underscore],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [numCont],
        input: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [numDigits],
        input: [numSuffix],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      { backtrack: [ident], input: [period, digits], actions: [] },
      {
        input: [period, digits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      { backtrack: [nonDigitIdent], input: [digits], actions: [] },
      { input: [digits], actions: [{ sequenceIndex: 0, lookupName: "to_num" }] },
    ],
  };

  const normalizeHex: GsubLookupSpec = {
    kind: "single",
    name: "py_normalize_hex",
    pairs: hexState.map((g, i) => [g, atlas.charsGids(HEX_CHARS, "num")[i] ?? g]),
  };

  return { lookups: [lexNumbers, normalizeHex], names: [lexNumbers.name, normalizeHex.name] };
}

function buildPyPascalAndGenericLookup(atlas: GlyphAtlas, ident: GlyphSet): GsubLookupSpec {
  const upper = atlas.charsGids(UPPER_CHARS);
  const lower = atlas.charsGids(LOWER_CHARS);
  const identStart = atlas.charsGids(PY_IDENT_START_CHARS);
  const typeIdent = atlas.charsGids(PY_IDENT_CHARS, "type");
  const period: GlyphSet = [atlas.charGid(".")];
  const space: GlyphSet = [atlas.charGid(" ")];
  const bracketLeft: GlyphSet = [atlas.charGid("[")];
  const bracketRight: GlyphSet = [atlas.charGid("]")];
  const comma: GlyphSet = [atlas.charGid(",")];
  const colon: GlyphSet = [atlas.charGid(":")];
  const parenRight: GlyphSet = [atlas.charGid(")")];
  const gt: GlyphSet = [atlas.charGid(">")];
  const pipe: GlyphSet = [atlas.charGid("|")];

  const rules: ChainRuleSpec[] = [
    // Continue already-colored type identifier
    {
      backtrack: [typeIdent],
      input: [ident],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
  ];

  // PascalCase: starts with A-Z and has a lowercase letter within first 5 chars (skips SCREAMING_SNAKE)
  for (let prefixLen = 0; prefixLen <= 4; prefixLen += 1) {
    const input: GlyphSet[] = [upper];
    for (let k = 0; k < prefixLen; k += 1) {
      input.push(ident);
    }
    input.push(lower);
    rules.push({ backtrack: [ident], input, actions: [] });
    rules.push({
      input,
      actions: input.map((_, idx) => ({ sequenceIndex: idx, lookupName: "to_type" })),
    });
  }

  // Single-letter generic type parameter (e.g. Generic[T], Optional[T], dict[str, T], -> T)
  const genericPrefix: GlyphSet = [...bracketLeft, ...comma, ...colon, ...gt, ...pipe];
  rules.push(
    { backtrack: [ident], input: [upper], actions: [] },
    { input: [upper], lookahead: [ident], actions: [] },
    { backtrack: [identStart, period], input: [upper], actions: [] },
    {
      backtrack: [genericPrefix],
      input: [upper],
      lookahead: [[...bracketRight, ...comma, ...parenRight, ...colon, ...space]],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [genericPrefix, space],
      input: [upper],
      lookahead: [[...bracketRight, ...comma, ...parenRight, ...colon, ...space]],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
  );

  return { kind: "chain", name: "py_pascal_types", rules };
}

function buildPyFunctionAndDecoratorLookups(
  atlas: GlyphAtlas,
  ident: GlyphSet,
): { lookups: GsubLookupSpec[]; names: string[] } {
  const identStart = atlas.charsGids(PY_IDENT_START_CHARS);
  const decIdent = [atlas.charVariant("@", "dec"), ...atlas.charsGids(PY_IDENT_CHARS, "dec")];
  const at: GlyphSet = [atlas.charGid("@")];
  const space: GlyphSet = [atlas.charGid(" ")];

  const decorators: GsubLookupSpec = {
    kind: "chain",
    name: "py_decorators",
    rules: [
      {
        backtrack: [decIdent],
        input: [ident],
        actions: [{ sequenceIndex: 0, lookupName: "to_dec" }],
      },
      {
        input: [at, identStart],
        actions: [
          { sequenceIndex: 0, lookupName: "to_dec" },
          { sequenceIndex: 1, lookupName: "to_dec" },
        ],
      },
    ],
  };

  // Highlight `def <name>` (even without lookahead limit) AND `<name>(` up to 24 chars
  const kwDef: GlyphSet[] = [
    [atlas.charVariant("d", "kw")],
    [atlas.charVariant("e", "kw")],
    [atlas.charVariant("f", "kw")],
  ];
  const fnIdent = atlas.charsGids(PY_IDENT_CHARS, "fn");

  const defNames: GsubLookupSpec = {
    kind: "chain",
    name: "py_def_names",
    rules: [
      {
        backtrack: [...kwDef, space],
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

  const calls = buildCallLookaheadLookup({
    atlas,
    name: "py_calls",
    identStartChars: PY_IDENT_START_CHARS,
    identChars: PY_IDENT_CHARS,
  });

  return {
    lookups: [decorators, defNames, calls],
    names: [decorators.name, defNames.name, calls.name],
  };
}

export const PYTHON_GRAMMAR: LanguageGrammar = {
  id: "python",
  name: "Python",
  shortName: "Python",
  sampleCode: PY_SAMPLE_CODE,
  buildLookups(atlas: GlyphAtlas) {
    const lookups: GsubLookupSpec[] = [];
    const featureLookups: string[] = [];

    const ident = atlas.charsGids(PY_IDENT_CHARS);
    const beforeMemberDot: GlyphSet = [
      ...ident,
      ...atlas.charsGids(IDENT_CHARS, "dec"),
      ...atlas.charsGids(IDENT_START_CHARS, "type"),
      atlas.charGid(")"),
      atlas.charGid("]"),
    ];

    const lex = buildPyLexLookups(atlas);
    lookups.push(...lex.lookups);
    featureLookups.push(...lex.names);

    featureLookups.push("mark_ident_unsafe");

    const kw = buildWordLengthLookups({
      atlas,
      prefix: "py_kw",
      words: PY_KEYWORDS,
      targetLookup: "to_kw",
      identSet: ident,
      beforeMemberDot,
      contextualWords: PY_CONTEXTUAL_KEYWORDS,
      guardMemberDot: true,
    });
    lookups.push(...kw.lookups);
    featureLookups.push(...kw.lookupNames);

    const boolNone = buildWordLengthLookups({
      atlas,
      prefix: "py_lit",
      words: PY_BOOL_NONE_LITERALS,
      targetLookup: "to_num",
      identSet: ident,
      beforeMemberDot,
      guardMemberDot: true,
    });
    lookups.push(...boolNone.lookups);
    featureLookups.push(...boolNone.lookupNames);

    const specialVars = buildWordLengthLookups({
      atlas,
      prefix: "py_self",
      words: PY_SPECIAL_VARS,
      targetLookup: "to_dec",
      identSet: ident,
      beforeMemberDot,
      guardMemberDot: true,
    });
    lookups.push(...specialVars.lookups);
    featureLookups.push(...specialVars.lookupNames);

    const builtinTypes = buildWordLengthLookups({
      atlas,
      prefix: "py_types",
      words: PY_BUILTIN_TYPES,
      targetLookup: "to_type",
      identSet: ident,
      beforeMemberDot,
      guardMemberDot: true,
    });
    lookups.push(...builtinTypes.lookups);
    featureLookups.push(...builtinTypes.lookupNames);

    const nums = buildPyNumberLookups(atlas, ident);
    lookups.push(...nums.lookups);
    featureLookups.push(...nums.names);

    const pascal = buildPyPascalAndGenericLookup(atlas, ident);
    lookups.push(pascal);
    featureLookups.push(pascal.name);

    const fnDec = buildPyFunctionAndDecoratorLookups(atlas, ident);
    lookups.push(...fnDec.lookups);
    featureLookups.push(...fnDec.names);

    const opChars = `${OPERATOR_CHARS}@`;
    const ops: GsubLookupSpec = {
      kind: "single",
      name: "py_ops",
      pairs: atlas.charsGids(opChars).map((g, i) => [g, atlas.charsGids(opChars, "op")[i] ?? g]),
    };
    lookups.push(ops);
    featureLookups.push(ops.name);

    return { lookups, featureLookups };
  },
};
