import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Lang } from "@pierre/highlights";
import { listLanguages, patchFont } from "../src/index.ts";
import type { LanguageGrammar } from "../src/index.ts";
import { BUCKETS, FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";
import { classifyLine, tokenizeLine } from "../src/ts-oracle.ts";
import { loadGoOracleDocument } from "./go-oracle.ts";
import { tokenizeDocumentWithPierre } from "./pierre-oracle.ts";
import type { PierreDocumentResult, PierreOracleLine } from "./pierre-oracle.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_BASE_FONT = resolve(REPO_ROOT, "fonts/JetBrainsMono-Regular.ttf");

const GO_ORACLE_CACHE = resolve(REPO_ROOT, "test/corpus/go.tokens.json");

const CORPUS_FILES: Readonly<Record<string, { file: string; pierreLang: Lang }>> = {
  json: { file: resolve(REPO_ROOT, "test/corpus/json.json"), pierreLang: "json" },
  html: { file: resolve(REPO_ROOT, "test/corpus/html.html"), pierreLang: "html" },
  python: { file: resolve(REPO_ROOT, "test/corpus/python.py"), pierreLang: "python" },
  css: { file: resolve(REPO_ROOT, "test/corpus/css.css"), pierreLang: "css" },
  sql: { file: resolve(REPO_ROOT, "test/corpus/sql.sql"), pierreLang: "sql" },
  bash: { file: resolve(REPO_ROOT, "test/corpus/bash.sh"), pierreLang: "bash" },
  go: { file: resolve(REPO_ROOT, "test/corpus/go.go"), pierreLang: "go" },
};

const CORPUS: readonly string[] = [
  // --- Hero trace.cafe postMessage snippet ---
  "// 1. Open trace.cafe (popup or hidden <iframe>)",
  "const origin = 'https://trace.cafe';",
  "const win = window.open(origin);",
  "// 2. Wait for CAFEOPEN (or send 'PING' -> 'PONG'), then send a trace.",
  "// Accepts a File/Blob (raw or .gz), ArrayBuffer, Uint8Array, JSON string, or object.",
  "// ('VIEW' is also accepted instead of 'TRACE'.)",
  "window.addEventListener('message', (e) => {",
  "  if (e.origin !== origin) return;",
  "  const msg = e.data?.msg ?? e.data;",
  "  if (msg === 'CAFEOPEN') {",
  "    win.postMessage({msg: 'TRACE', data: traceFile}, origin);",
  "  } else if (msg === 'UPLOADCOMPLETE') {",
  "    console.log('Trace opened in DevTools');",
  "  }",
  "});",

  // --- Imports & exports ---
  "import { readFile, writeFile } from 'node:fs/promises';",
  "import type { IncomingMessage, ServerResponse } from 'node:http';",
  "import * as path from 'node:path';",
  "export { createServer } from './server.ts';",
  "export default class Application {}",

  // --- Types, interfaces, generics, type-level operators ---
  "export interface CacheEntry<TValue> {",
  "  readonly key: string;",
  "  readonly value: TValue;",
  "  expiresAt: number | null;",
  "  tags?: ReadonlyArray<string>;",
  "}",
  "export type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };",
  "type KeysOf<T> = keyof T & string;",
  "type UnwrapPromise<T> = T extends Promise<infer U> ? U : T;",
  "type ConfigMap = Record<string, string | number | boolean | undefined>;",
  "const defaultConfig = { retries: 3, timeoutMs: 5_000, debug: false } satisfies ConfigMap;",
  "enum LogLevel { Debug = 0, Info = 1, Warn = 2, Error = 3 }",
  "declare namespace Metrics { export const version: string; }",

  // --- Decorators & classes ---
  '@Injectable({ providedIn: "root" })',
  '@Component({ selector: "code-viewer", standalone: true })',
  "export abstract class BaseService<TItem> implements Disposable {",
  "  protected readonly items: Map<string, TItem> = new Map();",
  "  private static instanceCount: number = 0;",
  "  public constructor(protected readonly baseUrl: string) {",
  "    BaseService.instanceCount += 1;",
  "  }",
  "  public abstract fetchById(id: string): Promise<TItem | undefined>;",
  "  public override toString(): string {",
  "    return this.baseUrl;",
  "  }",
  "  public get size(): number { return this.items.size; }",
  "  public set label(next: string) { this.currentLabel = next; }",
  "  public dispose(): void { this.items.clear(); }",
  "}",
  "class HttpService extends BaseService<Response> {",
  "  constructor(url: string) { super(url); }",
  "  async fetchById(id: string): Promise<Response | undefined> {",
  '    const res = await fetch(this.baseUrl + "/" + id);',
  "    return res.ok ? res : undefined;",
  "  }",
  "}",

  // --- Async/await, fetch, error handling ---
  "export async function loadJson<T>(url: string, signal?: AbortSignal): Promise<T> {",
  "  const startedAt = performance.now();",
  "  try {",
  '    const response = await fetch(url, { headers: { Accept: "application/json" }, signal });',
  "    if (!response.ok) {",
  '      throw new Error("HTTP error: " + String(response.status));',
  "    }",
  "    const payload = (await response.json()) as T;",
  "    return payload;",
  "  } catch (err: unknown) {",
  "    if (err instanceof Error) {",
  '      console.error("Request failed:", err.message);',
  "    }",
  "    throw err;",
  "  } finally {",
  "    const elapsed = performance.now() - startedAt;",
  '    recordTiming("loadJson", elapsed);',
  "  }",
  "}",

  // --- Type guards, destructuring, array pipelines ---
  "export function isRecord(value: unknown): value is Record<string, unknown> {",
  '  return typeof value === "object" && value !== null && !Array.isArray(value);',
  "}",
  "const { host, port = 8080, ...restOptions } = parseOptions(argv);",
  "const [first, second, ...remaining] = getSortedItems(records);",
  "const activeUsers = users.filter((u) => u.active && u.score >= 100);",
  "const names = activeUsers.map((u) => u.name.trim().toLowerCase());",
  "const total = counts.reduce((acc, n) => acc + n, 0);",
  "for (const [key, entry] of cache.entries()) {",
  "  if (entry.expiresAt !== null && entry.expiresAt < Date.now()) {",
  "    cache.delete(key);",
  "    continue;",
  "  }",
  "  if (key in skippedKeys) break;",
  "}",
  "switch (status) {",
  '  case 200: return "ok";',
  '  case 404: return "missing";',
  '  default: return "unknown";',
  "}",
  "while (queue.length > 0) { processNext(queue.shift()); }",
  "do { attempts += 1; } while (attempts < maxAttempts);",
  "function* range(start: number, end: number): Generator<number> {",
  "  for (let i = start; i < end; i += 1) yield i;",
  "}",

  // --- Numbers, booleans, nullish, identifier boundaries ---
  "const decimal = 42, hex = 0xDEADBEEF, bin = 0b1010_0101, oct = 0o755;",
  "const floatVal = 3.14159, bigVal = 9_007_199_254_740_993n, zero = 0;",
  "const primitives = [true, false, null, undefined, NaN, Infinity];",
  "const if2 = my_if + $const + returnValue + forEach + className + typeMap;",
  "const foo1 = v2_beta + item99 + base64Encode(input1);",
  "const MAX_RETRIES = 5, DEFAULT_TIMEOUT_MS = 30_000;",

  // --- Adversarial strings, URLs, escapes, comments ---
  'const apiEndpoint = "https://api.example.com/v2/items?sort=asc&limit=50";',
  "const fakeComment = \"/* not a comment */\" + '// also not a comment';",
  'const escaped = "say \\"hello\\" and \'goodbye\'"; const after = 123;',
  'const trailingSlash = "C:\\\\Users\\\\dev\\\\"; const valid = true;',
  "const emptyPair = \"\" + '' + ``; const stillCode = compute(1, 2);",
  "const plainTpl = `simple template with // slash and /* stars */`;",
  "const interpTpl = `user ${name} has ${count + 1} items`;",
  "// trailing apostrophe: don't break, can't fail, won't leak \"quotes\"",
  'const x = /* inline block comment with const 42 "hi" */ 42; // end comment',
  "/* // */ const afterBlock = /**/ 1 + /*/*/ 2;",
  "const urlRe = /https?:\\/\\//g; const reOk = true;",
  'const receiverTest = set.delete(key) && map.get("a") !== obj.type;',
  "const sciNums = .5 + 1e10 + 1.5e-3 + 0x1a2b;",
  'const genericCall = useState<string>("init");',
  'const check = typeof val === "string" && val.length > 0 ? val : "fallback";',
  "const bitMask = (flags & 0x0F) | (mode << 4) ^ ~invert;",
];

interface BucketCounters {
  tp: number;
  fp: number;
  fn: number;
  support: number;
}

interface MiscolorEntry {
  key: string;
  expected: ColorBucket;
  actual: ColorBucket;
  count: number;
  examples: string[];
}

export interface BenchmarkReport {
  language: string;
  oracle: "typescript" | "pierre" | "go/parser";
  features: readonly string[];
  fontPath: string;
  corpusLines: number;
  skippedLines: number;
  elapsedMs: number;
  totalAllChars: number;
  matchedAllChars: number;
  totalVisibleChars: number;
  matchedVisibleChars: number;
  totalTokens: number;
  matchedTokens: number;
  monospaceViolations: number;
  lengthMismatches: number;
  counters: Map<ColorBucket, BucketCounters>;
  miscolors: Map<string, MiscolorEntry>;
}

function formatPct(num: number, den: number): string {
  if (den === 0) {
    return "  n/a ";
  }
  return `${((num / den) * 100).toFixed(1).padStart(5)}%`;
}

function initCounters(): Map<ColorBucket, BucketCounters> {
  const map = new Map<ColorBucket, BucketCounters>();
  for (const b of BUCKETS) {
    map.set(b, { tp: 0, fp: 0, fn: 0, support: 0 });
  }
  return map;
}

function recordMiscolor(
  map: Map<string, MiscolorEntry>,
  label: string,
  expected: ColorBucket,
  actual: ColorBucket,
  example: string,
): void {
  const key = `${label} -> ${actual}`;
  let entry = map.get(key);
  if (!entry) {
    entry = { key, expected, actual, count: 0, examples: [] };
    map.set(key, entry);
  }
  entry.count += 1;
  if (entry.examples.length < 5 && !entry.examples.includes(example)) {
    entry.examples.push(example);
  }
}

function scoreTsLineTokens(
  line: string,
  lineIdx: number,
  shapedBuckets: readonly ColorBucket[],
  miscolors: Map<string, MiscolorEntry>,
): { total: number; matched: number } {
  const oracleTokens = tokenizeLine(line);
  let total = 0;
  let matched = 0;

  for (const tok of oracleTokens) {
    if (tok.isWhitespace) {
      continue;
    }
    total += 1;
    let tokenMatches = true;
    let firstActual: ColorBucket = tok.bucket;

    for (let i = tok.start; i < tok.end; i += 1) {
      const ch = line[i] ?? "";
      if (ch === " " || ch === "\t") {
        continue;
      }
      const actual = shapedBuckets[i] ?? "plain";
      if (actual !== tok.bucket) {
        tokenMatches = false;
        firstActual = actual;
        break;
      }
    }

    if (tokenMatches) {
      matched += 1;
    } else {
      const preview = tok.text.length > 28 ? `${tok.text.slice(0, 25)}...` : tok.text;
      recordMiscolor(miscolors, tok.bucket, tok.bucket, firstActual, `L${lineIdx + 1}:${preview}`);
    }
  }

  return { total, matched };
}

function scorePierreLineTokens(
  oracleLine: PierreOracleLine,
  shapedBuckets: readonly ColorBucket[],
  miscolors: Map<string, MiscolorEntry>,
): { total: number; matched: number } {
  let total = 0;
  let matched = 0;

  for (const tok of oracleLine.tokens) {
    if (tok.isWhitespace) {
      continue;
    }
    total += 1;
    let tokenMatches = true;
    let firstActual: ColorBucket = tok.bucket;

    for (let cp = tok.start; cp < tok.end; cp += 1) {
      const ch = oracleLine.chars[cp]?.char ?? "";
      if (ch === " " || ch === "\t") {
        continue;
      }
      const actual = shapedBuckets[cp] ?? "plain";
      if (actual !== tok.bucket) {
        tokenMatches = false;
        firstActual = actual;
        break;
      }
    }

    if (tokenMatches) {
      matched += 1;
    } else {
      const preview = tok.text.length > 28 ? `${tok.text.slice(0, 25)}...` : tok.text;
      const label = `${tok.pierreToken}(${tok.bucket})`;
      recordMiscolor(
        miscolors,
        label,
        tok.bucket,
        firstActual,
        `L${oracleLine.lineIndex + 1}:${preview}`,
      );
    }
  }

  return { total, matched };
}

function updateCharCounters(
  counters: Map<ColorBucket, BucketCounters>,
  expected: ColorBucket,
  actual: ColorBucket,
): boolean {
  const expCounter = counters.get(expected);
  const actCounter = counters.get(actual);
  if (expCounter) {
    expCounter.support += 1;
  }
  if (expected === actual) {
    if (expCounter) {
      expCounter.tp += 1;
    }
    return true;
  }
  if (expCounter) {
    expCounter.fn += 1;
  }
  if (actCounter) {
    actCounter.fp += 1;
  }
  return false;
}

/**
 * Evaluate TypeScript corpus against `ts.createScanner` oracle (kept 100% compatible with
 * `scripts/validate-corpus.ts`).
 */
function evaluateCorpus(
  shaper: FontShaper,
  features: readonly string[] = ["+calt"],
): BenchmarkReport {
  const counters = initCounters();
  const miscolors = new Map<string, MiscolorEntry>();

  let totalAllChars = 0;
  let matchedAllChars = 0;
  let totalVisibleChars = 0;
  let matchedVisibleChars = 0;
  let totalTokens = 0;
  let matchedTokens = 0;
  let monospaceViolations = 0;
  let lengthMismatches = 0;

  const startMs = performance.now();

  for (let lineIdx = 0; lineIdx < CORPUS.length; lineIdx += 1) {
    const line = CORPUS[lineIdx] ?? "";
    const check = shaper.shapeWithMonospaceCheck(line, features);
    const oracleChars = classifyLine(line);

    if (!check.uniformAdvance) {
      monospaceViolations += check.unexpectedAdvances.length;
    }
    if (check.chars.length !== oracleChars.length) {
      lengthMismatches += 1;
      continue;
    }

    const shapedBuckets = check.chars.map((c) => c.bucket);
    for (let i = 0; i < oracleChars.length; i += 1) {
      const expected = oracleChars[i]?.bucket ?? "plain";
      const actual = shapedBuckets[i] ?? "plain";
      const ch = line[i] ?? "";

      totalAllChars += 1;
      if (expected === actual) {
        matchedAllChars += 1;
      }
      if (ch === " " || ch === "\t") {
        continue;
      }

      totalVisibleChars += 1;
      if (updateCharCounters(counters, expected, actual)) {
        matchedVisibleChars += 1;
      }
    }

    const tokStats = scoreTsLineTokens(line, lineIdx, shapedBuckets, miscolors);
    totalTokens += tokStats.total;
    matchedTokens += tokStats.matched;
  }

  return {
    language: "typescript",
    oracle: "typescript",
    features,
    fontPath: shaper.fontPath,
    corpusLines: CORPUS.length,
    skippedLines: 0,
    elapsedMs: performance.now() - startMs,
    totalAllChars,
    matchedAllChars,
    totalVisibleChars,
    matchedVisibleChars,
    totalTokens,
    matchedTokens,
    monospaceViolations,
    lengthMismatches,
    counters,
    miscolors,
  };
}

function evaluateOracleDocument(options: {
  shaper: FontShaper;
  language: string;
  oracle: "pierre" | "go/parser";
  doc: PierreDocumentResult;
  features?: readonly string[];
}): BenchmarkReport {
  const { shaper, language, oracle, doc, features = ["+calt"] } = options;
  const counters = initCounters();
  const miscolors = new Map<string, MiscolorEntry>();

  let totalAllChars = 0;
  let matchedAllChars = 0;
  let totalVisibleChars = 0;
  let matchedVisibleChars = 0;
  let totalTokens = 0;
  let matchedTokens = 0;
  let monospaceViolations = 0;
  let lengthMismatches = 0;

  const startMs = performance.now();

  for (const oracleLine of doc.lines) {
    if (oracleLine.skippedReason || oracleLine.text.length === 0) {
      continue;
    }

    const check = shaper.shapeWithMonospaceCheck(oracleLine.text, features);
    if (!check.uniformAdvance) {
      monospaceViolations += check.unexpectedAdvances.length;
    }
    if (check.chars.length !== oracleLine.chars.length) {
      lengthMismatches += 1;
      continue;
    }

    const shapedBuckets = check.chars.map((c) => c.bucket);
    for (let i = 0; i < oracleLine.chars.length; i += 1) {
      const oc = oracleLine.chars[i];
      if (!oc) {
        continue;
      }
      const actual = shapedBuckets[i] ?? "plain";

      totalAllChars += 1;
      if (oc.bucket === actual) {
        matchedAllChars += 1;
      }
      if (oc.char === " " || oc.char === "\t") {
        continue;
      }

      totalVisibleChars += 1;
      if (updateCharCounters(counters, oc.bucket, actual)) {
        matchedVisibleChars += 1;
      }
    }

    const tokStats = scorePierreLineTokens(oracleLine, shapedBuckets, miscolors);
    totalTokens += tokStats.total;
    matchedTokens += tokStats.matched;
  }

  return {
    language,
    oracle,
    features,
    fontPath: shaper.fontPath,
    corpusLines: doc.scoredLines,
    skippedLines: doc.skippedLines,
    elapsedMs: performance.now() - startMs,
    totalAllChars,
    matchedAllChars,
    totalVisibleChars,
    matchedVisibleChars,
    totalTokens,
    matchedTokens,
    monospaceViolations,
    lengthMismatches,
    counters,
    miscolors,
  };
}

export function evaluateLanguageWithPierre(options: {
  shaper: FontShaper;
  language: string;
  pierreLang: Lang;
  corpusText: string;
  features?: readonly string[];
}): BenchmarkReport {
  const doc = tokenizeDocumentWithPierre(options.pierreLang, options.corpusText);
  return evaluateOracleDocument({
    shaper: options.shaper,
    language: options.language,
    oracle: "pierre",
    doc,
    features: options.features,
  });
}

function printReport(report: BenchmarkReport): void {
  const charsPerSec = Math.round((report.totalAllChars / Math.max(report.elapsedMs, 0.001)) * 1000);
  console.log(
    `=== ChromaType Accuracy Benchmark [${report.language} | oracle=${report.oracle} | features=${report.features.join(",")}] ===`,
  );
  console.log(`Font: ${report.fontPath}`);
  console.log(
    `Corpus: ${report.corpusLines} scored lines${report.skippedLines > 0 ? ` (${report.skippedLines} cross-line skipped)` : ""}, ${report.totalVisibleChars} visible chars, ${report.totalTokens} tokens`,
  );
  console.log(`Shaping time: ${report.elapsedMs.toFixed(1)} ms (${charsPerSec} chars/sec)`);
  console.log(
    `Monospace violations: ${report.monospaceViolations} | Length mismatches: ${report.lengthMismatches}`,
  );
  console.log("");
  console.log(
    `Visible-char accuracy : ${report.matchedVisibleChars}/${report.totalVisibleChars} (${formatPct(report.matchedVisibleChars, report.totalVisibleChars).trim()})`,
  );
  console.log(
    `All-char accuracy     : ${report.matchedAllChars}/${report.totalAllChars} (${formatPct(report.matchedAllChars, report.totalAllChars).trim()})`,
  );
  console.log(
    `Token exact accuracy  : ${report.matchedTokens}/${report.totalTokens} (${formatPct(report.matchedTokens, report.totalTokens).trim()})`,
  );
  console.log("");
  console.log("Bucket   Support   Prec   Recall     F1");
  console.log("---------------------------------------");
  for (const bucket of BUCKETS) {
    const c = report.counters.get(bucket);
    if (!c) {
      continue;
    }
    const prec = c.tp + c.fp > 0 ? c.tp / (c.tp + c.fp) : 0;
    const rec = c.tp + c.fn > 0 ? c.tp / (c.tp + c.fn) : 0;
    const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
    const f1Str = c.support > 0 ? `${(f1 * 100).toFixed(1).padStart(5)}%` : "  n/a ";
    console.log(
      `${bucket.padEnd(7)} ${String(c.support).padStart(8)} ${formatPct(c.tp, c.tp + c.fp)}  ${formatPct(c.tp, c.tp + c.fn)}  ${f1Str}`,
    );
  }

  const sortedDiffs = [...report.miscolors.values()].toSorted((a, b) => b.count - a.count);
  console.log("");
  if (sortedDiffs.length === 0) {
    console.log("Top miscolored tokens: NONE (100% token match!)");
    return;
  }
  console.log("Top miscolored token patterns (expected -> actual):");
  for (const diff of sortedDiffs.slice(0, 15)) {
    console.log(
      `  [${String(diff.count).padStart(3)}x] ${diff.key.padEnd(32)} ${diff.examples.join(", ")}`,
    );
  }
}

export { CORPUS, CORPUS_FILES, evaluateCorpus, printReport };

interface CliOptions {
  lang?: string;
  all: boolean;
  oracle?: "typescript" | "pierre";
  fontPath?: string;
  feature?: string;
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  const opts: CliOptions = { all: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--all") {
      opts.all = true;
    } else if (arg === "--lang" && argv[i + 1]) {
      opts.lang = argv[i + 1];
      i += 1;
    } else if (arg === "--oracle" && (argv[i + 1] === "typescript" || argv[i + 1] === "pierre")) {
      opts.oracle = argv[i + 1] === "pierre" ? "pierre" : "typescript";
      i += 1;
    } else if (arg === "--font" && argv[i + 1]) {
      opts.fontPath = argv[i + 1];
      i += 1;
    } else if (arg === "--feature" && argv[i + 1]) {
      opts.feature = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

function evaluateOneLanguage(
  shaper: FontShaper,
  lang: string,
  features: readonly string[],
  oracleOverride?: "typescript" | "pierre",
): BenchmarkReport {
  if (lang === "typescript" && oracleOverride !== "pierre") {
    return evaluateCorpus(shaper, features);
  }
  if (lang === "typescript") {
    return evaluateLanguageWithPierre({
      shaper,
      language: "typescript",
      pierreLang: "typescript",
      corpusText: CORPUS.join("\n"),
      features,
    });
  }
  const spec = CORPUS_FILES[lang];
  if (!spec) {
    throw new Error(
      `No corpus registered for language "${lang}". Known: typescript, ${Object.keys(CORPUS_FILES).join(", ")}`,
    );
  }
  const corpusText = readFileSync(spec.file, "utf8");
  if (lang === "go" && oracleOverride !== "pierre") {
    const doc = loadGoOracleDocument(corpusText, GO_ORACLE_CACHE);
    return evaluateOracleDocument({
      shaper,
      language: lang,
      oracle: "go/parser",
      doc,
      features,
    });
  }
  return evaluateLanguageWithPierre({
    shaper,
    language: lang,
    pierreLang: spec.pierreLang,
    corpusText,
    features,
  });
}

function assertReportHealthy(report: BenchmarkReport): boolean {
  if (report.monospaceViolations > 0 || report.lengthMismatches > 0) {
    console.error(
      `FAIL [${report.language}]: monospaceViolations=${report.monospaceViolations}, lengthMismatches=${report.lengthMismatches}`,
    );
    return false;
  }
  return true;
}

async function runBenchmarkCli(): Promise<void> {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.all) {
    const languages = listLanguages().map((l) => l.id);
    const baseBytes = new Uint8Array(readFileSync(opts.fontPath ?? DEFAULT_BASE_FONT));
    const patched = await patchFont(baseBytes, { languages, includeWoff2: false });
    const shaper = FontShaper.fromBytes(patched.ttf, `in-memory(${languages.join(",")})`);
    let allHealthy = true;

    console.log(
      `=== ChromaType Multi-Language Benchmark (${languages.length} languages | ${patched.stats.gsubLookupCount} GSUB lookups | ${(patched.stats.ttfBytes / 1024).toFixed(0)} KB TTF | ${patched.stats.elapsedMs.toFixed(0)} ms) ===\n`,
    );
    console.log("| Language   | Feature | Oracle     | Vis Acc | Tok Acc | Mono Err | Len Err |");
    console.log("| ---------- | ------- | ---------- | ------: | ------: | -------: | ------: |");

    for (const binding of patched.stats.languageBindings) {
      const features =
        binding.featureTag === "calt" ? ["+calt"] : ["-calt", `+${binding.featureTag}`];
      const report = evaluateOneLanguage(shaper, binding.languageId, features, opts.oracle);
      const visPct = formatPct(report.matchedVisibleChars, report.totalVisibleChars).trim();
      const tokPct = formatPct(report.matchedTokens, report.totalTokens).trim();
      console.log(
        `| ${binding.languageId.padEnd(10)} | ${binding.featureTag.padEnd(7)} | ${report.oracle.padEnd(10)} | ${visPct.padStart(7)} | ${tokPct.padStart(7)} | ${String(report.monospaceViolations).padStart(8)} | ${String(report.lengthMismatches).padStart(7)} |`,
      );
      if (!assertReportHealthy(report)) {
        allHealthy = false;
      }
    }

    if (!allHealthy) {
      process.exitCode = 1;
    }
    return;
  }

  if (opts.lang) {
    let shaper: FontShaper;
    let features: readonly string[];
    if (opts.fontPath) {
      shaper = new FontShaper(opts.fontPath);
      features = opts.feature
        ? opts.feature === "calt"
          ? ["+calt"]
          : ["-calt", `+${opts.feature}`]
        : ["+calt"];
    } else {
      const baseBytes = new Uint8Array(readFileSync(DEFAULT_BASE_FONT));
      const registered = listLanguages().find((l) => l.id === opts.lang);
      let langArg: string | LanguageGrammar = opts.lang;
      if (!registered) {
        const mod: unknown = await import(`../src/grammar/languages/${opts.lang}.ts`);
        const exportsList: unknown[] =
          typeof mod === "object" && mod !== null ? Object.values(mod) : [];
        const found = exportsList.find(
          (v): v is LanguageGrammar =>
            typeof v === "object" &&
            v !== null &&
            "id" in v &&
            Reflect.get(v, "id") === opts.lang &&
            typeof Reflect.get(v, "buildLookups") === "function",
        );
        if (!found) {
          throw new Error(`Could not find LanguageGrammar "${opts.lang}"`);
        }
        langArg = found;
      }
      const patched = await patchFont(baseBytes, {
        languages: [langArg],
        includeWoff2: false,
      });
      shaper = FontShaper.fromBytes(patched.ttf, `in-memory(${opts.lang})`);
      features = ["+calt"];
    }

    const report = evaluateOneLanguage(shaper, opts.lang, features, opts.oracle);
    printReport(report);
    if (!assertReportHealthy(report)) {
      process.exitCode = 1;
    }
    return;
  }

  const shaper = new FontShaper(opts.fontPath);
  const report = evaluateCorpus(shaper);
  printReport(report);
  if (!assertReportHealthy(report)) {
    process.exitCode = 1;
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await runBenchmarkCli();
}
