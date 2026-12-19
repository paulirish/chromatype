import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  BUCKET_PALETTE_INDEX,
  CPAL_USABLE_WITH_DARK_BACKGROUND,
  CPAL_USABLE_WITH_LIGHT_BACKGROUND,
  DEFAULT_FONT_PATH,
  DEFAULT_WOFF2_PATH,
  FontShaper,
  bucketFromGlyphName,
} from '../src/shaper.ts';

describe('OpenType binary tables (dist/ts-font.ttf & dist/ts-font.woff2)', () => {
  it('emits dist/ts-font.ttf and dist/ts-font.woff2 with valid wOF2 signature', () => {
    const ttfSize = statSync(DEFAULT_FONT_PATH).size;
    const woff2Bytes = readFileSync(DEFAULT_WOFF2_PATH);
    assert.ok(ttfSize > 10_000, `TTF unexpectedly small: ${ttfSize} bytes`);
    assert.ok(woff2Bytes.byteLength > 10_000, `WOFF2 unexpectedly small: ${woff2Bytes.byteLength} bytes`);

    const magic = woff2Bytes.subarray(0, 4).toString('ascii');
    assert.equal(magic, 'wOF2', `Expected WOFF2 magic 'wOF2', got '${magic}'`);
  });

  it('has valid COLR v0 table with strictly sorted BaseGlyphRecords and exact palette indices', () => {
    const shaper = new FontShaper();
    const colr = shaper.getColrTable();
    const glyphNames = shaper.getGlyphNames();
    const nameToGid = new Map<string, number>();
    glyphNames.forEach((name, gid) => nameToGid.set(name, gid));

    assert.equal(colr.version, 0, `Expected COLR v0, got v${colr.version}`);
    assert.ok(colr.baseGlyphRecords.length > 0, 'COLR table has no BaseGlyphRecords');
    assert.ok(colr.isSorted, 'COLR BaseGlyphRecords MUST be sorted by glyphId ascending');

    const colrByGid = new Map(colr.baseGlyphRecords.map((rec) => [rec.glyphId, rec]));

    for (const rec of colr.baseGlyphRecords) {
      assert.ok(rec.glyphId < glyphNames.length, `Invalid COLR base glyphId ${rec.glyphId}`);
      assert.ok(rec.numLayers >= 1, `COLR glyph ${rec.glyphId} has 0 layers`);
      assert.ok(
        rec.firstLayerIndex + rec.numLayers <= colr.layerRecords.length,
        `COLR layer range out of bounds for glyph ${rec.glyphId}`,
      );

      for (let i = 0; i < rec.numLayers; i += 1) {
        const layer = colr.layerRecords[rec.firstLayerIndex + i];
        assert.ok(layer, 'Missing COLR layer record');
        assert.ok(layer.glyphId < glyphNames.length, `Invalid layer glyphId ${layer.glyphId}`);
        assert.ok(
          layer.paletteIndex >= 0 && layer.paletteIndex < 8,
          `Palette index ${layer.paletteIndex} out of range 0..7 for glyph ${glyphNames[rec.glyphId] ?? rec.glyphId}`,
        );
      }
    }

    // Verify every colored glyph maps to its base glyph and contract palette index
    let checkedColored = 0;
    for (let gid = 0; gid < glyphNames.length; gid += 1) {
      const name = glyphNames[gid] ?? '';
      const bucket = bucketFromGlyphName(name);
      if (bucket === 'plain') {
        continue;
      }
      checkedColored += 1;
      const baseName = name.slice(0, name.lastIndexOf('.'));
      const baseGid = nameToGid.get(baseName);
      assert.notEqual(baseGid, undefined, `Colored glyph '${name}' has no base glyph '${baseName}'`);

      const colrRec = colrByGid.get(gid);
      if (
        (baseName === 'space' || baseName === 'uni00A0' || baseName === 'nbspace' || baseName === '.notdef') &&
        !colrRec
      ) {
        continue;
      }
      assert.ok(colrRec, `Colored glyph '${name}' (gid ${gid}) is missing a COLR v0 record`);
      const firstLayer = colr.layerRecords[colrRec.firstLayerIndex];
      assert.ok(firstLayer, `Missing first layer for '${name}'`);
      assert.equal(
        firstLayer.glyphId,
        baseGid,
        `COLR layer for '${name}' should reference '${baseName}' (${baseGid}), got ${firstLayer.glyphId}`,
      );
      assert.equal(
        firstLayer.paletteIndex,
        BUCKET_PALETTE_INDEX[bucket],
        `COLR palette index mismatch for '${name}'`,
      );
    }

    assert.ok(checkedColored >= 90 * 8, `Expected at least 720 colored glyphs, found ${checkedColored}`);

    // Cross-check via HarfBuzz face API
    const face = shaper.getFace();
    assert.ok(face.hasColorLayers(), 'HarfBuzz reports face has no COLR v0 color layers');
  });

  it('has valid CPAL v1 table with Dark (0x0002) and Light (0x0001) palettes of 8 colors', () => {
    const shaper = new FontShaper();
    const cpal = shaper.getCpalTable();

    assert.equal(cpal.version, 1, `Expected CPAL v1, got v${cpal.version}`);
    assert.equal(cpal.numPalettes, 2, `Expected 2 palettes, got ${cpal.numPalettes}`);
    assert.equal(cpal.numPaletteEntries, 8, `Expected 8 palette entries, got ${cpal.numPaletteEntries}`);
    assert.equal(cpal.paletteTypes.length, 2, 'Missing CPAL v1 paletteTypes array');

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
    assert.ok(dark && dark.length === 8, 'Dark palette must have 8 colors');
    assert.ok(light && light.length === 8, 'Light palette must have 8 colors');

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
    assert.ok(differingColors >= 6, `Dark and light palettes should differ meaningfully (only ${differingColors}/8 differ)`);

    // Cross-check via HarfBuzz CPAL API
    const face = shaper.getFace();
    assert.ok(face.hasColorPalettes(), 'HarfBuzz reports no CPAL table');
    const hbPalettes = face.getColorPalettes();
    assert.equal(hbPalettes.length, 2);
    assert.equal(hbPalettes[0]?.flags, CPAL_USABLE_WITH_DARK_BACKGROUND);
    assert.equal(hbPalettes[1]?.flags, CPAL_USABLE_WITH_LIGHT_BACKGROUND);
  });

  it('has valid GSUB table exposing calt feature with lookups and preserves GPOS/GDEF', () => {
    const shaper = new FontShaper();
    const gsub = shaper.getGsubHeader();

    assert.equal(gsub.majorVersion, 1, `Expected GSUB majorVersion 1, got ${gsub.majorVersion}`);
    assert.ok(
      gsub.minorVersion === 0 || gsub.minorVersion === 1,
      `Unexpected GSUB minorVersion ${gsub.minorVersion}`,
    );
    assert.ok(gsub.featureTags.includes('calt'), `GSUB missing 'calt' feature; found: ${gsub.featureTags.join(', ')}`);
    assert.ok(gsub.lookupCount > 0, 'GSUB has 0 lookups');

    const hbFeatures = shaper.getFace().getTableFeatureTags('GSUB');
    assert.ok(hbFeatures.includes('calt'), 'HarfBuzz GSUB missing calt feature');

    assert.ok(shaper.tables.has('GPOS'), 'Source font GPOS table was stripped during build');
    assert.ok(shaper.tables.has('GDEF'), 'Source font GDEF table was stripped during build');
  });

  it('preserves strict monospace hmtx advance widths across all colored glyphs', () => {
    const shaper = new FontShaper();
    const hmtx = shaper.getHmtxTable();
    const glyphNames = shaper.getGlyphNames();
    const nameToGid = new Map<string, number>();
    glyphNames.forEach((name, gid) => nameToGid.set(name, gid));

    assert.equal(hmtx.numGlyphs, glyphNames.length, 'hmtx numGlyphs does not match post glyph count');
    assert.ok(shaper.monospaceAdvance > 0, 'Monospace advance width must be positive');

    const mismatches: string[] = [];
    for (let gid = 0; gid < glyphNames.length; gid += 1) {
      const name = glyphNames[gid] ?? '';
      const bucket = bucketFromGlyphName(name);
      if (bucket === 'plain') {
        continue;
      }
      const baseName = name.slice(0, name.lastIndexOf('.'));
      const baseGid = nameToGid.get(baseName);
      if (baseGid === undefined) {
        continue;
      }
      const coloredAdv = hmtx.advances[gid];
      const baseAdv = hmtx.advances[baseGid];
      if (coloredAdv !== baseAdv || coloredAdv !== shaper.monospaceAdvance) {
        mismatches.push(`${name}: adv=${coloredAdv} (base=${baseAdv}, mono=${shaper.monospaceAdvance})`);
      }
    }

    assert.deepEqual(mismatches, [], `Colored glyphs with non-monospace advance widths:\n${mismatches.join('\n')}`);
  });
});
