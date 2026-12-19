#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { COLORED_BUCKETS, patchFont } from './index.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_INPUT = resolve(REPO_ROOT, 'fonts', 'JetBrainsMono-Regular.ttf');
const DEFAULT_OUTPUT = resolve(REPO_ROOT, 'dist', 'ts-font.ttf');
const DEFAULT_NAME = 'JetBrains Mono TS';

function formatUsage(): string {
  return [
    'Usage: ts-font [options]',
    '',
    'Compile a monospace .ttf or .woff2 font into a COLR/CPAL + GSUB syntax-highlighting font.',
    '',
    'Options:',
    `  --input <path>        Input .ttf or .woff2 font (default: ${DEFAULT_INPUT})`,
    `  --output <path>       Output .ttf path; sibling .woff2 is also written (default: ${DEFAULT_OUTPUT})`,
    `  --name <family>       Output font family name (default: "${DEFAULT_NAME}")`,
    '  --lang <list>         Comma-separated language IDs (default: "typescript"; e.g. "typescript,json")',
    '  --theme <id>          Palette preset: default | github-high-contrast | owl (default: "default")',
    '  --emit-glyph-names    Emit post v2.0 debug glyph names instead of compact post v3.0',
    '  --allow-proportional  Allow non-monospace fonts without failing',
    '  -h, --help            Show this help text',
  ].join('\n');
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
      input: { type: 'string', default: DEFAULT_INPUT },
      output: { type: 'string', default: DEFAULT_OUTPUT },
      name: { type: 'string', default: DEFAULT_NAME },
      lang: { type: 'string', default: 'typescript' },
      theme: { type: 'string', default: 'default' },
      'emit-glyph-names': { type: 'boolean', default: false },
      'allow-proportional': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  if (values.help) {
    process.stdout.write(`${formatUsage()}\n`);
    return 0;
  }

  const inputPath = resolve(process.cwd(), values.input);
  const outputPath = resolve(process.cwd(), values.output);
  const languages = values.lang
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const inputBytes = new Uint8Array(await readFile(inputPath));
  const result = await patchFont(inputBytes, {
    familyName: values.name,
    languages,
    theme: values.theme,
    emitGlyphNames: values['emit-glyph-names'],
    allowProportional: values['allow-proportional'],
    includeWoff2: true,
  });

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, result.ttf);

  const outputWoff2 = woff2SiblingPath(outputPath);
  if (result.woff2) {
    await writeFile(outputWoff2, result.woff2);
  }

  const s = result.stats;
  const darkSummary = COLORED_BUCKETS.map((b) => `${b}=${s.darkPalette[b]}`).join(', ');
  const lightSummary = COLORED_BUCKETS.map((b) => `${b}=${s.lightPalette[b]}`).join(', ');
  const langSummary = s.languageBindings.map((b) => `${b.languageId}(${b.featureTag})`).join(', ');

  process.stdout.write(
    [
      `Built ${outputPath} (${s.ttfBytes.toLocaleString('en-US')} bytes) and ${outputWoff2} (${s.woff2Bytes.toLocaleString('en-US')} bytes) in ${s.elapsedMs.toFixed(1)} ms`,
      `  Family: ${s.familyName} (${s.subfamily})`,
      `  Languages: ${langSummary}`,
      `  Glyphs: ${s.numGlyphsAfter.toLocaleString('en-US')} (+${s.addedGlyphCount.toLocaleString('en-US')} empty, ${s.colrGlyphCount.toLocaleString('en-US')} COLR v0, ${s.lexExtraGlyphCount} non-ASCII lex, post ${s.postFormat})`,
      `  GSUB lookups: ${s.gsubLookupCount} (GPOS=${s.preservedGpos ? 'yes' : 'no'}, GDEF=${s.preservedGdef ? 'yes' : 'no'}, gvar=${s.patchedGvar ? 'patched' : 'none'})`,
      `  Dark palette (0):  ${darkSummary}`,
      `  Light palette (1): ${lightSummary}`,
      '',
    ].join('\n'),
  );

  return 0;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
}
