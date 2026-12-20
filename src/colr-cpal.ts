import { BinaryWriter } from "./sfnt.ts";

export const CPAL_USABLE_WITH_LIGHT_BACKGROUND = 0x0001;
export const CPAL_USABLE_WITH_DARK_BACKGROUND = 0x0002;

export interface ColrV0Entry {
  baseGlyphId: number;
  layerGlyphId: number;
  paletteIndex: number;
}

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface CpalV1Options {
  palettes: readonly (readonly string[])[];
  paletteTypes: readonly number[];
  paletteLabelNameIds: readonly number[];
  paletteEntryLabelNameIds: readonly number[];
}

export function parseHexColor(hex: string): RgbaColor {
  const cleaned = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(cleaned)) {
    throw new RangeError(`Invalid hex color "${hex}" (expected #RRGGBB or #RRGGBBAA)`);
  }
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  const a = cleaned.length === 8 ? Number.parseInt(cleaned.slice(6, 8), 16) : 255;
  return { r, g, b, a };
}

function srgbChannelToLinear(channel255: number): number {
  const s = channel255 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHexColor(hex);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function buildColrV0(
  entries: readonly ColrV0Entry[],
  numPaletteEntries: number,
): Uint8Array {
  if (entries.length === 0) {
    throw new Error("Cannot build COLR v0 table with zero entries");
  }

  const sorted = [...entries].toSorted((a, b) => a.baseGlyphId - b.baseGlyphId);
  let prevGid = -1;
  for (const entry of sorted) {
    if (entry.baseGlyphId === prevGid) {
      throw new Error(`Duplicate COLR v0 baseGlyphId: ${entry.baseGlyphId}`);
    }
    if (entry.paletteIndex < 0 || entry.paletteIndex >= numPaletteEntries) {
      throw new RangeError(
        `COLR paletteIndex ${entry.paletteIndex} out of range 0..${numPaletteEntries - 1}`,
      );
    }
    prevGid = entry.baseGlyphId;
  }

  const count = sorted.length;
  const baseGlyphRecordsOffset = 14;
  const layerRecordsOffset = baseGlyphRecordsOffset + count * 6;
  const writer = new BinaryWriter(layerRecordsOffset + count * 4);

  writer.writeUint16(0); // version 0
  writer.writeUint16(count);
  writer.writeUint32(baseGlyphRecordsOffset);
  writer.writeUint32(layerRecordsOffset);
  writer.writeUint16(count);

  for (let i = 0; i < count; i += 1) {
    const entry = sorted[i];
    if (!entry) {
      continue;
    }
    writer.writeUint16(entry.baseGlyphId);
    writer.writeUint16(i); // firstLayerIndex
    writer.writeUint16(1); // numLayers
  }

  for (const entry of sorted) {
    writer.writeUint16(entry.layerGlyphId);
    writer.writeUint16(entry.paletteIndex);
  }

  return writer.toUint8Array();
}

export function buildCpalV1(options: CpalV1Options): Uint8Array {
  const { palettes, paletteTypes, paletteLabelNameIds, paletteEntryLabelNameIds } = options;
  if (palettes.length === 0) {
    throw new Error("CPAL table requires at least one palette");
  }
  const numPaletteEntries = palettes[0]?.length ?? 0;
  if (numPaletteEntries === 0) {
    throw new Error("CPAL palettes cannot be empty");
  }
  for (let i = 0; i < palettes.length; i += 1) {
    const pal = palettes[i];
    if (!pal || pal.length !== numPaletteEntries) {
      throw new Error(`CPAL palette ${i} length mismatch (expected ${numPaletteEntries})`);
    }
  }
  if (paletteTypes.length !== palettes.length) {
    throw new Error("CPAL paletteTypes length must match palettes length");
  }
  if (paletteLabelNameIds.length !== palettes.length) {
    throw new Error("CPAL paletteLabelNameIds length must match palettes length");
  }
  if (paletteEntryLabelNameIds.length !== numPaletteEntries) {
    throw new Error("CPAL paletteEntryLabelNameIds length must match numPaletteEntries");
  }

  const numPalettes = palettes.length;
  const numColorRecords = numPalettes * numPaletteEntries;

  // CPAL v1 header: 12 bytes + 2*numPalettes (colorRecordIndices) + 12 bytes (v1 offsets)
  const colorRecordsArrayOffset = 12 + numPalettes * 2 + 12;
  const paletteTypesArrayOffset = colorRecordsArrayOffset + numColorRecords * 4;
  const paletteLabelsArrayOffset = paletteTypesArrayOffset + numPalettes * 4;
  const paletteEntryLabelsArrayOffset = paletteLabelsArrayOffset + numPalettes * 2;
  const totalSize = paletteEntryLabelsArrayOffset + numPaletteEntries * 2;

  const writer = new BinaryWriter(totalSize);
  writer.writeUint16(1); // version 1
  writer.writeUint16(numPaletteEntries);
  writer.writeUint16(numPalettes);
  writer.writeUint16(numColorRecords);
  writer.writeUint32(colorRecordsArrayOffset);

  for (let i = 0; i < numPalettes; i += 1) {
    writer.writeUint16(i * numPaletteEntries);
  }

  writer.writeUint32(paletteTypesArrayOffset);
  writer.writeUint32(paletteLabelsArrayOffset);
  writer.writeUint32(paletteEntryLabelsArrayOffset);

  // ColorRecords are encoded in BGRA order per OpenType CPAL spec
  for (const palette of palettes) {
    for (const hex of palette) {
      const { r, g, b, a } = parseHexColor(hex);
      writer.writeUint8(b);
      writer.writeUint8(g);
      writer.writeUint8(r);
      writer.writeUint8(a);
    }
  }

  for (const typeFlag of paletteTypes) {
    writer.writeUint32(typeFlag);
  }
  for (const nameId of paletteLabelNameIds) {
    writer.writeUint16(nameId);
  }
  for (const nameId of paletteEntryLabelNameIds) {
    writer.writeUint16(nameId);
  }

  return writer.toUint8Array();
}
