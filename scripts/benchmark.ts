import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { BUCKETS, FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";
import { classifyLine, tokenizeLine } from "../src/ts-oracle.ts";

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
  expected: ColorBucket,
  actual: ColorBucket,
  example: string,
): void {
  const key = `${expected} -> ${actual}`;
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

interface BenchmarkReport {
  fontPath: string;
  corpusLines: number;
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

function scoreLineTokens(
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
      recordMiscolor(miscolors, tok.bucket, firstActual, `L${lineIdx + 1}:${preview}`);
    }
  }

  return { total, matched };
}

function evaluateCorpus(shaper: FontShaper): BenchmarkReport {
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
    const check = shaper.shapeWithMonospaceCheck(line);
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
      const expCounter = counters.get(expected);
      const actCounter = counters.get(actual);
      if (expCounter) {
        expCounter.support += 1;
      }
      if (expected === actual) {
        matchedVisibleChars += 1;
        if (expCounter) {
          expCounter.tp += 1;
        }
      } else {
        if (expCounter) {
          expCounter.fn += 1;
        }
        if (actCounter) {
          actCounter.fp += 1;
        }
      }
    }

    const tokStats = scoreLineTokens(line, lineIdx, shapedBuckets, miscolors);
    totalTokens += tokStats.total;
    matchedTokens += tokStats.matched;
  }

  return {
    fontPath: shaper.fontPath,
    corpusLines: CORPUS.length,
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

function printReport(report: BenchmarkReport): void {
  const charsPerSec = Math.round((report.totalAllChars / Math.max(report.elapsedMs, 0.001)) * 1000);
  console.log("=== ChromaType Accuracy Benchmark ===");
  console.log(`Font: ${report.fontPath}`);
  console.log(
    `Corpus: ${report.corpusLines} lines, ${report.totalVisibleChars} visible chars, ${report.totalTokens} tokens`,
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
      `  [${String(diff.count).padStart(3)}x] ${diff.key.padEnd(14)} ${diff.examples.join(", ")}`,
    );
  }
}

export { CORPUS, evaluateCorpus, printReport };

function runBenchmark(): void {
  const shaper = new FontShaper();
  printReport(evaluateCorpus(shaper));
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runBenchmark();
}
