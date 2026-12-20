export const SFNT_SIGNATURE_TTF = 0x00010000;
export const SFNT_SIGNATURE_TRUE = 0x74727565; // 'true'
export const SFNT_SIGNATURE_CFF = 0x4f54544f; // 'OTTO'
export const WOFF_SIGNATURE = 0x774f4646; // 'wOFF'
export const WOFF2_SIGNATURE = 0x774f4632; // 'wOF2'

export function isWoff2(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, false) === WOFF2_SIGNATURE;
}

const CHECKSUM_ADJUSTMENT_MAGIC = 0xb1b0afba;

/** Tables stripped when appending glyphs to TrueType/variable fonts so Chrome/OTS stays consistent. */
export const STRIPPED_TABLES: readonly string[] = [
  "feat",
  "morx",
  "mort",
  "HVAR",
  "MVAR",
  "VVAR",
  "DSIG",
];

export type OutlineFormat = "truetype" | "cff";

export interface SfntTableRecord {
  tag: string;
  checksum: number;
  offset: number;
  length: number;
}

export interface SfntDirectory {
  signature: number;
  numTables: number;
  tables: SfntTableRecord[];
  tableMap: Map<string, SfntTableRecord>;
}

export interface ChecksumVerification {
  ok: boolean;
  errors: string[];
}

export interface GvarSyncVerification {
  present: boolean;
  ok: boolean;
  errors: string[];
}

export interface AddedGlyphMetric {
  name: string;
  advanceWidth: number;
  lsb: number;
}

export interface AppendEmptyGlyphsOptions {
  tables: ReadonlyMap<string, Uint8Array>;
  addedMetrics: readonly AddedGlyphMetric[];
  postFormat: "v2" | "v3";
}

export interface AppendedTablesResult {
  numGlyphsBefore: number;
  numGlyphsAfter: number;
  upgradedLocaToLong: boolean;
  patchedGvar: boolean;
  replacedTables: Map<string, Uint8Array>;
}

export interface NameRewriteOptions {
  nameTable: Uint8Array;
  familyName: string;
  extraLabels: readonly string[];
}

export interface NameRewriteResult {
  table: Uint8Array;
  subfamily: string;
  extraLabelNameIds: number[];
}

export class BinaryWriter {
  #buf: Uint8Array;
  #view: DataView;
  #length = 0;

  constructor(initialCapacity = 1024) {
    this.#buf = new Uint8Array(Math.max(16, initialCapacity));
    this.#view = new DataView(this.#buf.buffer);
  }

  get length(): number {
    return this.#length;
  }

  #ensure(extra: number): void {
    const needed = this.#length + extra;
    if (needed <= this.#buf.byteLength) {
      return;
    }
    let nextCap = this.#buf.byteLength;
    while (nextCap < needed) {
      nextCap *= 2;
    }
    const next = new Uint8Array(nextCap);
    next.set(this.#buf.subarray(0, this.#length));
    this.#buf = next;
    this.#view = new DataView(this.#buf.buffer);
  }

