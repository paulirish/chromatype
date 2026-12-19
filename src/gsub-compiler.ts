import { BinaryWriter } from './sfnt.ts';

export type GlyphSet = readonly number[];

export interface SingleSubstLookupSpec {
  readonly kind: 'single';
  readonly name: string;
  readonly pairs: readonly (readonly [number, number])[];
}

export interface SubstActionSpec {
  readonly sequenceIndex: number;
  readonly lookupName: string;
}

export interface ChainRuleSpec {
  /** Logical left-to-right backtrack glyph sets (compiler reverses to OpenType nearest-first order). */
  readonly backtrack?: readonly GlyphSet[];
  /** Logical left-to-right input glyph sets. */
  readonly input: readonly GlyphSet[];
  /** Logical left-to-right lookahead glyph sets. */
  readonly lookahead?: readonly GlyphSet[];
  /** Substitution actions to apply; empty array encodes an `ignore sub` rule. */
  readonly actions: readonly SubstActionSpec[];
}

export interface ChainContextLookupSpec {
  readonly kind: 'chain';
  readonly name: string;
  readonly rules: readonly ChainRuleSpec[];
}

export type GsubLookupSpec = SingleSubstLookupSpec | ChainContextLookupSpec;

export interface GsubFeatureSpec {
  readonly tag: string;
  readonly lookupNames: readonly string[];
}

export interface GsubSpec {
  readonly lookups: readonly GsubLookupSpec[];
  readonly features: readonly GsubFeatureSpec[];
}

function sortUniqueGids(gids: readonly number[]): number[] {
  if (gids.length === 0) {
    throw new Error('OpenType Coverage table cannot be empty');
  }
  const sorted = [...gids].toSorted((a, b) => a - b);
  const unique: number[] = [];
  let prev = -1;
  for (const gid of sorted) {
    if (gid !== prev) {
      unique.push(gid);
      prev = gid;
    }
  }
  return unique;
}

export function encodeCoverage(gids: readonly number[]): Uint8Array {
  const unique = sortUniqueGids(gids);
  const ranges: { start: number; end: number; startCoverageIndex: number }[] = [];

  let start = unique[0] ?? 0;
  let end = start;
  let startIdx = 0;

  for (let i = 1; i < unique.length; i += 1) {
    const gid = unique[i] ?? 0;
    if (gid === end + 1) {
      end = gid;
    } else {
      ranges.push({ start, end, startCoverageIndex: startIdx });
      start = gid;
      end = gid;
      startIdx = i;
    }
  }
  ranges.push({ start, end, startCoverageIndex: startIdx });

  const format1Size = 4 + unique.length * 2;
  const format2Size = 4 + ranges.length * 6;

  if (format2Size < format1Size) {
    const w = new BinaryWriter(format2Size);
    w.writeUint16(2);
    w.writeUint16(ranges.length);
    for (const r of ranges) {
      w.writeUint16(r.start);
      w.writeUint16(r.end);
      w.writeUint16(r.startCoverageIndex);
    }
    return w.toUint8Array();
  }

  const w = new BinaryWriter(format1Size);
  w.writeUint16(1);
  w.writeUint16(unique.length);
  for (const gid of unique) {
    w.writeUint16(gid);
  }
  return w.toUint8Array();
}

function encodeSingleSubst(pairs: readonly (readonly [number, number])[]): Uint8Array {
  if (pairs.length === 0) {
    throw new Error('SingleSubst lookup cannot have zero pairs');
  }
  const byFrom = new Map<number, number>();
  for (const [fromGid, toGid] of pairs) {
    const existing = byFrom.get(fromGid);
    if (existing !== undefined && existing !== toGid) {
      throw new Error(
        `Conflicting SingleSubst mapping for gid ${fromGid}: ${existing} vs ${toGid}`,
      );
    }
    byFrom.set(fromGid, toGid);
  }

  const sortedFrom = [...byFrom.keys()].toSorted((a, b) => a - b);
  const substitutes = sortedFrom.map((from) => byFrom.get(from) ?? 0);
  const coverage = encodeCoverage(sortedFrom);

  // Check if Format 1 (constant int16 delta mod 65536) applies
  const firstDelta = ((substitutes[0] ?? 0) - (sortedFrom[0] ?? 0)) & 0xffff;
  const signedDelta = firstDelta >= 0x8000 ? firstDelta - 0x10000 : firstDelta;
  let uniformDelta = true;
  for (let i = 1; i < sortedFrom.length; i += 1) {
    const actual = ((sortedFrom[i] ?? 0) + signedDelta) & 0xffff;
    if (actual !== substitutes[i]) {
      uniformDelta = false;
      break;
    }
  }

  if (uniformDelta) {
    const w = new BinaryWriter(6 + coverage.byteLength);
    w.writeUint16(1); // Format 1
    w.writeUint16(6); // coverageOffset
    w.writeInt16(signedDelta);
    w.writeBytes(coverage);
    return w.toUint8Array();
  }

  const coverageOffset = 6 + substitutes.length * 2;
  const w = new BinaryWriter(coverageOffset + coverage.byteLength);
  w.writeUint16(2); // Format 2
  w.writeUint16(coverageOffset);
  w.writeUint16(substitutes.length);
  for (const subGid of substitutes) {
    w.writeUint16(subGid);
  }
  w.writeBytes(coverage);
  return w.toUint8Array();
}

