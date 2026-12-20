import type { ColrV0Entry } from "../colr-cpal.ts";
import type {
  ChainRuleSpec,
  GlyphSet,
  GsubFeatureSpec,
  GsubLookupSpec,
  GsubSpec,
} from "../gsub-compiler.ts";
import type { AddedGlyphMetric } from "../sfnt.ts";
import { BUCKET_META } from "./themes.ts";
import type { ColoredBucket } from "./themes.ts";

export const ASCII_START = 0x20;
export const ASCII_PRINT_START = 0x21;
export const ASCII_END = 0x7e;

export const LEX_BUCKETS: ReadonlySet<ColoredBucket> = new Set(["cmt", "str"]);

export const LEX_TRANSIENT_SUFFIXES = ["_lc", "_bc", "_dq", "_sq", "_bt", "_te"] as const;
export type LexTransientSuffix = (typeof LEX_TRANSIENT_SUFFIXES)[number];

export const BLOCK_COMMENT_OPEN_SUFFIX = "_bc_open";
export const TEMPLATE_EXPR_OPEN_SUFFIX = "_te_open";
export const HEX_TRANSIENT_SUFFIX = "_hex";

/** Extra Unicode codepoint ranges carried through comment/string FSMs when monospace-matched. */
export const LEX_EXTRA_RANGES: readonly (readonly [number, number])[] = [
  [0x0009, 0x0009], // Tab
  [0x00a0, 0x00ff], // Latin-1 Supplement
  [0x2010, 0x2026], // General Punctuation
  [0x2190, 0x2199], // Common Arrows
];

export const HEX_CHARS = "0123456789abcdefABCDEFxX_";
export const UPPER_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const LOWER_CHARS = "abcdefghijklmnopqrstuvwxyz";
export const DIGIT_CHARS = "0123456789";
export const IDENT_START_CHARS = `${UPPER_CHARS}${LOWER_CHARS}_$`;
export const IDENT_CHARS = `${IDENT_START_CHARS}${DIGIT_CHARS}`;
export const OPERATOR_CHARS = "=+-*/!?:|&<>%^~.,;()[]{}";

export interface GlyphAtlas {
  readonly baseNumGlyphs: number;
  readonly monospaceAdvance: number;
  readonly asciiGids: ReadonlyMap<number, number>;
  readonly lexExtraGids: readonly number[];
  readonly lexAllGids: readonly number[];
  readonly allPrintGids: readonly number[];
  readonly addedMetrics: readonly AddedGlyphMetric[];
  readonly colrEntries: readonly ColrV0Entry[];
  /** Look up base GID for a printable ASCII char or space. */
  charGid(ch: string): number;
  /** Look up variant GID for a base GID and suffix (e.g. `kw`, `str`, `_lc`). */
  variantGid(baseGid: number, suffix: string): number;
  /** Look up variant GID for an ASCII char and suffix. */
  charVariant(ch: string, suffix: string): number;
  /** Map a string of ASCII chars to base or variant GIDs. */
  charsGids(chars: string, suffix?: string): number[];
}

export interface SingleCharStateSpec {
  readonly char: string;
  readonly suffix: string;
}

export interface CreateGlyphAtlasOptions {
  cmap: ReadonlyMap<number, number>;
  advances: Uint16Array;
  emptyContourGids: ReadonlySet<number>;
  baseNumGlyphs: number;
  /** Additional whole-lexAllGids transient FSM suffixes requested by selected languages. */
  extraTransientSuffixes?: readonly string[];
  /** Additional single-character transient states requested by selected languages. */
  extraSingleCharStates?: readonly SingleCharStateSpec[];
}