  writeUint8(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) {
      throw new RangeError(`uint8 out of range: ${value}`);
    }
    this.#ensure(1);
    this.#view.setUint8(this.#length, value);
    this.#length += 1;
  }

  writeInt8(value: number): void {
    if (!Number.isInteger(value) || value < -0x80 || value > 0x7f) {
      throw new RangeError(`int8 out of range: ${value}`);
    }
    this.#ensure(1);
    this.#view.setInt8(this.#length, value);
    this.#length += 1;
  }

  writeUint16(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
      throw new RangeError(`uint16 out of range: ${value}`);
    }
    this.#ensure(2);
    this.#view.setUint16(this.#length, value, false);
    this.#length += 2;
  }

  writeInt16(value: number): void {
    if (!Number.isInteger(value) || value < -0x8000 || value > 0x7fff) {
      throw new RangeError(`int16 out of range: ${value}`);
    }
    this.#ensure(2);
    this.#view.setInt16(this.#length, value, false);
    this.#length += 2;
  }

  writeUint32(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError(`uint32 out of range: ${value}`);
    }
    this.#ensure(4);
    this.#view.setUint32(this.#length, value, false);
    this.#length += 4;
  }

  writeInt32(value: number): void {
    if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
      throw new RangeError(`int32 out of range: ${value}`);
    }
    this.#ensure(4);
    this.#view.setInt32(this.#length, value, false);
    this.#length += 4;
  }

  writeTag(tag: string): void {
    if (tag.length !== 4) {
      throw new RangeError(`OpenType tag must be 4 ASCII chars, got "${tag}"`);
    }
    this.#ensure(4);
    for (let i = 0; i < 4; i += 1) {
      const code = tag.charCodeAt(i);
      if (code < 0x20 || code > 0x7e) {
        throw new RangeError(`Invalid ASCII character in tag "${tag}"`);
      }
      this.#view.setUint8(this.#length + i, code);
    }
    this.#length += 4;
  }

  writeBytes(bytes: Uint8Array): void {
    this.#ensure(bytes.byteLength);
    this.#buf.set(bytes, this.#length);
    this.#length += bytes.byteLength;
  }

  patchUint16(offset: number, value: number): void {
    if (offset < 0 || offset + 2 > this.#length) {
      throw new RangeError(`patchUint16 offset out of bounds: ${offset}`);
    }
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
      throw new RangeError(`uint16 out of range at offset ${offset}: ${value}`);
    }
    this.#view.setUint16(offset, value, false);
  }

  patchUint32(offset: number, value: number): void {
    if (offset < 0 || offset + 4 > this.#length) {
      throw new RangeError(`patchUint32 offset out of bounds: ${offset}`);
    }
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError(`uint32 out of range at offset ${offset}: ${value}`);
    }
    this.#view.setUint32(offset, value, false);
  }

  align4(): void {
    const pad = (4 - (this.#length % 4)) % 4;
    for (let i = 0; i < pad; i += 1) {
      this.writeUint8(0);
    }
  }

  toUint8Array(): Uint8Array {
    return this.#buf.slice(0, this.#length);
  }
}

export function readTag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

export function calcChecksum(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  const nLongs = Math.floor(bytes.byteLength / 4);
  for (let i = 0; i < nLongs; i += 1) {
    sum = (sum + view.getUint32(i * 4, false)) >>> 0;
  }
  const rem = bytes.byteLength % 4;
  if (rem > 0) {
    const base = nLongs * 4;
    let tail = 0;
    for (let i = 0; i < rem; i += 1) {
      tail = (tail | ((bytes[base + i] ?? 0) << (24 - i * 8))) >>> 0;
    }
    sum = (sum + tail) >>> 0;
  }
  return sum;
}

export function parseDirectory(bytes: Uint8Array): SfntDirectory {
  if (bytes.byteLength < 12) {
    throw new Error(`Invalid SFNT font: file too short (${bytes.byteLength} bytes)`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = view.getUint32(0, false);
  if (signature === WOFF_SIGNATURE) {
    throw new Error("WOFF 1.0 input is not supported; pass a .ttf or .woff2 font");
  }
  if (
    signature !== SFNT_SIGNATURE_TTF &&
    signature !== SFNT_SIGNATURE_TRUE &&
    signature !== SFNT_SIGNATURE_CFF
  ) {
    throw new Error(`Unsupported SFNT signature: 0x${signature.toString(16).padStart(8, "0")}`);
  }

  const numTables = view.getUint16(4, false);
  if (12 + numTables * 16 > bytes.byteLength) {
    throw new Error(`Corrupt SFNT directory: ${numTables} tables exceed file size`);
  }

  const tables: SfntTableRecord[] = [];
  const tableMap = new Map<string, SfntTableRecord>();
  for (let i = 0; i < numTables; i += 1) {
    const off = 12 + i * 16;
    const tag = readTag(view, off);
    const checksum = view.getUint32(off + 4, false);
    const offset = view.getUint32(off + 8, false);
    const length = view.getUint32(off + 12, false);
    if (offset + length > bytes.byteLength) {
      throw new Error(
        `Corrupt SFNT table '${tag}': range [${offset}, ${offset + length}] exceeds file`,
      );
    }
    const rec: SfntTableRecord = { tag, checksum, offset, length };
    tables.push(rec);
    tableMap.set(tag, rec);
  }

  return { signature, numTables, tables, tableMap };
}

export function extractTables(bytes: Uint8Array): {
  dir: SfntDirectory;
  tables: Map<string, Uint8Array>;
} {
  const dir = parseDirectory(bytes);
  const tables = new Map<string, Uint8Array>();
  for (const rec of dir.tables) {
    tables.set(rec.tag, bytes.subarray(rec.offset, rec.offset + rec.length));
  }
  return { dir, tables };
}

export function detectOutlineFormat(dir: SfntDirectory): OutlineFormat {
  if (
    dir.tableMap.has("CFF ") ||
    dir.tableMap.has("CFF2") ||
    dir.signature === SFNT_SIGNATURE_CFF
  ) {
    return "cff";
  }
  if (dir.tableMap.has("glyf") && dir.tableMap.has("loca")) {
    return "truetype";
  }
  throw new Error("Font has neither TrueType (glyf/loca) nor CFF outlines");
}

export function rewriteSfnt(
  bytes: Uint8Array,
  options: {
    replace?: ReadonlyMap<string, Uint8Array>;
    strip?: readonly string[];
    signature?: number;
  } = {},
): Uint8Array {
  const { dir, tables } = extractTables(bytes);
  const stripSet = new Set(options.strip ?? []);
  const entries = new Map<string, Uint8Array>();

  for (const [tag, data] of tables) {
    if (!stripSet.has(tag)) {
      entries.set(tag, data);
    }
  }
  if (options.replace) {
    for (const [tag, data] of options.replace) {
      entries.set(tag, data);
    }
  }

  const headRaw = entries.get("head");
  if (headRaw && headRaw.byteLength >= 12) {
    const headCopy = new Uint8Array(headRaw);
    new DataView(headCopy.buffer).setUint32(8, 0, false);
    entries.set("head", headCopy);
  }

  const sortedTags = [...entries.keys()].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const numTables = sortedTags.length;
  const entrySelector = numTables > 0 ? Math.floor(Math.log2(numTables)) : 0;
  const searchRange = numTables > 0 ? 2 ** entrySelector * 16 : 0;
  const rangeShift = numTables * 16 - searchRange;

  let cursor = 12 + numTables * 16;
  const records: { tag: string; data: Uint8Array; offset: number; length: number }[] = [];
  for (const tag of sortedTags) {
    const data = entries.get(tag);
    if (!data) {
      continue;
    }
    const pad = (4 - (data.byteLength % 4)) % 4;
    records.push({ tag, data, offset: cursor, length: data.byteLength });
    cursor += data.byteLength + pad;
  }

  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);
  view.setUint32(0, options.signature ?? dir.signature, false);
  view.setUint16(4, numTables, false);
  view.setUint16(6, searchRange, false);
  view.setUint16(8, entrySelector, false);
  view.setUint16(10, rangeShift, false);

  let headOffset = -1;
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec) {
      continue;
    }
    const dirOff = 12 + i * 16;
    for (let c = 0; c < 4; c += 1) {
      view.setUint8(dirOff + c, rec.tag.charCodeAt(c));
    }
    view.setUint32(dirOff + 4, calcChecksum(rec.data), false);
    view.setUint32(dirOff + 8, rec.offset, false);
    view.setUint32(dirOff + 12, rec.length, false);
    out.set(rec.data, rec.offset);
    if (rec.tag === "head") {
      headOffset = rec.offset;
    }
  }

  if (headOffset >= 0) {
    const fileChecksum = calcChecksum(out);
    const adjustment = (CHECKSUM_ADJUSTMENT_MAGIC - fileChecksum) >>> 0;
    view.setUint32(headOffset + 8, adjustment, false);
  }

  return out;
}

