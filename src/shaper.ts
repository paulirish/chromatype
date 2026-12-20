import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Blob as HbBlob, Buffer as HbBuffer, Face, Feature, Font, shape } from "harfbuzzjs";
import {
  CPAL_USABLE_WITH_DARK_BACKGROUND,
  CPAL_USABLE_WITH_LIGHT_BACKGROUND,
} from "./colr-cpal.ts";
import { BUCKETS, BUCKET_PALETTE_INDEX, COLORED_BUCKETS } from "./grammar/themes.ts";
import type { ColorBucket, ColoredBucket } from "./grammar/themes.ts";
import { verifyGvarSync, verifySfntChecksums } from "./sfnt.ts";

export {
  BUCKETS,
  BUCKET_PALETTE_INDEX,
  COLORED_BUCKETS,
  CPAL_USABLE_WITH_DARK_BACKGROUND,
  CPAL_USABLE_WITH_LIGHT_BACKGROUND,
  verifyGvarSync,
  verifySfntChecksums,
};
export type { ColorBucket, ColoredBucket };

export const PALETTE_INDEX_BUCKET: readonly ColoredBucket[] = COLORED_BUCKETS;

export const DEFAULT_FONT_PATH = fileURLToPath(new URL("../dist/chromatype.ttf", import.meta.url));
export const DEFAULT_WOFF2_PATH = fileURLToPath(
  new URL("../dist/chromatype.woff2", import.meta.url),
);

const SUFFIX_TO_BUCKET: ReadonlyMap<string, ColoredBucket> = new Map([
  [".cmt", "cmt"],
  [".str", "str"],
  [".kw", "kw"],
  [".num", "num"],
  [".fn", "fn"],
  [".type", "type"],
  [".op", "op"],
  [".dec", "dec"],
]);

// Standard 258 Macintosh glyph names for `post` format 2.0 (OpenType spec).
const MAC_STANDARD_GLYPH_NAMES: readonly string[] = [
  ".notdef",
  ".null",
  "nonmarkingreturn",
  "space",
  "exclam",
  "quotedbl",
  "numbersign",
  "dollar",
  "percent",
  "ampersand",
  "quotesingle",
  "parenleft",
  "parenright",
  "asterisk",
  "plus",
  "comma",
  "hyphen",
  "period",
  "slash",
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "colon",
  "semicolon",
  "less",
  "equal",
  "greater",
  "question",
  "at",
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
  "V",
  "W",
  "X",
  "Y",
  "Z",
  "bracketleft",
  "backslash",
  "bracketright",
  "asciicircum",
  "underscore",
  "grave",
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "i",
  "j",
  "k",
  "l",
  "m",
  "n",
  "o",
  "p",
  "q",
  "r",
  "s",
  "t",
  "u",
  "v",
  "w",
  "x",
  "y",
  "z",
  "braceleft",
  "bar",
  "braceright",
  "asciitilde",
  "Adieresis",
  "Aring",
  "Ccedilla",
  "Eacute",
  "Ntilde",
  "Odieresis",
  "Udieresis",
  "aacute",
  "agrave",
  "acircumflex",
  "adieresis",
  "atilde",
  "aring",
  "ccedilla",
  "eacute",
  "egrave",
  "ecircumflex",
  "edieresis",
  "iacute",
  "igrave",
  "icircumflex",
  "idieresis",
  "ntilde",
  "oacute",
  "ograve",
  "ocircumflex",
  "odieresis",
  "otilde",
  "uacute",
  "ugrave",
  "ucircumflex",
  "udieresis",
  "dagger",
  "degree",
  "cent",
  "sterling",
  "section",
  "bullet",
  "paragraph",
  "germandbls",
  "registered",
  "copyright",
  "trademark",
  "acute",
  "dieresis",
  "notequal",
  "AE",
  "Oslash",
  "infinity",
  "plusminus",
  "lessequal",
  "greaterequal",
  "yen",
  "mu",
  "partialdiff",
  "summation",
  "product",
  "pi",
  "integral",
  "ordfeminine",
  "ordmasculine",
  "Omega",
  "ae",
  "oslash",
  "questiondown",
  "exclamdown",
  "logicalnot",
  "radical",
  "florin",
  "approxequal",
  "Delta",
  "guillemotleft",
  "guillemotright",
  "ellipsis",
  "nonbreakingspace",
  "Agrave",
  "Atilde",
  "Otilde",
  "OE",
  "oe",
  "endash",
  "emdash",
  "quotedblleft",
  "quotedblright",
  "quoteleft",
  "quoteright",
  "divide",
  "lozenge",
  "ydieresis",
  "Ydieresis",
  "fraction",
  "currency",
  "guilsinglleft",
  "guilsinglright",
  "fi",
  "fl",
  "daggerdbl",
  "periodcentered",
  "quotesinglbase",
  "quotedblbase",
  "perthousand",
  "Acircumflex",
  "Ecircumflex",
  "Aacute",
  "Edieresis",
  "Egrave",
  "Iacute",
  "Icircumflex",
  "Idieresis",
  "Igrave",
  "Oacute",
  "Ocircumflex",
  "apple",
  "Ograve",
  "Uacute",
  "Ucircumflex",
  "Ugrave",
  "dotlessi",
  "circumflex",
  "tilde",
  "macron",
  "breve",
  "dotaccent",
  "ring",
  "cedilla",
  "hungarumlaut",
  "ogonek",
  "caron",
  "Lslash",
  "lslash",
  "Scaron",
  "scaron",
  "Zcaron",
  "zcaron",
  "brokenbar",
  "Eth",
  "eth",
  "Yacute",
  "yacute",
  "Thorn",
  "thorn",
  "minus",
  "multiply",
  "onesuperior",
  "twosuperior",
  "threesuperior",
  "onehalf",
  "onequarter",
  "threequarters",
  "franc",
  "Gbreve",
  "gbreve",
  "Idotaccent",
  "Scedilla",
  "scedilla",
  "Cacute",
  "cacute",
  "Ccaron",
  "ccaron",
  "dcroat",
];