export function createGlyphAtlas(options: CreateGlyphAtlasOptions): GlyphAtlas {
  const {
    cmap,
    advances,
    emptyContourGids,
    baseNumGlyphs,
    extraTransientSuffixes = [],
    extraSingleCharStates = [],
  } = options;

  const asciiGids = new Map<number, number>();
  const missing: string[] = [];
  for (let cp = ASCII_START; cp <= ASCII_END; cp += 1) {
    const gid = cmap.get(cp);
    if (gid === undefined || gid === 0) {
      missing.push(`0x${cp.toString(16).toUpperCase()} ('${String.fromCharCode(cp)}')`);
    } else {
      asciiGids.set(cp, gid);
    }
  }
  if (missing.length > 0) {
    throw new Error(`Input font is missing required ASCII glyphs: ${missing.join(", ")}`);
  }

  const spaceGid = asciiGids.get(ASCII_START) ?? 0;
  const monospaceAdvance = advances[spaceGid] ?? 0;
  if (monospaceAdvance <= 0) {
    throw new Error(`Invalid space glyph advanceWidth: ${monospaceAdvance}`);
  }

  const seenBaseGids = new Set<number>(asciiGids.values());
  const lexExtraGids: number[] = [];
  for (const [startCp, endCp] of LEX_EXTRA_RANGES) {
    for (let cp = startCp; cp <= endCp; cp += 1) {
      const gid = cmap.get(cp);
      if (gid === undefined || gid === 0 || seenBaseGids.has(gid)) {
        continue;
      }
      if (advances[gid] !== monospaceAdvance) {
        continue;
      }
      seenBaseGids.add(gid);
      lexExtraGids.push(gid);
    }
  }

  const allAsciiGids: number[] = [];
  for (let cp = ASCII_START; cp <= ASCII_END; cp += 1) {
    const gid = asciiGids.get(cp);
    if (gid !== undefined) {
      allAsciiGids.push(gid);
    }
  }
  const allPrintGids: number[] = [];
  for (let cp = ASCII_PRINT_START; cp <= ASCII_END; cp += 1) {
    const gid = asciiGids.get(cp);
    if (gid !== undefined) {
      allPrintGids.push(gid);
    }
  }

  const lexColorableGids = [...allAsciiGids, ...lexExtraGids];
  const lexAllGids = [...lexColorableGids, 0]; // include .notdef (gid 0)

  const addedMetrics: AddedGlyphMetric[] = [];
  const colrEntries: ColrV0Entry[] = [];
  const variantMap = new Map<string, number>();

  const allocateVariant = (baseGid: number, suffix: string, paletteIndex?: number): number => {
    const key = `${baseGid}:${suffix}`;
    const existing = variantMap.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const newGid = baseNumGlyphs + addedMetrics.length;
    const baseAdv = advances[baseGid] ?? monospaceAdvance;
    addedMetrics.push({
      name: `g${baseGid}.${suffix}`,
      advanceWidth: baseAdv,
      lsb: 0,
      sourceGid: baseGid,
    });
    variantMap.set(key, newGid);
    if (paletteIndex !== undefined && !emptyContourGids.has(baseGid)) {
      colrEntries.push({ baseGlyphId: newGid, layerGlyphId: baseGid, paletteIndex });
    }
    return newGid;
  };

  // Colored variants for the 8 canonical buckets
  for (const bucket of BUCKET_META) {
    const bases = LEX_BUCKETS.has(bucket.suffix) ? lexColorableGids : allPrintGids;
    for (const baseGid of bases) {
      allocateVariant(baseGid, bucket.suffix, bucket.paletteIndex);
    }
  }

  // Transient FSM state glyphs (base + language-requested on-demand states)
  const transientSuffixes = new Set<string>([...LEX_TRANSIENT_SUFFIXES, ...extraTransientSuffixes]);
  for (const suffix of transientSuffixes) {
    for (const baseGid of lexAllGids) {
      allocateVariant(baseGid, suffix);
    }
  }

  const asteriskGid = asciiGids.get("*".charCodeAt(0)) ?? 0;
  allocateVariant(asteriskGid, BLOCK_COMMENT_OPEN_SUFFIX);

  const braceLeftGid = asciiGids.get("{".charCodeAt(0)) ?? 0;
  allocateVariant(braceLeftGid, TEMPLATE_EXPR_OPEN_SUFFIX);

  for (const spec of extraSingleCharStates) {
    const gid = asciiGids.get(spec.char.charCodeAt(0));
    if (gid === undefined) {
      throw new Error(`Extra transient state char '${spec.char}' is not in ASCII atlas`);
    }
    allocateVariant(gid, spec.suffix);
  }

  for (const ch of HEX_CHARS) {
    const baseGid = asciiGids.get(ch.charCodeAt(0)) ?? 0;
    allocateVariant(baseGid, HEX_TRANSIENT_SUFFIX);
  }

  const charGid = (ch: string): number => {
    const gid = asciiGids.get(ch.charCodeAt(0));
    if (gid === undefined) {
      throw new Error(`Character '${ch}' is not in ASCII atlas`);
    }
    return gid;
  };

  const variantGid = (baseGid: number, suffix: string): number => {
    const gid = variantMap.get(`${baseGid}:${suffix}`);
    if (gid === undefined) {
      throw new Error(`Missing variant glyph for base gid ${baseGid} suffix '${suffix}'`);
    }
    return gid;
  };

  const charVariant = (ch: string, suffix: string): number => variantGid(charGid(ch), suffix);

  const charsGids = (chars: string, suffix?: string): number[] => {
    const out: number[] = [];
    for (const ch of chars) {
      const base = charGid(ch);
      out.push(suffix ? variantGid(base, suffix) : base);
    }
    return out;
  };

  return {
    baseNumGlyphs,
    monospaceAdvance,
    asciiGids,
    lexExtraGids,
    lexAllGids,
    allPrintGids,
    addedMetrics,
    colrEntries,
    charGid,
    variantGid,
    charVariant,
    charsGids,
  };
}