export function verifySfntChecksums(bytes: Uint8Array): ChecksumVerification {
  const errors: string[] = [];
  const dir = parseDirectory(bytes);

  for (const rec of dir.tables) {
    let data = bytes.subarray(rec.offset, rec.offset + rec.length);
    if (rec.tag === "head" && data.byteLength >= 12) {
      const headZeroed = new Uint8Array(data);
      new DataView(headZeroed.buffer).setUint32(8, 0, false);
      data = headZeroed;
    }
    const actual = calcChecksum(data);
    if (actual !== rec.checksum) {
      errors.push(
        `Table '${rec.tag}' checksum mismatch: header=0x${rec.checksum.toString(16)} actual=0x${actual.toString(16)}`,
      );
    }
  }

  const fullChecksum = calcChecksum(bytes);
  if (fullChecksum !== CHECKSUM_ADJUSTMENT_MAGIC) {
    errors.push(
      `SFNT full-file checksum mismatch: expected 0x${CHECKSUM_ADJUSTMENT_MAGIC.toString(16)}, got 0x${fullChecksum.toString(16)}`,
    );
  }

  return { ok: errors.length === 0, errors };
}

function parseCmapFormat4(view: DataView, subtableOffset: number): Map<number, number> {
  const map = new Map<number, number>();
  const segCountX2 = view.getUint16(subtableOffset + 6, false);
  const segCount = segCountX2 / 2;
  const endCodeBase = subtableOffset + 14;
  const startCodeBase = endCodeBase + segCountX2 + 2;
  const idDeltaBase = startCodeBase + segCountX2;
  const idRangeOffsetBase = idDeltaBase + segCountX2;

  for (let i = 0; i < segCount; i += 1) {
    const endCode = view.getUint16(endCodeBase + i * 2, false);
    const startCode = view.getUint16(startCodeBase + i * 2, false);
    if (startCode === 0xffff && endCode === 0xffff) {
      break;
    }
    const idDelta = view.getInt16(idDeltaBase + i * 2, false);
    const rangeOffsetPos = idRangeOffsetBase + i * 2;
    const idRangeOffset = view.getUint16(rangeOffsetPos, false);

    for (let cp = startCode; cp <= endCode; cp += 1) {
      let gid: number;
      if (idRangeOffset === 0) {
        gid = (cp + idDelta) & 0xffff;
      } else {
        const glyphIdPos = rangeOffsetPos + idRangeOffset + (cp - startCode) * 2;
        if (glyphIdPos + 2 > view.byteLength) {
          continue;
        }
        const rawGid = view.getUint16(glyphIdPos, false);
        gid = rawGid === 0 ? 0 : (rawGid + idDelta) & 0xffff;
      }
      if (gid !== 0) {
        map.set(cp, gid);
      }
    }
  }

  return map;
}