function encodeChainContextFormat3(
  rule: ChainRuleSpec,
  lookupIndexByName: ReadonlyMap<string, number>,
): Uint8Array {
  // OpenType spec: backtrack coverages are stored nearest-to-input first (reversed from LTR).
  const backtrack = [...(rule.backtrack ?? [])].toReversed();
  const input = rule.input;
  const lookahead = rule.lookahead ?? [];
  const actions = rule.actions;

  if (input.length === 0) {
    throw new Error('ChainContextSubst rule must have at least one input glyph set');
  }

  const headerSize =
    2 + // substFormat = 3
    2 +
    backtrack.length * 2 +
    2 +
    input.length * 2 +
    2 +
    lookahead.length * 2 +
    2 +
    actions.length * 4;

  // Deduplicate identical coverage blobs within the same subtable
  const covBlobOffsets = new Map<string, number>();
  const covBlobs: Uint8Array[] = [];
  let covCursor = headerSize;

  const internCoverage = (gids: GlyphSet): number => {
    const blob = encodeCoverage(gids);
    const key = blob.join(',');
    const existing = covBlobOffsets.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const offset = covCursor;
    covBlobOffsets.set(key, offset);
    covBlobs.push(blob);
    covCursor += blob.byteLength;
    return offset;
  };

  const backtrackOffsets = backtrack.map(internCoverage);
  const inputOffsets = input.map(internCoverage);
  const lookaheadOffsets = lookahead.map(internCoverage);

  const w = new BinaryWriter(covCursor);
  w.writeUint16(3); // Format 3

  w.writeUint16(backtrackOffsets.length);
  for (const off of backtrackOffsets) {
    w.writeUint16(off);
  }

  w.writeUint16(inputOffsets.length);
  for (const off of inputOffsets) {
    w.writeUint16(off);
  }

  w.writeUint16(lookaheadOffsets.length);
  for (const off of lookaheadOffsets) {
    w.writeUint16(off);
  }

  w.writeUint16(actions.length);
  for (const action of actions) {
    const lookupIdx = lookupIndexByName.get(action.lookupName);
    if (lookupIdx === undefined) {
      throw new Error(`ChainContextSubst references unknown lookup "${action.lookupName}"`);
    }
    w.writeUint16(action.sequenceIndex);
    w.writeUint16(lookupIdx);
  }

  for (const blob of covBlobs) {
    w.writeBytes(blob);
  }

  return w.toUint8Array();
}

function encodeScriptList(featureCount: number): Uint8Array {
  const scriptTags = ['DFLT', 'latn'];
  // ScriptList: scriptCount (2) + ScriptRecord[2] (12) = 14 bytes
  // Single shared Script table (DefaultLangSys): 4 + LangSys table (6 + 2 * featureCount)
  const langSysSize = 6 + featureCount * 2;
  const scriptTableSize = 4 + langSysSize;
  const scriptOffset = 2 + scriptTags.length * 6;
  const w = new BinaryWriter(scriptOffset + scriptTableSize);

  w.writeUint16(scriptTags.length);
  for (const tag of scriptTags) {
    w.writeTag(tag);
    w.writeUint16(scriptOffset);
  }

  // Script table
  w.writeUint16(4); // defaultLangSysOffset
  w.writeUint16(0); // langSysCount

  // DefaultLangSys table
  w.writeUint16(0); // lookupOrderOffset (reserved)
  w.writeUint16(0xffff); // requiredFeatureIndex (none)
  w.writeUint16(featureCount);
  for (let i = 0; i < featureCount; i += 1) {
    w.writeUint16(i);
  }

  return w.toUint8Array();
}

