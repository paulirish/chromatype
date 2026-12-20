import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evaluateCorpus } from "./benchmark.ts";
import { launchHeadlessChrome, runCanvasColorProbe } from "./chrome-probe.ts";
import { fetchCorpusFonts, loadManifest, resolveFontEntryPath } from "./fetch-corpus.ts";
import { patchFont } from "../src/index.ts";
import { FontShaper, verifyGvarSync, verifySfntChecksums } from "../src/shaper.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPORT_PATH = resolve(REPO_ROOT, "corpus-report.json");
const DEFAULT_CONTACT_SHEET_PATH = resolve(REPO_ROOT, ".cache", "corpus-contact-sheet.png");

const MIN_VISIBLE_ACCURACY = 0.985;
const MIN_TOKEN_ACCURACY = 0.985;

interface FontValidationRecord {
  id: string;
  name: string;
  kind: string;
  path: string;
  ok: boolean;
  patchMs: number;
  ttfBytes: number;
  patchedGvar: boolean;
  upgradedLocaToLong: boolean;
  checksumsOk: boolean;
  gvarOk: boolean;
  visibleCharAccuracy: number;
  tokenAccuracy: number;
  monospaceViolations: number;
  chromeOtsOk: boolean;
  chromeDarkProbeOk: boolean;
  chromeLightProbeOk: boolean;
  widthDriftPx: number;
  errors: string[];
}

interface NegativeValidationRecord {
  id: string;
  name: string;
  ok: boolean;
  errorMessage: string;
}