function parseCmapFormat12(view: DataView, subtableOffset: number): Map<number, number> {
  const map = new Map<number, number>();
  const numGroups = view.getUint32(subtableOffset + 12, false);
  let pos = subtableOffset + 16;
  for (let i = 0; i < numGroups; i += 1) {
    const startCp = view.getUint32(pos, false);
    const endCp = view.getUint32(pos + 4, false);
    const startGid = view.getUint32(pos + 8, false);
    pos += 12;
    const count = endCp - startCp + 1;
    for (let k = 0; k < count; k += 1) {
      const gid = startGid + k;
      if (gid !== 0) {
        map.set(startCp + k, gid);
      }
    }
  }
  return map;
}

export function parseCmap(cmapBytes: Uint8Array): Map<number, number> {
  if (cmapBytes.byteLength < 4) {
    throw new Error("Invalid cmap table: too short");
  }
  const view = new DataView(cmapBytes.buffer, cmapBytes.byteOffset, cmapBytes.byteLength);
  const numTables = view.getUint16(2, false);

  let format12Offset = -1;
  let format4Offset = -1;

  for (let i = 0; i < numTables; i += 1) {
    const recOff = 4 + i * 8;
    const platformId = view.getUint16(recOff, false);
    const encodingId = view.getUint16(recOff + 2, false);
    const subOffset = view.getUint32(recOff + 4, false);
    if (subOffset + 2 > cmapBytes.byteLength) {
      continue;
    }
    const format = view.getUint16(subOffset, false);
    const isUnicodeFull =
      (platformId === 3 && encodingId === 10) || (platformId === 0 && encodingId === 4);
    const isUnicodeBmp =
      (platformId === 3 && encodingId === 1) ||
      (platformId === 0 && (encodingId === 3 || encodingId === 0));

    if (format === 12 && isUnicodeFull && format12Offset < 0) {
      format12Offset = subOffset;
    } else if (format === 4 && isUnicodeBmp && format4Offset < 0) {
      format4Offset = subOffset;
    }
  }

  if (format12Offset >= 0) {
    return parseCmapFormat12(view, format12Offset);
  }
  if (format4Offset >= 0) {
    return parseCmapFormat4(view, format4Offset);
  }
  throw new Error("Input font has no Unicode cmap Format 4 or Format 12 subtable");
}

export function readAdvanceWidths(tables: ReadonlyMap<string, Uint8Array>): {
  numGlyphs: number;
  numberOfHMetrics: number;
  advances: Uint16Array;
  lsbs: Int16Array;
} {
  const maxp = tables.get("maxp");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  if (!maxp || !hhea || !hmtx) {
    throw new Error("Font is missing required maxp, hhea, or hmtx table");
  }
  const numGlyphs = new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength).getUint16(4, false);
  const numberOfHMetrics = new DataView(hhea.buffer, hhea.byteOffset, hhea.byteLength).getUint16(
    34,
    false,
  );
  const hmtxView = new DataView(hmtx.buffer, hmtx.byteOffset, hmtx.byteLength);

  const advances = new Uint16Array(numGlyphs);
  const lsbs = new Int16Array(numGlyphs);
  let lastAdvance = 0;

  for (let i = 0; i < numberOfHMetrics && i < numGlyphs; i += 1) {
    lastAdvance = hmtxView.getUint16(i * 4, false);
    advances[i] = lastAdvance;
    lsbs[i] = hmtxView.getInt16(i * 4 + 2, false);
  }
  const lsbStart = numberOfHMetrics * 4;
  for (let i = numberOfHMetrics; i < numGlyphs; i += 1) {
    advances[i] = lastAdvance;
    const pos = lsbStart + (i - numberOfHMetrics) * 2;
    lsbs[i] = pos + 2 <= hmtx.byteLength ? hmtxView.getInt16(pos, false) : 0;
  }

  return { numGlyphs, numberOfHMetrics, advances, lsbs };
}

export function getEmptyContourGlyphIds(
  tables: ReadonlyMap<string, Uint8Array>,
  candidateGids: Iterable<number>,
): Set<number> {
  const head = tables.get("head");
  const loca = tables.get("loca");
  const glyf = tables.get("glyf");
  if (!head || !loca || !glyf) {
    throw new Error("Font is missing required head, loca, or glyf table");
  }
  const indexToLocFormat = new DataView(head.buffer, head.byteOffset, head.byteLength).getInt16(
    50,
    false,
  );
  const locaView = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const glyfView = new DataView(glyf.buffer, glyf.byteOffset, glyf.byteLength);

  const readLoca = (gid: number): number =>
    indexToLocFormat === 0
      ? locaView.getUint16(gid * 2, false) * 2
      : locaView.getUint32(gid * 4, false);

  const empty = new Set<number>();
  for (const gid of candidateGids) {
    const start = readLoca(gid);
    const end = readLoca(gid + 1);
    if (start >= end || start + 2 > glyf.byteLength) {
      empty.add(gid);
      continue;
    }
    const numberOfContours = glyfView.getInt16(start, false);
    if (numberOfContours === 0) {
      empty.add(gid);
    }
  }
  return empty;
}

