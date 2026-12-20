import type { ChainRuleSpec, GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import { DIGIT_CHARS, LOWER_CHARS, UPPER_CHARS } from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

const HTML_COMMENT_OPEN_SUFFIX = "_hc_open";
const TAG_START_CHARS = `${UPPER_CHARS}${LOWER_CHARS}`;
const TAG_NAME_CHARS = `${UPPER_CHARS}${LOWER_CHARS}${DIGIT_CHARS}-_:`;
const ATTR_NAME_CHARS = `${UPPER_CHARS}${LOWER_CHARS}${DIGIT_CHARS}-_:@.`;
const ENTITY_START_CHARS = `${UPPER_CHARS}${LOWER_CHARS}#`;
const ENTITY_BODY_CHARS = `${UPPER_CHARS}${LOWER_CHARS}${DIGIT_CHARS}`;

/** Common HTML boolean attributes that may appear standalone on indented multi-line tag lines. */
const STANDALONE_BOOL_ATTRS: readonly string[] = [
  "allowfullscreen",
  "autocomplete",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "hidden",
  "inert",
  "ismap",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
  "async",
];

const HTML_SAMPLE_CODE = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
  <!-- Zero-JS syntax highlighting via OpenType COLR/CPAL -->
  <body class="app-shell" data-ready="true">
    <h1>Highlighting that doesn't need JavaScript</h1>
    <p>Compiled into GSUB &amp; COLR/CPAL &#x2014; zero DOM spans!</p>
    <my-editor data-lang="html" spellcheck="false" autofocus></my-editor>
  </body>
</html>`;

function buildHtmlLexLookups(atlas: GlyphAtlas): {
  lookups: GsubLookupSpec[];
  names: string[];
} {
  const lexAll = atlas.lexAllGids;
  const bc = lexAll.map((g) => atlas.variantGid(g, "_bc"));
  const lc = lexAll.map((g) => atlas.variantGid(g, "_lc"));
  const bt = lexAll.map((g) => atlas.variantGid(g, "_bt"));
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq"));
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq"));

  const hcOpen = atlas.charVariant("-", HTML_COMMENT_OPEN_SUFFIX);
  const bcDash = atlas.charVariant("-", "_bc");
  const strDq = atlas.charVariant('"', "str");
  const strSq = atlas.charVariant("'", "str");
  const inTagPrev: GlyphSet = [...bt, strDq, strSq];

  const lt: GlyphSet = [atlas.charGid("<")];
  const gt: GlyphSet = [atlas.charGid(">")];
  const bang: GlyphSet = [atlas.charGid("!")];
  const dash: GlyphSet = [atlas.charGid("-")];
  const slash: GlyphSet = [atlas.charGid("/")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const tagStart = atlas.charsGids(TAG_START_CHARS);

  const toHcOpen: GsubLookupSpec = {
    kind: "single",
    name: "html_to_hc_open",
    pairs: [[atlas.charGid("-"), hcOpen]],
  };

  const lexMain: GsubLookupSpec = {
    kind: "chain",
    name: "html_lex_main",
    rules: [
      // 1. Inside HTML comment (<!-- ... -->)
      {
        backtrack: [[bcDash], [bcDash]],
        input: [gt],
        actions: [{ sequenceIndex: 0, lookupName: "to_cmt" }],
      },
      {
        backtrack: [[hcOpen]],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_bc" }],
      },
      {
        backtrack: [bc],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_bc" }],
      },

      // 2. Inside <!DOCTYPE ...> (reuses _lc transient state -> normalized to kw)
      {
        backtrack: [lc],
        input: [gt],
        actions: [{ sequenceIndex: 0, lookupName: "to_kw" }],
      },
      {
        backtrack: [lc],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_lc" }],
      },

      // 3. Inside tag-scoped double-quoted attribute value
      {
        backtrack: [dq],
        input: [quoteDbl],
        actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
      },
      {
        backtrack: [dq],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_dq" }],
      },

      // 4. Inside tag-scoped single-quoted attribute value
      {
        backtrack: [sq],
        input: [quoteSgl],
        actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
      },
      {
        backtrack: [sq],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_sq" }],
      },

      // 5. Inside open/close tag (<...>, </...>) — quotes only open strings here!
      {
        backtrack: [inTagPrev],
        input: [quoteDbl],
        actions: [{ sequenceIndex: 0, lookupName: "to_dq" }],
      },
      {
        backtrack: [inTagPrev],
        input: [quoteSgl],
        actions: [{ sequenceIndex: 0, lookupName: "to_sq" }],
      },
      {
        backtrack: [inTagPrev],
        input: [slash, gt],
        actions: [
          { sequenceIndex: 0, lookupName: "to_op" },
          { sequenceIndex: 1, lookupName: "to_op" },
        ],
      },
      {
        backtrack: [inTagPrev],
        input: [gt],
        actions: [{ sequenceIndex: 0, lookupName: "to_op" }],
      },
      {
        backtrack: [inTagPrev],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_bt" }],
      },

      // 6. Entry triggers from body text (body quotes & apostrophes stay untouched!)
      {
        input: [lt, bang, dash, dash],
        actions: [
          { sequenceIndex: 0, lookupName: "to_cmt" },
          { sequenceIndex: 1, lookupName: "to_cmt" },
          { sequenceIndex: 2, lookupName: "to_cmt" },
          { sequenceIndex: 3, lookupName: toHcOpen.name },
        ],
      },
      {
        input: [lt, bang],
        lookahead: [tagStart],
        actions: [
          { sequenceIndex: 0, lookupName: "to_lc" },
          { sequenceIndex: 1, lookupName: "to_lc" },
        ],
      },
      {
        input: [lt, slash, tagStart],
        actions: [
          { sequenceIndex: 0, lookupName: "to_op" },
          { sequenceIndex: 1, lookupName: "to_op" },
          { sequenceIndex: 2, lookupName: "to_bt" },
        ],
      },
      {
        input: [lt, tagStart],
        actions: [
          { sequenceIndex: 0, lookupName: "to_op" },
          { sequenceIndex: 1, lookupName: "to_bt" },
        ],
      },
    ],
  };

  const printGidSet = new Set(atlas.allPrintGids);
  const normalizeLex: GsubLookupSpec = {
    kind: "single",
    name: "html_normalize_lex",
    pairs: [
      [hcOpen, atlas.charVariant("-", "cmt")],
      ...bc.map((g, i): [number, number] => {
        const base = lexAll[i] ?? 0;
        return [g, base === 0 ? 0 : atlas.variantGid(base, "cmt")];
      }),
      ...lc.map((g, i): [number, number] => {
        const base = lexAll[i] ?? 0;
        return [g, printGidSet.has(base) ? atlas.variantGid(base, "kw") : base];
      }),
      ...dq.map((g, i): [number, number] => {
        const base = lexAll[i] ?? 0;
        return [g, base === 0 ? 0 : atlas.variantGid(base, "str")];
      }),
      ...sq.map((g, i): [number, number] => {
        const base = lexAll[i] ?? 0;
        return [g, base === 0 ? 0 : atlas.variantGid(base, "str")];
      }),
    ],
  };

  return {
    lookups: [toHcOpen, lexMain, normalizeLex],
    names: [lexMain.name, normalizeLex.name],
  };
}

function buildHtmlTagColorLookups(atlas: GlyphAtlas): {
  lookups: GsubLookupSpec[];
  names: string[];
} {
  const lexAll = atlas.lexAllGids;
  const btTagName = atlas.charsGids(TAG_NAME_CHARS, "_bt");
  const kwTagName = atlas.charsGids(TAG_NAME_CHARS, "kw");

  const btAttrName = atlas.charsGids(ATTR_NAME_CHARS, "_bt");

  const opLt = atlas.charVariant("<", "op");
  const opSlash = atlas.charVariant("/", "op");
  const btEq = atlas.charVariant("=", "_bt");
  const btSlash = atlas.charVariant("/", "_bt");

  const btToKw: GsubLookupSpec = {
    kind: "single",
    name: "html_bt_to_kw",
    pairs: btTagName.map((g, i) => [g, kwTagName[i] ?? g]),
  };

  const colorTagNames: GsubLookupSpec = {
    kind: "chain",
    name: "html_color_tag_names",
    rules: [
      {
        backtrack: [[opLt, opSlash]],
        input: [btTagName],
        actions: [{ sequenceIndex: 0, lookupName: btToKw.name }],
      },
      {
        backtrack: [kwTagName],
        input: [btTagName],
        actions: [{ sequenceIndex: 0, lookupName: btToKw.name }],
      },
    ],
  };

  const btAttrSet = new Set(btAttrName);
  const colorRemainingTag: GsubLookupSpec = {
    kind: "single",
    name: "html_color_remaining_tag",
    pairs: lexAll.map((base): [number, number] => {
      const btGid = atlas.variantGid(base, "_bt");
      if (btGid === btEq) {
        return [btGid, atlas.charVariant("=", "op")];
      }
      if (btGid === btSlash) {
        return [btGid, atlas.charVariant("/", "op")];
      }
      if (btAttrSet.has(btGid)) {
        return [btGid, atlas.variantGid(base, "dec")];
      }
      return [btGid, base];
    }),
  };

  return {
    lookups: [btToKw, colorTagNames, colorRemainingTag],
    names: [colorTagNames.name, colorRemainingTag.name],
  };
}

/**
 * Handle multi-line HTML tag continuation lines where `<tag` appeared on an earlier line:
 *   id="editor-stage"
 *   placeholder='Enter "foo"'
 *   autofocus
 *   />
 */
function buildHtmlMultilineTagLookups(atlas: GlyphAtlas): {
  lookups: GsubLookupSpec[];
  names: string[];
} {
  const lexAll = atlas.lexAllGids;
  const dq = lexAll.map((g) => atlas.variantGid(g, "_dq"));
  const sq = lexAll.map((g) => atlas.variantGid(g, "_sq"));
  const space: GlyphSet = [atlas.charGid(" ")];
  const eq: GlyphSet = [atlas.charGid("=")];
  const gt: GlyphSet = [atlas.charGid(">")];
  const slash: GlyphSet = [atlas.charGid("/")];
  const quoteDbl: GlyphSet = [atlas.charGid('"')];
  const quoteSgl: GlyphSet = [atlas.charGid("'")];
  const attrChars = atlas.charsGids(ATTR_NAME_CHARS);
  const allNonWs = atlas.allPrintGids;

  // 1. Standalone indented attribute assignments: `  attr-name="value"` or `  attr-name='value'`
  const attrRules: ChainRuleSpec[] = [];
  for (let len = 20; len >= 1; len -= 1) {
    const input: GlyphSet[] = [];
    for (let k = 0; k < len; k += 1) {
      input.push(attrChars);
    }
    input.push(eq);
    attrRules.push({
      backtrack: [space],
      input,
      lookahead: [[atlas.charGid('"'), atlas.charGid("'")]],
      actions: [
        ...Array.from({ length: len }, (_, idx) => ({ sequenceIndex: idx, lookupName: "to_dec" })),
        { sequenceIndex: len, lookupName: "to_op" },
      ],
    });
  }

  const mlAttrAssign: GsubLookupSpec = {
    kind: "chain",
    name: "html_ml_attr_assign",
    rules: attrRules,
  };

  // 2. Quoted values immediately following an `op`-colored `=` (from multi-line attr lines)
  const opEq = atlas.charVariant("=", "op");
  const mlAttrStrings: GsubLookupSpec = {
    kind: "chain",
    name: "html_ml_attr_strings",
    rules: [
      {
        backtrack: [dq],
        input: [quoteDbl],
        actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
      },
      {
        backtrack: [dq],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_dq" }],
      },
      {
        backtrack: [sq],
        input: [quoteSgl],
        actions: [{ sequenceIndex: 0, lookupName: "to_str" }],
      },
      {
        backtrack: [sq],
        input: [lexAll],
        actions: [{ sequenceIndex: 0, lookupName: "to_sq" }],
      },
      {
        backtrack: [[opEq]],
        input: [quoteDbl],
        actions: [{ sequenceIndex: 0, lookupName: "to_dq" }],
      },
      {
        backtrack: [[opEq]],
        input: [quoteSgl],
        actions: [{ sequenceIndex: 0, lookupName: "to_sq" }],
      },
    ],
  };

  const normalizeMlStrings: GsubLookupSpec = {
    kind: "single",
    name: "html_normalize_ml_strings",
    pairs: [
      ...dq.map((g, i): [number, number] => {
        const base = lexAll[i] ?? 0;
        return [g, base === 0 ? 0 : atlas.variantGid(base, "str")];
      }),
      ...sq.map((g, i): [number, number] => {
        const base = lexAll[i] ?? 0;
        return [g, base === 0 ? 0 : atlas.variantGid(base, "str")];
      }),
    ],
  };

  // 3. Standalone indented tag closers (`  >` or `  />`) and boolean attributes (`  autofocus`)
  const standaloneRules: ChainRuleSpec[] = [
    // Guard against matching inside text
    { backtrack: [allNonWs], input: [slash, gt], actions: [] },
    { input: [slash, gt], lookahead: [allNonWs], actions: [] },
    {
      backtrack: [space],
      input: [slash, gt],
      actions: [
        { sequenceIndex: 0, lookupName: "to_op" },
        { sequenceIndex: 1, lookupName: "to_op" },
      ],
    },
    { backtrack: [allNonWs], input: [gt], actions: [] },
    { input: [gt], lookahead: [allNonWs], actions: [] },
    {
      backtrack: [space],
      input: [gt],
      actions: [{ sequenceIndex: 0, lookupName: "to_op" }],
    },
  ];

  for (const attr of STANDALONE_BOOL_ATTRS) {
    const input: GlyphSet[] = Array.from(attr, (ch) => [atlas.charGid(ch)]);
    standaloneRules.push({ backtrack: [allNonWs], input, actions: [] });
    standaloneRules.push({ input, lookahead: [allNonWs], actions: [] });
    standaloneRules.push({
      backtrack: [space],
      input,
      actions: input.map((_, idx) => ({ sequenceIndex: idx, lookupName: "to_dec" })),
    });
  }

  const mlStandalone: GsubLookupSpec = {
    kind: "chain",
    name: "html_ml_standalone",
    rules: standaloneRules,
  };

  return {
    lookups: [mlAttrAssign, mlAttrStrings, normalizeMlStrings, mlStandalone],
    names: [mlAttrAssign.name, mlAttrStrings.name, normalizeMlStrings.name, mlStandalone.name],
  };
}

function buildHtmlEntityLookup(atlas: GlyphAtlas): GsubLookupSpec {
  const amp: GlyphSet = [atlas.charGid("&")];
  const semi: GlyphSet = [atlas.charGid(";")];
  const startSet = atlas.charsGids(ENTITY_START_CHARS);
  const bodySet = atlas.charsGids(ENTITY_BODY_CHARS);
  const rules: ChainRuleSpec[] = [];

  for (let bodyLen = 9; bodyLen >= 1; bodyLen -= 1) {
    const input: GlyphSet[] = [amp, startSet];
    for (let k = 0; k < bodyLen; k += 1) {
      input.push(bodySet);
    }
    input.push(semi);
    rules.push({
      input,
      actions: input.map((_, idx) => ({ sequenceIndex: idx, lookupName: "to_num" })),
    });
  }

  return { kind: "chain", name: "html_entities", rules };
}

export const HTML_GRAMMAR: LanguageGrammar = {
  id: "html",
  name: "HTML",
  shortName: "HTML",
  sampleCode: HTML_SAMPLE_CODE,
  extraSingleCharStates: [{ char: "-", suffix: HTML_COMMENT_OPEN_SUFFIX }],
  buildLookups(atlas: GlyphAtlas) {
    const lex = buildHtmlLexLookups(atlas);
    const tagColor = buildHtmlTagColorLookups(atlas);
    const multiline = buildHtmlMultilineTagLookups(atlas);
    const entities = buildHtmlEntityLookup(atlas);

    return {
      lookups: [...lex.lookups, ...tagColor.lookups, ...multiline.lookups, entities],
      featureLookups: [
        ...lex.names,
        ...tagColor.names,
        "mark_ident_unsafe",
        ...multiline.names,
        entities.name,
      ],
    };
  },
};
