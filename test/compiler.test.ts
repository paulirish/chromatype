import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { patchFont } from "../src/index.ts";
import {
  BinaryWriter,
  extractTables,
  rebuildGvarTable,
  verifyGvarSync,
  verifySfntChecksums,
} from "../src/sfnt.ts";
import { FontShaper } from "../src/shaper.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const JETBRAINS_PATH = resolve(REPO_ROOT, "fonts", "JetBrainsMono-Regular.ttf");
const DEJAVU_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf";
const LIBERATION_PATH = "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf";
const INCONSOLATA_OTF_PATH = "/usr/share/fonts/truetype/inconsolata/Inconsolata.otf";

describe("Pure-TS OpenType compiler invariants & multi-language packing", () => {
  it("BinaryWriter fails fast on out-of-range uint16 and int16 values", () => {
    const w = new BinaryWriter(16);
    assert.throws(() => w.writeUint16(65536), RangeError);
    assert.throws(() => w.writeUint16(-1), RangeError);
    assert.throws(() => w.writeInt16(32768), RangeError);
    assert.throws(() => w.writeInt16(-32769), RangeError);
    assert.throws(() => w.writeTag("ab"), RangeError);
  });

  it("supports emitGlyphNames: true (post v2.0) and round-trips WOFF2 inputs cleanly", async () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const v2Result = await patchFont(raw, {
      familyName: "JetBrains Debug TS",
      emitGlyphNames: true,
      includeWoff2: true,
    });
    assert.equal(v2Result.stats.postFormat, "v2");
    assert.ok(v2Result.woff2 && v2Result.woff2.byteLength > 10_000);

    const shaperV2 = FontShaper.fromBytes(v2Result.ttf, "v2");
    assert.equal(shaperV2.postVersion, 0x00020000);
    assert.ok(shaperV2.getGlyphNames() !== undefined);
    assert.equal(verifySfntChecksums(v2Result.ttf).ok, true);

    // Now feed the WOFF2 back into patchFont to verify WOFF2 decompression + re-patching
    const fromWoff2 = await patchFont(v2Result.woff2, {
      familyName: "JetBrains Roundtrip TS",
      includeWoff2: false,
    });
    assert.equal(fromWoff2.stats.inputFormat, "woff2");
    assert.equal(fromWoff2.stats.postFormat, "v3");
    const shaperRt = FontShaper.fromBytes(fromWoff2.ttf, "roundtrip");
    const shaped = shaperRt.shape("const url = 'https://a.example.com'; // ok");
    assert.deepEqual(
      shaped.slice(0, 5).map((c) => c.bucket),
      ["kw", "kw", "kw", "kw", "kw"],
    );
  });

  it("packs multiple languages into a single font (calt = TypeScript, ss01 = JSON)", async () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const result = await patchFont(raw, {
      languages: ["typescript", "json"],
      includeWoff2: false,
    });

    assert.deepEqual(
      result.stats.languageBindings.map((b) => [b.languageId, b.featureTag]),
      [
        ["typescript", "calt"],
        ["json", "ss01"],
      ],
    );

    const shaper = FontShaper.fromBytes(result.ttf, "multi-lang");
    const gsub = shaper.getGsubHeader();
    assert.ok(gsub.featureTags.includes("calt"));
    assert.ok(gsub.featureTags.includes("ss01"));

    // Default calt shapes TypeScript
    const tsShaped = shaper.shape("const x = 42; // hi", ["+calt"]);
    assert.deepEqual(
      tsShaped.slice(0, 5).map((c) => c.bucket),
      ["kw", "kw", "kw", "kw", "kw"],
    );
    assert.equal(tsShaped.at(-1)?.bucket, "cmt");

    // Disabling calt and enabling ss01 shapes JSON (without TS keywords/comments)
    const jsonLine = '{"ok": true, "n": -3.14, "x": null}';
    const jsonShaped = shaper.shape(jsonLine, ["-calt", "+ss01"]);
    const at = (sub: string) => {
      const idx = jsonLine.indexOf(sub);
      return jsonShaped.slice(idx, idx + sub.length).map((c) => c.bucket);
    };
    assert.deepEqual(at('"ok"'), ["str", "str", "str", "str"]);
    assert.deepEqual(at("true"), ["kw", "kw", "kw", "kw"]);
    assert.deepEqual(at("-3.14"), ["num", "num", "num", "num", "num"]);
    assert.deepEqual(at("null"), ["kw", "kw", "kw", "kw"]);
    assert.deepEqual(at("{"), ["op"]);
  });

  it("applies custom dark/light palette overrides and reports WCAG AA contrast", async () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const result = await patchFont(raw, {
      theme: "owl",
      darkColors: { kw: "#ff55aa" },
      lightColors: { kw: "#aa0055" },
      includeWoff2: false,
    });

    const shaper = FontShaper.fromBytes(result.ttf, "custom-palette");
    const cpal = shaper.getCpalTable();
    assert.equal(cpal.palettes[0]?.[2]?.hex, "#ff55aa");
    assert.equal(cpal.palettes[1]?.[2]?.hex, "#aa0055");
    assert.ok(result.stats.contrast.minDarkRatio > 4.5);
    assert.ok(result.stats.contrast.minLightRatio > 4.5);
    assert.equal(result.stats.contrast.allPassAA, true);
  });

  it("handles compressed hmtx (DejaVu Sans Mono / Liberation Mono) and preserves subfamily", async () => {
    const candidates = [
      { path: DEJAVU_PATH, expectedSubfamily: "Book" },
      { path: LIBERATION_PATH, expectedSubfamily: "Regular" },
    ].filter((c) => existsSync(c.path));

    assert.ok(candidates.length > 0, "Expected at least one system monospace TTF");

    for (const candidate of candidates) {
      const raw = new Uint8Array(readFileSync(candidate.path));
      const result = await patchFont(raw, { includeWoff2: false });
      assert.equal(result.stats.subfamily, candidate.expectedSubfamily);
      assert.equal(verifySfntChecksums(result.ttf).ok, true);

      const shaper = FontShaper.fromBytes(result.ttf, candidate.path);
      const check = shaper.shapeWithMonospaceCheck(
        'export const x = "https://a.example.com"; // ok',
      );
      assert.equal(check.uniformAdvance, true);
      assert.deepEqual(
        check.chars.slice(0, 6).map((c) => c.bucket),
        ["kw", "kw", "kw", "kw", "kw", "kw"],
      );
    }
  });

  it("patches synthetic gvar short and long offset tables and verifies gvar sync", () => {
    for (const isLong of [false, true]) {
      const origGlyphCount = 4;
      const addedGlyphs = 10;
      const offsetSize = isLong ? 4 : 2;
      const headerAndOffsets = 20 + (origGlyphCount + 1) * offsetSize;
      const sharedTuples = new Uint8Array([0x40, 0x00]);
      const varData = new Uint8Array([0x00, 0x01, 0x00, 0x04]);
      const gvar = new Uint8Array(headerAndOffsets + sharedTuples.byteLength + varData.byteLength);
      const view = new DataView(gvar.buffer);
      view.setUint16(0, 1, false); // majorVersion
      view.setUint16(2, 0, false); // minorVersion
      view.setUint16(4, 1, false); // axisCount
      view.setUint16(6, 1, false); // sharedTupleCount
      view.setUint32(8, headerAndOffsets, false); // sharedTuplesOffset
      view.setUint16(12, origGlyphCount, false);
      view.setUint16(14, isLong ? 1 : 0, false); // flags
      view.setUint32(16, headerAndOffsets + sharedTuples.byteLength, false); // glyphVariationDataArrayOffset
      // Write monotonic offsets ending at 4 bytes (2 in short half-offsets)
      const lastOff = isLong ? 4 : 2;
      if (isLong) {
        view.setUint32(20 + origGlyphCount * 4, lastOff, false);
      } else {
        view.setUint16(20 + origGlyphCount * 2, lastOff, false);
      }
      gvar.set(sharedTuples, headerAndOffsets);
      gvar.set(varData, headerAndOffsets + sharedTuples.byteLength);

      const patched = rebuildGvarTable(gvar, addedGlyphs);
      const maxp = new Uint8Array(6);
      new DataView(maxp.buffer).setUint16(4, origGlyphCount + addedGlyphs, false);

      const check = verifyGvarSync(
        new Map([
          ["gvar", patched],
          ["maxp", maxp],
        ]),
      );
      assert.equal(check.present, true);
      assert.deepEqual(check.errors, []);
      assert.equal(check.ok, true);
    }
  });

  it("rejects CFF .otf fonts loudly with an actionable error message", async () => {
    if (!existsSync(INCONSOLATA_OTF_PATH)) {
      return;
    }
    const raw = new Uint8Array(readFileSync(INCONSOLATA_OTF_PATH));
    await assert.rejects(
      () => patchFont(raw, { includeWoff2: false }),
      /CFF \(\.otf\) outlines are not supported/i,
    );
  });

  it("rejects proportional fonts unless allowProportional is true", async () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    // Mutate one ASCII glyph advanceWidth in a copy to simulate a proportional font
    const { tables } = extractTables(raw);
    const hmtx = new Uint8Array(tables.get("hmtx") ?? new Uint8Array(0));
    const view = new DataView(hmtx.buffer);
    // Change advanceWidth of glyph 50 to differ from space
    view.setUint16(50 * 4, view.getUint16(50 * 4, false) + 150, false);
    const { rewriteSfnt } = await import("../src/sfnt.ts");
    const propBytes = rewriteSfnt(raw, { replace: new Map([["hmtx", hmtx]]) });

    // Only assert rejection if glyph 50 happened to be one of the sampled ASCII glyphs; instead mutate all glyphs 1..100
    for (let g = 1; g < 100; g += 1) {
      view.setUint16(g * 4, 300 + (g % 5) * 80, false);
    }
    const propBytes2 = rewriteSfnt(raw, { replace: new Map([["hmtx", hmtx]]) });
    await assert.rejects(() => patchFont(propBytes2, { includeWoff2: false }), /not monospaced/i);

    const allowed = await patchFont(propBytes, { allowProportional: true, includeWoff2: false });
    assert.ok(allowed.ttf.byteLength > 10_000);
  });
});