export interface ShapedChar {
  char: string;
  cluster: number;
  glyphId: number;
  glyphName: string;
  bucket: ColorBucket;
  xAdvance: number;
  xOffset: number;
  yOffset: number;
}

export interface MonospaceCheckResult {
  chars: ShapedChar[];
  expectedAdvance: number;
  uniformAdvance: boolean;
  unexpectedAdvances: ShapedChar[];
}

export interface ColrV0BaseGlyphRecord {
  glyphId: number;
  firstLayerIndex: number;
  numLayers: number;
}

export interface ColrV0LayerRecord {
  glyphId: number;
  paletteIndex: number;
}

export interface ParsedColrV0 {
  version: number;
  baseGlyphRecords: ColrV0BaseGlyphRecord[];
  layerRecords: ColrV0LayerRecord[];
  isSorted: boolean;
}

export interface CpalColor {
  red: number;
  green: number;
  blue: number;
  alpha: number;
  hex: string;
}

export interface ParsedCpalTable {
  version: number;
  numPaletteEntries: number;
  numPalettes: number;
  numColorRecords: number;
  colorRecordIndices: number[];
  palettes: CpalColor[][];
  paletteTypes: number[];
}

export interface ParsedHmtx {
  numGlyphs: number;
  numberOfHMetrics: number;
  advances: number[];
  lsbs: number[];
}

export interface ParsedGsubHeader {
  majorVersion: number;
  minorVersion: number;
  scriptListOffset: number;
  featureListOffset: number;
  lookupListOffset: number;
  featureTags: string[];
  lookupCount: number;
}

function readTag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function toHexByte(value: number): string {
  return value.toString(16).padStart(2, "0");
}

export function bucketFromGlyphName(glyphName: string): ColorBucket {
  const dotIdx = glyphName.lastIndexOf(".");
  if (dotIdx <= 0) {
    return "plain";
  }
  const suffix = glyphName.slice(dotIdx);
  return SUFFIX_TO_BUCKET.get(suffix) ?? "plain";
}

