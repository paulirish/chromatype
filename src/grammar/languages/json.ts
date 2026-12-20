import type { GlyphSet, GsubLookupSpec } from "../../gsub-compiler.ts";
import { DIGIT_CHARS, IDENT_CHARS, buildWordLengthLookups } from "../ir.ts";
import type { GlyphAtlas, LanguageGrammar } from "../ir.ts";

const JSON_LITERALS: readonly string[] = ["false", "true", "null"];
const JSON_PUNCT_CHARS = "{}[],:";

const JSON_SAMPLE_CODE = `{
  "name": "chromatype",
  "version": "1.0.0",
  "features": {
    "primary": "calt",
    "stylisticSets": ["ss01", "ss02"],
    "zeroRuntimeJs": true,
    "maxBuildMs": 45.5,
    "deprecated": null
  }
}`;

export const JSON_GRAMMAR: LanguageGrammar = {
  id: "json",
  name: "JSON",
  shortName: "JSON",
  sampleCode: JSON_SAMPLE_CODE,
  buildLookups(atlas: GlyphAtlas) {
    const lexAll = atlas.lexAllGids;
    const dq = lexAll.map((g) => atlas.variantGid(g, "_dq"));
    const lexStrNorm = lexAll.map((g) => (g === 0 ? 0 : atlas.variantGid(g, "str")));

    const quoteDbl: GlyphSet = [atlas.charGid('"')];
    const backslash: GlyphSet = [atlas.charGid("\\")];
    const ident = atlas.charsGids(IDENT_CHARS);
    const digits = atlas.charsGids(DIGIT_CHARS);
    const numDigits = atlas.charsGids(DIGIT_CHARS, "num");
    const period: GlyphSet = [atlas.charGid(".")];
    const hyphen: GlyphSet = [atlas.charGid("-")];
    const expGlyphs: GlyphSet = [atlas.charGid("e"), atlas.charGid("E")];
    const signGlyphs: GlyphSet = [atlas.charGid("+"), atlas.charGid("-")];
    const numCont = [
      ...numDigits,
      atlas.charVariant(".", "num"),
      atlas.charVariant("e", "num"),
      atlas.charVariant("E", "num"),
      atlas.charVariant("+", "num"),
      atlas.charVariant("-", "num"),
    ];

    const lexStrings: GsubLookupSpec = {
      kind: "chain",
      name: "json_lex_strings",
      rules: [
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
        { input: [quoteDbl], actions: [{ sequenceIndex: 0, lookupName: "to_dq" }] },
      ],
    };

    const normalizeStrings: GsubLookupSpec = {
      kind: "single",
      name: "json_normalize_strings",
      pairs: dq.map((g, i) => [g, lexStrNorm[i] ?? g]),
    };

    const literals = buildWordLengthLookups({
      atlas,
      prefix: "json_literals",
      words: JSON_LITERALS,
      targetLookup: "to_kw",
      identSet: ident,
      beforeMemberDot: ident,
      guardMemberDot: false,
    });

    const lexNumbers: GsubLookupSpec = {
      kind: "chain",
      name: "json_lex_numbers",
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
        {
          input: [hyphen],
          lookahead: [digits],
          actions: [{ sequenceIndex: 0, lookupName: "to_num" }],
        },
        { input: [digits], actions: [{ sequenceIndex: 0, lookupName: "to_num" }] },
      ],
    };

    const punctBase = atlas.charsGids(JSON_PUNCT_CHARS);
    const punctColor = atlas.charsGids(JSON_PUNCT_CHARS, "op");
    const highlightPunct: GsubLookupSpec = {
      kind: "single",
      name: "json_highlight_punct",
      pairs: punctBase.map((g, i) => [g, punctColor[i] ?? g]),
    };

    const lookups: GsubLookupSpec[] = [
      lexStrings,
      normalizeStrings,
      ...literals.lookups,
      lexNumbers,
      highlightPunct,
    ];
    const featureLookups = [
      lexStrings.name,
      normalizeStrings.name,
      "mark_ident_unsafe",
      ...literals.lookupNames,
      lexNumbers.name,
      highlightPunct.name,
    ];

    return { lookups, featureLookups };
  },
};