function rebuildHmtxAndHhea(
  tables: ReadonlyMap<string, Uint8Array>,
  addedMetrics: readonly AddedGlyphMetric[],
): { hmtx: Uint8Array; hhea: Uint8Array; numGlyphsBefore: number; numGlyphsAfter: number } {
  const { numGlyphs, advances, lsbs } = readAdvanceWidths(tables);
  const hheaOrig = tables.get("hhea");
  if (!hheaOrig) {
    throw new Error("Missing hhea table");
  }

  const numGlyphsAfter = numGlyphs + addedMetrics.length;
  if (numGlyphsAfter > 0xffff) {
    throw new RangeError(
      `Total glyph count ${numGlyphsAfter} exceeds OpenType uint16 limit (65535)`,
    );
  }

  const hmtx = new Uint8Array(numGlyphsAfter * 4);
  const hmtxView = new DataView(hmtx.buffer);

  for (let i = 0; i < numGlyphs; i += 1) {
    hmtxView.setUint16(i * 4, advances[i] ?? 0, false);
    hmtxView.setInt16(i * 4 + 2, lsbs[i] ?? 0, false);
  }
  for (let i = 0; i < addedMetrics.length; i += 1) {
    const metric = addedMetrics[i];
    if (!metric) {
      continue;
    }
    const gid = numGlyphs + i;
    hmtxView.setUint16(gid * 4, metric.advanceWidth, false);
    hmtxView.setInt16(gid * 4 + 2, metric.lsb, false);
  }

  const hhea = new Uint8Array(hheaOrig);
  new DataView(hhea.buffer).setUint16(34, numGlyphsAfter, false);
  return { hmtx, hhea, numGlyphsBefore: numGlyphs, numGlyphsAfter };
}

function rebuildLocaAndHead(
  headOrig: Uint8Array,
  locaOrig: Uint8Array,
  numGlyphsBefore: number,
  numGlyphsAfter: number,
): { loca: Uint8Array; head: Uint8Array; upgradedLocaToLong: boolean } {
  const head = new Uint8Array(headOrig);
  const headView = new DataView(head.buffer);
  const indexToLocFormat = headView.getInt16(50, false);
  const locaView = new DataView(locaOrig.buffer, locaOrig.byteOffset, locaOrig.byteLength);

  const offsets: number[] = [];
  for (let i = 0; i <= numGlyphsBefore; i += 1) {
    offsets.push(
      indexToLocFormat === 0
        ? locaView.getUint16(i * 2, false) * 2
        : locaView.getUint32(i * 4, false),
    );
  }
  const lastOffset = offsets[numGlyphsBefore] ?? 0;
  const needsLong = indexToLocFormat !== 0 || lastOffset > 0x1fffe || lastOffset % 2 !== 0;
  const upgradedLocaToLong = indexToLocFormat === 0 && needsLong;

  if (needsLong) {
    headView.setInt16(50, 1, false);
    const loca = new Uint8Array((numGlyphsAfter + 1) * 4);
    const outView = new DataView(loca.buffer);
    for (let i = 0; i <= numGlyphsBefore; i += 1) {
      outView.setUint32(i * 4, offsets[i] ?? 0, false);
    }
    for (let i = numGlyphsBefore + 1; i <= numGlyphsAfter; i += 1) {
      outView.setUint32(i * 4, lastOffset, false);
    }
    return { loca, head, upgradedLocaToLong };
  }

  const loca = new Uint8Array((numGlyphsAfter + 1) * 2);
  const outView = new DataView(loca.buffer);
  for (let i = 0; i <= numGlyphsBefore; i += 1) {
    outView.setUint16(i * 2, (offsets[i] ?? 0) / 2, false);
  }
  const halfLast = lastOffset / 2;
  for (let i = numGlyphsBefore + 1; i <= numGlyphsAfter; i += 1) {
    outView.setUint16(i * 2, halfLast, false);
  }
  return { loca, head, upgradedLocaToLong };
}

export function rebuildGvarTable(gvarData: Uint8Array, addedGlyphCount: number): Uint8Array {
  if (gvarData.byteLength < 20) {
    throw new Error(`Invalid gvar table: too short (${gvarData.byteLength} bytes)`);
  }
  const view = new DataView(gvarData.buffer, gvarData.byteOffset, gvarData.byteLength);
  const sharedTuplesOffset = view.getUint32(8, false);
  const glyphCount = view.getUint16(12, false);
  const flags = view.getUint16(14, false);
  const isLongOffsets = (flags & 0x0001) !== 0;
  const offsetSize = isLongOffsets ? 4 : 2;
  const glyphVariationDataArrayOffset = view.getUint32(16, false);

  const oldOffsetsEnd = 20 + (glyphCount + 1) * offsetSize;
  if (oldOffsetsEnd > gvarData.byteLength) {
    throw new Error("Corrupt gvar table: offsets array exceeds table size");
  }

  const lastOffset = isLongOffsets
    ? view.getUint32(20 + glyphCount * 4, false)
    : view.getUint16(20 + glyphCount * 2, false);

  const addedBytes = addedGlyphCount * offsetSize;
  const out = new Uint8Array(gvarData.byteLength + addedBytes);
  const outView = new DataView(out.buffer);

  out.set(gvarData.subarray(0, 20), 0);
  if (sharedTuplesOffset >= oldOffsetsEnd) {
    outView.setUint32(8, sharedTuplesOffset + addedBytes, false);
  }
  outView.setUint16(12, glyphCount + addedGlyphCount, false);
  outView.setUint32(16, glyphVariationDataArrayOffset + addedBytes, false);

  // Copy existing offsets array and append zero-length variation entries
  out.set(gvarData.subarray(20, oldOffsetsEnd), 20);
  let pos = oldOffsetsEnd;
  for (let i = 0; i < addedGlyphCount; i += 1) {
    if (isLongOffsets) {
      outView.setUint32(pos, lastOffset, false);
    } else {
      outView.setUint16(pos, lastOffset, false);
    }
    pos += offsetSize;
  }

  // Copy remainder (sharedTuples + glyphVariationDataArray)
  out.set(gvarData.subarray(oldOffsetsEnd), pos);
  return out;
}

