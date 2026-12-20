import { LiveTokenizer, tokenNames } from "@pierre/highlights";
import type { Lang, LiveTokenRecords, Theme } from "@pierre/highlights";
import type { ColorBucket } from "../src/shaper.ts";

export interface PierreOracleToken {
  readonly text: string;
  /** Codepoint start index within the line (aligned with HarfBuzz glyph clusters). */
  readonly start: number;
  /** Codepoint end index (exclusive) within the line. */
  readonly end: number;
  readonly bucket: ColorBucket;
  readonly pierreToken: string;
  readonly isWhitespace: boolean;
}

export interface PierreOracleChar {
  readonly char: string;
  readonly index: number;
  readonly bucket: ColorBucket;
  readonly pierreToken: string;
}

export interface PierreOracleLine {
  readonly lineIndex: number;
  readonly text: string;
  readonly skippedReason?: "multiline-comment" | "multiline-string";
  readonly chars: readonly PierreOracleChar[];
  readonly tokens: readonly PierreOracleToken[];
}

export interface PierreDocumentResult {
  readonly lang: string;
  readonly lines: readonly PierreOracleLine[];
  readonly scoredLines: number;
  readonly skippedLines: number;
}

const DUMMY_THEME: Theme = {
  name: "chromatype-oracle",
  appearance: "dark",
  style: {},
};

/**
 * Exhaustive default mapping of @pierre/highlights' 75 flat token names into
 * ChromaType's 8 colored buckets (+ plain).
 */
export const DEFAULT_PIERRE_TOKEN_MAP: ReadonlyMap<string, ColorBucket> = new Map<
  string,
  ColorBucket
>([
  // Comments
  ["comment", "cmt"],
  ["comment.doc", "cmt"],

  // Strings & text literals
  ["string", "str"],
  ["string.escape", "str"],
  ["string.regex", "str"],
  ["string.special", "str"],
  ["string.special.symbol", "str"],
  ["text.literal", "str"],
  ["link_uri", "str"],

  // Keywords, tags, selectors
  ["keyword", "kw"],
  ["keyword.control", "kw"],
  ["keyword.declaration", "kw"],
  ["keyword.import", "kw"],
  ["keyword.operator", "kw"],
  ["keyword.jsdoc", "kw"],
  ["preproc", "kw"],
  ["tag", "kw"],
  ["tag.doctype", "kw"],
  ["tag.jsx", "kw"],
  ["selector", "kw"],

  // Numbers & primitive literals
  ["number", "num"],
  ["boolean", "num"],
  ["constant.builtin", "num"],

  // Functions & methods
  ["function", "fn"],
  ["function.definition", "fn"],
  ["function.method", "fn"],

  // Types, classes, namespaces, class/id selectors
  ["type", "type"],
  ["type.builtin", "type"],
  ["type.class", "type"],
  ["type.jsdoc", "type"],
  ["constructor", "type"],
  ["enum", "type"],
  ["namespace", "type"],
  ["tag.component.jsx", "type"],
  ["selector.class", "type"],
  ["selector.id", "type"],

  // Operators & punctuation
  ["operator", "op"],
  ["punctuation", "op"],
  ["punctuation.bracket", "op"],
  ["punctuation.bracket.html", "op"],
  ["punctuation.bracket.jsx", "op"],
  ["punctuation.delimiter", "op"],
  ["punctuation.delimiter.html", "op"],
  ["punctuation.delimiter.jsx", "op"],
  ["punctuation.list_marker", "op"],
  ["punctuation.markup", "op"],
  ["punctuation.special", "op"],

  // Decorators, attributes, labels, pseudo-selectors
  ["attribute", "dec"],
  ["attribute.jsx", "dec"],
  ["label", "dec"],
  ["variant", "dec"],
  ["selector.pseudo", "dec"],

  // Plain / default foreground
  ["none", "plain"],
  ["variable", "plain"],
  ["variable.parameter", "plain"],
  ["variable.special", "plain"],
  ["variable.jsdoc", "plain"],
  ["constant", "plain"],
  ["property", "plain"],
  ["property.json_key", "plain"],
  ["primary", "plain"],
  ["text.jsx", "plain"],
  ["embedded", "plain"],
  ["emphasis", "plain"],
  ["emphasis.strong", "plain"],
  ["emphasis.strong.italic", "plain"],
  ["title", "plain"],
  ["link_text", "plain"],
  ["markup.strikethrough", "plain"],
  ["diff.minus", "plain"],
  ["diff.plus", "plain"],
  ["hint", "plain"],
  ["predictive", "plain"],
  ["background", "plain"],
  ["foreground", "plain"],
]);

