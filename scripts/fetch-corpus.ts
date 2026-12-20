import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_PATH = resolve(REPO_ROOT, "corpus", "fonts.json");
const CACHE_DIR = resolve(REPO_ROOT, ".cache", "fonts");

export interface CorpusFontEntry {
  id: string;
  name: string;
  kind: "static-ttf" | "variable-ttf" | "woff2";
  localPath?: string;
  cacheFile?: string;
  url?: string;
}

export interface NegativeFixtureEntry {
  id: string;
  name: string;
  localPath: string;
  expectedErrorPattern: string;
}

export interface CorpusManifest {
  fonts: CorpusFontEntry[];
  negativeFixtures: NegativeFixtureEntry[];
}

function getStringField(obj: object, key: string): string | undefined {
  if (!(key in obj)) {
    return undefined;
  }
  const value: unknown = Reflect.get(obj, key);
  return typeof value === "string" ? value : undefined;
}

function isFontKind(value: string | undefined): value is CorpusFontEntry["kind"] {
  return value === "static-ttf" || value === "variable-ttf" || value === "woff2";
}

function parseFontEntry(value: unknown): CorpusFontEntry | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const id = getStringField(value, "id");
  const name = getStringField(value, "name");
  const kind = getStringField(value, "kind");
  if (!id || !name || !isFontKind(kind)) {
    return undefined;
  }
  return {
    id,
    name,
    kind,
    localPath: getStringField(value, "localPath"),
    cacheFile: getStringField(value, "cacheFile"),
    url: getStringField(value, "url"),
  };
}

function parseNegativeEntry(value: unknown): NegativeFixtureEntry | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const id = getStringField(value, "id");
  const name = getStringField(value, "name");
  const localPath = getStringField(value, "localPath");
  const expectedErrorPattern = getStringField(value, "expectedErrorPattern");
  if (!id || !name || !localPath || !expectedErrorPattern) {
    return undefined;
  }
  return { id, name, localPath, expectedErrorPattern };
}

export async function loadManifest(): Promise<CorpusManifest> {
  const raw = await readFile(MANIFEST_PATH, "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Invalid corpus/fonts.json: expected root object");
  }
  const rawFonts: unknown = Reflect.get(parsed, "fonts");
  const rawNegative: unknown = Reflect.get(parsed, "negativeFixtures");
  if (!Array.isArray(rawFonts) || !Array.isArray(rawNegative)) {
    throw new Error("Invalid corpus/fonts.json: missing fonts or negativeFixtures array");
  }
  const fonts: CorpusFontEntry[] = [];
  for (const item of rawFonts) {
    const entry = parseFontEntry(item);
    if (entry) {
      fonts.push(entry);
    }
  }
  const negativeFixtures: NegativeFixtureEntry[] = [];
  for (const item of rawNegative) {
    const entry = parseNegativeEntry(item);
    if (entry) {
      negativeFixtures.push(entry);
    }
  }
  return { fonts, negativeFixtures };
}

export function resolveFontEntryPath(entry: CorpusFontEntry): string | undefined {
  if (entry.localPath) {
    const abs = entry.localPath.startsWith("/")
      ? entry.localPath
      : resolve(REPO_ROOT, entry.localPath);
    return existsSync(abs) ? abs : undefined;
  }
  if (entry.cacheFile) {
    const abs = resolve(CACHE_DIR, entry.cacheFile);
    return existsSync(abs) ? abs : undefined;
  }
  return undefined;
}

export async function fetchCorpusFonts(): Promise<{
  downloaded: number;
  cached: number;
  failed: string[];
}> {
  const manifest = await loadManifest();
  await mkdir(CACHE_DIR, { recursive: true });

  let downloaded = 0;
  let cached = 0;
  const failed: string[] = [];

  for (const entry of manifest.fonts) {
    if (!entry.url || !entry.cacheFile) {
      continue;
    }
    const target = resolve(CACHE_DIR, entry.cacheFile);
    if (existsSync(target)) {
      cached += 1;
      continue;
    }
    try {
      const response = await fetch(entry.url, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok) {
        failed.push(`${entry.id}: HTTP ${response.status}`);
        continue;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      await writeFile(target, bytes);
      downloaded += 1;
      process.stdout.write(
        `Downloaded ${entry.cacheFile} (${bytes.byteLength.toLocaleString("en-US")} bytes)\n`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      failed.push(`${entry.id}: ${msg}`);
    }
  }

  return { downloaded, cached, failed };
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const summary = await fetchCorpusFonts();
  process.stdout.write(
    `Corpus fetch complete: ${summary.downloaded} downloaded, ${summary.cached} cached, ${summary.failed.length} failed.\n`,
  );
  if (summary.failed.length > 0) {
    process.stderr.write(
      `Failed downloads:\n${summary.failed.map((f) => `  - ${f}`).join("\n")}\n`,
    );
  }
}