export function verifyGvarSync(tables: ReadonlyMap<string, Uint8Array>): GvarSyncVerification {
  const gvar = tables.get("gvar");
  if (!gvar) {
    return { present: false, ok: true, errors: [] };
  }
  const errors: string[] = [];
  const maxp = tables.get("maxp");
  if (!maxp || gvar.byteLength < 20) {
    return { present: true, ok: false, errors: ["Missing maxp or truncated gvar"] };
  }
  const numGlyphs = new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength).getUint16(4, false);
  const view = new DataView(gvar.buffer, gvar.byteOffset, gvar.byteLength);
  const glyphCount = view.getUint16(12, false);
  const isLong = (view.getUint16(14, false) & 0x0001) !== 0;
  const dataOffset = view.getUint32(16, false);

  if (glyphCount !== numGlyphs) {
    errors.push(`gvar glyphCount (${glyphCount}) != maxp numGlyphs (${numGlyphs})`);
  }
  for (const tag of ["HVAR", "MVAR", "VVAR"]) {
    if (tables.has(tag)) {
      errors.push(`Variable font still contains unpatched '${tag}' table`);
    }
  }
  let prev = 0;
  for (let i = 0; i <= glyphCount; i += 1) {
    const raw = isLong ? view.getUint32(20 + i * 4, false) : view.getUint16(20 + i * 2, false) * 2;
    if (raw < prev) {
      errors.push(`gvar offsets not monotonic at gid ${i}: ${raw} < ${prev}`);
      break;
    }
    prev = raw;
  }
  if (dataOffset + prev > gvar.byteLength) {
    errors.push(
      `gvar variation data (${dataOffset + prev}) exceeds table size (${gvar.byteLength})`,
    );
  }

  return { present: true, ok: errors.length === 0, errors };
}

function rebuildPostTable(
  postOrig: Uint8Array,
  numGlyphsBefore: number,
  addedNames: readonly string[],
  postFormat: "v2" | "v3",
): Uint8Array {
  if (postOrig.byteLength < 32) {
    throw new Error(`Invalid post table: too short (${postOrig.byteLength} bytes)`);
  }
  if (postFormat === "v3") {
    const out = new Uint8Array(32);
    out.set(postOrig.subarray(0, 32), 0);
    new DataView(out.buffer).setUint32(0, 0x00030000, false);
    return out;
  }

  const view = new DataView(postOrig.buffer, postOrig.byteOffset, postOrig.byteLength);
  const origVersion = view.getUint32(0, false);
  const encoder = new TextEncoder();

  if (origVersion === 0x00020000) {
    const origNumGlyphs = view.getUint16(32, false);
    const oldNamesStart = 34 + origNumGlyphs * 2;
    let cursor = oldNamesStart;
    let existingCustomCount = 0;
    while (cursor < postOrig.byteLength) {
      existingCustomCount += 1;
      cursor += 1 + (postOrig[cursor] ?? 0);
    }

    const encodedAdded = addedNames.map((name) => encoder.encode(name));
    const extraBytes = encodedAdded.reduce((sum, b) => sum + 1 + b.byteLength, 0);
    const newNumGlyphs = origNumGlyphs + addedNames.length;
    const out = new Uint8Array(postOrig.byteLength + addedNames.length * 2 + extraBytes);
    const outView = new DataView(out.buffer);

    out.set(postOrig.subarray(0, 32), 0);
    outView.setUint16(32, newNumGlyphs, false);
    out.set(postOrig.subarray(34, oldNamesStart), 34);

    const nextIdx = 258 + existingCustomCount;
    for (let i = 0; i < addedNames.length; i += 1) {
      outView.setUint16(34 + (origNumGlyphs + i) * 2, nextIdx + i, false);
    }

    const newNamesStart = 34 + newNumGlyphs * 2;
    out.set(postOrig.subarray(oldNamesStart), newNamesStart);
    let writePos = newNamesStart + (postOrig.byteLength - oldNamesStart);
    for (const bytes of encodedAdded) {
      out[writePos] = bytes.byteLength;
      out.set(bytes, writePos + 1);
      writePos += 1 + bytes.byteLength;
    }
    return out;
  }

  // Synthesize post v2.0 from a v3.0 (or other) source table
  const newNumGlyphs = numGlyphsBefore + addedNames.length;
  const customNames: string[] = [];
  const nameIndices: number[] = [];
  for (let gid = 0; gid < numGlyphsBefore; gid += 1) {
    if (gid === 0) {
      nameIndices.push(0); // .notdef
    } else {
      nameIndices.push(258 + customNames.length);
      customNames.push(`g${gid}`);
    }
  }
  for (const name of addedNames) {
    nameIndices.push(258 + customNames.length);
    customNames.push(name);
  }

  const encodedNames = customNames.map((name) => encoder.encode(name));
  const stringBytes = encodedNames.reduce((sum, b) => sum + 1 + b.byteLength, 0);
  const out = new Uint8Array(34 + newNumGlyphs * 2 + stringBytes);
  const outView = new DataView(out.buffer);
  out.set(postOrig.subarray(0, 32), 0);
  outView.setUint32(0, 0x00020000, false);
  outView.setUint16(32, newNumGlyphs, false);
  for (let i = 0; i < newNumGlyphs; i += 1) {
    outView.setUint16(34 + i * 2, nameIndices[i] ?? 0, false);
  }
  let writePos = 34 + newNumGlyphs * 2;
  for (const bytes of encodedNames) {
    out[writePos] = bytes.byteLength;
    out.set(bytes, writePos + 1);
    writePos += 1 + bytes.byteLength;
  }
  return out;
}