export function buildSharedHelperLookups(atlas: GlyphAtlas): GsubLookupSpec[] {
  const lexAll = atlas.lexAllGids;
  const lexCmtNorm = lexAll.map((gid) => (gid === 0 ? 0 : atlas.variantGid(gid, "cmt")));
  const lexStrNorm = lexAll.map((gid) => (gid === 0 ? 0 : atlas.variantGid(gid, "str")));
  const zip = (from: readonly number[], to: readonly number[]): [number, number][] =>
    from.map((g, i) => [g, to[i] ?? g]);

  const hexBase = atlas.charsGids(HEX_CHARS);
  const unsafeJoinChars = atlas.charsGids(`${IDENT_CHARS}-<#/:.`);
  const allPrint = atlas.allPrintGids;
  const toBucketPairs = (bucket: ColoredBucket): [number, number][] =>
    zip(
      allPrint,
      allPrint.map((g) => atlas.variantGid(g, bucket)),
    );

  return [
    {
      kind: "single",
      name: "to_lc",
      pairs: zip(
        lexAll,
        lexAll.map((g) => atlas.variantGid(g, "_lc")),
      ),
    },
    {
      kind: "single",
      name: "to_bc",
      pairs: zip(
        lexAll,
        lexAll.map((g) => atlas.variantGid(g, "_bc")),
      ),
    },
    {
      kind: "single",
      name: "to_bc_open",
      pairs: [[atlas.charGid("*"), atlas.charVariant("*", BLOCK_COMMENT_OPEN_SUFFIX)]],
    },
    {
      kind: "single",
      name: "to_dq",
      pairs: zip(
        lexAll,
        lexAll.map((g) => atlas.variantGid(g, "_dq")),
      ),
    },
    {
      kind: "single",
      name: "to_sq",
      pairs: zip(
        lexAll,
        lexAll.map((g) => atlas.variantGid(g, "_sq")),
      ),
    },
    {
      kind: "single",
      name: "to_bt",
      pairs: zip(
        lexAll,
        lexAll.map((g) => atlas.variantGid(g, "_bt")),
      ),
    },
    {
      kind: "single",
      name: "to_te",
      pairs: zip(
        lexAll,
        lexAll.map((g) => atlas.variantGid(g, "_te")),
      ),
    },
    {
      kind: "single",
      name: "to_te_open",
      pairs: [[atlas.charGid("{"), atlas.charVariant("{", TEMPLATE_EXPR_OPEN_SUFFIX)]],
    },
    { kind: "single", name: "to_cmt", pairs: zip(lexAll, lexCmtNorm) },
    { kind: "single", name: "to_str", pairs: zip(lexAll, lexStrNorm) },
    {
      kind: "single",
      name: "to_hex",
      pairs: zip(hexBase, atlas.charsGids(HEX_CHARS, HEX_TRANSIENT_SUFFIX)),
    },
    { kind: "single", name: "to_kw", pairs: toBucketPairs("kw") },
    { kind: "single", name: "to_num", pairs: toBucketPairs("num") },
    { kind: "single", name: "to_fn", pairs: toBucketPairs("fn") },
    { kind: "single", name: "to_type", pairs: toBucketPairs("type") },
    { kind: "single", name: "to_dec", pairs: toBucketPairs("dec") },
    { kind: "single", name: "to_op", pairs: toBucketPairs("op") },
    // Identity (delta=0) lookup used solely to trigger HarfBuzz UNSAFE_TO_BREAK across adjacent
    // word/tag/property glyphs so browsers reshape whole tokens incrementally during live typing.
    { kind: "single", name: "noop_ident", pairs: zip(unsafeJoinChars, unsafeJoinChars) },
    {
      kind: "chain",
      name: "mark_ident_unsafe",
      rules: [
        {
          backtrack: [unsafeJoinChars],
          input: [unsafeJoinChars],
          actions: [{ sequenceIndex: 0, lookupName: "noop_ident" }],
        },
      ],
    },
  ];
}

