#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { COLORED_BUCKETS, patchFont } from "./index.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_INPUT = resolve(REPO_ROOT, "fonts", "JetBrainsMono-Regular.ttf");
const DEFAULT_OUTPUT = resolve(REPO_ROOT, "dist", "chromatype.ttf");
const HAS_REPO_DEFAULTS = existsSync(DEFAULT_INPUT);

function formatUsage(): string {
  const inputDesc = HAS_REPO_DEFAULTS ? `default: ${DEFAULT_INPUT}` : "required";
  const outputDesc = HAS_REPO_DEFAULTS ? `default: ${DEFAULT_OUTPUT}` : "required";
  return [
    "Usage: chromatype [options]",
    "",
    "Compile a monospace .ttf or .woff2 font into a COLR/CPAL + GSUB syntax-highlighting font.",
    "",
    "Options:",
    `  --input <path>        Input .ttf or .woff2 font (${inputDesc})`,
    `  --output <path>       Output .ttf (also writes sibling .woff2) or .woff2 path (${outputDesc})`,
    '  --name <family>       Output font family name (default: "<OriginalFamily> Chroma")',
    '  --lang <list>         Comma-separated language IDs (default: "typescript"; e.g. "typescript,json")',
    '  --theme <id>          Palette preset: default | owl | tokyo-night | catppuccin | github-high-contrast | gruvbox (default: "default")',
    "  --emit-glyph-names    Emit post v2.0 debug glyph names instead of compact post v3.0",
    "  --allow-proportional  Allow non-monospace fonts without failing",
    "  -h, --help            Show this help text",
  ].join("\n");
}

function woff2SiblingPath(outputPath: string): string {
  const ext = extname(outputPath);
  if (!ext) {
    return `${outputPath}.woff2`;
  }
  return `${outputPath.slice(0, -ext.length)}.woff2`;
}

export async function runCli(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      input: { type: "string", ...(HAS_REPO_DEFAULTS ? { default: DEFAULT_INPUT } : {}) },
      output: { type: "string", ...(HAS_REPO_DEFAULTS ? { default: DEFAULT_OUTPUT } : {}) },
      name: { type: "string" },
      lang: { type: "string", default: "typescript" },
      theme: { type: "string", default: "default" },
      "emit-glyph-names": { type: "boolean", default: false },
      "allow-proportional": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
  });

  if (values.help) {
    process.stdout.write(`${formatUsage()}\n`);
    return 0;
  }

  if (!values.input || !values.output) {
    process.stderr.write(`Error: --input and --output are required.\n\n${formatUsage()}\n`);
    return 2;
  }

  const inputPath = resolve(process.cwd(), values.input);
  const outputPath = resolve(process.cwd(), values.output);
  const languages = values.lang
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const inputBytes = new Uint8Array(await readFile(inputPath));
  const result = await patchFont(inputBytes, {
    familyName: values.name,
    languages,
    theme: values.theme,
    emitGlyphNames: values["emit-glyph-names"],
    allowProportional: values["allow-proportional"],
    includeWoff2: true,
  });

  await mkdir(dirname(outputPath), { recursive: true });
  const woff2Only = extname(outputPath).toLowerCase() === ".woff2";
  const outputWoff2 = woff2Only ? outputPath : woff2SiblingPath(outputPath);

  if (woff2Only) {
    if (!result.woff2) {
      throw new Error("WOFF2 output requested but compression produced no bytes");
    }
    await writeFile(outputPath, result.woff2);
  } else {
    await writeFile(outputPath, result.ttf);
    if (result.woff2) {
      await writeFile(outputWoff2, result.woff2);
    }
  }

  const s = result.stats;
  const darkSummary = COLORED_BUCKETS.map((b) => `${b}=${s.darkPalette[b]}`).join(", ");
  const lightSummary = COLORED_BUCKETS.map((b) => `${b}=${s.lightPalette[b]}`).join(", ");
  const langSummary = s.languageBindings.map((b) => `${b.languageId}(${b.featureTag})`).join(", ");
  const builtLine = woff2Only
    ? `Built ${outputPath} (${s.woff2Bytes.toLocaleString("en-US")} bytes WOFF2) in ${s.elapsedMs.toFixed(1)} ms`
    : `Built ${outputPath} (${s.ttfBytes.toLocaleString("en-US")} bytes) and ${outputWoff2} (${s.woff2Bytes.toLocaleString("en-US")} bytes) in ${s.elapsedMs.toFixed(1)} ms`;

  process.stdout.write(
    [
      builtLine,
      `  Family: ${s.familyName} (${s.subfamily})`,
      `  Languages: ${langSummary}`,
      `  Glyphs: ${s.numGlyphsAfter.toLocaleString("en-US")} (+${s.addedGlyphCount.toLocaleString("en-US")} empty, ${s.colrGlyphCount.toLocaleString("en-US")} COLR v0, ${s.lexExtraGlyphCount} non-ASCII lex, post ${s.postFormat})`,
      `  GSUB lookups: ${s.gsubLookupCount} (GPOS=${s.preservedGpos ? "yes" : "no"}, GDEF=${s.preservedGdef ? "yes" : "no"}, gvar=${s.patchedGvar ? "patched" : "none"})`,
      `  Dark palette (0):  ${darkSummary}`,
      `  Light palette (1): ${lightSummary}`,
      "",
    ].join("\n"),
  );

  return 0;
}

function isCliEntrypoint(): boolean {
  const argv1 = process.argv[1];
  if (argv1 === undefined) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(argv1));
  } catch {
    return import.meta.url === pathToFileURL(resolve(argv1)).href;
  }
}

if (isCliEntrypoint()) {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
}