export function appendEmptyGlyphsTtf(options: AppendEmptyGlyphsOptions): AppendedTablesResult {
  const { tables, addedMetrics, postFormat } = options;
  const headOrig = tables.get("head");
  const maxpOrig = tables.get("maxp");
  const locaOrig = tables.get("loca");
  const postOrig = tables.get("post");
  if (!headOrig || !maxpOrig || !locaOrig || !postOrig) {
    throw new Error("Input TrueType font is missing head, maxp, loca, or post table");
  }

  const { hmtx, hhea, numGlyphsBefore, numGlyphsAfter } = rebuildHmtxAndHhea(tables, addedMetrics);
  const maxp = new Uint8Array(maxpOrig);
  new DataView(maxp.buffer).setUint16(4, numGlyphsAfter, false);

  const { loca, head, upgradedLocaToLong } = rebuildLocaAndHead(
    headOrig,
    locaOrig,
    numGlyphsBefore,
    numGlyphsAfter,
  );
  const post = rebuildPostTable(
    postOrig,
    numGlyphsBefore,
    addedMetrics.map((m) => m.name),
    postFormat,
  );

  const replacedTables = new Map<string, Uint8Array>([
    ["head", head],
    ["hhea", hhea],
    ["maxp", maxp],
    ["hmtx", hmtx],
    ["loca", loca],
    ["post", post],
  ]);

  const gvarOrig = tables.get("gvar");
  let patchedGvar = false;
  if (gvarOrig) {
    replacedTables.set("gvar", rebuildGvarTable(gvarOrig, addedMetrics.length));
    patchedGvar = true;
  }

  return {
    numGlyphsBefore,
    numGlyphsAfter,
    upgradedLocaToLong,
    patchedGvar,
    replacedTables,
  };
}

interface RawNameRecord {
  platformId: number;
  encodingId: number;
  languageId: number;
  nameId: number;
  bytes: Uint8Array;
}

function encodeUtf16Be(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i += 1) {
    view.setUint16(i * 2, text.charCodeAt(i), false);
  }
  return out;
}

function decodeUtf16Be(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let out = "";
  for (let i = 0; i + 1 < bytes.byteLength; i += 2) {
    out += String.fromCharCode(view.getUint16(i, false));
  }
  return out;
}

function encodeMacRoman(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[i] = code <= 0x7f ? code : 0x3f;
  }
  return out;
}

function decodeNameBytes(platformId: number, bytes: Uint8Array): string {
  if (platformId === 0 || platformId === 3) {
    return decodeUtf16Be(bytes);
  }
  return new TextDecoder("latin1").decode(bytes);
}

function parseNameRecords(nameTable: Uint8Array): RawNameRecord[] {
  if (nameTable.byteLength < 6) {
    throw new Error("Invalid name table: too short");
  }
  const view = new DataView(nameTable.buffer, nameTable.byteOffset, nameTable.byteLength);
  const count = view.getUint16(2, false);
  const stringOffset = view.getUint16(4, false);
  const records: RawNameRecord[] = [];

  for (let i = 0; i < count; i += 1) {
    const off = 6 + i * 12;
    if (off + 12 > nameTable.byteLength) {
      break;
    }
    const platformId = view.getUint16(off, false);
    const encodingId = view.getUint16(off + 2, false);
    const languageId = view.getUint16(off + 4, false);
    const nameId = view.getUint16(off + 6, false);
    const length = view.getUint16(off + 8, false);
    const offset = view.getUint16(off + 10, false);
    const start = stringOffset + offset;
    if (start + length > nameTable.byteLength) {
      continue;
    }
    records.push({
      platformId,
      encodingId,
      languageId,
      nameId,
      bytes: nameTable.slice(start, start + length),
    });
  }
  return records;
}

