import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { evaluatePaletteContrast, THEME_PRESETS } from "../src/grammar/themes.ts";
import { patchFont } from "../src/index.ts";
import {
  appendEmptyGlyphsTtf,
  BinaryWriter,
  extractFontName,
  extractTables,
  rebuildGvarTable,
  rebuildHvarTable,
  rebuildNameTable,
  verifyGvarSync,
  verifySfntChecksums,
} from "../src/sfnt.ts";
import { FontShaper, parseHmtxTable } from "../src/shaper.ts";
import { compressWoff2, decompressWoff2 } from "../src/woff2.ts";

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

  it("handles compressed hmtx (numberOfHMetrics < numGlyphs) and preserves subfamily", async () => {
    // Always synthesize a compressed-hmtx fixture from bundled JetBrains Mono so this runs on macOS/Windows too
    const jbRaw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const { tables: jbTables } = extractTables(jbRaw);
    const jbHhea = new Uint8Array(jbTables.get("hhea") ?? new Uint8Array(0));
    const jbHmtx = jbTables.get("hmtx");
    const jbMaxp = jbTables.get("maxp");
    assert.ok(jbHmtx && jbMaxp);
    const parsedHmtx = parseHmtxTable(jbHmtx, jbHhea, jbMaxp);
    const numGlyphs = parsedHmtx.numGlyphs;
    const compressedHMetrics = 16;
    const compressedHmtx = new Uint8Array(
      compressedHMetrics * 4 + (numGlyphs - compressedHMetrics) * 2,
    );
    const compView = new DataView(compressedHmtx.buffer);
    const spaceAdv = parsedHmtx.advances[3] ?? 600;
    for (let g = 0; g < compressedHMetrics; g += 1) {
      compView.setUint16(g * 4, spaceAdv, false);
      compView.setInt16(g * 4 + 2, parsedHmtx.lsbs[g] ?? 0, false);
    }
    for (let g = compressedHMetrics; g < numGlyphs; g += 1) {
      compView.setInt16(
        compressedHMetrics * 4 + (g - compressedHMetrics) * 2,
        parsedHmtx.lsbs[g] ?? 0,
        false,
      );
    }
    new DataView(jbHhea.buffer).setUint16(34, compressedHMetrics, false);
    const { rewriteSfnt } = await import("../src/sfnt.ts");
    const synthCompressed = rewriteSfnt(jbRaw, {
      replace: new Map([
        ["hhea", jbHhea],
        ["hmtx", compressedHmtx],
      ]),
    });

    const fixtures: { label: string; bytes: Uint8Array; expectedSubfamily: string }[] = [
      { label: "synthetic-compressed-hmtx", bytes: synthCompressed, expectedSubfamily: "Regular" },
    ];
    for (const candidate of [
      { path: DEJAVU_PATH, expectedSubfamily: "Book" },
      { path: LIBERATION_PATH, expectedSubfamily: "Regular" },
    ]) {
      if (existsSync(candidate.path)) {
        fixtures.push({
          label: candidate.path,
          bytes: new Uint8Array(readFileSync(candidate.path)),
          expectedSubfamily: candidate.expectedSubfamily,
        });
      }
    }

    for (const fixture of fixtures) {
      const result = await patchFont(fixture.bytes, { includeWoff2: false });
      assert.equal(result.stats.subfamily, fixture.expectedSubfamily);
      assert.equal(verifySfntChecksums(result.ttf).ok, true);

      const shaper = FontShaper.fromBytes(result.ttf, fixture.label);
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

  it("preserves OpenType name table Format 1 and langTagRecords", () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const { tables } = extractTables(raw);
    const origName = tables.get("name");
    assert.ok(origName);

    // Construct a valid Format 1 name table with a langTagRecord ('en-US') and a languageId=0x8000 record
    const encUtf16 = (s: string): Uint8Array => {
      const b = new Uint8Array(s.length * 2);
      const dv = new DataView(b.buffer);
      for (let i = 0; i < s.length; i += 1) {
        dv.setUint16(i * 2, s.charCodeAt(i), false);
      }
      return b;
    };
    const famStr = encUtf16("FormatOne Mono");
    const subStr = encUtf16("Regular");
    const tagStr = encUtf16("en-US");
    const recCount = 2;
    const storageOff = 6 + recCount * 12 + 2 + 4;
    const w = new BinaryWriter(
      storageOff + famStr.byteLength + subStr.byteLength + tagStr.byteLength,
    );
    w.writeUint16(1); // format 1
    w.writeUint16(recCount);
    w.writeUint16(storageOff);
    // Record 0: nameID 1 with languageId 0x8000 (langTag[0])
    w.writeUint16(3);
    w.writeUint16(1);
    w.writeUint16(0x8000);
    w.writeUint16(1);
    w.writeUint16(famStr.byteLength);
    w.writeUint16(0);
    // Record 1: nameID 2 with standard en-US
    w.writeUint16(3);
    w.writeUint16(1);
    w.writeUint16(0x0409);
    w.writeUint16(2);
    w.writeUint16(subStr.byteLength);
    w.writeUint16(famStr.byteLength);
    // langTagCount = 1
    w.writeUint16(1);
    w.writeUint16(tagStr.byteLength);
    w.writeUint16(famStr.byteLength + subStr.byteLength);
    w.writeBytes(famStr);
    w.writeBytes(subStr);
    w.writeBytes(tagStr);

    const rebuilt = rebuildNameTable({
      nameTable: w.toUint8Array(),
      familyName: "FormatOne Mono TS",
      extraLabels: ["Dark", "Light"],
    });
    const outView = new DataView(
      rebuilt.table.buffer,
      rebuilt.table.byteOffset,
      rebuilt.table.byteLength,
    );
    assert.equal(outView.getUint16(0, false), 1, "Format 1 must be preserved");
    const outCount = outView.getUint16(2, false);
    const outStorage = outView.getUint16(4, false);
    const langTagCount = outView.getUint16(6 + outCount * 12, false);
    assert.equal(langTagCount, 1, "langTagCount must be preserved");
    const tagLen = outView.getUint16(6 + outCount * 12 + 2, false);
    const tagOff = outView.getUint16(6 + outCount * 12 + 4, false);
    assert.deepEqual(
      rebuilt.table.subarray(outStorage + tagOff, outStorage + tagOff + tagLen),
      tagStr,
    );
    assert.equal(extractFontName(rebuilt.table, 1), "FormatOne Mono TS");
  });

  it("extends HVAR DeltaSetIndexMap so added COLR glyphs inherit source glyph delta sets", () => {
    // Minimal valid HVAR v1.0: 20-byte header + minimal IVS (20 bytes) + 3-glyph advMap
    const w = new BinaryWriter(64);
    w.writeUint16(1); // major
    w.writeUint16(0); // minor
    w.writeUint32(20); // ivsOffset
    w.writeUint32(44); // advMapOffset
    w.writeUint32(0); // lsbMapOffset
    w.writeUint32(0); // rsbMapOffset
    // IVS at offset 20 (24 bytes): format=1, regListOff=12, dataCount=1, ivdOff=16
    w.writeUint16(1);
    w.writeUint32(12);
    w.writeUint16(1);
    w.writeUint32(16);
    // regList at 32 (4 bytes): axisCount=1, regionCount=0
    w.writeUint16(1);
    w.writeUint16(0);
    // ivd[0] at 36 (8 bytes): itemCount=3, wordDeltaCount=0, regionIndexCount=0 + 2 pad
    w.writeUint16(3);
    w.writeUint16(0);
    w.writeUint16(0);
    w.writeUint16(0);
    // advMap at 44: format=0, entryFormat=0x01 (entrySize=1, innerBits=2), mapCount=3
    // gid 0 -> (0,0)=0, gid 1 -> (0,2)=2, gid 2 -> (0,1)=1
    w.writeUint8(0);
    w.writeUint8(0x01);
    w.writeUint16(3);
    w.writeUint8(0);
    w.writeUint8(2);
    w.writeUint8(1);

    const rebuilt = rebuildHvarTable(w.toUint8Array(), 3, [
      { name: "g1.kw", advanceWidth: 600, lsb: 0, sourceGid: 1 },
      { name: "g0.cmt", advanceWidth: 600, lsb: 0, sourceGid: 0 },
    ]);
    const dv = new DataView(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength);
    const advOff = dv.getUint32(8, false);
    assert.ok(advOff >= 20 && advOff < rebuilt.byteLength);
    const mapCount = dv.getUint16(advOff + 2, false);
    assert.equal(mapCount, 5);
    assert.equal(rebuilt[advOff + 4 + 3], 2, "gid 3 (sourceGid 1) must inherit delta set 2");
    assert.equal(rebuilt[advOff + 4 + 4], 0, "gid 4 (sourceGid 0) must inherit delta set 0");
  });

  it("skips varDataSize=0 gvar tuples and strictly bounds phantom delta decoding to tupleEnd", () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const { tables } = extractTables(raw);
    const maxp = tables.get("maxp");
    assert.ok(maxp);
    const origGlyphCount = new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength).getUint16(
      4,
      false,
    );

    // Find a simple glyph with >0 outline points (e.g. 'A' via cmap or first non-empty gid)
    const loca = tables.get("loca");
    const head = tables.get("head");
    const glyf = tables.get("glyf");
    assert.ok(loca && head && glyf);
    const indexToLocFormat = new DataView(head.buffer, head.byteOffset, head.byteLength).getInt16(
      50,
      false,
    );
    const locaView = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
    const glyfView = new DataView(glyf.buffer, glyf.byteOffset, glyf.byteLength);
    let srcGid = -1;
    let outlinePts = 0;
    for (let gid = 1; gid < Math.min(origGlyphCount, 200); gid += 1) {
      const start =
        indexToLocFormat === 0
          ? locaView.getUint16(gid * 2, false) * 2
          : locaView.getUint32(gid * 4, false);
      const end =
        indexToLocFormat === 0
          ? locaView.getUint16((gid + 1) * 2, false) * 2
          : locaView.getUint32((gid + 1) * 4, false);
      if (end - start >= 12) {
        const numContours = glyfView.getInt16(start, false);
        if (numContours > 0) {
          srcGid = gid;
          outlinePts = glyfView.getUint16(start + 10 + (numContours - 1) * 2, false) + 1;
          break;
        }
      }
    }
    assert.ok(srcGid > 0 && outlinePts > 0, "Expected a non-empty simple glyph in JetBrains Mono");

    // Build a valid GlyphVariationData entry for srcGid with 2 tuples:
    //   Tuple 0: shared tuple index 0, varDataSize = 0 (legal empty tuple before tuple 1!)
    //   Tuple 1: shared tuple index 1, private point = phantom point 1 (outlinePts + 1), dx = +120, dy = 0
    const phantomPt = outlinePts + 1;
    const tuple1Body = new BinaryWriter(16);
    tuple1Body.writeUint8(1); // 1 private point
    if (phantomPt <= 255) {
      tuple1Body.writeUint8(0x00); // 1-byte run of 1 point
      tuple1Body.writeUint8(phantomPt);
    } else {
      tuple1Body.writeUint8(0x80); // 2-byte run of 1 point
      tuple1Body.writeUint16(phantomPt);
    }
    tuple1Body.writeUint8(0x00); // 1-byte delta run of 1: dx = +120
    tuple1Body.writeInt8(120);
    tuple1Body.writeUint8(0x80); // zero delta run of 1: dy = 0
    const t1Bytes = tuple1Body.toUint8Array();

    const gvd = new BinaryWriter(32);
    gvd.writeUint16(2); // tupleCount = 2, no shared points
    gvd.writeUint16(12); // dataOffset = 4 + 2 * 4
    gvd.writeUint16(0); // tuple 0: varDataSize = 0
    gvd.writeUint16(0); // shared tuple index 0
    gvd.writeUint16(t1Bytes.byteLength); // tuple 1: varDataSize
    gvd.writeUint16(0x2000 | 1); // PRIVATE_POINT_NUMBERS | shared tuple index 1
    gvd.writeBytes(t1Bytes);
    if (gvd.length % 2 !== 0) {
      gvd.writeUint8(0);
    }
    const gvdBytes = gvd.toUint8Array();

    // Synthesize a valid 1-axis gvar table (long offsets) with 2 shared tuples
    const axisCount = 1;
    const sharedTupleCount = 2;
    const offsetsEnd = 20 + (origGlyphCount + 1) * 4;
    const sharedTuplesOffset = offsetsEnd;
    const dataOffset = sharedTuplesOffset + sharedTupleCount * axisCount * 2;
    const gvarW = new BinaryWriter(dataOffset + gvdBytes.byteLength);
    gvarW.writeUint16(1); // major
    gvarW.writeUint16(0); // minor
    gvarW.writeUint16(axisCount);
    gvarW.writeUint16(sharedTupleCount);
    gvarW.writeUint32(sharedTuplesOffset);
    gvarW.writeUint16(origGlyphCount);
    gvarW.writeUint16(1); // long offsets
    gvarW.writeUint32(dataOffset);
    for (let g = 0; g <= origGlyphCount; g += 1) {
      gvarW.writeUint32(g <= srcGid ? 0 : gvdBytes.byteLength);
    }
    gvarW.writeInt16(-16384); // shared tuple 0: -1.0
    gvarW.writeInt16(16384); // shared tuple 1: +1.0
    gvarW.writeBytes(gvdBytes);

    const modTables = new Map(tables);
    modTables.delete("HVAR");
    modTables.set("gvar", gvarW.toUint8Array());

    const appended = appendEmptyGlyphsTtf({
      tables: modTables,
      addedMetrics: [{ name: `g${srcGid}.kw`, advanceWidth: 600, lsb: 0, sourceGid: srcGid }],
      postFormat: "v3",
    });
    const outGvar = appended.replacedTables.get("gvar");
    assert.ok(outGvar, "Expected rebuilt gvar table");
    const ov = new DataView(outGvar.buffer, outGvar.byteOffset, outGvar.byteLength);
    const outCount = ov.getUint16(12, false);
    assert.equal(outCount, origGlyphCount + 1);
    const outLong = (ov.getUint16(14, false) & 1) !== 0;
    const outDataOff = ov.getUint32(16, false);
    const addedOffStart = outLong
      ? ov.getUint32(20 + origGlyphCount * 4, false)
      : ov.getUint16(20 + origGlyphCount * 2, false) * 2;
    const addedOffEnd = outLong
      ? ov.getUint32(20 + (origGlyphCount + 1) * 4, false)
      : ov.getUint16(20 + (origGlyphCount + 1) * 2, false) * 2;
    const addedEntry = outGvar.subarray(outDataOff + addedOffStart, outDataOff + addedOffEnd);
    assert.ok(addedEntry.byteLength >= 8, "Added glyph should keep tuple 1 phantom delta");
    const av = new DataView(addedEntry.buffer, addedEntry.byteOffset, addedEntry.byteLength);
    // Must have ONLY 1 tuple (tuple 1, shared index 1) — tuple 0 (varDataSize=0) must NOT be fabricated!
    assert.equal(
      av.getUint16(0, false) & 0x0fff,
      1,
      "Empty tuple 0 must be skipped, keeping only tuple 1",
    );
    assert.equal(av.getUint16(6, false) & 0x0fff, 1, "Kept tuple must be shared tuple index 1");
  });

  it("invokes CLI cleanly through a symlink and defaults --name to '<OriginalFamily> Chroma'", async () => {
    const cliDist = resolve(REPO_ROOT, "dist", "cli.js");
    if (!existsSync(cliDist)) {
      return;
    }
    const tmp = mkdtempSync(join(tmpdir(), "chromatype-cli-test-"));
    try {
      const linkPath = join(tmp, "chromatype");
      symlinkSync(cliDist, linkPath);
      const helpOut = execFileSync(process.execPath, [linkPath, "--help"], { encoding: "utf8" });
      assert.match(helpOut, /Usage: chromatype/);

      if (existsSync(DEJAVU_PATH)) {
        const outWoff2 = join(tmp, "dejavu.woff2");
        const cliOut = execFileSync(
          process.execPath,
          [linkPath, "--input", DEJAVU_PATH, "--output", outWoff2],
          { encoding: "utf8" },
        );
        assert.match(cliOut, /Family: DejaVu Sans Mono Chroma/);
        assert.match(cliOut, /bytes WOFF2\)/);
        assert.equal(readFileSync(outWoff2).subarray(0, 4).toString("ascii"), "wOF2");
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("verifies all curated THEME_PRESETS pass WCAG AA (>= 4.5:1) in both Dark and Light modes", () => {
    assert.ok(THEME_PRESETS.length >= 5);
    for (const preset of THEME_PRESETS) {
      const report = evaluatePaletteContrast(
        preset.dark,
        preset.light,
        preset.darkBg,
        preset.lightBg,
      );
      assert.equal(
        report.allPassAA,
        true,
        `Theme ${preset.id} failed WCAG AA (minDark=${report.minDarkRatio.toFixed(2)}, minLight=${report.minLightRatio.toFixed(2)})`,
      );
    }
  });

  it("packs all 8 languages into static and variable fonts within uint16 LookupList headroom", async () => {
    const all8 = ["typescript", "json", "html", "python", "css", "sql", "bash", "go"];
    const fontPaths = [
      JETBRAINS_PATH,
      resolve(REPO_ROOT, "fonts", "FiraCode-Variable.ttf"),
      resolve(REPO_ROOT, "fonts", "Inconsolata-Variable.ttf"),
    ].filter((p) => existsSync(p));

    assert.ok(fontPaths.length >= 2, "Expected static and variable bundled fonts");

    for (const fontPath of fontPaths) {
      const raw = new Uint8Array(readFileSync(fontPath));
      const result = await patchFont(raw, {
        languages: all8,
        includeWoff2: true,
      });

      assert.equal(verifySfntChecksums(result.ttf).ok, true, `checksums failed on ${fontPath}`);
      assert.ok(result.woff2 && result.woff2.byteLength > 20_000, "expected compressed WOFF2");
      assert.ok(
        result.woff2.byteLength < 300_000,
        `8-lang WOFF2 unexpectedly large on ${fontPath}: ${result.woff2.byteLength} bytes`,
      );

      const shaper = FontShaper.fromBytes(result.ttf, fontPath);
      assert.equal(verifyGvarSync(shaper.tables).ok, true, `gvar sync failed on ${fontPath}`);

      const gsub = shaper.getGsubHeader();
      assert.deepEqual(gsub.featureTags, [
        "calt",
        "ss01",
        "ss02",
        "ss03",
        "ss04",
        "ss05",
        "ss06",
        "ss07",
      ]);

      // Assert comfortable uint16 headroom for LookupList lookup offset entries (< 60,000 / 65,535)
      const gsubBytes = shaper.requireTable("GSUB");
      const dv = new DataView(gsubBytes.buffer, gsubBytes.byteOffset, gsubBytes.byteLength);
      const llOff = gsub.lookupListOffset;
      const lookupCount = dv.getUint16(llOff, false);
      let maxLookupOff = 0;
      for (let i = 0; i < lookupCount; i += 1) {
        const off = dv.getUint16(llOff + 2 + i * 2, false);
        if (off > maxLookupOff) {
          maxLookupOff = off;
        }
      }
      assert.ok(
        maxLookupOff < 60_000,
        `GSUB LookupList max offset ${maxLookupOff} approaches uint16 limit (65535)`,
      );

      // Smoke-check every packed language feature in HarfBuzz
      assert.equal(shaper.shape("const x = 1;", ["+calt"])[0]?.bucket, "kw");
      assert.equal(shaper.shape('{"a": true}', ["-calt", "+ss01"])[1]?.bucket, "str");
      assert.equal(shaper.shape('<div id="a">', ["-calt", "+ss02"])[1]?.bucket, "kw");
      assert.equal(shaper.shape("def foo(self):", ["-calt", "+ss03"])[0]?.bucket, "kw");
      assert.equal(shaper.shape("@media (min-width: 1px)", ["-calt", "+ss04"])[0]?.bucket, "kw");
      assert.equal(shaper.shape("SELECT COUNT(*) FROM t;", ["-calt", "+ss05"])[0]?.bucket, "kw");
      assert.equal(shaper.shape("export FOO=1", ["-calt", "+ss06"])[0]?.bucket, "kw");
      assert.equal(shaper.shape("func main() {}", ["-calt", "+ss07"])[0]?.bucket, "kw");
    }
  });

  it("compressWoff2 and decompressWoff2 return detached buffers unaffected by subsequent calls", async () => {
    const jb = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const inc = new Uint8Array(
      readFileSync(resolve(REPO_ROOT, "fonts", "Inconsolata-Variable.ttf")),
    );

    const w1 = await compressWoff2(jb);
    const w1Copy = w1.slice();
    const w2 = await compressWoff2(inc);
    assert.notEqual(w1.buffer, w2.buffer, "compressWoff2 must not alias shared wasm HEAPU8");
    assert.equal(
      Buffer.compare(w1, w1Copy),
      0,
      "first compressWoff2 buffer was mutated by second call",
    );

    const d1 = await decompressWoff2(w1);
    const d1Copy = d1.slice();
    const d2 = await decompressWoff2(w2);
    assert.notEqual(d1.buffer, d2.buffer, "decompressWoff2 must not alias shared wasm HEAPU8");
    assert.equal(
      Buffer.compare(d1, d1Copy),
      0,
      "first decompressWoff2 buffer was mutated by second call",
    );
  });
});
