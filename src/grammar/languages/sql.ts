import type { ChainRuleSpec, GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import {
  BLOCK_COMMENT_OPEN_SUFFIX,
  DIGIT_CHARS,
  LOWER_CHARS,
  UPPER_CHARS,
  buildCallLookaheadLookup,
  buildWordLengthLookups,
  normalizeTransientPairs,
} from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

const SQL_KEYWORDS: readonly string[] = [
  // Length 17 / 12
  "current_timestamp",
  "current_date",
  "current_time",
  // Length 11
  "transaction",
  // Length 10
  "constraint",
  "references",
  // Length 9
  "intersect",
  "partition",
  "recursive",
  "returning",
  // Length 8
  "distinct",
  "rollback",
  // Length 7
  "between",
  "default",
  "foreign",
  "primary",
  // Length 6
  "column",
  "commit",
  "create",
  "delete",
  "except",
  "exists",
  "having",
  "insert",
  "offset",
  "select",
  "unique",
  "update",
  "values",
  // Length 5
  "alter",
  "begin",
  "check",
  "cross",
  "false",
  "group",
  "ilike",
  "index",
  "inner",
  "limit",
  "order",
  "outer",
  "right",
  "table",
  "union",
  "where",
  // Length 4
  "case",
  "cast",
  "desc",
  "drop",
  "else",
  "from",
  "full",
  "into",
  "join",
  "left",
  "like",
  "null",
  "over",
  "then",
  "true",
  "view",
  "when",
  "with",
  // Length 3
  "add",
  "all",
  "and",
  "asc",
  "end",
  "for",
  "key",
  "not",
  "set",
  // Length 2
  "as",
  "by",
  "if",
  "in",
  "is",
  "on",
  "or",
];

// CAST(...) is parsed as a function call in tree-sitter SQL; guard CAST( so sql_calls handles it.
const SQL_CONTEXTUAL_KEYWORDS: ReadonlySet<string> = new Set(["cast"]);

const SQL_BUILTIN_TYPES: readonly string[] = [
  "timestamptz",
  "character",
  "bigserial",
  "timestamp",
  "smallint",
  "interval",
  "precision",
  "boolean",
  "decimal",
  "integer",
  "numeric",
  "tinyint",
  "varchar",
  "bigint",
  "double",
  "serial",
  "bytea",
  "float",
  "jsonb",
  "blob",
  "bool",
  "char",
  "date",
  "json",
  "real",
  "text",
  "time",
  "uuid",
  "int",
];

const SQL_IDENT_START_CHARS = `${UPPER_CHARS}${LOWER_CHARS}_`;
const SQL_IDENT_CHARS = `${SQL_IDENT_START_CHARS}${DIGIT_CHARS}`;
const SQL_OP_CHARS = "=+-*/!<>%|:,;.()[]";

const SQL_SAMPLE_CODE = `-- OpenType syntax highlighting for SQL — zero runtime JS
WITH ranked_builds AS (
  SELECT
    b.family_name,
    ROUND(b.woff2_bytes / 1024.0, 1) AS size_kb,
    COUNT(*) OVER (PARTITION BY b.theme_id) AS theme_count
  FROM font_builds AS b
  WHERE b.is_variable IS TRUE AND b.notes <> 'It''s deprecated'
)
SELECT family_name, size_kb::NUMERIC(5, 1)
FROM ranked_builds
ORDER BY size_kb DESC LIMIT 10;`;

function buildSqlLexLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; names: string[] } {
  const lexAll = atlas.lexAllGids;
  const lc = lexAll.map((g) => atlas.variantGid(g, "_lc"));
  const bc = lexAll.map((g) => atlas.variantGid(g, "_bc"));
  const bcOpen = atlas.charVariant("*", BLOCK_COMMENT_OPEN_SUFFIX);
  const inBc: GlyphSet = [...bc, bcOpen];
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq"));
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq"));

  const hyphen: GlyphSet = [atlas.charGid("-")];
  const slash: GlyphSet = [atlas.charGid("/")];
  const asterisk: GlyphSet = [atlas.charGid("*")];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];

  const rules: ChainRuleSpec[] = [
    // 1. Inside -- line comment
    { backtrack: [lc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_lc" }] },

    // 2. Inside /* ... */ single-line block comment
    {
      backtrack: [inBc],
      input: [asterisk, slash],
      actions: [
        { sequenceIndex: 0, lookupName: "to_cmt" },
        { sequenceIndex: 1, lookupName: "to_cmt" },
      ],
    },
    { backtrack: [inBc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bc" }] },

    // 3. Inside '...' string literal with SQL doubled-quote '' escape
    {
      backtrack: [sq],
      input: [quoteSgl, quoteSgl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_sq" },
        { sequenceIndex: 1, lookupName: "to_sq" },
      ],
    },
    { backtrack: [sq], input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_str" }] },
    { backtrack: [sq], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },

    // 4. Inside "..." quoted identifier/string with SQL doubled-quote "" escape
    {
      backtrack: [dq],
      input: [quoteDbl, quoteDbl],
      actions: [
        { sequenceIndex: 0, lookupName: "to_dq" },
        { sequenceIndex: 1, lookupName: "to_dq" },
      ],
    },
    { backtrack: [dq], input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_str" }] },
    { backtrack: [dq], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },

    // 5. Ground-state entry triggers
    {
      input: [hyphen, hyphen],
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
    { input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },
    { input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
  ];

  const lexMain: GsubLookupSpec = { kind: "chain", name: "sql_lex_main", rules };

  const normalizeLex: GsubLookupSpec = {
    kind: "single",
    name: "sql_normalize_lex",
    pairs: [
      ...normalizeTransientPairs(atlas, "_lc", "cmt"),
      ...normalizeTransientPairs(atlas, "_bc", "cmt"),
      [bcOpen, atlas.charVariant("*", "cmt")],
      ...normalizeTransientPairs(atlas, "_sq", "str"),
      ...normalizeTransientPairs(atlas, "_dq", "str"),
    ],
  };

  return { lookups: [lexMain, normalizeLex], names: [lexMain.name, normalizeLex.name] };
}

function buildSqlNumberLookups(atlas: GlyphAtlas, ident: GlyphSet): GsubLookupSpec {
  const digits = atlas.charsGids(DIGIT_CHARS);
  const numDigits = atlas.charsGids(DIGIT_CHARS, "num");
  const numDot = atlas.charVariant(".", "num");
  const numE = [atlas.charVariant("e", "num"), atlas.charVariant("E", "num")];
  const numPlus = atlas.charVariant("+", "num");
  const numMinus = atlas.charVariant("-", "num");
  const numCont: GlyphSet = [...numDigits, numDot, ...numE, numPlus, numMinus];
  const expGlyphs: GlyphSet = [atlas.charGid("e"), atlas.charGid("E")];
  const signGlyphs: GlyphSet = [atlas.charGid("+"), atlas.charGid("-")];
  const period: GlyphSet = [atlas.charGid(".")];

  return {
    kind: "chain",
    name: "sql_lex_numbers",
    rules: [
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
        backtrack: [numCont],
        input: [digits],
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
      { backtrack: [ident], input: [digits], actions: [] },
      { input: [digits], actions: [{ sequenceIndex: 0, lookupName: "to_num" }] },
    ],
  };
}

export const SQL_GRAMMAR: LanguageGrammar = {
  id: "sql",
  name: "SQL",
  shortName: "SQL",
  sampleCode: SQL_SAMPLE_CODE,
  buildLookups(atlas: GlyphAtlas) {
    const lookups: GsubLookupSpec[] = [];
    const featureLookups: string[] = [];

    const ident = atlas.charsGids(SQL_IDENT_CHARS);
    const beforeMemberDot: GlyphSet = [...ident, atlas.charGid(")"), atlas.charGid("]")];

    const lex = buildSqlLexLookups(atlas);
    lookups.push(...lex.lookups);
    featureLookups.push(...lex.names);

    featureLookups.push("mark_ident_unsafe");

    const kw = buildWordLengthLookups({
      atlas,
      prefix: "sql_kw",
      words: SQL_KEYWORDS,
      targetLookup: "to_kw",
      identSet: ident,
      beforeMemberDot,
      contextualWords: SQL_CONTEXTUAL_KEYWORDS,
      guardMemberDot: true,
      caseInsensitive: true,
    });
    lookups.push(...kw.lookups);
    featureLookups.push(...kw.lookupNames);

    // Run builtin types before sql_calls so VARCHAR(128) and NUMERIC(5, 2) stay type, not fn.
    const builtinTypes = buildWordLengthLookups({
      atlas,
      prefix: "sql_types",
      words: SQL_BUILTIN_TYPES,
      targetLookup: "to_type",
      identSet: ident,
      beforeMemberDot,
      guardMemberDot: true,
      caseInsensitive: true,
    });
    lookups.push(...builtinTypes.lookups);
    featureLookups.push(...builtinTypes.lookupNames);

    const calls = buildCallLookaheadLookup({
      atlas,
      name: "sql_calls",
      identStartChars: SQL_IDENT_START_CHARS,
      identChars: SQL_IDENT_CHARS,
    });
    lookups.push(calls);
    featureLookups.push(calls.name);

    const nums = buildSqlNumberLookups(atlas, ident);
    lookups.push(nums);
    featureLookups.push(nums.name);

    const opBase = atlas.charsGids(SQL_OP_CHARS);
    const opColor = atlas.charsGids(SQL_OP_CHARS, "op");
    const ops: GsubLookupSpec = {
      kind: "single",
      name: "sql_ops",
      pairs: opBase.map((g, i) => [g, opColor[i] ?? g]),
    };
    lookups.push(ops);
    featureLookups.push(ops.name);

    return { lookups, featureLookups };
  },
};
