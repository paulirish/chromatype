import {
  CPAL_USABLE_WITH_DARK_BACKGROUND,
  CPAL_USABLE_WITH_LIGHT_BACKGROUND,
  buildColrV0,
  buildCpalV1,
} from "./colr-cpal.ts";
import {
  collectReachableGsubOutputGids,
  compileLanguagesToGsubSpec,
  createGlyphAtlas,
} from "./grammar/ir.ts";
import type { LanguageFeatureBinding, LanguageGrammar } from "./grammar/ir.ts";
import { getLanguage } from "./grammar/languages/index.ts";
import {
  BUCKET_META,
  evaluatePaletteContrast,
  paletteToOrderedHex,
  resolveThemePalettes,
} from "./grammar/themes.ts";
import type { PaletteColors, PaletteContrastReport } from "./grammar/themes.ts";
import { compileGsub } from "./gsub-compiler.ts";
import {
  SFNT_SIGNATURE_TTF,
  STRIPPED_TABLES,
  appendEmptyGlyphsTtf,
  detectOutlineFormat,
  extractFontName,
  extractTables,
  getEmptyContourGlyphIds,
  isWoff2,
  parseCmap,
  readAdvanceWidths,
  rebuildNameTable,
  rewriteSfnt,
} from "./sfnt.ts";

export type {
  BucketContrastEntry,
  BucketMeta,
  ColorBucket,
  ColoredBucket,
  PaletteColors,
  PaletteContrastReport,
  ThemePreset,
} from "./grammar/themes.ts";
export {
  BUCKETS,
  BUCKET_META,
  BUCKET_PALETTE_INDEX,
  COLORED_BUCKETS,
  THEME_PRESETS,
  WCAG_AA_NORMAL_TEXT,
  evaluatePaletteContrast,
  getThemePreset,
  resolveThemePalettes,
} from "./grammar/themes.ts";
export { LANGUAGES, getLanguage, listLanguages } from "./grammar/languages/index.ts";
export type { LanguageFeatureBinding, LanguageGrammar } from "./grammar/ir.ts";
export { contrastRatio, parseHexColor } from "./colr-cpal.ts";
export { verifyGvarSync, verifySfntChecksums } from "./sfnt.ts";

export interface PatchFontOptions {
  /** Output font family name (defaults to `<OriginalFamily> TS`). */
  familyName?: string;
  /** Ordered list of language IDs or custom grammars to pack (first binds to `calt`, subsequent to `ss01`..`ss20`). */
  languages?: readonly (string | LanguageGrammar)[];
  /** Built-in theme preset ID (`default`, `github-high-contrast`, `owl`). */
  theme?: string;
  /** Optional dark palette hex overrides. */
  darkColors?: Partial<PaletteColors>;
  /** Optional light palette hex overrides. */
  lightColors?: Partial<PaletteColors>;
  /** Emit `post` v2.0 debug glyph names (default `false` emits compact `post` v3.0). */
  emitGlyphNames?: boolean;
  /** Compress and return WOFF2 bytes alongside TTF (default `true`). */
  includeWoff2?: boolean;
  /** Allow non-monospace / proportional fonts instead of failing fast (default `false`). */
  allowProportional?: boolean;
}

export interface PatchFontStats {
  inputFormat: "ttf" | "woff2";
  originalFamily: string;
  familyName: string;
  subfamily: string;
  isMonospaced: boolean;
  monospaceAdvance: number;
  numGlyphsBefore: number;
  numGlyphsAfter: number;
  addedGlyphCount: number;
  colrGlyphCount: number;
  lexExtraGlyphCount: number;
  gsubLookupCount: number;
  languageBindings: readonly LanguageFeatureBinding[];
  preservedGpos: boolean;
  preservedGdef: boolean;
  patchedGvar: boolean;
  upgradedLocaToLong: boolean;
  postFormat: "v2" | "v3";
  inputBytes: number;
  ttfBytes: number;
  woff2Bytes: number;
  elapsedMs: number;
  darkPalette: PaletteColors;
  lightPalette: PaletteColors;
  contrast: PaletteContrastReport;
}