export interface WordLengthLookupOptions {
  atlas: GlyphAtlas;
  prefix: string;
  words: readonly string[];
  targetLookup: string;
  identSet: GlyphSet;
  beforeMemberDot: GlyphSet;
  contextualWords?: ReadonlySet<string>;
  accessorWords?: ReadonlySet<string>;
  guardMemberDot?: boolean;
  guardCallAndColonAll?: boolean;
  /** Match ASCII letters case-insensitively using 2-glyph [lower, upper] sets (no permutations). */
  caseInsensitive?: boolean;
}

export function buildWordLengthLookups(options: WordLengthLookupOptions): {
  lookups: GsubLookupSpec[];
  lookupNames: string[];
} {
  const {
    atlas,
    prefix,
    words,
    targetLookup,
    identSet,
    beforeMemberDot,
    contextualWords,
    accessorWords,
    guardMemberDot = true,
    guardCallAndColonAll = false,
    caseInsensitive = false,
  } = options;

  const byLen = new Map<number, string[]>();
  for (const word of words) {
    const group = byLen.get(word.length) ?? [];
    group.push(word);
    byLen.set(word.length, group);
  }

  const period: GlyphSet = [atlas.charGid(".")];
  const question: GlyphSet = [atlas.charGid("?")];
  const parenLeft = atlas.charGid("(");
  const parenRight = atlas.charGid(")");
  const bracketRight = atlas.charGid("]");
  const braceRight = atlas.charGid("}");
  const colon = atlas.charGid(":");
  const semicolon = atlas.charGid(";");
  const comma = atlas.charGid(",");
  const space: GlyphSet = [atlas.charGid(" ")];
  const equal = atlas.charGid("=");

  const lookups: GsubLookupSpec[] = [];
  const lookupNames: string[] = [];

  const lengths = [...byLen.keys()].toSorted((a, b) => b - a);
  for (const length of lengths) {
    const group = (byLen.get(length) ?? []).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const name = `${prefix}_len_${length}`;
    const rules: ChainRuleSpec[] = [];

    for (const word of group) {
      const input: GlyphSet[] = [...word].map((ch) => {
        if (!caseInsensitive) {
          return [atlas.charGid(ch)];
        }
        const lower = ch.toLowerCase();
        const upper = ch.toUpperCase();
        return lower === upper ? [atlas.charGid(ch)] : [atlas.charGid(lower), atlas.charGid(upper)];
      });
      const isContextual = contextualWords?.has(word) ?? false;
      const isAccessor = accessorWords?.has(word) ?? false;

      rules.push({ backtrack: [identSet], input, actions: [] });
      rules.push({ input, lookahead: [identSet], actions: [] });

      if (guardMemberDot) {
        rules.push({ backtrack: [beforeMemberDot, period], input, actions: [] });
      }
      if (guardCallAndColonAll || isContextual) {
        rules.push({ input, lookahead: [[parenLeft, colon]], actions: [] });
      }
      if (isContextual) {
        rules.push({ input, lookahead: [[atlas.charGid("."), equal]], actions: [] });
        rules.push({ input, lookahead: [question, period], actions: [] });
        rules.push({ input, lookahead: [space, [equal]], actions: [] });
      }
      if (isAccessor) {
        rules.push({
          input,
          lookahead: [[semicolon, comma, parenRight, braceRight, bracketRight]],
          actions: [],
        });
        rules.push({ input, lookahead: [space, [braceRight, comma]], actions: [] });
      }

      rules.push({
        input,
        actions: input.map((_, idx) => ({ sequenceIndex: idx, lookupName: targetLookup })),
      });
    }

    lookups.push({ kind: "chain", name, rules });
    lookupNames.push(name);
  }

  return { lookups, lookupNames };
}

