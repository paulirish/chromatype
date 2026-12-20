import type { ChainRuleSpec, GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import {
  DIGIT_CHARS,
  HEX_CHARS,
  HEX_TRANSIENT_SUFFIX,
  IDENT_CHARS,
  LOWER_CHARS,
  TEMPLATE_EXPR_OPEN_SUFFIX,
  UPPER_CHARS,
  buildWordLengthLookups,
  normalizeTransientPairs,
} from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

const BASH_KEYWORDS: readonly string[] = [
  "continue",
  "function",
  "readonly",
  "declare",
  "typeset",
  "coproc",
  "export",
  "return",
  "select",
  "break",
  "local",
  "until",
  "while",
  "case",
  "done",
  "elif",
  "else",
  "esac",
  "then",
  "time",
  "for",
  "do",
  "fi",
  "if",
  "in",
];

// Keywords whose following tokens are variable names/expressions rather than commands.
const BASH_ARG_KEYWORDS: readonly string[] = [
  "readonly",
  "declare",
  "typeset",
  "continue",
  "export",
  "return",
  "select",
  "break",
  "local",
  "case",
  "for",
  "in",
];

const BASH_VAR_IDENT_START = `${UPPER_CHARS}${LOWER_CHARS}_`;
const BASH_VAR_IDENT_CHARS = `${BASH_VAR_IDENT_START}${DIGIT_CHARS}`;
const BASH_SPECIAL_PARAM_CHARS = `${DIGIT_CHARS}@*?#$!-`;
const BASH_VAR_FIRST_CHARS = `${BASH_VAR_IDENT_START}${BASH_SPECIAL_PARAM_CHARS}`;
const BASH_CMD_CONT_CHARS = `${BASH_VAR_IDENT_CHARS}-`;

const BASH_SAMPLE_CODE = `#!/usr/bin/env bash
set -euo pipefail

readonly APP_NAME="chromatype"
LANGUAGES=("typescript" "bash")

greet() {
  local target="\${1:-world}"
  if [[ -n "$target" ]]; then
    printf '[%s] hello %s\\n' "$APP_NAME" "$target" >&2
  fi
}

greet "\${LANGUAGES[0]}" | head -n 1`;

function buildBashLexQuoteRules(atlas: GlyphAtlas): ChainRuleSpec[] {
  const lexAll = atlas.lexAllGids;
  const lc = lexAll.map((g) => atlas.variantGid(g, "_lc"));
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq"));
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq"));
  const te = lexAll.map((g) => atlas.variantGid(g, "_te")); // ${...} inside "..."
  const bc = lexAll.map((g) => atlas.variantGid(g, "_bc")); // $VAR / $1 inside "..."

  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const backslash: GlyphSet = [atlas.charGid("\\")];
  const dollar: GlyphSet = [atlas.charGid("$")];
  const braceLeft: GlyphSet = [atlas.charGid("{")];
  const braceRight: GlyphSet = [atlas.charGid("}")];

  const teOpen = atlas.charVariant("{", TEMPLATE_EXPR_OPEN_SUFFIX);
  const opBraceRight = atlas.charVariant("}", "op");
  const tePrev: GlyphSet = [...te, teOpen];
  const dqPrev: GlyphSet = [...dq, opBraceRight, ...bc];
  const identBc = atlas.charsGids(BASH_VAR_IDENT_CHARS, "_bc");
  const ident = atlas.charsGids(BASH_VAR_IDENT_CHARS);
  const varFirst = atlas.charsGids(BASH_VAR_FIRST_CHARS);

  return [
    // 1. Inside # line comment
    { backtrack: [lc], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_lc" }] },

    // 2. Inside '...' single-quoted string (no backslash escapes in bash)
    { backtrack: [sq], input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_str" }] },
    { backtrack: [sq], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },

    // 3. Inside ${...} within "..."
    {
      backtrack: [tePrev],
      input: [braceRight],
      actions: [{ sequenceIndex: 0, lookupName: "to_op" }],
    },
    { backtrack: [tePrev], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_te" }] },

    // 4. Continue $VAR identifier inside "..."
    {
      backtrack: [identBc],
      input: [ident],
      actions: [{ sequenceIndex: 0, lookupName: "to_bc" }],
    },

    // 5. Inside "..." double-quoted string
    {
      backtrack: [dqPrev],
      input: [backslash, lexAll],
      actions: [
        { sequenceIndex: 0, lookupName: "to_dq" },
        { sequenceIndex: 1, lookupName: "to_dq" },
      ],
    },
    {
      backtrack: [dqPrev],
      input: [dollar, braceLeft],
      actions: [
        { sequenceIndex: 0, lookupName: "to_op" },
        { sequenceIndex: 1, lookupName: "to_te_open" },
      ],
    },
    {
      backtrack: [dqPrev],
      input: [dollar, varFirst],
      actions: [
        { sequenceIndex: 0, lookupName: "to_bc" },
        { sequenceIndex: 1, lookupName: "to_bc" },
      ],
    },
    {
      backtrack: [dqPrev],
      input: [quoteDbl],
      actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
    },
    { backtrack: [dqPrev], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
  ];
}

function buildBashLexEntryRules(atlas: GlyphAtlas): ChainRuleSpec[] {
  const hash: GlyphSet = [atlas.charGid("#")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const backslash: GlyphSet = [atlas.charGid("\\")];
  const dollar: GlyphSet = [atlas.charGid("$")];
  const braceLeft: GlyphSet = [atlas.charGid("{")];

  // '#' starts a comment only when starting a word (SOL, whitespace, ;, |, &, (, {).
  const nonCommentBefore: GlyphSet = [
    ...atlas.charsGids(`${IDENT_CHARS}{}/.=+-:%#~@!*?[],)\\`),
    atlas.charVariant("{", "op"),
    atlas.charVariant("}", "op"),
    atlas.charVariant('"', "str"),
    atlas.charVariant("'", "str"),
  ];

  return [
    // Outside quotes: guard # non-comments and escaped quotes
    { backtrack: [nonCommentBefore], input: [hash], actions: [] },
    { backtrack: [backslash], input: [quoteDbl], actions: [] },
    { backtrack: [backslash], input: [quoteSgl], actions: [] },

    // Entry triggers
    { input: [hash], actions: [{ sequenceIndex: 0, lookupName: "to_lc" }] },
    {
      input: [dollar, braceLeft],
      actions: [
        { sequenceIndex: 0, lookupName: "to_op" },
        { sequenceIndex: 1, lookupName: "to_op" },
      ],
    },
    { input: [quoteSgl], actions: [{ sequenceIndex: 0, lookupName: "to_sq" }] },
    { input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
  ];
}

function buildBashLexLookups(atlas: GlyphAtlas): {
  earlyLookups: GsubLookupSpec[];
  earlyNames: string[];
  finalLookup: GsubLookupSpec;
} {
  const lexAll = atlas.lexAllGids;
  const teOpen = atlas.charVariant("{", TEMPLATE_EXPR_OPEN_SUFFIX);

  const lexMain: GsubLookupSpec = {
    kind: "chain",
    name: "bash_lex_main",
    rules: [...buildBashLexQuoteRules(atlas), ...buildBashLexEntryRules(atlas)],
  };

  // Normalize comments & strings immediately; keep _te and _bc protected until the end.
  const normalizeEarly: GsubLookupSpec = {
    kind: "single",
    name: "bash_normalize_lex_early",
    pairs: [
      ...normalizeTransientPairs(atlas, "_lc", "cmt"),
      ...normalizeTransientPairs(atlas, "_sq", "str"),
      ...normalizeTransientPairs(atlas, "_dq", "str"),
    ],
  };

  // At the end of all bash lookups, resolve _te, _bc, and _bt back to plain (and _te_open to op).
  const normalizeFinal: GsubLookupSpec = {
    kind: "single",
    name: "bash_normalize_final",
    pairs: [
      [teOpen, atlas.charVariant("{", "op")],
      ...lexAll.map((g): [number, number] => [atlas.variantGid(g, "_te"), g]),
      ...lexAll.map((g): [number, number] => [atlas.variantGid(g, "_bc"), g]),
      ...lexAll.map((g): [number, number] => [atlas.variantGid(g, "_bt"), g]),
    ],
  };

  return {
    earlyLookups: [lexMain, normalizeEarly],
    earlyNames: [lexMain.name, normalizeEarly.name],
    finalLookup: normalizeFinal,
  };
}

function buildBashNumberLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; names: string[] } {
  const digits = atlas.charsGids(DIGIT_CHARS);
  const numDigits = atlas.charsGids(DIGIT_CHARS, "num");
  const numDot = atlas.charVariant(".", "num");
  const numE = [atlas.charVariant("e", "num"), atlas.charVariant("E", "num")];
  const numCont: GlyphSet = [...numDigits, numDot, ...numE];

  const hexState = atlas.charsGids(HEX_CHARS, HEX_TRANSIENT_SUFFIX);
  const hexDigits = atlas.charsGids("0123456789abcdefABCDEF");
  const zero: GlyphSet = [atlas.charGid("0")];
  const xGlyphs: GlyphSet = [atlas.charGid("x"), atlas.charGid("X")];
  const expGlyphs: GlyphSet = [atlas.charGid("e"), atlas.charGid("E")];
  const period: GlyphSet = [atlas.charGid(".")];

  const nonNumBefore: GlyphSet = [
    ...atlas.charsGids(`${BASH_VAR_IDENT_CHARS}$/`),
    atlas.charVariant("{", "op"),
  ];

  const lexNumbers: GsubLookupSpec = {
    kind: "chain",
    name: "bash_lex_numbers",
    rules: [
      {
        backtrack: [hexState],
        input: [hexDigits],
        actions: [{ sequenceIndex: 0, lookupName: "to_hex" }],
      },
      { backtrack: [nonNumBefore], input: [zero, xGlyphs], actions: [] },
      {
        input: [zero, xGlyphs],
        lookahead: [hexDigits],
        actions: [
          { sequenceIndex: 0, lookupName: "to_hex" },
          { sequenceIndex: 1, lookupName: "to_hex" },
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
      { backtrack: [nonNumBefore], input: [digits], actions: [] },
      { input: [digits], actions: [{ sequenceIndex: 0, lookupName: "to_num" }] },
    ],
  };

  const normalizeHex: GsubLookupSpec = {
    kind: "single",
    name: "bash_normalize_hex",
    pairs: hexState.map((g, i) => [g, atlas.charsGids(HEX_CHARS, "num")[i] ?? g]),
  };

  return { lookups: [lexNumbers, normalizeHex], names: [lexNumbers.name, normalizeHex.name] };
}

function buildBashOperatorLookup(atlas: GlyphAtlas): GsubLookupSpec {
  const opChars = "=|&<>;()[]{}";
  const bang: GlyphSet = [atlas.charGid("!")];
  const dollar: GlyphSet = [atlas.charGid("$")];
  const parenLeft: GlyphSet = [atlas.charGid("(")];
  const opsSet = atlas.charsGids(opChars);
  const opOutSet = atlas.charsGids(opChars, "op");

  const rules: ChainRuleSpec[] = [
    // Do not color ! in $! as operator
    { backtrack: [dollar], input: [bang], actions: [] },
    { input: [bang], actions: [{ sequenceIndex: 0, lookupName: "to_op" }] },
    // Color $ as op only when opening $( / $(( (${ already handled in lex_main)
    {
      input: [dollar],
      lookahead: [parenLeft],
      actions: [{ sequenceIndex: 0, lookupName: "to_op" }],
    },
  ];

  for (let i = 0; i < opsSet.length; i += 1) {
    const g = opsSet[i];
    if (g !== undefined && opOutSet[i] !== undefined) {
      rules.push({ input: [[g]], actions: [{ sequenceIndex: 0, lookupName: "to_op" }] });
    }
  }

  return { kind: "chain", name: "bash_ops", rules };
}

function buildBashArgPropagationRules(atlas: GlyphAtlas, ws: GlyphSet): ChainRuleSpec[] {
  const lexAll = atlas.lexAllGids;
  const bt = lexAll.map((g) => atlas.variantGid(g, "_bt"));
  const fnIdent = atlas.charsGids(BASH_CMD_CONT_CHARS, "fn");
  const cmdCont = atlas.charsGids(BASH_CMD_CONT_CHARS);
  const strAll = lexAll.filter((g) => g !== 0).map((g) => atlas.variantGid(g, "str"));
  const numAll = atlas.allPrintGids.map((g) => atlas.variantGid(g, "num"));
  const teAll = lexAll.map((g) => atlas.variantGid(g, "_te"));
  const bcAll = lexAll.map((g) => atlas.variantGid(g, "_bc"));

  const opEqual: GlyphSet = [atlas.charVariant("=", "op")];
  const opParenOpen: GlyphSet = [atlas.charVariant("(", "op")];
  const opBraceOpen: GlyphSet = [atlas.charVariant("{", "op")];
  const opDollar: GlyphSet = [atlas.charVariant("$", "op")];

  // After these tokens, subsequent uncolored glyphs on the same command are arguments (not commands).
  const argCont: GlyphSet = [
    ...bt,
    ...strAll,
    ...numAll,
    ...teAll,
    ...bcAll,
    ...opEqual,
    atlas.charVariant("]", "op"),
    atlas.charVariant(")", "op"),
    atlas.charVariant("}", "op"),
    atlas.charVariant(">", "op"),
    atlas.charVariant("<", "op"),
    atlas.charVariant("[", "op"),
  ];

  const rules: ChainRuleSpec[] = [
    // Continue in-progress _bt (argument mode) across uncolored glyphs (spaces, flags, args, paths)
    { backtrack: [bt], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },
    // Continue in-progress fn identifier across valid command-name characters
    {
      backtrack: [fnIdent],
      input: [cmdCont],
      actions: [{ sequenceIndex: 0, lookupName: "to_fn" }],
    },
    // Transition out of fn into _bt on whitespace
    { backtrack: [fnIdent], input: [ws], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },
  ];

  // Non-command-introducing keywords enter _bt on following whitespace
  for (const word of BASH_ARG_KEYWORDS) {
    const kwSeq: GlyphSet[] = word.split("").map((ch) => [atlas.charVariant(ch, "kw")]);
    rules.push({
      backtrack: kwSeq,
      input: [ws],
      actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
    });
  }

  // Special 2-char operators that enter _bt (`((`, `=(`, `${`) and general arg-continuing tokens
  rules.push(
    {
      backtrack: [opParenOpen, opParenOpen],
      input: [lexAll],
      actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
    },
    {
      backtrack: [opEqual, opParenOpen],
      input: [lexAll],
      actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
    },
    {
      backtrack: [opDollar, opBraceOpen],
      input: [lexAll],
      actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
    },
    { backtrack: [argCont], input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },
  );

  return rules;
}

function buildBashCmdEntryRules(atlas: GlyphAtlas, ws: GlyphSet): ChainRuleSpec[] {
  const lexAll = atlas.lexAllGids;
  const cmdStart = atlas.charsGids(BASH_VAR_IDENT_START);
  const cmdCont = atlas.charsGids(BASH_CMD_CONT_CHARS);
  const opEqual: GlyphSet = [atlas.charVariant("=", "op")];
  const opParenOpen: GlyphSet = [atlas.charVariant("(", "op")];
  const opParenClose: GlyphSet = [atlas.charVariant(")", "op")];
  const opPipe: GlyphSet = [atlas.charVariant("|", "op")];

  // Leading whitespace at command position stays uncolored so indentation doesn't enter _bt
  const rules: ChainRuleSpec[] = [{ input: [ws], actions: [] }];

  // Non-command words at command position: assignments (`foo=...`) and case patterns (`dev|prod)`)
  for (let len = 28; len >= 1; len -= 1) {
    const input: GlyphSet[] = [cmdStart];
    for (let k = 1; k < len; k += 1) {
      input.push(cmdCont);
    }
    rules.push({
      input,
      lookahead: [opEqual],
      actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
    });
    if (len <= 20) {
      rules.push({
        backtrack: [opParenOpen],
        input,
        lookahead: [opParenClose],
        actions: [{ sequenceIndex: 0, lookupName: "to_fn" }],
      });
      rules.push({
        input,
        lookahead: [[...opParenClose, ...opPipe]],
        actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
      });
    }
  }

  // Enter fn on command-name start character; any other symbol (flags, paths, $VAR, *) enters _bt
  rules.push(
    { input: [cmdStart], actions: [{ sequenceIndex: 0, lookupName: "to_fn" }] },
    { input: [lexAll], actions: [{ sequenceIndex: 0, lookupName: "to_bt" }] },
  );

  return rules;
}

function buildBashCommandLookup(atlas: GlyphAtlas): GsubLookupSpec {
  const ws: GlyphSet = [atlas.charGid(" ")];
  return {
    kind: "chain",
    name: "bash_cmd_pos",
    rules: [...buildBashArgPropagationRules(atlas, ws), ...buildBashCmdEntryRules(atlas, ws)],
  };
}

export const BASH_GRAMMAR: LanguageGrammar = {
  id: "bash",
  name: "Bash",
  shortName: "Bash",
  sampleCode: BASH_SAMPLE_CODE,
  buildLookups(atlas: GlyphAtlas) {
    const lookups: GsubLookupSpec[] = [];
    const featureLookups: string[] = [];

    const lex = buildBashLexLookups(atlas);
    lookups.push(...lex.earlyLookups);
    featureLookups.push(...lex.earlyNames);

    featureLookups.push("mark_ident_unsafe");

    const wordBoundary = atlas.charsGids(`${IDENT_CHARS}-/:.`);
    const kw = buildWordLengthLookups({
      atlas,
      prefix: "bash_kw",
      words: BASH_KEYWORDS,
      targetLookup: "to_kw",
      identSet: wordBoundary,
      beforeMemberDot: wordBoundary,
      guardMemberDot: false,
    });
    lookups.push(...kw.lookups);
    featureLookups.push(...kw.lookupNames);

    const nums = buildBashNumberLookups(atlas);
    lookups.push(...nums.lookups);
    featureLookups.push(...nums.names);

    const ops = buildBashOperatorLookup(atlas);
    lookups.push(ops);
    featureLookups.push(ops.name);

    const cmdPos = buildBashCommandLookup(atlas);
    lookups.push(cmdPos);
    featureLookups.push(cmdPos.name);

    lookups.push(lex.finalLookup);
    featureLookups.push(lex.finalLookup.name);

    return { lookups, featureLookups };
  },
};
