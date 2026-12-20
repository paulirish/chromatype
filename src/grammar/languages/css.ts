import type { ChainRuleSpec, GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import {
  BLOCK_COMMENT_OPEN_SUFFIX,
  DIGIT_CHARS,
  LOWER_CHARS,
  UPPER_CHARS,
  normalizeTransientPairs,
} from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

const CSS_IDENT_START_CHARS = `${UPPER_CHARS}${LOWER_CHARS}_-`;
const CSS_IDENT_CHARS = `${CSS_IDENT_START_CHARS}${DIGIT_CHARS}`;
const CSS_ALPHA_CHARS = `${UPPER_CHARS}${LOWER_CHARS}`;
const CSS_HEX_CHARS = "0123456789abcdefABCDEF";
const CSS_HEX_ALPHA_CHARS = "abcdefABCDEF";
const CSS_MAX_PROP_CHUNK = 8;
const CSS_PROP_PASSES = 4;
const CSS_MAX_FN_CHUNK = 8;
const CSS_FN_PASSES = 4;
const CSS_MAX_MINIFIED_PROP_VAL_LEN = 16;
const CSS_FUNCTION_NAMED_TAGS: ReadonlySet<string> = new Set(["style", "var"]);

const CSS_QUERY_KEYWORDS: readonly string[] = ["only", "and", "not", "or"];

const CSS_HTML_TAGS: readonly string[] = [
  // Length 10
  "blockquote",
  "figcaption",
  // Length 8
  "fieldset",
  "progress",
  "template",
  "textarea",
  // Length 7
  "article",
  "caption",
  "details",
  "picture",
  "section",
  "summary",
  // Length 6
  "button",
  "canvas",
  "dialog",
  "figure",
  "footer",
  "header",
  "iframe",
  "legend",
  "object",
  "option",
  "script",
  "select",
  "source",
  "strong",
  // Length 5
  "aside",
  "audio",
  "input",
  "label",
  "meter",
  "small",
  "style",
  "table",
  "tbody",
  "tfoot",
  "thead",
  "title",
  "video",
  // Length 4
  "abbr",
  "body",
  "cite",
  "code",
  "data",
  "form",
  "head",
  "html",
  "link",
  "main",
  "mark",
  "menu",
  "meta",
  "ruby",
  "span",
  "time",
  // Length 3
  "col",
  "del",
  "div",
  "img",
  "ins",
  "kbd",
  "nav",
  "pre",
  "sub",
  "sup",
  "svg",
  "var",
  // Length 2
  "br",
  "dd",
  "dl",
  "dt",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "li",
  "ol",
  "td",
  "th",
  "tr",
  "ul",
  // Length 1
  "a",
  "b",
  "i",
  "p",
  "q",
  "s",
  "u",
];

const CSS_SAMPLE_CODE = `/* OpenType syntax highlighting for CSS — zero runtime JS */
@layer components {
  :root {
    --bg-canvas: #0d1117;
    --accent: oklch(72% 0.14 235);
  }
  .btn-primary:hover {
    background-color: var(--bg-canvas);
    border: 1px solid color-mix(in oklch, var(--accent) 40%, transparent);
    z-index: 10 !important;
  }
}`;

function buildCssLexLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; names: string[] } {
  const lexAll = atlas.lexAllGids;
  const bc = lexAll.map((g) => atlas.variantGid(g, "_bc"));
  const bcOpen = atlas.charVariant("*", BLOCK_COMMENT_OPEN_SUFFIX);
  const inBc: GlyphSet = [...bc, bcOpen];
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq"));
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq"));

  const slash: GlyphSet = [atlas.charGid("/")];
  const asterisk: GlyphSet = [atlas.charGid("*")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const backslash: GlyphSet = [atlas.charGid("\\")];

  const lexMain: GsubLookupSpec = {
    kind: "chain",
    name: "css_lex_main",
    rules: [
      // Inside /* ... */ block comment
      {
        backtrack: [inBc],
        input: [asterisk, slash],
        actions: [
          { sequenceIndex: 0, lookupName: "to_cmt" },
          { sequenceIndex: 1, lookupName: "to_cmt" },
        ],
      },
      { backtrack: [inBc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bc" }] },

      // Inside "..." double-quoted string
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

      // Inside '...' single-quoted string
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

      // Entry triggers
      {
        input: [slash, asterisk],
        actions: [
          { sequenceIndex: 0, lookupName: "to_bc" },
          { sequenceIndex: 1, lookupName: "to_bc_open" },
        ],
      },
      { input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
      { input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },
    ],
  };

  const normalizeLex: GsubLookupSpec = {
    kind: "single",
    name: "css_normalize_lex",
    pairs: [
      [bcOpen, atlas.charVariant("*", "cmt")],
      ...normalizeTransientPairs(atlas, "_bc", "cmt"),
      ...normalizeTransientPairs(atlas, "_dq", "str"),
      ...normalizeTransientPairs(atlas, "_sq", "str"),
    ],
  };

  return { lookups: [lexMain, normalizeLex], names: [lexMain.name, normalizeLex.name] };
}

function buildCssAtAndImportantLookup(atlas: GlyphAtlas): GsubLookupSpec {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const identStart = atlas.charsGids(CSS_IDENT_START_CHARS);
  const kwIdent: GlyphSet = [
    atlas.charVariant("@", "kw"),
    ...atlas.charsGids(CSS_IDENT_CHARS, "kw"),
  ];
  const at: GlyphSet = [atlas.charGid("@")];
  const bang: GlyphSet = [atlas.charGid("!")];
  const importantWord = Array.from("important", (ch): GlyphSet => [atlas.charGid(ch)]);
  const bangImportant: GlyphSet[] = [bang, ...importantWord];

  return {
    kind: "chain",
    name: "css_at_and_important",
    rules: [
      {
        backtrack: [kwIdent],
        input: [ident],
        actions: [{ sequenceIndex: 0, lookupName: "to_kw" }],
      },
      {
        input: [at, identStart],
        actions: [
          { sequenceIndex: 0, lookupName: "to_kw" },
          { sequenceIndex: 1, lookupName: "to_kw" },
        ],
      },
      { input: bangImportant, lookahead: [ident], actions: [] },
      {
        input: bangImportant,
        actions: bangImportant.map((_, idx) => ({ sequenceIndex: idx, lookupName: "to_kw" })),
      },
    ],
  };
}

function buildCssCustomPropLookups(atlas: GlyphAtlas): {
  protect: GsubLookupSpec;
  restore: GsubLookupSpec;
} {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const btIdent: GlyphSet = atlas.charsGids(CSS_IDENT_CHARS, "_bt");
  const dash: GlyphSet = [atlas.charGid("-")];
  const blockPrev: GlyphSet = [...ident, atlas.charGid("."), atlas.charGid("#")];

  const protect: GsubLookupSpec = {
    kind: "chain",
    name: "css_protect_custom_props",
    rules: [
      {
        backtrack: [btIdent],
        input: [ident],
        actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
      },
      { backtrack: [blockPrev], input: [dash, dash, ident], actions: [] },
      {
        input: [dash, dash, ident],
        actions: [
          { sequenceIndex: 0, lookupName: "to_bt" },
          { sequenceIndex: 1, lookupName: "to_bt" },
          { sequenceIndex: 2, lookupName: "to_bt" },
        ],
      },
    ],
  };

  const restore: GsubLookupSpec = {
    kind: "single",
    name: "css_restore_custom_props",
    pairs: ident.map((base) => [atlas.variantGid(base, "_bt"), base]),
  };

  return { protect, restore };
}

function buildCssHexAndSelectorLookups(atlas: GlyphAtlas): {
  lookups: GsubLookupSpec[];
  names: string[];
} {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const identStart = atlas.charsGids(CSS_IDENT_START_CHARS);
  const hexDigits = atlas.charsGids(CSS_HEX_CHARS);
  const hexAlpha = atlas.charsGids(CSS_HEX_ALPHA_CHARS);
  const hash: GlyphSet = [atlas.charGid("#")];
  const period: GlyphSet = [atlas.charGid(".")];
  const space: GlyphSet = [atlas.charGid(" ")];
  const selectorFollow: GlyphSet = [
    atlas.charGid("{"),
    atlas.charGid(":"),
    atlas.charGid("."),
    atlas.charGid("["),
    atlas.charGid(">"),
    atlas.charGid("+"),
    atlas.charGid("~"),
  ];
  const spacedSelectorFollow: GlyphSet = [
    atlas.charGid("{"),
    atlas.charGid(">"),
    atlas.charGid("+"),
    atlas.charGid("~"),
  ];

  const hexRules: ChainRuleSpec[] = [];
  for (const len of [8, 6, 4, 3]) {
    const inputAll: GlyphSet[] = [hash, ...Array.from({ length: len }, () => hexDigits)];
    const inputAlphaStart: GlyphSet[] = [
      hash,
      hexAlpha,
      ...Array.from({ length: len - 1 }, () => hexDigits),
    ];
    hexRules.push({ input: inputAll, lookahead: [ident], actions: [] });
    hexRules.push({ input: inputAlphaStart, lookahead: [selectorFollow], actions: [] });
    hexRules.push({
      input: inputAlphaStart,
      lookahead: [space, spacedSelectorFollow],
      actions: [],
    });
    hexRules.push({
      input: inputAll,
      actions: inputAll.map((_, idx) => ({ sequenceIndex: idx, lookupName: "to_num" })),
    });
  }

  const hexLookup: GsubLookupSpec = {
    kind: "chain",
    name: "css_hex_colors",
    rules: hexRules,
  };

  const typeIdent: GlyphSet = [
    atlas.charVariant(".", "type"),
    atlas.charVariant("#", "type"),
    ...atlas.charsGids(CSS_IDENT_CHARS, "type"),
  ];

  const selectorLookup: GsubLookupSpec = {
    kind: "chain",
    name: "css_selectors",
    rules: [
      {
        backtrack: [typeIdent],
        input: [ident],
        actions: [{ sequenceIndex: 0, lookupName: "to_type" }],
      },
      {
        input: [period, identStart],
        actions: [
          { sequenceIndex: 0, lookupName: "to_type" },
          { sequenceIndex: 1, lookupName: "to_type" },
        ],
      },
      {
        input: [hash, identStart],
        actions: [
          { sequenceIndex: 0, lookupName: "to_type" },
          { sequenceIndex: 1, lookupName: "to_type" },
        ],
      },
    ],
  };

  return {
    lookups: [hexLookup, selectorLookup],
    names: [hexLookup.name, selectorLookup.name],
  };
}

function buildCssAttrSelectorLookup(atlas: GlyphAtlas): GsubLookupSpec {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const identStart = atlas.charsGids(CSS_IDENT_START_CHARS);
  const decIdent = atlas.charsGids(CSS_IDENT_CHARS, "dec");
  const bracketLeft: GlyphSet = [atlas.charGid("[")];
  const space: GlyphSet = [atlas.charGid(" ")];

  return {
    kind: "chain",
    name: "css_attr_selectors",
    rules: [
      {
        backtrack: [decIdent],
        input: [ident],
        actions: [{ sequenceIndex: 0, lookupName: "to_dec" }],
      },
      {
        backtrack: [bracketLeft],
        input: [identStart],
        actions: [{ sequenceIndex: 0, lookupName: "to_dec" }],
      },
      {
        backtrack: [bracketLeft, space],
        input: [identStart],
        actions: [{ sequenceIndex: 0, lookupName: "to_dec" }],
      },
    ],
  };
}

function buildCssPropertyLookups(atlas: GlyphAtlas): {
  lookups: GsubLookupSpec[];
  names: string[];
} {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const identStart = atlas.charsGids(CSS_IDENT_START_CHARS);
  const colon: GlyphSet = [atlas.charGid(":")];
  const opColon: GlyphSet = [atlas.charVariant(":", "op")];
  const fnIdent = atlas.charsGids(CSS_IDENT_CHARS, "fn");
  const badColonFollow: GlyphSet = [atlas.charGid(":"), atlas.charGid("/"), ...identStart];

  const propColon: GsubLookupSpec = {
    kind: "chain",
    name: "css_prop_colon",
    rules: [
      { backtrack: [ident], input: [colon], lookahead: [badColonFollow], actions: [] },
      {
        backtrack: [ident],
        input: [colon],
        actions: [{ sequenceIndex: 0, lookupName: "to_op" }],
      },
    ],
  };

  const makeChunkRule = (chunk: number, lookahead: GlyphSet): ChainRuleSpec => ({
    input: Array.from({ length: chunk }, () => ident),
    lookahead: [lookahead],
    actions: Array.from({ length: chunk }, (_, idx) => ({
      sequenceIndex: idx,
      lookupName: "to_fn",
    })),
  });

  const lookups: GsubLookupSpec[] = [propColon];
  const names: string[] = [propColon.name];
  for (let pass = 1; pass <= CSS_PROP_PASSES; pass += 1) {
    const lookahead = pass === 1 ? opColon : fnIdent;
    const rules: ChainRuleSpec[] = [];
    for (let chunk = CSS_MAX_PROP_CHUNK; chunk >= 1; chunk -= 1) {
      rules.push(makeChunkRule(chunk, lookahead));
    }
    const name = `css_prop_${pass}`;
    lookups.push({ kind: "chain", name, rules });
    names.push(name);
  }

  return { lookups, names };
}

function buildCssPseudoLookup(atlas: GlyphAtlas): GsubLookupSpec {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const identStart = atlas.charsGids(CSS_IDENT_START_CHARS);
  const colon: GlyphSet = [atlas.charGid(":")];
  const decPseudoCont: GlyphSet = [
    atlas.charVariant(":", "dec"),
    ...atlas.charsGids(CSS_IDENT_CHARS, "dec"),
  ];
  const pseudoPrefix: GlyphSet = [
    ...atlas.charsGids(CSS_IDENT_CHARS, "type"),
    ...decPseudoCont,
    atlas.charGid("]"),
    atlas.charGid("("),
    atlas.charGid("*"),
    atlas.charGid(","),
    atlas.charGid(">"),
    atlas.charGid("+"),
    atlas.charGid("~"),
    atlas.charGid(" "),
  ];
  const minifiedPropEnd: GlyphSet = [atlas.charGid(";"), atlas.charGid("}"), atlas.charGid(")")];

  const rules: ChainRuleSpec[] = [
    {
      backtrack: [decPseudoCont],
      input: [ident],
      actions: [{ sequenceIndex: 0, lookupName: "to_dec" }],
    },
    {
      input: [colon, colon, identStart],
      actions: [
        { sequenceIndex: 0, lookupName: "to_dec" },
        { sequenceIndex: 1, lookupName: "to_dec" },
        { sequenceIndex: 2, lookupName: "to_dec" },
      ],
    },
    {
      backtrack: [pseudoPrefix],
      input: [colon, identStart],
      actions: [
        { sequenceIndex: 0, lookupName: "to_dec" },
        { sequenceIndex: 1, lookupName: "to_dec" },
      ],
    },
  ];

  // Guard minified `prop:val;` / `(display:grid)` when preceded by an uncolored identifier
  for (let len = CSS_MAX_MINIFIED_PROP_VAL_LEN; len >= 1; len -= 1) {
    const input: GlyphSet[] = [colon, identStart];
    for (let k = 1; k < len; k += 1) {
      input.push(ident);
    }
    rules.push({
      backtrack: [ident],
      input,
      lookahead: [minifiedPropEnd],
      actions: [],
    });
  }

  rules.push({
    input: [colon, identStart],
    actions: [
      { sequenceIndex: 0, lookupName: "to_dec" },
      { sequenceIndex: 1, lookupName: "to_dec" },
    ],
  });

  return { kind: "chain", name: "css_pseudo_selectors", rules };
}

function buildCssFunctionLookups(atlas: GlyphAtlas): {
  lookups: GsubLookupSpec[];
  names: string[];
} {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const decIdent = atlas.charsGids(CSS_IDENT_CHARS, "dec");
  const parenLeft: GlyphSet = [atlas.charGid("(")];

  const makeChunkRule = (chunk: number, lookahead: GlyphSet): ChainRuleSpec => ({
    input: Array.from({ length: chunk }, () => ident),
    lookahead: [lookahead],
    actions: Array.from({ length: chunk }, (_, idx) => ({
      sequenceIndex: idx,
      lookupName: "to_dec",
    })),
  });

  const lookups: GsubLookupSpec[] = [];
  const names: string[] = [];
  for (let pass = 1; pass <= CSS_FN_PASSES; pass += 1) {
    const lookahead = pass === 1 ? parenLeft : decIdent;
    const rules: ChainRuleSpec[] = [];
    for (let chunk = CSS_MAX_FN_CHUNK; chunk >= 1; chunk -= 1) {
      rules.push(makeChunkRule(chunk, lookahead));
    }
    const name = `css_fn_${pass}`;
    lookups.push({ kind: "chain", name, rules });
    names.push(name);
  }

  return { lookups, names };
}

function buildCssNumberLookup(atlas: GlyphAtlas): GsubLookupSpec {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const nonDigitIdent = atlas.charsGids(CSS_IDENT_START_CHARS);
  const digits = atlas.charsGids(DIGIT_CHARS);
  const unitLetters = atlas.charsGids(CSS_ALPHA_CHARS);
  const period: GlyphSet = [atlas.charGid(".")];
  const percent: GlyphSet = [atlas.charGid("%")];
  const signs: GlyphSet = [atlas.charGid("+"), atlas.charGid("-")];

  const numDigits = atlas.charsGids(DIGIT_CHARS, "num");
  const numDot = atlas.charVariant(".", "num");
  const numSigns: GlyphSet = [atlas.charVariant("+", "num"), atlas.charVariant("-", "num")];
  const numUnits = atlas.charsGids(CSS_ALPHA_CHARS, "num");
  const numPercent = atlas.charVariant("%", "num");

  const unaryBlockPrev: GlyphSet = [
    ...ident,
    ...numDigits,
    ...numUnits,
    numPercent,
    atlas.charGid(")"),
    atlas.charGid("]"),
  ];

  return {
    kind: "chain",
    name: "css_lex_numbers",
    rules: [
      {
        backtrack: [[...numDigits, ...numUnits]],
        input: [unitLetters],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [numDigits],
        input: [percent],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [[...numDigits, ...numSigns]],
        input: [period],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        backtrack: [[...numDigits, numDot, ...numSigns]],
        input: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      { backtrack: [unaryBlockPrev], input: [signs], actions: [] },
      {
        input: [signs],
        lookahead: [digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      {
        input: [signs],
        lookahead: [period, digits],
        actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
      },
      { backtrack: [nonDigitIdent], input: [period, digits], actions: [] },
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
}

function buildCssRegionProtectLookups(atlas: GlyphAtlas): {
  protect: GsubLookupSpec;
  restore: GsubLookupSpec;
} {
  const lexAll = atlas.lexAllGids;
  const te = lexAll.map((g) => atlas.variantGid(g, "_te"));
  const regionStopIds = new Set(atlas.charsGids(";{}]"));
  const nonRegionStop = lexAll.filter((g) => !regionStopIds.has(g));

  const tePrev: GlyphSet = [
    ...te,
    atlas.charVariant(":", "op"),
    ...atlas.charsGids(CSS_IDENT_CHARS, "kw"),
    ...atlas.charsGids(CSS_IDENT_CHARS, "_bt"),
    atlas.charVariant('"', "str"),
    atlas.charVariant("'", "str"),
  ];

  const protect: GsubLookupSpec = {
    kind: "chain",
    name: "css_protect_value_regions",
    rules: [
      {
        backtrack: [tePrev],
        input: [nonRegionStop],
        actions: [{ sequenceIndex: 0, lookupName: "to_te" }],
      },
    ],
  };

  const restore: GsubLookupSpec = {
    kind: "single",
    name: "css_restore_value_regions",
    pairs: lexAll.map((base) => [atlas.variantGid(base, "_te"), base]),
  };

  return { protect, restore };
}

function buildCssQueryAndTagLookups(atlas: GlyphAtlas): {
  queryLookup: GsubLookupSpec;
  tagLookups: GsubLookupSpec[];
  tagNames: string[];
} {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const space: GlyphSet = [atlas.charGid(" ")];
  const opColon: GlyphSet = [atlas.charVariant(":", "op")];
  const parenLeft: GlyphSet = [atlas.charGid("(")];

  const queryRules: ChainRuleSpec[] = [];
  for (const word of CSS_QUERY_KEYWORDS) {
    const input = Array.from(word, (ch): GlyphSet => [atlas.charGid(ch)]);
    queryRules.push({ backtrack: [ident], input, actions: [] });
    queryRules.push({ input, lookahead: [ident], actions: [] });
    queryRules.push({ backtrack: [opColon, space], input, actions: [] });
    queryRules.push({
      input,
      actions: input.map((_, idx) => ({ sequenceIndex: idx, lookupName: "to_kw" })),
    });
  }
  const queryLookup: GsubLookupSpec = {
    kind: "chain",
    name: "css_query_keywords",
    rules: queryRules,
  };

  const byLen = new Map<number, string[]>();
  for (const tag of CSS_HTML_TAGS) {
    const group = byLen.get(tag.length) ?? [];
    group.push(tag);
    byLen.set(tag.length, group);
  }

  const tagLookups: GsubLookupSpec[] = [];
  const tagNames: string[] = [];
  const lengths = [...byLen.keys()].toSorted((a, b) => b - a);
  for (const length of lengths) {
    const group = (byLen.get(length) ?? []).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const name = `css_tags_len_${length}`;
    const rules: ChainRuleSpec[] = [];
    for (const tag of group) {
      const input = Array.from(tag, (ch): GlyphSet => [atlas.charGid(ch)]);
      rules.push({ backtrack: [ident], input, actions: [] });
      rules.push({ input, lookahead: [ident], actions: [] });
      if (CSS_FUNCTION_NAMED_TAGS.has(tag)) {
        rules.push({ input, lookahead: [parenLeft], actions: [] });
      }
      rules.push({
        input,
        actions: input.map((_, idx) => ({ sequenceIndex: idx, lookupName: "to_kw" })),
      });
    }
    tagLookups.push({ kind: "chain", name, rules });
    tagNames.push(name);
  }

  return { queryLookup, tagLookups, tagNames };
}

function buildCssOpLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; names: string[] } {
  const ident = atlas.charsGids(CSS_IDENT_CHARS);
  const dash: GlyphSet = [atlas.charGid("-")];
  const opChars = ":;,{}()[]>*/=+~^$|";

  const dashOp: GsubLookupSpec = {
    kind: "chain",
    name: "css_dash_op",
    rules: [
      { backtrack: [ident], input: [dash], actions: [] },
      { input: [dash], lookahead: [ident], actions: [] },
      { input: [dash], actions: [{ sequenceIndex: 0, lookupName: "to_op" }] },
    ],
  };

  const ops: GsubLookupSpec = {
    kind: "single",
    name: "css_ops",
    pairs: atlas.charsGids(opChars).map((g, i) => [g, atlas.charsGids(opChars, "op")[i] ?? g]),
  };

  return { lookups: [dashOp, ops], names: [dashOp.name, ops.name] };
}

export const CSS_GRAMMAR: LanguageGrammar = {
  id: "css",
  name: "CSS",
  shortName: "CSS",
  sampleCode: CSS_SAMPLE_CODE,
  buildLookups(atlas: GlyphAtlas) {
    const lex = buildCssLexLookups(atlas);
    const atAndImportant = buildCssAtAndImportantLookup(atlas);
    const customProps = buildCssCustomPropLookups(atlas);
    const hexAndSelectors = buildCssHexAndSelectorLookups(atlas);
    const attrSelectors = buildCssAttrSelectorLookup(atlas);
    const properties = buildCssPropertyLookups(atlas);
    const pseudoSelectors = buildCssPseudoLookup(atlas);
    const regions = buildCssRegionProtectLookups(atlas);
    const queryAndTags = buildCssQueryAndTagLookups(atlas);
    const functions = buildCssFunctionLookups(atlas);
    const numbers = buildCssNumberLookup(atlas);
    const ops = buildCssOpLookups(atlas);

    const lookups: GsubLookupSpec[] = [
      ...lex.lookups,
      atAndImportant,
      customProps.protect,
      ...hexAndSelectors.lookups,
      attrSelectors,
      ...properties.lookups,
      pseudoSelectors,
      regions.protect,
      ...queryAndTags.tagLookups,
      regions.restore,
      queryAndTags.queryLookup,
      ...functions.lookups,
      numbers,
      ...ops.lookups,
      customProps.restore,
    ];

    const featureLookups: string[] = [
      ...lex.names,
      "mark_ident_unsafe",
      atAndImportant.name,
      customProps.protect.name,
      ...hexAndSelectors.names,
      attrSelectors.name,
      ...properties.names,
      pseudoSelectors.name,
      regions.protect.name,
      ...queryAndTags.tagNames,
      regions.restore.name,
      queryAndTags.queryLookup.name,
      ...functions.names,
      numbers.name,
      ...ops.names,
      customProps.restore.name,
    ];

    return { lookups, featureLookups };
  },
};