export function parseSfntTables(data: Uint8Array): Map<string, Uint8Array> {
  if (data.byteLength < 12) {
    throw new Error(`Invalid SFNT file: too short (${data.byteLength} bytes)`);
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const numTables = view.getUint16(4, false);
  const tables = new Map<string, Uint8Array>();

  for (let i = 0; i < numTables; i += 1) {
    const recOffset = 12 + i * 16;
    const tag = readTag(view, recOffset);
    const offset = view.getUint32(recOffset + 8, false);
    const length = view.getUint32(recOffset + 12, false);
    tables.set(tag, data.subarray(offset, offset + length));
  }
  return tables;
}

export function parsePostVersion(postData: Uint8Array): number {
  if (postData.byteLength < 4) {
    throw new Error(`Invalid post table: too short (${postData.byteLength} bytes)`);
  }
  return new DataView(postData.buffer, postData.byteOffset, postData.byteLength).getUint32(
    0,
    false,
  );
}

export function parsePostV2GlyphNames(postData: Uint8Array): string[] | undefined {
  const view = new DataView(postData.buffer, postData.byteOffset, postData.byteLength);
  const version = view.getUint32(0, false);
  if (version !== 0x00020000) {
    return undefined;
  }

  const numGlyphs = view.getUint16(32, false);
  const nameIndices: number[] = [];
  for (let i = 0; i < numGlyphs; i += 1) {
    nameIndices.push(view.getUint16(34 + i * 2, false));
  }

  const extraNames: string[] = [];
  let cursor = 34 + numGlyphs * 2;
  const decoder = new TextDecoder("ascii");
  while (cursor < postData.byteLength) {
    const strLen = view.getUint8(cursor);
    cursor += 1;
    const bytes = postData.subarray(cursor, cursor + strLen);
    extraNames.push(decoder.decode(bytes));
    cursor += strLen;
  }

  return nameIndices.map((idx) => {
    if (idx < MAC_STANDARD_GLYPH_NAMES.length) {
      return MAC_STANDARD_GLYPH_NAMES[idx] ?? `.gid${idx}`;
    }
    return extraNames[idx - MAC_STANDARD_GLYPH_NAMES.length] ?? `.gid${idx}`;
  });
}

export function parseColrTable(colrData: Uint8Array): ParsedColrV0 {
  if (colrData.byteLength < 14) {
    throw new Error(`Invalid COLR table: too short (${colrData.byteLength} bytes)`);
  }
  const view = new DataView(colrData.buffer, colrData.byteOffset, colrData.byteLength);
  const version = view.getUint16(0, false);
  const numBaseGlyphRecords = view.getUint16(2, false);
  const baseGlyphRecordsOffset = view.getUint32(4, false);
  const layerRecordsOffset = view.getUint32(8, false);
  const numLayerRecords = view.getUint16(12, false);

  const baseGlyphRecords: ColrV0BaseGlyphRecord[] = [];
  let isSorted = true;
  let prevGlyphId = -1;

  for (let i = 0; i < numBaseGlyphRecords; i += 1) {
    const off = baseGlyphRecordsOffset + i * 6;
    const glyphId = view.getUint16(off, false);
    const firstLayerIndex = view.getUint16(off + 2, false);
    const numLayers = view.getUint16(off + 4, false);
    if (glyphId <= prevGlyphId) {
      isSorted = false;
    }
    prevGlyphId = glyphId;
    baseGlyphRecords.push({ glyphId, firstLayerIndex, numLayers });
  }

  const layerRecords: ColrV0LayerRecord[] = [];
  for (let i = 0; i < numLayerRecords; i += 1) {
    const off = layerRecordsOffset + i * 4;
    layerRecords.push({
      glyphId: view.getUint16(off, false),
      paletteIndex: view.getUint16(off + 2, false),
    });
  }

  return { version, baseGlyphRecords, layerRecords, isSorted };
}

export function parseCpalTable(cpalData: Uint8Array): ParsedCpalTable {
  if (cpalData.byteLength < 12) {
    throw new Error(`Invalid CPAL table: too short (${cpalData.byteLength} bytes)`);
  }
  const view = new DataView(cpalData.buffer, cpalData.byteOffset, cpalData.byteLength);
  const version = view.getUint16(0, false);
  const numPaletteEntries = view.getUint16(2, false);
  const numPalettes = view.getUint16(4, false);
  const numColorRecords = view.getUint16(6, false);
  const colorRecordsArrayOffset = view.getUint32(8, false);

  const colorRecordIndices: number[] = [];
  for (let i = 0; i < numPalettes; i += 1) {
    colorRecordIndices.push(view.getUint16(12 + i * 2, false));
  }

  const allColors: CpalColor[] = [];
  for (let i = 0; i < numColorRecords; i += 1) {
    const off = colorRecordsArrayOffset + i * 4;
    const blue = view.getUint8(off);
    const green = view.getUint8(off + 1);
    const red = view.getUint8(off + 2);
    const alpha = view.getUint8(off + 3);
    const hex = `#${toHexByte(red)}${toHexByte(green)}${toHexByte(blue)}`;
    allColors.push({ red, green, blue, alpha, hex });
  }

  const palettes: CpalColor[][] = colorRecordIndices.map((startIdx) =>
    allColors.slice(startIdx, startIdx + numPaletteEntries),
  );

  const paletteTypes: number[] = [];
  if (version >= 1) {
    const typesArrayOffsetPos = 12 + numPalettes * 2;
    const paletteTypesArrayOffset = view.getUint32(typesArrayOffsetPos, false);
    if (paletteTypesArrayOffset !== 0) {
      for (let i = 0; i < numPalettes; i += 1) {
        paletteTypes.push(view.getUint32(paletteTypesArrayOffset + i * 4, false));
      }
    }
  }

  return {
    version,
    numPaletteEntries,
    numPalettes,
    numColorRecords,
    colorRecordIndices,
    palettes,
    paletteTypes,
  };
}

export function parseHmtxTable(
  hmtxData: Uint8Array,
  hheaData: Uint8Array,
  maxpData: Uint8Array,
): ParsedHmtx {
  const hheaView = new DataView(hheaData.buffer, hheaData.byteOffset, hheaData.byteLength);
  const maxpView = new DataView(maxpData.buffer, maxpData.byteOffset, maxpData.byteLength);
  const hmtxView = new DataView(hmtxData.buffer, hmtxData.byteOffset, hmtxData.byteLength);

  const numberOfHMetrics = hheaView.getUint16(34, false);
  const numGlyphs = maxpView.getUint16(4, false);

  const advances: number[] = [];
  const lsbs: number[] = [];
  let lastAdvance = 0;

  for (let i = 0; i < numberOfHMetrics; i += 1) {
    lastAdvance = hmtxView.getUint16(i * 4, false);
    advances.push(lastAdvance);
    lsbs.push(hmtxView.getInt16(i * 4 + 2, false));
  }

  const lsbArrayStart = numberOfHMetrics * 4;
  for (let i = numberOfHMetrics; i < numGlyphs; i += 1) {
    advances.push(lastAdvance);
    lsbs.push(hmtxView.getInt16(lsbArrayStart + (i - numberOfHMetrics) * 2, false));
  }

  return { numGlyphs, numberOfHMetrics, advances, lsbs };
}

export function parseGsubHeader(gsubData: Uint8Array): ParsedGsubHeader {
  if (gsubData.byteLength < 10) {
    throw new Error(`Invalid GSUB table: too short (${gsubData.byteLength} bytes)`);
  }
  const view = new DataView(gsubData.buffer, gsubData.byteOffset, gsubData.byteLength);
  const majorVersion = view.getUint16(0, false);
  const minorVersion = view.getUint16(2, false);
  const scriptListOffset = view.getUint16(4, false);
  const featureListOffset = view.getUint16(6, false);
  const lookupListOffset = view.getUint16(8, false);

  const featureCount = view.getUint16(featureListOffset, false);
  const featureTags: string[] = [];
  for (let i = 0; i < featureCount; i += 1) {
    featureTags.push(readTag(view, featureListOffset + 2 + i * 6));
  }

  const lookupCount = view.getUint16(lookupListOffset, false);

  return {
    majorVersion,
    minorVersion,
    scriptListOffset,
    featureListOffset,
    lookupListOffset,
    featureTags,
    lookupCount,
  };
}

function buildFeatures(featureStrings: readonly string[]): Feature[] {
  const result: Feature[] = [];
  for (const spec of featureStrings) {
    const feat = Feature.fromString(spec);
    if (!feat) {
      throw new Error(`Invalid OpenType feature specification: ${spec}`);
    }
    result.push(feat);
  }
  return result;
}

export class FontShaper {
  readonly fontPath: string;
  readonly rawBytes: Uint8Array;
  readonly tables: Map<string, Uint8Array>;
  readonly upem: number;
  readonly monospaceAdvance: number;
  readonly postVersion: number;

  readonly #face: Face;
  readonly #font: Font;
  readonly #glyphNames: string[] | undefined;
  readonly #defaultFeatures: Feature[];
  readonly #colrBucketByGid: Map<number, ColoredBucket>;

  constructor(source: string | Uint8Array = DEFAULT_FONT_PATH, label?: string) {
    if (typeof source === "string") {
      this.fontPath = source;
      this.rawBytes = new Uint8Array(readFileSync(source));
    } else {
      this.fontPath = label ?? "<memory>";
      this.rawBytes = source;
    }
    this.tables = parseSfntTables(this.rawBytes);

    const blob = new HbBlob(this.rawBytes);
    this.#face = new Face(blob);
    this.#font = new Font(this.#face);
    this.upem = this.#face.upem;
    this.#defaultFeatures = buildFeatures(["+calt"]);

    const postData = this.requireTable("post");
    this.postVersion = parsePostVersion(postData);
    this.#glyphNames = parsePostV2GlyphNames(postData);

    // Primary color bucket source of truth: COLR v0 table (`glyphId -> paletteIndex -> bucket`).
    // Works identically on post v3.0 web fonts and directly verifies what Chrome paints.
    this.#colrBucketByGid = new Map();
    const colrData = this.tables.get("COLR");
    if (colrData) {
      const colr = parseColrTable(colrData);
      for (const rec of colr.baseGlyphRecords) {
        const layer = colr.layerRecords[rec.firstLayerIndex];
        const bucket = layer ? PALETTE_INDEX_BUCKET[layer.paletteIndex] : undefined;
        if (bucket) {
          this.#colrBucketByGid.set(rec.glyphId, bucket);
        }
      }
    }

    const spaceGid = this.#font.nominalGlyph(0x20);
    if (spaceGid === undefined) {
      throw new Error("Font does not contain a space (U+0020) glyph");
    }
    this.monospaceAdvance = this.#font.glyphHAdvance(spaceGid);
  }

  static fromBytes(bytes: Uint8Array, label = "<memory>"): FontShaper {
    return new FontShaper(bytes, label);
  }

  requireTable(tag: string): Uint8Array {
    const table = this.tables.get(tag);
    if (!table) {
      throw new Error(`Font ${this.fontPath} is missing required '${tag}' table`);
    }
    return table;
  }

  getFace(): Face {
    return this.#face;
  }

  getFont(): Font {
    return this.#font;
  }

  getGlyphNames(): readonly string[] | undefined {
    return this.#glyphNames;
  }

  getColrTable(): ParsedColrV0 {
    return parseColrTable(this.requireTable("COLR"));
  }

  getCpalTable(): ParsedCpalTable {
    return parseCpalTable(this.requireTable("CPAL"));
  }

  getHmtxTable(): ParsedHmtx {
    return parseHmtxTable(
      this.requireTable("hmtx"),
      this.requireTable("hhea"),
      this.requireTable("maxp"),
    );
  }

  getGsubHeader(): ParsedGsubHeader {
    return parseGsubHeader(this.requireTable("GSUB"));
  }

  shape(text: string, features?: readonly string[]): ShapedChar[] {
    const buffer = new HbBuffer();
    buffer.addText(text);
    buffer.guessSegmentProperties();
    const hbFeatures = features ? buildFeatures(features) : this.#defaultFeatures;
    shape(this.#font, buffer, hbFeatures);

    const infos = buffer.getGlyphInfosAndPositions();
    const result: ShapedChar[] = [];

    for (const info of infos) {
      const glyphId = info.codepoint;
      const glyphName = this.#glyphNames?.[glyphId] ?? `gid${glyphId}`;
      const cp = text.codePointAt(info.cluster);
      const char = cp !== undefined ? String.fromCodePoint(cp) : "";

      // COLR v0 is the authoritative color mapping; fall back to post v2 suffix only if absent (e.g. space.cmt).
      const colrBucket = this.#colrBucketByGid.get(glyphId);
      const bucket = colrBucket ?? bucketFromGlyphName(glyphName);

      result.push({
        char,
        cluster: info.cluster,
        glyphId,
        glyphName,
        bucket,
        xAdvance: info.xAdvance ?? 0,
        xOffset: info.xOffset ?? 0,
        yOffset: info.yOffset ?? 0,
      });
    }

    return result;
  }

  shapeWithMonospaceCheck(text: string, features?: readonly string[]): MonospaceCheckResult {
    const chars = this.shape(text, features);
    const unexpectedAdvances = chars.filter((c) => c.xAdvance !== this.monospaceAdvance);
    return {
      chars,
      expectedAdvance: this.monospaceAdvance,
      uniformAdvance: unexpectedAdvances.length === 0,
      unexpectedAdvances,
    };
  }
}