/**
 * Per-language bucket overrides layered on top of DEFAULT_PIERRE_TOKEN_MAP.
 * Explicitly separates semantic roles that differ across languages (e.g., JSON keys vs CSS properties).
 */
export const LANGUAGE_PIERRE_OVERRIDES: ReadonlyMap<
  string,
  ReadonlyMap<string, ColorBucket>
> = new Map<string, ReadonlyMap<string, ColorBucket>>([
  [
    "json",
    new Map([
      ["property.json_key", "str"],
      ["boolean", "kw"],
      ["constant.builtin", "kw"],
    ]),
  ],
  ["html", new Map([["string.special", "num"]])],
  ["python", new Map([["variable.special", "dec"]])],
  [
    "css",
    new Map([
      ["property", "fn"],
      ["function", "dec"],
      ["constant.builtin", "plain"],
      ["string.special", "num"],
    ]),
  ],
  [
    "sql",
    new Map([
      ["boolean", "kw"],
      ["constant.builtin", "kw"],
    ]),
  ],
  ["bash", new Map([["punctuation.special", "op"]])],
]);

export function mapPierreTokenToBucket(lang: string, pierreToken: string): ColorBucket {
  const override = LANGUAGE_PIERRE_OVERRIDES.get(lang)?.get(pierreToken);
  if (override !== undefined) {
    return override;
  }
  const bucket = DEFAULT_PIERRE_TOKEN_MAP.get(pierreToken);
  if (bucket !== undefined) {
    return bucket;
  }
  throw new Error(`Unmapped @pierre/highlights token name "${pierreToken}" for language "${lang}"`);
}

interface RawSpan {
  startUtf16: number;
  endUtf16: number;
  pierreToken: string;
}

function decodeLineRecords(records: LiveTokenRecords, lineLengthUtf16: number): RawSpan[] {
  const spans: RawSpan[] = [];
  let start = 0;

  if (records.format === "packed24") {
    for (let i = 0; i < records.data.length; i += 1) {
      const word = records.data[i] ?? 0;
      const end = word & 0xffffff;
      const tid = word >>> 24;
      const pierreToken = tokenNames[tid] ?? "none";
      if (end > start) {
        spans.push({ startUtf16: start, endUtf16: Math.min(end, lineLengthUtf16), pierreToken });
      }
      start = end;
    }
  } else {
    for (let i = 0; i + 1 < records.data.length; i += 2) {
      const end = records.data[i] ?? 0;
      const tid = records.data[i + 1] ?? 0;
      const pierreToken = tokenNames[tid] ?? "none";
      if (end > start) {
        spans.push({ startUtf16: start, endUtf16: Math.min(end, lineLengthUtf16), pierreToken });
      }
      start = end;
    }
  }

  if (start < lineLengthUtf16) {
    spans.push({ startUtf16: start, endUtf16: lineLengthUtf16, pierreToken: "none" });
  }
  return spans;
}

function buildUtf16ToCpMap(line: string): { codepoints: string[]; utf16ToCp: Int32Array } {
  const codepoints = Array.from(line);
  const utf16ToCp = new Int32Array(line.length + 1);
  let utf16 = 0;
  for (let cpIdx = 0; cpIdx < codepoints.length; cpIdx += 1) {
    const ch = codepoints[cpIdx] ?? "";
    for (let k = 0; k < ch.length; k += 1) {
      utf16ToCp[utf16 + k] = cpIdx;
    }
    utf16 += ch.length;
  }
  utf16ToCp[line.length] = codepoints.length;
  return { codepoints, utf16ToCp };
}

function isCommentToken(name: string): boolean {
  return name === "comment" || name === "comment.doc";
}

function isStringToken(name: string): boolean {
  return name === "string" || name === "string.escape";
}

function firstNonWsSpan(line: string, spans: readonly RawSpan[]): RawSpan | undefined {
  for (const span of spans) {
    const slice = line.slice(span.startUtf16, span.endUtf16);
    if (slice.trim().length > 0) {
      return span;
    }
  }
  return undefined;
}