function encodeFeatureList(
  features: readonly GsubFeatureSpec[],
  lookupIndexByName: ReadonlyMap<string, number>,
): Uint8Array {
  const sortedFeatures = [...features].toSorted((a, b) =>
    a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0,
  );
  const headerSize = 2 + sortedFeatures.length * 6;
  const featureTables: Uint8Array[] = [];

  for (const feat of sortedFeatures) {
    const fw = new BinaryWriter(4 + feat.lookupNames.length * 2);
    fw.writeUint16(0); // featureParamsOffset
    fw.writeUint16(feat.lookupNames.length);
    for (const lookupName of feat.lookupNames) {
      const idx = lookupIndexByName.get(lookupName);
      if (idx === undefined) {
        throw new Error(`Feature '${feat.tag}' references unknown lookup "${lookupName}"`);
      }
      fw.writeUint16(idx);
    }
    featureTables.push(fw.toUint8Array());
  }

  const w = new BinaryWriter(headerSize + featureTables.reduce((s, b) => s + b.byteLength, 0));
  w.writeUint16(sortedFeatures.length);
  let cursor = headerSize;
  for (let i = 0; i < sortedFeatures.length; i += 1) {
    const feat = sortedFeatures[i];
    const table = featureTables[i];
    if (!feat || !table) {
      continue;
    }
    w.writeTag(feat.tag);
    w.writeUint16(cursor);
    cursor += table.byteLength;
  }
  for (const table of featureTables) {
    w.writeBytes(table);
  }
  return w.toUint8Array();
}

interface CompiledLookup {
  extensionLookupType: 1 | 6;
  subtables: Uint8Array[];
}

function encodeLookupList(compiledLookups: readonly CompiledLookup[]): Uint8Array {
  const w = new BinaryWriter(4096);
  w.writeUint16(compiledLookups.length);

  const lookupOffsetPatches: number[] = [];
  for (let i = 0; i < compiledLookups.length; i += 1) {
    lookupOffsetPatches.push(w.length);
    w.writeUint16(0);
  }

  // Emit all Lookup headers + 8-byte Type 7 ExtensionSubst wrappers first so every 16-bit offset stays tiny
  interface PendingPayload {
    extStart: number;
    extOffsetPatchPos: number;
    blob: Uint8Array;
  }
  const pendingPayloads: PendingPayload[] = [];

  for (let i = 0; i < compiledLookups.length; i += 1) {
    const lookup = compiledLookups[i];
    if (!lookup) {
      continue;
    }
    const lookupStart = w.length;
    w.patchUint16(lookupOffsetPatches[i] ?? 0, lookupStart);

    w.writeUint16(7); // LookupType 7 = ExtensionSubst
    w.writeUint16(0); // lookupFlag
    w.writeUint16(lookup.subtables.length);

    const subtableOffsetPatches: number[] = [];
    for (let s = 0; s < lookup.subtables.length; s += 1) {
      subtableOffsetPatches.push(w.length);
      w.writeUint16(0);
    }

    for (let s = 0; s < lookup.subtables.length; s += 1) {
      const blob = lookup.subtables[s];
      if (!blob) {
        continue;
      }
      const extStart = w.length;
      w.patchUint16(subtableOffsetPatches[s] ?? 0, extStart - lookupStart);
      w.writeUint16(1); // ExtensionSubstFormat1
      w.writeUint16(lookup.extensionLookupType);
      const extOffsetPatchPos = w.length;
      w.writeUint32(0); // 32-bit extensionOffset patched below
      pendingPayloads.push({ extStart, extOffsetPatchPos, blob });
    }
  }

  for (const item of pendingPayloads) {
    const payloadStart = w.length;
    w.patchUint32(item.extOffsetPatchPos, payloadStart - item.extStart);
    w.writeBytes(item.blob);
  }

  return w.toUint8Array();
}

export function compileGsub(spec: GsubSpec): Uint8Array {
  const lookupIndexByName = new Map<string, number>();
  for (let i = 0; i < spec.lookups.length; i += 1) {
    const lookup = spec.lookups[i];
    if (!lookup) {
      continue;
    }
    if (lookupIndexByName.has(lookup.name)) {
      throw new Error(`Duplicate GSUB lookup name "${lookup.name}"`);
    }
    lookupIndexByName.set(lookup.name, i);
  }

  const compiledLookups: CompiledLookup[] = spec.lookups.map((lookup) => {
    if (lookup.kind === 'single') {
      return {
        extensionLookupType: 1,
        subtables: [encodeSingleSubst(lookup.pairs)],
      };
    }
    return {
      extensionLookupType: 6,
      subtables: lookup.rules.map((rule) => encodeChainContextFormat3(rule, lookupIndexByName)),
    };
  });

  const scriptList = encodeScriptList(spec.features.length);
  const featureList = encodeFeatureList(spec.features, lookupIndexByName);
  const lookupList = encodeLookupList(compiledLookups);

  const scriptListOffset = 10;
  const featureListOffset = scriptListOffset + scriptList.byteLength;
  const lookupListOffset = featureListOffset + featureList.byteLength;

  const w = new BinaryWriter(lookupListOffset + lookupList.byteLength);
  w.writeUint16(1); // majorVersion
  w.writeUint16(0); // minorVersion
  w.writeUint16(scriptListOffset);
  w.writeUint16(featureListOffset);
  w.writeUint16(lookupListOffset);
  w.writeBytes(scriptList);
  w.writeBytes(featureList);
  w.writeBytes(lookupList);
  return w.toUint8Array();
}