export function normalizeTransientPairs(
  atlas: GlyphAtlas,
  suffix: string,
  bucket: ColoredBucket,
): [number, number][] {
  return atlas.lexAllGids.map((base): [number, number] => [
    atlas.variantGid(base, suffix),
    base === 0 ? 0 : atlas.variantGid(base, bucket),
  ]);
}

export interface CallCascadeLookupOptions {
  atlas: GlyphAtlas;
  prefix: string;
  identChars: string;
  targetLookup?: string;
  targetBucket?: ColoredBucket;
  passes?: number;
  chunkSize?: number;
}

/**
 * Highlight function/call identifiers before `(` via a chunked right-to-left cascade
 * (default 5 passes x 8 chars = up to 40 chars) without split-coloring long identifiers.
 * Must run after numeric literal highlighting so standalone digits before `(` are already `.num`.
 */
export function buildCallCascadeLookups(options: CallCascadeLookupOptions): {
  lookups: GsubLookupSpec[];
  names: string[];
} {
  const {
    atlas,
    prefix,
    identChars,
    targetLookup = "to_fn",
    targetBucket = "fn",
    passes = 5,
    chunkSize = 8,
  } = options;
  const ident = atlas.charsGids(identChars);
  const coloredIdent = atlas.charsGids(identChars, targetBucket);
  const parenLeft: GlyphSet = [atlas.charGid("(")];
  const lookups: GsubLookupSpec[] = [];
  const names: string[] = [];

  for (let pass = 1; pass <= passes; pass += 1) {
    const lookahead = pass === 1 ? parenLeft : coloredIdent;
    const rules: ChainRuleSpec[] = [];
    for (let len = chunkSize; len >= 1; len -= 1) {
      const input: GlyphSet[] = Array.from({ length: len }, () => ident);
      rules.push({
        input,
        lookahead: [lookahead],
        actions: input.map((_, idx) => ({ sequenceIndex: idx, lookupName: targetLookup })),
      });
    }
    const name = `${prefix}_${pass}`;
    lookups.push({ kind: "chain", name, rules });
    names.push(name);
  }
  return { lookups, names };
}

export interface LanguageGrammar {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly sampleCode: string;
  readonly extraTransientSuffixes?: readonly string[];
  readonly extraSingleCharStates?: readonly SingleCharStateSpec[];
  buildLookups(atlas: GlyphAtlas): { lookups: GsubLookupSpec[]; featureLookups: string[] };
}

export interface LanguageFeatureBinding {
  readonly languageId: string;
  readonly featureTag: string;
  readonly lookupCount: number;
}

export function compileLanguagesToGsubSpec(
  atlas: GlyphAtlas,
  languages: readonly LanguageGrammar[],
): { spec: GsubSpec; bindings: LanguageFeatureBinding[] } {
  if (languages.length === 0) {
    throw new Error("At least one language grammar must be selected");
  }
  if (languages.length > 21) {
    throw new RangeError(
      `Maximum 21 languages supported (calt + ss01..ss20), got ${languages.length}`,
    );
  }

  const lookups: GsubLookupSpec[] = [...buildSharedHelperLookups(atlas)];
  const features: GsubFeatureSpec[] = [];
  const bindings: LanguageFeatureBinding[] = [];

  for (let i = 0; i < languages.length; i += 1) {
    const lang = languages[i];
    if (!lang) {
      continue;
    }
    const featureTag = i === 0 ? "calt" : `ss${String(i).padStart(2, "0")}`;
    const built = lang.buildLookups(atlas);
    lookups.push(...built.lookups);
    features.push({ tag: featureTag, lookupNames: built.featureLookups });
    bindings.push({
      languageId: lang.id,
      featureTag,
      lookupCount: built.featureLookups.length,
    });
  }

  return { spec: { lookups, features }, bindings };
}