/**
 * Detect lines that begin inside a cross-line comment or multi-line string literal
 * by comparing the full-document leading token against isolated single-line lexing.
 * Multi-line CSS blocks and multi-line HTML tags are NOT skipped (their leading token
 * is property/attribute, not a comment/string continuation).
 */
function detectCrossLineSkip(
  lang: Lang,
  line: string,
  fullSpans: readonly RawSpan[],
): "multiline-comment" | "multiline-string" | undefined {
  const leading = firstNonWsSpan(line, fullSpans);
  if (!leading) {
    return undefined;
  }
  const wantComment = isCommentToken(leading.pierreToken);
  const wantString = isStringToken(leading.pierreToken);
  if (!wantComment && !wantString) {
    return undefined;
  }

  const solo = new LiveTokenizer({ lang, theme: DUMMY_THEME, code: line });
  try {
    solo.flush();
    const soloSpans = decodeLineRecords(solo.getLineRecords(0), line.length);
    const soloLeading = firstNonWsSpan(line, soloSpans);
    if (wantComment && (!soloLeading || !isCommentToken(soloLeading.pierreToken))) {
      return "multiline-comment";
    }
    if (wantString && (!soloLeading || !isStringToken(soloLeading.pierreToken))) {
      return "multiline-string";
    }
    return undefined;
  } finally {
    solo.dispose();
  }
}

/**
 * Split a Pierre token span on internal whitespace runs so coalesced spans like
 * `"LEFT JOIN "` or `"0.5 0.1 200"` become individual visible tokens for scoring.
 */
function splitSpanOnWhitespace(
  line: string,
  span: RawSpan,
  utf16ToCp: Int32Array,
  bucket: ColorBucket,
): PierreOracleToken[] {
  const out: PierreOracleToken[] = [];
  let cursor = span.startUtf16;
  while (cursor < span.endUtf16) {
    const isWs = line[cursor] === " " || line[cursor] === "\t";
    let next = cursor + 1;
    while (next < span.endUtf16 && (line[next] === " " || line[next] === "\t") === isWs) {
      next += 1;
    }
    out.push({
      text: line.slice(cursor, next),
      start: utf16ToCp[cursor] ?? 0,
      end: utf16ToCp[next] ?? 0,
      bucket: isWs ? "plain" : bucket,
      pierreToken: span.pierreToken,
      isWhitespace: isWs,
    });
    cursor = next;
  }
  return out;
}

export function tokenizeDocumentWithPierre(lang: Lang, fullText: string): PierreDocumentResult {
  const normalized = fullText.replaceAll("\r\n", "\n");
  const tokenizer = new LiveTokenizer({ lang, theme: DUMMY_THEME, code: normalized });

  try {
    tokenizer.flush();
    const lines: PierreOracleLine[] = [];
    let scoredLines = 0;
    let skippedLines = 0;

    for (let i = 0; i < tokenizer.lineCount; i += 1) {
      const text = tokenizer.getLineText(i);
      const rawSpans = decodeLineRecords(tokenizer.getLineRecords(i), text.length);
      const skippedReason = detectCrossLineSkip(lang, text, rawSpans);

      const { codepoints, utf16ToCp } = buildUtf16ToCpMap(text);
      const chars: PierreOracleChar[] = [];
      const tokens: PierreOracleToken[] = [];

      for (const span of rawSpans) {
        const bucket = mapPierreTokenToBucket(lang, span.pierreToken);
        const startCp = utf16ToCp[span.startUtf16] ?? 0;
        const endCp = utf16ToCp[span.endUtf16] ?? codepoints.length;
        for (let cp = startCp; cp < endCp; cp += 1) {
          const ch = codepoints[cp] ?? "";
          chars.push({
            char: ch,
            index: cp,
            bucket: ch === " " || ch === "\t" ? "plain" : bucket,
            pierreToken: span.pierreToken,
          });
        }
        tokens.push(...splitSpanOnWhitespace(text, span, utf16ToCp, bucket));
      }

      if (skippedReason) {
        skippedLines += 1;
      } else {
        scoredLines += 1;
      }

      lines.push({
        lineIndex: i,
        text,
        skippedReason,
        chars,
        tokens,
      });
    }

    return { lang, lines, scoredLines, skippedLines };
  } finally {
    tokenizer.dispose();
  }
}
