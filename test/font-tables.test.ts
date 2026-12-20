import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { describe, it } from "node:test";
import {
  CPAL_USABLE_WITH_DARK_BACKGROUND,
  CPAL_USABLE_WITH_LIGHT_BACKGROUND,
  DEFAULT_FONT_PATH,
  DEFAULT_WOFF2_PATH,
  FontShaper,
  verifyGvarSync,
  verifySfntChecksums,
} from "../src/shaper.ts";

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
      colr.baseGlyphRecords.length >= 90 * 8,
      `Expected >=720 COLR glyphs, got ${colr.baseGlyphRecords.length}`,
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
      assert.ok(count >= 90, `Palette index ${idx} has too few COLR glyphs: ${count}`);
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
});
