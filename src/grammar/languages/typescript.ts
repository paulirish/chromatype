import type { ChainRuleSpec, GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import {
  BLOCK_COMMENT_OPEN_SUFFIX,
  DIGIT_CHARS,
  HEX_CHARS,
  HEX_TRANSIENT_SUFFIX,
  IDENT_CHARS,
  IDENT_START_CHARS,
  LOWER_CHARS,
  OPERATOR_CHARS,
  TEMPLATE_EXPR_OPEN_SUFFIX,
  UPPER_CHARS,
  buildWordLengthLookups,
} from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

const KEYWORDS: readonly string[] = [
  // Length 10
  "implements",
  "instanceof",
  // Length 9
  "interface",
  "namespace",
  "protected",
  "satisfies",
  // Length 8
  "abstract",
  "continue",
  "debugger",
  "function",
  "override",
  "readonly",
  // Length 7
  "declare",
  "default",
  "extends",
  "finally",
  "private",
  // Length 6
  "delete",
  "export",
  "import",
  "public",
  "return",
  "static",
  "switch",
  "typeof",
  // Length 5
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
  // Length 4
  "case",
  "else",
  "enum",
  "from",
  "type",
  "with",
  // Length 3
  "for",
  "get",
  "let",
  "new",
  "set",
  "try",
  "var",
  // Length 2
  "as",
  "do",
  "if",
  "in",
  "is",
  "of",
];

const CONTEXTUAL_KEYWORDS: ReadonlySet<string> = new Set([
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
]);

const ACCESSOR_KEYWORDS: ReadonlySet<string> = new Set(["get", "set"]);
const THIS_SUPER_WORDS: readonly string[] = ["super", "this"];
const BOOL_NULL_LITERALS: readonly string[] = [
  "undefined",
  "Infinity",
  "false",
  "true",
  "null",
  "NaN",
];
const PRIMITIVE_TYPES: readonly string[] = [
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
];
const BUILTIN_UPPER_TYPES: readonly string[] = ["URL", "JSX"];

const HEX_CONT_CHARS = "0123456789abcdefABCDEF_";
const HEX_DIGIT_CHARS = "0123456789abcdefABCDEF";
const BIN_DIGIT_CHARS = "01";
const OCT_DIGIT_CHARS = "01234567";

const FN_CASCADE_PASSES = 12;
const FN_CASCADE_CHUNK = 5;
const MAX_ACRONYM_UPPERS = 6;

const TS_SAMPLE_CODE = `// 1. Open trace.cafe (popup or hidden <iframe>)
const origin = 'https://trace.cafe';
const win = window.open(origin);

// 2. Wait for CAFEOPEN (or send 'PING' -> 'PONG'), then send a trace.
window.addEventListener('message', (e) => {
  if (e.origin !== origin) return;
  const msg = e.data?.msg ?? e.data;
  if (msg === 'CAFEOPEN') {
    win.postMessage({msg: 'TRACE', data: traceFile}, origin);
  } else if (msg === 'UPLOADCOMPLETE') {
    console.log('Trace opened in DevTools');
  }
});`;

function buildLexLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; names: string[] } {
  const lexAll = atlas.lexAllGids;
  const lc = lexAll.map((g) => atlas.variantGid(g, "_lc"));
  const bc = lexAll.map((g) => atlas.variantGid(g, "_bc"));
  const bcOpen = atlas.charVariant("*", BLOCK_COMMENT_OPEN_SUFFIX);
  const inBc = [...bc, bcOpen];
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq"));
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq"));
  const bt = lexAll.map((g) => atlas.variantGid(g, "_bt"));
  const te = lexAll.map((g) => atlas.variantGid(g, "_te"));
  const teOpen = atlas.charVariant("{", TEMPLATE_EXPR_OPEN_SUFFIX);
  const inTe = [...te, teOpen];
  const lexCmtNorm = lexAll.map((g) => (g === 0 ? 0 : atlas.variantGid(g, "cmt")));
  const lexStrNorm = lexAll.map((g) => (g === 0 ? 0 : atlas.variantGid(g, "str")));

  const slash: GlyphSet = [atlas.charGid("/")];
  const asterisk: GlyphSet = [atlas.charGid("*")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const grave: GlyphSet = [atlas.charGid("`")];
  const backslash: GlyphSet = [atlas.charGid("\\")];
  const dollar: GlyphSet = [atlas.charGid("$")];
  const braceLeft: GlyphSet = [atlas.charGid("{")];
  const braceRight: GlyphSet = [atlas.charGid("}")];

  const lexMain: GsubLookupSpec = {
    kind: "chain",
    name: "ts_lex_comments_and_strings",
    rules: [
      // Active line comment
      { backtrack: [lc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_lc" }] },
      // Active block comment
      {
        backtrack: [inBc],
        input: [asterisk, slash],
        actions: [
          { sequenceIndex: 0, lookupName: "to_cmt" },
          { sequenceIndex: 1, lookupName: "to_cmt" },
        ],
      },
      { backtrack: [inBc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bc" }] },
      // Active double-quoted string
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
      // Active single-quoted string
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
      // Active template interpolation ${ ... }
      {
        backtrack: [inTe],
        input: [braceRight],
        actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
      },
      { backtrack: [inTe], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_te" }] },
      // Active template literal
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
        input: [dollar, braceLeft],
        actions: [
          { sequenceIndex: 0, lookupName: "to_bt" },
          { sequenceIndex: 1, lookupName: "to_te_open" },
        ],
      },
      { backtrack: [bt], input: [grave], actions: [{ sequenceIndex: 0, lookupName: "to_str" }] },
      { backtrack: [bt], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },
      // Ground-state entries (guard escaped \/ before // or /*)
      { backtrack: [backslash], input: [slash, slash], actions: [] },
      { backtrack: [backslash], input: [slash, asterisk], actions: [] },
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
    ],
  };

  const zip = (from: readonly number[], to: readonly number[]): [number, number][] =>
    from.map((g, i) => [g, to[i] ?? g]);

  const normalizeLex: GsubLookupSpec = {
    kind: "single",
    name: "ts_normalize_lex_states",
    pairs: [
      ...zip(lc, lexCmtNorm),
      ...zip(bc, lexCmtNorm),
      [bcOpen, atlas.charVariant("*", "cmt")],
      ...zip(dq, lexStrNorm),
      ...zip(sq, lexStrNorm),
      ...zip(bt, lexStrNorm),
      [teOpen, atlas.charVariant("{", "str")],
      ...zip(te, lexAll),
    ],
  };

  const lexInnerStrings: GsubLookupSpec = {
    kind: "chain",
    name: "ts_lex_inner_strings",
    rules: [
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
      { input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
      { input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },
    ],
  };

  const normalizeInner: GsubLookupSpec = {
    kind: "single",
    name: "ts_normalize_inner_strings",
    pairs: [...zip(dq, lexStrNorm), ...zip(sq, lexStrNorm)],
  };

  return {
    lookups: [lexMain, normalizeLex, lexInnerStrings, normalizeInner],
    names: [lexMain.name, normalizeLex.name, lexInnerStrings.name, normalizeInner.name],
  };
}

function buildNumberLookups(
  atlas: GlyphAtlas,
  ident: GlyphSet,
): { lookups: GsubLookupSpec[]; names: string[] } {
  const digits = atlas.charsGids(DIGIT_CHARS);
  const binDigits = atlas.charsGids(BIN_DIGIT_CHARS);
  const octDigits = atlas.charsGids(OCT_DIGIT_CHARS);
  const hex = atlas.charsGids(HEX_CHARS, HEX_TRANSIENT_SUFFIX);
  const hexCont = atlas.charsGids(HEX_CONT_CHARS);
  const hexDigits = atlas.charsGids(HEX_DIGIT_CHARS);
  const hexNum = atlas.charsGids(HEX_CHARS, "num");
  const numDigits = atlas.charsGids(DIGIT_CHARS, "num");
  const numCont = [
    ...numDigits,
    atlas.charVariant(".", "num"),
    atlas.charVariant("_", "num"),
    atlas.charVariant("e", "num"),
    atlas.charVariant("E", "num"),
    atlas.charVariant("+", "num"),
    atlas.charVariant("-", "num"),
    atlas.charVariant("b", "num"),
    atlas.charVariant("B", "num"),
    atlas.charVariant("o", "num"),
    atlas.charVariant("O", "num"),
  ];

  const zero: GlyphSet = [atlas.charGid("0")];
  const period: GlyphSet = [atlas.charGid(".")];
  const underscore: GlyphSet = [atlas.charGid("_")];
  const nGlyph: GlyphSet = [atlas.charGid("n")];
  const expGlyphs: GlyphSet = [atlas.charGid("e"), atlas.charGid("E")];
  const signGlyphs: GlyphSet = [atlas.charGid("+"), atlas.charGid("-")];
  const xGlyphs: GlyphSet = [atlas.charGid("x"), atlas.charGid("X")];
  const bGlyphs: GlyphSet = [atlas.charGid("b"), atlas.charGid("B")];
  const oGlyphs: GlyphSet = [atlas.charGid("o"), atlas.charGid("O")];

  const lexNumbers: GsubLookupSpec = {
    kind: "chain",
    name: "ts_lex_numbers",
    rules: [
      // Hex continuation + BigInt suffix
      { backtrack: [hex], input: [hexCont], actions: [{ sequenceIndex: 0, lookupName: "to_hex" }] },
      { backtrack: [hex], input: [nGlyph], lookahead: [ident], actions: [] },
      { backtrack: [hex], input: [nGlyph], actions: [{ sequenceIndex: 0, lookupName: "to_num" }] },
      // Decimal continuations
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
      { backtrack: [numDigits], input: [nGlyph], lookahead: [ident], actions: [] },
      {
        backtrack: [numDigits],
        input: [nGlyph],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [numCont],
        input: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      // Guard digits inside identifiers
      { backtrack: [ident], input: [digits], actions: [] },
      // Starts
      {
        input: [zero, xGlyphs],
        lookahead: [hexDigits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_hex" },
          { sequenceIndex: 1, lookupName: "to_hex" },
        ],
      },
      {
        input: [zero, bGlyphs],
        lookahead: [binDigits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      {
        input: [zero, oGlyphs],
        lookahead: [octDigits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_num" },
          { sequenceIndex: 1, lookupName: "to_num" },
        ],
      },
      { backtrack: [ident], input: [period], lookahead: [digits], actions: [] },
      { backtrack: [period], input: [period], lookahead: [digits], actions: [] },
      {
        input: [period],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      { input: [digits], actions: [{ sequenceIndex: 0, lookupName: "to_num" }] },
    ],
  };

  const normalizeHex: GsubLookupSpec = {
    kind: "single",
    name: "ts_normalize_hex",
    pairs: hex.map((g, i) => [g, hexNum[i] ?? g]),
  };

  return {
    lookups: [lexNumbers, normalizeHex],
    names: [lexNumbers.name, normalizeHex.name],
  };
}

function buildPascalTypeLookup(
  atlas: GlyphAtlas,
  ident: GlyphSet,
  beforeMemberDot: GlyphSet,
): GsubLookupSpec {
  const upper = atlas.charsGids(UPPER_CHARS);
  const lower = atlas.charsGids(LOWER_CHARS);
  const typeIdent = atlas.charsGids(IDENT_CHARS, "type");

  const period: GlyphSet = [atlas.charGid(".")];
  const less: GlyphSet = [atlas.charGid("<")];
  const greater: GlyphSet = [atlas.charGid(">")];
  const comma: GlyphSet = [atlas.charGid(",")];
  const space: GlyphSet = [atlas.charGid(" ")];
  const equal: GlyphSet = [atlas.charGid("=")];
  const colon: GlyphSet = [atlas.charGid(":")];
  const semicolon = atlas.charGid(";");
  const parenRight = atlas.charGid(")");
  const bracketLeft: GlyphSet = [atlas.charGid("[")];
  const bracketRight: GlyphSet = [atlas.charGid("]")];
  const braceRight = atlas.charGid("}");
  const bar: GlyphSet = [atlas.charGid("|")];
  const ampersand: GlyphSet = [atlas.charGid("&")];
  const question: GlyphSet = [atlas.charGid("?")];

  const typeFollow: GlyphSet = [
    semicolon,
    atlas.charGid(","),
    parenRight,
    atlas.charGid(">"),
    atlas.charGid("["),
    braceRight,
    atlas.charGid(" "),
    atlas.charGid("|"),
    atlas.charGid("&"),
  ];
  const genericFollow: GlyphSet = [
    atlas.charGid(">"),
    atlas.charGid(","),
    atlas.charGid(" "),
    atlas.charGid("="),
  ];

  const kwWord = (word: string): GlyphSet[] => [...word].map((ch) => [atlas.charVariant(ch, "kw")]);
  const plainWord = (word: string): GlyphSet[] => [...word].map((ch) => [atlas.charGid(ch)]);

  const rules: ChainRuleSpec[] = [
    {
      backtrack: [typeIdent],
      input: [ident],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    { backtrack: [beforeMemberDot, period], input: plainWord("NaN"), actions: [] },
    { backtrack: [beforeMemberDot, period], input: plainWord("Infinity"), actions: [] },
    { backtrack: [ident], input: [upper], actions: [] },
    { input: [upper], lookahead: [lower], actions: [{ sequenceIndex: 0, lookupName: "to_type" }] },
  ];

  for (let extraUppers = 1; extraUppers < MAX_ACRONYM_UPPERS; extraUppers += 1) {
    const lookahead: GlyphSet[] = [];
    for (let u = 0; u < extraUppers; u += 1) {
      lookahead.push(upper);
    }
    lookahead.push(lower);
    rules.push({
      input: [upper],
      lookahead,
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    });
  }

  rules.push(
    // Multi-char ALL_CAPS constants stay plain
    { input: [upper], lookahead: [ident], actions: [] },
    // Single-letter generic type parameters
    {
      backtrack: [less],
      input: [upper],
      lookahead: [genericFollow],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [comma, space],
      input: [upper],
      lookahead: [genericFollow],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [typeIdent, bracketLeft],
      input: [upper],
      lookahead: [bracketRight],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [colon, space],
      input: [upper],
      lookahead: [typeFollow],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [equal, greater, space],
      input: [upper],
      lookahead: [typeFollow],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [bar, space],
      input: [upper],
      lookahead: [typeFollow],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [ampersand, space],
      input: [upper],
      lookahead: [typeFollow],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [question, space],
      input: [upper],
      lookahead: [space, colon],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      input: [upper],
      lookahead: [space, ...kwWord("extends")],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [...kwWord("keyof"), space],
      input: [upper],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [...kwWord("infer"), space],
      input: [upper],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [...kwWord("extends"), space],
      input: [upper],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [...kwWord("as"), space],
      input: [upper],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
    {
      backtrack: [...kwWord("is"), space],
      input: [upper],
      actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
    },
  );

  return { kind: "chain", name: "ts_highlight_pascal_types", rules };
}

function buildFnCascadeLookups(
  atlas: GlyphAtlas,
  ident: GlyphSet,
): { lookups: GsubLookupSpec[]; names: string[] } {
  const fnIdent = atlas.charsGids(IDENT_CHARS, "fn");
  const typeIdent = atlas.charsGids(IDENT_CHARS, "type");
  const parenLeft: GlyphSet = [atlas.charGid("(")];
  const question: GlyphSet = [atlas.charGid("?")];
  const period: GlyphSet = [atlas.charGid(".")];
  const less: GlyphSet = [atlas.charGid("<")];

  const makeChunkRule = (chunk: number, lookahead: readonly GlyphSet[]): ChainRuleSpec => {
    const input: GlyphSet[] = [];
    const actions: { sequenceIndex: number; lookupName: string }[] = [];
    for (let i = 0; i < chunk; i += 1) {
      input.push(ident);
      actions.push({ sequenceIndex: i, lookupName: "to_fn" });
    }
    return { input, lookahead, actions };
  };

  const lookups: GsubLookupSpec[] = [];
  const names: string[] = [];

  for (let passIdx = 1; passIdx <= FN_CASCADE_PASSES; passIdx += 1) {
    const name = `ts_highlight_fn_${passIdx}`;
    const rules: ChainRuleSpec[] = [];
    if (passIdx === 1) {
      for (let chunk = FN_CASCADE_CHUNK; chunk >= 1; chunk -= 1) {
        rules.push(makeChunkRule(chunk, [parenLeft]));
      }
      for (let chunk = FN_CASCADE_CHUNK; chunk >= 1; chunk -= 1) {
        rules.push(makeChunkRule(chunk, [question, period, parenLeft]));
      }
      for (let chunk = FN_CASCADE_CHUNK; chunk >= 1; chunk -= 1) {
        rules.push(makeChunkRule(chunk, [less, typeIdent]));
      }
    } else {
      for (let chunk = FN_CASCADE_CHUNK; chunk >= 1; chunk -= 1) {
        rules.push(makeChunkRule(chunk, [fnIdent]));
      }
    }
    lookups.push({ kind: "chain", name, rules });
    names.push(name);
  }

  return { lookups, names };
}

export const TYPESCRIPT_GRAMMAR: LanguageGrammar = {
  id: "typescript",
  name: "TypeScript / JavaScript",
  shortName: "TS / JS",
  sampleCode: TS_SAMPLE_CODE,
  buildLookups(atlas) {
    const lookups: GsubLookupSpec[] = [];
    const featureLookups: string[] = [];

    const ident = atlas.charsGids(IDENT_CHARS);
    const identStart = atlas.charsGids(IDENT_START_CHARS);
    const beforeMemberDot: GlyphSet = [
      ...ident,
      ...atlas.charsGids(IDENT_CHARS, "dec"),
      ...atlas.charsGids(IDENT_CHARS, "type"),
      ...atlas.charsGids(IDENT_CHARS, "fn"),
      atlas.charGid(")"),
      atlas.charGid("]"),
      atlas.charGid("?"),
      atlas.charGid("!"),
    ];

    // 1 & 2. Comments, strings, template literals, and inner strings
    const lex = buildLexLookups(atlas);
    lookups.push(...lex.lookups);
    featureLookups.push(...lex.names);

    // Mark adjacent identifier glyphs UNSAFE_TO_BREAK so incremental <textarea> typing reshapes whole words
    featureLookups.push("mark_ident_unsafe");

    // 3. Decorators + this/super -> .dec
    const atGid = atlas.charGid("@");
    const decIdent = [atlas.variantGid(atGid, "dec"), ...atlas.charsGids(IDENT_CHARS, "dec")];
    const decLookup: GsubLookupSpec = {
      kind: "chain",
      name: "ts_highlight_decorators",
      rules: [
        {
          backtrack: [decIdent],
          input: [ident],
          actions: [{ sequenceIndex: 0, lookupName: "to_dec" }],
        },
        { backtrack: [ident], input: [[atGid]], actions: [] },
        {
          input: [[atGid]],
          lookahead: [identStart],
          actions: [{ sequenceIndex: 0, lookupName: "to_dec" }],
        },
      ],
    };
    lookups.push(decLookup);
    featureLookups.push(decLookup.name);

    const thisSuper = buildWordLengthLookups({
      atlas,
      prefix: "ts_highlight_this_super",
      words: THIS_SUPER_WORDS,
      targetLookup: "to_dec",
      identSet: ident,
      beforeMemberDot,
    });
    lookups.push(...thisSuper.lookups);
    featureLookups.push(...thisSuper.lookupNames);

    // 4. Keywords -> .kw
    const kw = buildWordLengthLookups({
      atlas,
      prefix: "ts_highlight_kw",
      words: KEYWORDS,
      targetLookup: "to_kw",
      identSet: ident,
      beforeMemberDot,
      contextualWords: CONTEXTUAL_KEYWORDS,
      accessorWords: ACCESSOR_KEYWORDS,
    });
    lookups.push(...kw.lookups);
    featureLookups.push(...kw.lookupNames);

    // 5. Boolean & Nullish literals -> .num
    const boolNull = buildWordLengthLookups({
      atlas,
      prefix: "ts_highlight_bool_null",
      words: BOOL_NULL_LITERALS,
      targetLookup: "to_num",
      identSet: ident,
      beforeMemberDot,
    });
    lookups.push(...boolNull.lookups);
    featureLookups.push(...boolNull.lookupNames);

    // 6. Numeric literals FSM -> .num
    const nums = buildNumberLookups(atlas, ident);
    lookups.push(...nums.lookups);
    featureLookups.push(...nums.names);

    // 7. Primitive types, built-in uppercase types, PascalCase & generics -> .type
    const primTypes = buildWordLengthLookups({
      atlas,
      prefix: "ts_highlight_prim_type",
      words: PRIMITIVE_TYPES,
      targetLookup: "to_type",
      identSet: ident,
      beforeMemberDot,
      guardCallAndColonAll: true,
    });
    lookups.push(...primTypes.lookups);
    featureLookups.push(...primTypes.lookupNames);

    const builtinTypes = buildWordLengthLookups({
      atlas,
      prefix: "ts_highlight_builtin_type",
      words: BUILTIN_UPPER_TYPES,
      targetLookup: "to_type",
      identSet: ident,
      beforeMemberDot,
    });
    lookups.push(...builtinTypes.lookups);
    featureLookups.push(...builtinTypes.lookupNames);

    const pascalTypes = buildPascalTypeLookup(atlas, ident, beforeMemberDot);
    lookups.push(pascalTypes);
    featureLookups.push(pascalTypes.name);

    // 8. Function & method calls cascade -> .fn
    const fnCascade = buildFnCascadeLookups(atlas, ident);
    lookups.push(...fnCascade.lookups);
    featureLookups.push(...fnCascade.names);

    // 9. Operators & punctuation -> .op
    const opBase = atlas.charsGids(OPERATOR_CHARS);
    const opColor = atlas.charsGids(OPERATOR_CHARS, "op");
    const opsLookup: GsubLookupSpec = {
      kind: "single",
      name: "ts_highlight_operators",
      pairs: opBase.map((g, i) => [g, opColor[i] ?? g]),
    };
    lookups.push(opsLookup);
    featureLookups.push(opsLookup.name);

    return { lookups, featureLookups };
  },
};
