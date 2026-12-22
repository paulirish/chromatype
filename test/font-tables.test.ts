import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  collectReachableGsubOutputGids,
  compileLanguagesToGsubSpec,
  createGlyphAtlas,
} from "../src/grammar/ir.ts";
import { getLanguage, listLanguages } from "../src/grammar/languages/index.ts";
import type { GsubSpec } from "../src/gsub-compiler.ts";
import { patchFont } from "../src/index.ts";
import {
  extractTables,
  getEmptyContourGlyphIds,
  parseCmap,
  readAdvanceWidths,
} from "../src/sfnt.ts";
import {
  CPAL_USABLE_WITH_DARK_BACKGROUND,
  CPAL_USABLE_WITH_LIGHT_BACKGROUND,
  DEFAULT_FONT_PATH,
  DEFAULT_WOFF2_PATH,
  FontShaper,
  verifyGvarSync,
  verifySfntChecksums,
} from "../src/shaper.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const JETBRAINS_PATH = resolve(REPO_ROOT, "fonts", "JetBrainsMono-Regular.ttf");

describe("OpenType binary tables (dist/chromatype.ttf & dist/chromatype.woff2)", () => {
  it("emits dist/chromatype.ttf and dist/chromatype.woff2 with valid checksums and wOF2 signature", () => {
    const ttfSize = statSync(DEFAULT_FONT_PATH).size;
    const ttfBytes = new Uint8Array(readFileSync(DEFAULT_FONT_PATH));
    const woff2Bytes = readFileSync(DEFAULT_WOFF2_PATH);
    assert.ok(ttfSize > 10_000, `TTF unexpectedly small: ${ttfSize} bytes`);
    assert.ok(
      woff2Bytes.byteLength > 10_000,
      `WOFF2 unexpectedly small: ${woff2Bytes.byteLength} bytes`,
    );

    const magic = woff2Bytes.subarray(0, 4).toString("ascii");
    assert.equal(magic, "wOF2", `Expected WOFF2 magic 'wOF2', got '${magic}'`);

    const checksums = verifySfntChecksums(ttfBytes);
    assert.deepEqual(
      checksums.errors,
      [],
      `SFNT checksum failures: ${checksums.errors.join("; ")}`,
    );
  });

  it("has valid COLR v0 table with strictly sorted BaseGlyphRecords and exact palette indices", () => {
    const shaper = new FontShaper();
    const colr = shaper.getColrTable();
    const hmtx = shaper.getHmtxTable();

    assert.equal(colr.version, 0, `Expected COLR v0, got v${colr.version}`);
    assert.ok(
      colr.baseGlyphRecords.length >= 600 && colr.baseGlyphRecords.length < 900,
      `Expected pruned 1-lang COLR glyph count in [600, 900), got ${colr.baseGlyphRecords.length}`,
    );
    assert.ok(colr.isSorted, "COLR BaseGlyphRecords MUST be sorted by glyphId ascending");

    const bucketCounts = new Map<number, number>();
    for (const rec of colr.baseGlyphRecords) {
      assert.ok(rec.glyphId < hmtx.numGlyphs, `Invalid COLR base glyphId ${rec.glyphId}`);
      assert.equal(rec.numLayers, 1, `COLR glyph ${rec.glyphId} should have 1 layer`);
      assert.ok(
        rec.firstLayerIndex + rec.numLayers <= colr.layerRecords.length,
        `COLR layer range out of bounds for glyph ${rec.glyphId}`,
      );

      const layer = colr.layerRecords[rec.firstLayerIndex];
      assert.ok(layer, "Missing COLR layer record");
      assert.ok(layer.glyphId < hmtx.numGlyphs, `Invalid layer glyphId ${layer.glyphId}`);
      assert.ok(
        layer.paletteIndex >= 0 && layer.paletteIndex < 8,
        `Palette index ${layer.paletteIndex} out of range 0..7 for gid ${rec.glyphId}`,
      );
      assert.equal(
        hmtx.advances[rec.glyphId],
        hmtx.advances[layer.glyphId],
        `COLR base gid ${rec.glyphId} advance (${hmtx.advances[rec.glyphId]}) != layer gid ${layer.glyphId} advance (${hmtx.advances[layer.glyphId]})`,
      );
      bucketCounts.set(layer.paletteIndex, (bucketCounts.get(layer.paletteIndex) ?? 0) + 1);
    }

    for (let idx = 0; idx < 8; idx += 1) {
      const count = bucketCounts.get(idx) ?? 0;
      assert.ok(count >= 20, `Palette index ${idx} has too few COLR glyphs: ${count}`);
    }

    const face = shaper.getFace();
    assert.ok(face.hasColorLayers(), "HarfBuzz reports face has no COLR v0 color layers");
  });

  it("has valid CPAL v1 table with Dark (0x0002) and Light (0x0001) palettes of 8 colors", () => {
    const shaper = new FontShaper();
    const cpal = shaper.getCpalTable();

    assert.equal(cpal.version, 1, `Expected CPAL v1, got v${cpal.version}`);
    assert.equal(cpal.numPalettes, 2, `Expected 2 palettes, got ${cpal.numPalettes}`);
    assert.equal(
      cpal.numPaletteEntries,
      8,
      `Expected 8 palette entries, got ${cpal.numPaletteEntries}`,
    );
    assert.equal(cpal.paletteTypes.length, 2, "Missing CPAL v1 paletteTypes array");

    assert.equal(
      cpal.paletteTypes[0],
      CPAL_USABLE_WITH_DARK_BACKGROUND,
      `Palette 0 must have USABLE_WITH_DARK_BACKGROUND (0x0002), got 0x${(cpal.paletteTypes[0] ?? 0).toString(16)}`,
    );
    assert.equal(
      cpal.paletteTypes[1],
      CPAL_USABLE_WITH_LIGHT_BACKGROUND,
      `Palette 1 must have USABLE_WITH_LIGHT_BACKGROUND (0x0001), got 0x${(cpal.paletteTypes[1] ?? 0).toString(16)}`,
    );

    const dark = cpal.palettes[0];
    const light = cpal.palettes[1];
    assert.ok(dark && dark.length === 8, "Dark palette must have 8 colors");
    assert.ok(light && light.length === 8, "Light palette must have 8 colors");

    let differingColors = 0;
    for (let i = 0; i < 8; i += 1) {
      const d = dark[i];
      const l = light[i];
      assert.ok(d && l);
      assert.equal(d.alpha, 255, `Dark palette entry ${i} must be opaque`);
      assert.equal(l.alpha, 255, `Light palette entry ${i} must be opaque`);
      if (d.hex !== l.hex) {
        differingColors += 1;
      }
    }
    assert.ok(
      differingColors >= 6,
      `Dark and light palettes should differ meaningfully (only ${differingColors}/8 differ)`,
    );

    const face = shaper.getFace();
    assert.ok(face.hasColorPalettes(), "HarfBuzz reports no CPAL table");
    const hbPalettes = face.getColorPalettes();
    assert.equal(hbPalettes.length, 2);
    assert.equal(hbPalettes[0]?.flags, CPAL_USABLE_WITH_DARK_BACKGROUND);
    assert.equal(hbPalettes[1]?.flags, CPAL_USABLE_WITH_LIGHT_BACKGROUND);
  });

  it("has valid GSUB table exposing calt feature with lookups and preserves GPOS/GDEF", () => {
    const shaper = new FontShaper();
    const gsub = shaper.getGsubHeader();

    assert.equal(gsub.majorVersion, 1, `Expected GSUB majorVersion 1, got ${gsub.majorVersion}`);
    assert.ok(
      gsub.minorVersion === 0 || gsub.minorVersion === 1,
      `Unexpected GSUB minorVersion ${gsub.minorVersion}`,
    );
    assert.ok(
      gsub.featureTags.includes("calt"),
      `GSUB missing 'calt' feature; found: ${gsub.featureTags.join(", ")}`,
    );
    assert.ok(gsub.lookupCount > 0, "GSUB has 0 lookups");

    const hbFeatures = shaper.getFace().getTableFeatureTags("GSUB");
    assert.ok(hbFeatures.includes("calt"), "HarfBuzz GSUB missing calt feature");

    assert.ok(shaper.tables.has("GPOS"), "Source font GPOS table was stripped during build");
    assert.ok(shaper.tables.has("GDEF"), "Source font GDEF table was stripped during build");

    const gvarCheck = verifyGvarSync(shaper.tables);
    assert.equal(gvarCheck.ok, true, `gvar sync error: ${gvarCheck.errors.join("; ")}`);
  });

  it("emits compact post v3.0 by default and preserves monospace hmtx across all COLR glyphs", () => {
    const shaper = new FontShaper();
    assert.equal(
      shaper.postVersion,
      0x00030000,
      `Expected post v3.0, got 0x${shaper.postVersion.toString(16)}`,
    );

    const hmtx = shaper.getHmtxTable();
    const colr = shaper.getColrTable();
    assert.ok(shaper.monospaceAdvance > 0, "Monospace advance width must be positive");

    const mismatches: string[] = [];
    for (const rec of colr.baseGlyphRecords) {
      const coloredAdv = hmtx.advances[rec.glyphId];
      if (coloredAdv !== shaper.monospaceAdvance) {
        mismatches.push(
          `gid ${rec.glyphId}: adv=${coloredAdv} (expected ${shaper.monospaceAdvance})`,
        );
      }
    }

    assert.deepEqual(
      mismatches,
      [],
      `Colored glyphs with non-monospace advance widths:\n${mismatches.join("\n")}`,
    );
  });

  it("collectReachableGsubOutputGids traces active features, nested chains, sequenceIndex > 0, and sequential mutations while ignoring dead lookups", () => {
    const spec: GsubSpec = {
      lookups: [
        {
          kind: "single",
          name: "to_kw",
          pairs: [
            [10, 110],
            [11, 111],
            [12, 112],
            [20, 120],
          ],
        },
        {
          kind: "single",
          name: "step1",
          pairs: [[30, 130]],
        },
        {
          kind: "single",
          name: "step2",
          pairs: [
            [130, 230],
            [99, 299], // unreachable input; should NOT be emitted if step2 is filtered or mutated
          ],
        },
        {
          kind: "single",
          name: "ss01_only",
          pairs: [[40, 140]],
        },
        {
          kind: "single",
          name: "dead_single",
          pairs: [[10, 199]],
        },
        {
          kind: "chain",
          name: "nested_chain",
          rules: [
            {
              // pos 0 constrained to outer inputFilter [10]; pos 1 (gid 20) must NOT be filtered by pos 0!
              input: [[10], [20]],
              actions: [
                { sequenceIndex: 0, lookupName: "to_kw" },
                { sequenceIndex: 1, lookupName: "to_kw" },
              ],
            },
            {
              // Filtered out by outer chain rule's inputFilter ([10]) at pos 0
              input: [[12]],
              actions: [{ sequenceIndex: 0, lookupName: "to_kw" }],
            },
          ],
        },
        {
          kind: "chain",
          name: "sequential_same_pos",
          rules: [
            {
              input: [[30]],
              actions: [
                { sequenceIndex: 0, lookupName: "step1" },
                // Same sequenceIndex 0 after step1 mutated it: must retain step2's 130 -> 230 output
                { sequenceIndex: 0, lookupName: "step2" },
              ],
            },
          ],
        },
        {
          kind: "chain",
          name: "outer_chain",
          rules: [
            {
              // ignore sub rule emits nothing
              input: [[11]],
              actions: [],
            },
            {
              input: [[10]],
              actions: [{ sequenceIndex: 0, lookupName: "nested_chain" }],
            },
          ],
        },
      ],
      features: [
        { tag: "calt", lookupNames: ["outer_chain", "sequential_same_pos"] },
        { tag: "ss01", lookupNames: ["ss01_only"] },
      ],
    };

    const reachable = collectReachableGsubOutputGids(spec);
    for (const expected of [110, 120, 130, 140, 230]) {
      assert.ok(reachable.has(expected), `Expected reachable gid ${expected}`);
    }
    assert.equal(reachable.has(111), false, "ignore sub rule must not emit 111");
    assert.equal(reachable.has(112), false, "outer inputFilter must exclude 112");
    assert.equal(reachable.has(199), false, "dead_single must not emit 199");
  });

  it("prunes unreachable COLR v0 entries while keeping every reachable GSUB output and strictly ascending baseGlyphIds", async () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const { tables } = extractTables(raw);
    const cmap = parseCmap(tables.get("cmap") ?? new Uint8Array(0));
    const { numGlyphs, advances } = readAdvanceWidths(tables);
    for (const [, gid] of cmap) {
      assert.ok(gid < numGlyphs, `cmap mapped out-of-range gid ${gid} >= ${numGlyphs}`);
    }

    const candidateBaseGids = new Set<number>([0]);
    for (let cp = 0x20; cp <= 0x7e; cp += 1) {
      const gid = cmap.get(cp);
      if (gid !== undefined) {
        candidateBaseGids.add(gid);
      }
    }
    const emptyContourGids = getEmptyContourGlyphIds(tables, candidateBaseGids);

    const allLangs = listLanguages();
    const oneLang = await patchFont(raw, { languages: ["typescript"], includeWoff2: false });
    const sevenLang = await patchFont(raw, {
      languages: allLangs.map((l) => l.id),
      includeWoff2: false,
    });

    assert.ok(
      oneLang.stats.colrGlyphCount < sevenLang.stats.colrGlyphCount,
      `Expected 1-lang COLR count (${oneLang.stats.colrGlyphCount}) < 7-lang (${sevenLang.stats.colrGlyphCount})`,
    );

    for (const [label, patched, langs] of [
      ["1-lang", oneLang, [getLanguage("typescript")]],
      ["7-lang", sevenLang, [...allLangs]],
    ] as const) {
      const atlas = createGlyphAtlas({
        cmap,
        advances,
        emptyContourGids,
        baseNumGlyphs: numGlyphs,
        extraTransientSuffixes: langs.flatMap((l) => l.extraTransientSuffixes ?? []),
        extraSingleCharStates: langs.flatMap((l) => l.extraSingleCharStates ?? []),
      });
      assert.ok(
        patched.stats.colrGlyphCount < atlas.colrEntries.length,
        `${label}: expected pruned COLR count (${patched.stats.colrGlyphCount}) < raw atlas count (${atlas.colrEntries.length})`,
      );

      const { spec } = compileLanguagesToGsubSpec(atlas, langs);
      const reachable = collectReachableGsubOutputGids(spec);

      const shaper = FontShaper.fromBytes(patched.ttf, label);
      const colr = shaper.getColrTable();
      assert.equal(colr.baseGlyphRecords.length, patched.stats.colrGlyphCount);
      assert.equal(colr.isSorted, true, `${label}: COLR BaseGlyphRecords must be sorted ascending`);

      const colrGidSet = new Set<number>();
      let prev = -1;
      for (const rec of colr.baseGlyphRecords) {
        assert.ok(rec.glyphId > prev, `${label}: non-ascending COLR baseGlyphId ${rec.glyphId}`);
        assert.ok(
          rec.glyphId >= patched.stats.numGlyphsBefore &&
            rec.glyphId < patched.stats.numGlyphsAfter,
          `${label}: COLR baseGlyphId ${rec.glyphId} outside added glyph range`,
        );
        assert.ok(
          reachable.has(rec.glyphId),
          `${label}: COLR baseGlyphId ${rec.glyphId} is unreachable from GSUB`,
        );
        colrGidSet.add(rec.glyphId);
        prev = rec.glyphId;
      }

      if (label === "1-lang") {
        const unusedSemicolonKw = atlas.charVariant(";", "kw");
        assert.equal(
          colrGidSet.has(unusedSemicolonKw),
          false,
          `1-lang: unused variant ';'.kw (gid ${unusedSemicolonKw}) should be pruned from COLR`,
        );
      }

      // Every non-empty sample line across all packed languages must shape with valid COLR buckets & uniform advance
      for (let i = 0; i < langs.length; i += 1) {
        const lang = langs[i];
        assert.ok(lang);
        const features = i === 0 ? ["+calt"] : ["-calt", `+ss${String(i).padStart(2, "0")}`];
        let coloredCount = 0;
        for (const line of lang.sampleCode.split("\n")) {
          const check = shaper.shapeWithMonospaceCheck(line, features);
          assert.equal(check.uniformAdvance, true, `${label}/${lang.id}: monospace violation`);
          for (const ch of check.chars.filter((c) => c.bucket !== "plain")) {
            coloredCount += 1;
            assert.ok(
              colrGidSet.has(ch.glyphId),
              `${label}/${lang.id}: shaped colored glyph ${ch.glyphId} ('${ch.char}' -> ${ch.bucket}) missing from COLR`,
            );
          }
        }
        assert.ok(coloredCount > 0, `${label}/${lang.id}: expected colored glyphs in sampleCode`);
      }
    }
  });
});