export interface PatchFontResult {
  ttf: Uint8Array;
  woff2?: Uint8Array;
  stats: PatchFontStats;
}

const ICON_FONT_RE = /\b(icon|icons|symbol|symbols|awesome|feather|icomoon|octicon|emoji)\b/i;

function checkMonospace(
  cmap: ReadonlyMap<number, number>,
  advances: Uint16Array,
): { isMonospaced: boolean; sampleWidths: Map<string, number> } {
  const sampleWidths = new Map<string, number>();
  for (const ch of [" ", "i", "I", "l", "0", "W", "m"]) {
    const gid = cmap.get(ch.charCodeAt(0));
    if (gid !== undefined && gid !== 0) {
      sampleWidths.set(ch, advances[gid] ?? 0);
    }
  }
  const unique = new Set(sampleWidths.values());
  return { isMonospaced: sampleWidths.size >= 4 && unique.size === 1, sampleWidths };
}

function toUint8Array(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

export async function patchFont(
  input: Uint8Array | ArrayBuffer,
  options: PatchFontOptions = {},
): Promise<PatchFontResult> {
  const startMs = performance.now();
  const rawBytes = toUint8Array(input);
  const inputIsWoff2 = isWoff2(rawBytes);
  const ttfInput = inputIsWoff2
    ? await (await import("./woff2.ts")).decompressWoff2(rawBytes)
    : rawBytes;

  const { dir, tables } = extractTables(ttfInput);
  const outlineFormat = detectOutlineFormat(dir);
  if (outlineFormat === "cff") {
    throw new Error(
      "CFF (.otf) outlines are not supported in Phase 1; please supply a TrueType (.ttf or TTF-backed .woff2) build of this font.",
    );
  }

  const nameTableOrig = tables.get("name");
  const cmapOrig = tables.get("cmap");
  if (!nameTableOrig || !cmapOrig) {
    throw new Error("Input font is missing required name or cmap table");
  }

  const originalFamily =
    extractFontName(nameTableOrig, 16) || extractFontName(nameTableOrig, 1) || "Mono";
  if (ICON_FONT_RE.test(originalFamily)) {
    throw new Error(
      `Refusing to patch icon/symbol font "${originalFamily}" (missing Latin programming glyphs).`,
    );
  }

  const cmap = parseCmap(cmapOrig);
  const { numGlyphs, advances } = readAdvanceWidths(tables);
  const { isMonospaced, sampleWidths } = checkMonospace(cmap, advances);
  if (!isMonospaced && !options.allowProportional) {
    const widthsSummary = [...sampleWidths.entries()].map(([c, w]) => `'${c}'=${w}`).join(", ");
    throw new Error(
      `Input font "${originalFamily}" is not monospaced (${widthsSummary}). Syntax highlighting requires fixed-width glyphs; pass allowProportional: true to override.`,
    );
  }

  // Collect candidate base GIDs to check for empty contours (space, NBSP, .notdef)
  const candidateBaseGids = new Set<number>([0]);
  for (let cp = 0x20; cp <= 0x7e; cp += 1) {
    const gid = cmap.get(cp);
    if (gid !== undefined) {
      candidateBaseGids.add(gid);
    }
  }
  const emptyContourGids = getEmptyContourGlyphIds(tables, candidateBaseGids);

  const languageInputs =
    options.languages && options.languages.length > 0 ? options.languages : ["typescript"];
  const seenLangIds = new Set<string>();
  const languages: LanguageGrammar[] = [];
  for (const item of languageInputs) {
    const lang = typeof item === "string" ? getLanguage(item) : item;
    if (!seenLangIds.has(lang.id)) {
      seenLangIds.add(lang.id);
      languages.push(lang);
    }
  }

  const extraTransientSuffixes = languages.flatMap((lang) => lang.extraTransientSuffixes ?? []);
  const extraSingleCharStates = languages.flatMap((lang) => lang.extraSingleCharStates ?? []);

  const atlas = createGlyphAtlas({
    cmap,
    advances,
    emptyContourGids,
    baseNumGlyphs: numGlyphs,
    extraTransientSuffixes,
    extraSingleCharStates,
  });

  const { spec: gsubSpec, bindings: languageBindings } = compileLanguagesToGsubSpec(
    atlas,
    languages,
  );
  const gsubTable = compileGsub(gsubSpec);
  const reachableOutputGids = collectReachableGsubOutputGids(gsubSpec);

  // Check lexExtraGids for empty contours so COLR never references empty outlines,
  // and prune COLR v0 entries whose baseGlyphId is never emitted by any active GSUB lookup.
  const extraEmpty = getEmptyContourGlyphIds(tables, atlas.lexExtraGids);
  const filteredColrEntries = atlas.colrEntries.filter(
    (entry) => !extraEmpty.has(entry.layerGlyphId) && reachableOutputGids.has(entry.baseGlyphId),
  );

  const { preset, dark, light } = resolveThemePalettes({
    themeId: options.theme,
    darkOverrides: options.darkColors,
    lightOverrides: options.lightColors,
  });
  const contrast = evaluatePaletteContrast(dark, light, preset.darkBg, preset.lightBg);

  const familyName = options.familyName?.trim() || `${originalFamily} Chroma`;
  const paletteLabels = ["Dark", "Light"];
  const entryLabels = BUCKET_META.map((b) => b.label);
  const nameRewrite = rebuildNameTable({
    nameTable: nameTableOrig,
    familyName,
    extraLabels: [...paletteLabels, ...entryLabels],
  });

  const postFormat: "v2" | "v3" = options.emitGlyphNames ? "v2" : "v3";
  const appended = appendEmptyGlyphsTtf({
    tables,
    addedMetrics: atlas.addedMetrics,
    postFormat,
  });

  const colrTable = buildColrV0(filteredColrEntries, BUCKET_META.length);
  const cpalTable = buildCpalV1({
    palettes: [paletteToOrderedHex(dark), paletteToOrderedHex(light)],
    paletteTypes: [CPAL_USABLE_WITH_DARK_BACKGROUND, CPAL_USABLE_WITH_LIGHT_BACKGROUND],
    paletteLabelNameIds: nameRewrite.extraLabelNameIds.slice(0, 2),
    paletteEntryLabelNameIds: nameRewrite.extraLabelNameIds.slice(2),
  });

  const replace = new Map<string, Uint8Array>(appended.replacedTables);
  replace.set("name", nameRewrite.table);
  replace.set("GSUB", gsubTable);
  replace.set("COLR", colrTable);
  replace.set("CPAL", cpalTable);

  const ttf = rewriteSfnt(ttfInput, {
    replace,
    strip: STRIPPED_TABLES,
    signature: SFNT_SIGNATURE_TTF,
  });

  const includeWoff2 = options.includeWoff2 ?? true;
  const woff2 = includeWoff2 ? await (await import("./woff2.ts")).compressWoff2(ttf) : undefined;
  const elapsedMs = performance.now() - startMs;

  return {
    ttf,
    woff2,
    stats: {
      inputFormat: inputIsWoff2 ? "woff2" : "ttf",
      originalFamily,
      familyName,
      subfamily: nameRewrite.subfamily,
      isMonospaced,
      monospaceAdvance: atlas.monospaceAdvance,
      numGlyphsBefore: appended.numGlyphsBefore,
      numGlyphsAfter: appended.numGlyphsAfter,
      addedGlyphCount: atlas.addedMetrics.length,
      colrGlyphCount: filteredColrEntries.length,
      lexExtraGlyphCount: atlas.lexExtraGids.length,
      gsubLookupCount: gsubSpec.lookups.length,
      languageBindings,
      preservedGpos: tables.has("GPOS"),
      preservedGdef: tables.has("GDEF"),
      patchedGvar: appended.patchedGvar,
      upgradedLocaToLong: appended.upgradedLocaToLong,
      postFormat,
      inputBytes: rawBytes.byteLength,
      ttfBytes: ttf.byteLength,
      woff2Bytes: woff2?.byteLength ?? 0,
      elapsedMs,
      darkPalette: dark,
      lightPalette: light,
      contrast,
    },
  };
}