export function extractFontName(nameTable: Uint8Array, targetNameId: number): string {
  const records = parseNameRecords(nameTable);
  const preferred =
    records.find(
      (r) => r.nameId === targetNameId && r.platformId === 3 && r.languageId === 0x0409,
    ) ??
    records.find((r) => r.nameId === targetNameId && r.platformId === 3) ??
    records.find((r) => r.nameId === targetNameId && r.platformId === 0) ??
    records.find((r) => r.nameId === targetNameId);
  return preferred ? decodeNameBytes(preferred.platformId, preferred.bytes).trim() : "";
}

export function rebuildNameTable(options: NameRewriteOptions): NameRewriteResult {
  const { nameTable, familyName, extraLabels } = options;
  const records = parseNameRecords(nameTable);
  const subfamily = extractFontName(nameTable, 2) || "Regular";
  const psFamily = familyName.replace(/[^A-Za-z0-9]/g, "") || "TSFont";
  const psSubfamily = subfamily.replace(/[^A-Za-z0-9]/g, "") || "Regular";
  const psName = `${psFamily}-${psSubfamily}`;
  const fullName = `${familyName} ${subfamily}`;
  const uniqueId = `1.000;TSFT;${psName}`;

  const replacements = new Map<number, string>([
    [1, familyName],
    [3, uniqueId],
    [4, fullName],
    [6, psName],
    [16, familyName],
  ]);

  let maxNameId = 255;
  const updated: RawNameRecord[] = [];
  const winRecordIds = new Set<number>();

  for (const rec of records) {
    if (rec.nameId > maxNameId) {
      maxNameId = rec.nameId;
    }
    const replacement = replacements.get(rec.nameId);
    const bytes =
      replacement !== undefined
        ? rec.platformId === 1
          ? encodeMacRoman(replacement)
          : encodeUtf16Be(replacement)
        : rec.bytes;
    if (rec.platformId === 3 && rec.encodingId === 1 && rec.languageId === 0x0409) {
      winRecordIds.add(rec.nameId);
    }
    updated.push({ ...rec, bytes });
  }

  for (const nameId of [1, 3, 4, 6]) {
    if (!winRecordIds.has(nameId)) {
      const value = replacements.get(nameId) ?? familyName;
      updated.push({
        platformId: 3,
        encodingId: 1,
        languageId: 0x0409,
        nameId,
        bytes: encodeUtf16Be(value),
      });
    }
  }

  const extraLabelNameIds: number[] = [];
  let nextNameId = maxNameId + 1;
  for (const label of extraLabels) {
    const nameId = nextNameId;
    nextNameId += 1;
    extraLabelNameIds.push(nameId);
    updated.push({
      platformId: 3,
      encodingId: 1,
      languageId: 0x0409,
      nameId,
      bytes: encodeUtf16Be(label),
    });
  }

  updated.sort(
    (a, b) =>
      a.platformId - b.platformId ||
      a.encodingId - b.encodingId ||
      a.languageId - b.languageId ||
      a.nameId - b.nameId,
  );

  // Deduplicate exact (platform, encoding, lang, nameId) keys, keeping last
  const deduped: RawNameRecord[] = [];
  for (const rec of updated) {
    const prev = deduped.at(-1);
    if (
      prev &&
      prev.platformId === rec.platformId &&
      prev.encodingId === rec.encodingId &&
      prev.languageId === rec.languageId &&
      prev.nameId === rec.nameId
    ) {
      deduped[deduped.length - 1] = rec;
    } else {
      deduped.push(rec);
    }
  }

  const stringData = new BinaryWriter(512);
  const offsets: number[] = [];
  for (const rec of deduped) {
    offsets.push(stringData.length);
    stringData.writeBytes(rec.bytes);
  }

  const stringStorageOffset = 6 + deduped.length * 12;
  const writer = new BinaryWriter(stringStorageOffset + stringData.length);
  writer.writeUint16(0); // format 0
  writer.writeUint16(deduped.length);
  writer.writeUint16(stringStorageOffset);

  for (let i = 0; i < deduped.length; i += 1) {
    const rec = deduped[i];
    if (!rec) {
      continue;
    }
    writer.writeUint16(rec.platformId);
    writer.writeUint16(rec.encodingId);
    writer.writeUint16(rec.languageId);
    writer.writeUint16(rec.nameId);
    writer.writeUint16(rec.bytes.byteLength);
    writer.writeUint16(offsets[i] ?? 0);
  }
  writer.writeBytes(stringData.toUint8Array());

  return { table: writer.toUint8Array(), subfamily, extraLabelNameIds };
}