interface ContactSheetRow {
  name: string;
  meta: string;
  family: string;
  ttfBase64: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function renderContactSheet(
  rows: readonly ContactSheetRow[],
  outputPath: string,
  page: Awaited<ReturnType<Awaited<ReturnType<typeof launchHeadlessChrome>>["context"]["newPage"]>>,
): Promise<void> {
  await mkdir(dirname(outputPath), { recursive: true });
  const sample = `const origin = 'https://a.example.com'; // ok\ntype Fn<T, K extends keyof T> = (x: T[K]) => number;\n@Injectable() fetchUser(0x1F, 1_000, true);`;

  const fontFaces = rows
    .map(
      (r) =>
        `@font-face { font-family: "${r.family}"; src: url(data:font/ttf;base64,${r.ttfBase64}) format("truetype"); font-display: block; }`,
    )
    .join("\n");

  const cards = rows
    .map(
      (r) => `<div class="row">
  <div class="meta"><strong>${escapeHtml(r.name)}</strong><span>${escapeHtml(r.meta)}</span></div>
  <div class="pair">
    <pre class="code dark" style='font-family:"${r.family}",monospace'>${escapeHtml(sample)}</pre>
    <pre class="code light" style='font-family:"${r.family}",monospace'>${escapeHtml(sample)}</pre>
  </div>
</div>`,
    )
    .join("\n");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
${fontFaces}
* { box-sizing: border-box; margin: 0; padding: 0; }
body { background: #161b22; color: #e6edf3; font-family: system-ui, sans-serif; padding: 14px; }
h1 { font-size: 16px; margin-bottom: 10px; }
.grid { display: grid; gap: 8px; }
.row { border: 1px solid #30363d; border-radius: 6px; overflow: hidden; }
.meta { display: flex; justify-content: space-between; padding: 4px 10px; background: #21262d; font-size: 11px; color: #9198a1; }
.meta strong { color: #e6edf3; }
.pair { display: grid; grid-template-columns: 1fr 1fr; }
.code { padding: 7px 10px; font-size: 11px; line-height: 1.4; font-feature-settings: "calt" 1; white-space: pre; overflow: hidden; }
.dark { background: #0d1117; color: #e6edf3; font-palette: dark; }
.light { background: #ffffff; color: #1f2328; font-palette: light; border-left: 1px solid #30363d; }
</style>
</head>
<body>
  <h1>ChromaType Corpus Visual Contact Sheet (${rows.length} fonts · Dark &amp; Light CPAL v1)</h1>
  <div class="grid">${cards}</div>
</body>
</html>`;

  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: outputPath, fullPage: true });
}

export async function runCorpusValidation(
  contactSheetPath = DEFAULT_CONTACT_SHEET_PATH,
): Promise<boolean> {
  await fetchCorpusFonts();
  const manifest = await loadManifest();

  const { context, close } = await launchHeadlessChrome();
  const page = await context.newPage();

  const results: FontValidationRecord[] = [];
  const negativeResults: NegativeValidationRecord[] = [];
  const sheetRows: ContactSheetRow[] = [];

  try {
    for (const entry of manifest.fonts) {
      const fontPath = resolveFontEntryPath(entry);
      if (!fontPath) {
        process.stdout.write(`Skipping unavailable font: ${entry.id}\n`);
        continue;
      }

      const errors: string[] = [];
      try {
        const raw = new Uint8Array(readFileSync(fontPath));
        const patched = await patchFont(raw, { includeWoff2: false });

        // Tier 1: SFNT checksums + gvar sync
        const checksums = verifySfntChecksums(patched.ttf);
        if (!checksums.ok) {
          errors.push(...checksums.errors);
        }
        const shaper = FontShaper.fromBytes(patched.ttf, entry.id);
        const gvar = verifyGvarSync(shaper.tables);
        if (!gvar.ok) {
          errors.push(...gvar.errors);
        }

        // Tier 2: HarfBuzz + TypeScript oracle accuracy
        const report = evaluateCorpus(shaper);
        const visAcc = report.matchedVisibleChars / Math.max(1, report.totalVisibleChars);
        const tokAcc = report.matchedTokens / Math.max(1, report.totalTokens);
        if (visAcc < MIN_VISIBLE_ACCURACY) {
          errors.push(
            `Visible accuracy ${(visAcc * 100).toFixed(2)}% < ${MIN_VISIBLE_ACCURACY * 100}%`,
          );
        }
        if (tokAcc < MIN_TOKEN_ACCURACY) {
          errors.push(
            `Token accuracy ${(tokAcc * 100).toFixed(2)}% < ${MIN_TOKEN_ACCURACY * 100}%`,
          );
        }
        if (report.monospaceViolations > 0) {
          errors.push(`Monospace violations: ${report.monospaceViolations}`);
        }

        // Tier 4: Headless Chrome OTS + Canvas 2D RGB Pixel Probe (Dark & Light)
        const probeFamily = `Corpus_${entry.id.replace(/[^A-Za-z0-9]/g, "_")}`;
        const probe = await runCanvasColorProbe({
          page,
          fontBytes: patched.ttf,
          fontFamily: probeFamily,
        });
        const darkOk = probe.darkChecks.every((c) => c.ok);
        const lightOk = probe.lightChecks.every((c) => c.ok);
        if (probe.otsErrors.length > 0) {
          errors.push(`OTS: ${probe.otsErrors.join("; ")}`);
        }
        if (!darkOk) {
          errors.push(
            `Dark probe failed: ${JSON.stringify(probe.darkChecks.filter((c) => !c.ok))}`,
          );
        }
        if (!lightOk) {
          errors.push(
            `Light probe failed: ${JSON.stringify(probe.lightChecks.filter((c) => !c.ok))}`,
          );
        }

        results.push({
          id: entry.id,
          name: entry.name,
          kind: entry.kind,
          path: fontPath,
          ok: errors.length === 0,
          patchMs: Number(patched.stats.elapsedMs.toFixed(1)),
          ttfBytes: patched.stats.ttfBytes,
          patchedGvar: patched.stats.patchedGvar,
          upgradedLocaToLong: patched.stats.upgradedLocaToLong,
          checksumsOk: checksums.ok,
          gvarOk: gvar.ok,
          visibleCharAccuracy: Number((visAcc * 100).toFixed(2)),
          tokenAccuracy: Number((tokAcc * 100).toFixed(2)),
          monospaceViolations: report.monospaceViolations,
          chromeOtsOk: probe.otsErrors.length === 0,
          chromeDarkProbeOk: darkOk,
          chromeLightProbeOk: lightOk,
          widthDriftPx: Number(probe.widthDriftPx.toFixed(3)),
          errors,
        });

        sheetRows.push({
          name: entry.name,
          meta: `${entry.kind} · ${patched.stats.elapsedMs.toFixed(0)}ms · ${(visAcc * 100).toFixed(1)}% acc · gvar=${patched.stats.patchedGvar ? "yes" : "no"}`,
          family: probeFamily,
          ttfBase64: Buffer.from(patched.ttf).toString("base64"),
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        results.push({
          id: entry.id,
          name: entry.name,
          kind: entry.kind,
          path: fontPath,
          ok: false,
          patchMs: 0,
          ttfBytes: 0,
          patchedGvar: false,
          upgradedLocaToLong: false,
          checksumsOk: false,
          gvarOk: false,
          visibleCharAccuracy: 0,
          tokenAccuracy: 0,
          monospaceViolations: 0,
          chromeOtsOk: false,
          chromeDarkProbeOk: false,
          chromeLightProbeOk: false,
          widthDriftPx: 0,
          errors: [msg],
        });
      }
    }

    // Tier 3: Negative fixture verification
    for (const neg of manifest.negativeFixtures) {
      if (!existsSync(neg.localPath)) {
        continue;
      }
      const raw = new Uint8Array(readFileSync(neg.localPath));
      const pattern = new RegExp(neg.expectedErrorPattern, "i");
      try {
        await patchFont(raw, { includeWoff2: false });
        negativeResults.push({
          id: neg.id,
          name: neg.name,
          ok: false,
          errorMessage: "Expected patchFont to reject fixture, but it succeeded",
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        negativeResults.push({
          id: neg.id,
          name: neg.name,
          ok: pattern.test(msg),
          errorMessage: msg,
        });
      }
    }

    // Tier 5: Multi-font visual contact sheet PNG
    if (sheetRows.length > 0) {
      await renderContactSheet(sheetRows, contactSheetPath, page);
    }
  } finally {
    await page.close();
    await close();
  }

  const allPositiveOk = results.length > 0 && results.every((r) => r.ok);
  const allNegativeOk = negativeResults.every((r) => r.ok);
  const overallOk = allPositiveOk && allNegativeOk;

  await writeFile(
    REPORT_PATH,
    `${JSON.stringify({ ok: overallOk, contactSheetPath, fonts: results, negativeFixtures: negativeResults }, null, 2)}\n`,
    "utf8",
  );

  process.stdout.write("\n=== ChromaType Autonomous Corpus Validation ===\n");
  process.stdout.write(
    "| Font | Kind | Patch | Tok Acc | gvar | OTS | Dark RGB | Light RGB | Status |\n",
  );
  process.stdout.write("| --- | --- | ---: | ---: | :---: | :---: | :---: | :---: | :---: |\n");
  for (const r of results) {
    process.stdout.write(
      `| ${r.name} | ${r.kind} | ${r.patchMs}ms | ${r.tokenAccuracy}% | ${r.patchedGvar ? "patched" : "-"} | ${r.chromeOtsOk ? "PASS" : "FAIL"} | ${r.chromeDarkProbeOk ? "PASS" : "FAIL"} | ${r.chromeLightProbeOk ? "PASS" : "FAIL"} | ${r.ok ? "PASS" : "FAIL"} |\n`,
    );
    if (!r.ok) {
      process.stdout.write(`  Errors: ${r.errors.join(" | ")}\n`);
    }
  }
  process.stdout.write("\nNegative fixtures:\n");
  for (const n of negativeResults) {
    process.stdout.write(`  - [${n.ok ? "PASS" : "FAIL"}] ${n.name}: ${n.errorMessage}\n`);
  }
  process.stdout.write(`\nReport: ${REPORT_PATH}\nContact sheet: ${contactSheetPath}\n`);
  return overallOk;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const customSheet = process.argv[2]
    ? resolve(process.cwd(), process.argv[2])
    : DEFAULT_CONTACT_SHEET_PATH;
  const ok = await runCorpusValidation(customSheet);
  process.exitCode = ok ? 0 : 1;
}
