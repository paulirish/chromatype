import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import type { BrowserContext } from "playwright-core";
import {
  classifyRgb,
  decodePng,
  launchHeadlessChrome,
  runCanvasColorProbe,
  sampleBoxInkRgb,
  startEphemeralServer,
} from "../../scripts/chrome-probe.ts";
import { getThemePreset } from "../../src/grammar/themes.ts";
import { DEFAULT_WOFF2_PATH, FontShaper } from "../../src/shaper.ts";
import { decompressWoff2 } from "../../src/woff2.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SITE_DIR = resolve(REPO_ROOT, "site");
const DEJAVU_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf";
const INCONSOLATA_OTF_PATH = "/usr/share/fonts/truetype/inconsolata/Inconsolata.otf";

const MIME_TYPES: ReadonlyMap<string, string> = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".ttf", "font/ttf"],
  [".woff2", "font/woff2"],
  [".json", "application/json"],
]);

describe("Headless Chrome E2E validation (OTS, Canvas RGB Probe, Live <textarea>, Static Web App)", () => {
  let context: BrowserContext;
  let closeBrowser: () => Promise<void>;

  before(async () => {
    const launched = await launchHeadlessChrome();
    context = launched.context;
    closeBrowser = launched.close;
  });

  after(async () => {
    await closeBrowser();
  });

  it("passes Chrome OTS decode and Canvas 2D RGB pixel probe in both Dark and Light palettes", async () => {
    const page = await context.newPage();
    try {
      const woff2Bytes = new Uint8Array(readFileSync(DEFAULT_WOFF2_PATH));
      const probe = await runCanvasColorProbe({
        page,
        fontBytes: woff2Bytes,
        fontFamily: "TSFontProbe",
      });

      assert.deepEqual(probe.otsErrors, [], `Chrome OTS errors: ${probe.otsErrors.join("; ")}`);
      assert.ok(
        probe.widthDriftPx < 0.5,
        `Monospace width drift too high: ${probe.widthDriftPx.toFixed(3)}px`,
      );
      assert.deepEqual(
        probe.darkChecks.filter((c) => !c.ok),
        [],
        `Dark palette RGB probe failures: ${JSON.stringify(probe.darkChecks.filter((c) => !c.ok))}`,
      );
      assert.deepEqual(
        probe.lightChecks.filter((c) => !c.ok),
        [],
        `Light palette RGB probe failures: ${JSON.stringify(probe.lightChecks.filter((c) => !c.ok))}`,
      );
      assert.equal(probe.ok, true);
    } finally {
      await page.close();
    }
  });

  it("highlights live keystroke-by-keystroke typing inside a native <textarea> with 0px width drift", async () => {
    const page = await context.newPage();
    try {
      const woff2Base64 = readFileSync(DEFAULT_WOFF2_PATH).toString("base64");
      const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { margin: 0; padding: 20px; background: #0d1117; }
  textarea {
    display: block;
    width: 900px;
    height: 100px;
    padding: 16px;
    border: 0;
    outline: none;
    background: #0d1117;
    color: #e6edf3;
    caret-color: transparent;
    font-family: "LiveTestFont", monospace;
    font-size: 24px;
    line-height: 36px;
    font-palette: dark;
    font-feature-settings: "calt" 1;
    white-space: pre;
  }
</style>
</head>
<body>
  <textarea id="ta" spellcheck="false"></textarea>
</body>
</html>`;
      await page.setContent(html, { waitUntil: "load" });

      const metrics = await page.evaluate(async (b64) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) {
          bytes[i] = bin.charCodeAt(i);
        }
        const face = new FontFace("LiveTestFont", bytes);
        await face.load();
        document.fonts.add(face);
        await document.fonts.ready;

        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error("No 2d ctx");
        }
        ctx.font = '24px "LiveTestFont", monospace';
        const cellWidth = ctx.measureText("M").width;

        const span = document.createElement("span");
        span.style.fontFamily = '"LiveTestFont", monospace';
        span.style.fontSize = "24px";
        span.style.whiteSpace = "pre";
        span.textContent = "const = 'https://a.b'; // 'hi'";
        document.body.append(span);
        span.style.fontFeatureSettings = '"calt" 0';
        const widthOff = span.getBoundingClientRect().width;
        span.style.fontFeatureSettings = '"calt" 1';
        const widthOn = span.getBoundingClientRect().width;

        return { cellWidth, widthDrift: Math.abs(widthOn - widthOff) };
      }, woff2Base64);

      assert.ok(
        metrics.widthDrift < 0.01,
        `Expected 0.0px calt width drift, got ${metrics.widthDrift}px`,
      );

      const darkPalette = getThemePreset("default").dark;
      const ta = page.locator("#ta");
      await ta.click();

      const sampleSpanBucket = async (startCol: number, length: number) => {
        const png = decodePng(new Uint8Array(await ta.screenshot({ type: "png" })));
        const sample = sampleBoxInkRgb(
          png,
          {
            x: 16 + startCol * metrics.cellWidth,
            y: 14,
            width: length * metrics.cellWidth,
            height: 36,
          },
          "#0d1117",
        );
        return classifyRgb(sample.rgb, darkPalette, "#e6edf3");
      };

      // 1. Type "cons" -> plain identifier
      await page.keyboard.type("cons");
      const consColor = await sampleSpanBucket(0, 4);
      assert.equal(
        consColor.bucket,
        "plain",
        `Expected 'cons' to be plain, got ${consColor.bucket}`,
      );

      // 2. Type "t" -> "const" snaps to keyword (.kw)
      await page.keyboard.type("t");
      const constColor = await sampleSpanBucket(0, 5);
      assert.equal(constColor.bucket, "kw", `Expected 'const' to be kw, got ${constColor.bucket}`);

      // 3. Type "x" -> "constx" reverts to plain
      await page.keyboard.type("x");
      const constxColor = await sampleSpanBucket(0, 6);
      assert.equal(
        constxColor.bucket,
        "plain",
        `Expected 'constx' to revert to plain, got ${constxColor.bucket}`,
      );

      // 4. Press Backspace -> "const" snaps back to keyword (.kw)
      await page.keyboard.press("Backspace");
      const restoredColor = await sampleSpanBucket(0, 5);
      assert.equal(
        restoredColor.bucket,
        "kw",
        `Expected Backspace to restore 'const' to kw, got ${restoredColor.bucket}`,
      );

      // 5. Complete line with string, operator, and comment
      const suffix = " = 'https://a.b'; // 'hi'";
      await page.keyboard.type(suffix);
      const fullLine = `const${suffix}`;

      const strStart = fullLine.indexOf("'https://a.b'");
      const strColor = await sampleSpanBucket(strStart, "'https://a.b'".length);
      assert.equal(
        strColor.bucket,
        "str",
        `Expected string literal to be str, got ${strColor.bucket}`,
      );

      const cmtStart = fullLine.indexOf("// 'hi'");
      const cmtColor = await sampleSpanBucket(cmtStart, "// 'hi'".length);
      assert.equal(cmtColor.bucket, "cmt", `Expected comment to be cmt, got ${cmtColor.bucket}`);
    } finally {
      await page.close();
    }
  });

  it("runs the static web app end-to-end: <500ms auto-demo, multi-lang, palette, upload, and .woff2 download", async () => {
    assert.ok(existsSync(join(SITE_DIR, "index.html")), 'Run "pnpm run build" before test:e2e');

    const { url, close } = await startEphemeralServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const fullPath = resolve(SITE_DIR, rel);
      if (!fullPath.startsWith(SITE_DIR) || !existsSync(fullPath)) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const mime = MIME_TYPES.get(extname(fullPath)) ?? "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime });
      res.end(readFileSync(fullPath));
    });

    const page = await context.newPage();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });

      // Wait for auto-loaded demo font to compile in Web Worker
      await page.waitForFunction(
        () => document.querySelector("#compile-dot")?.getAttribute("data-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      const statusText = (await page.locator("#compile-status").textContent()) ?? "";
      const msMatch = statusText.match(/Built in (\d+) ms/);
      assert.ok(msMatch, `Unexpected compile status: "${statusText}"`);
      const buildMs = Number(msMatch[1]);
      assert.ok(buildMs < 500, `Demo compile took ${buildMs}ms (expected < 500ms)`);

      // Verify synced live <textarea> editing
      await page.locator("#editor-dark").fill("const liveTest = 123; // synced");
      const lightVal = await page.locator("#editor-light").inputValue();
      assert.equal(lightVal, "const liveTest = 123; // synced");

      // Verify multi-language packing (JSON ss01) + immediate concurrent Download .woff2 does NOT poison cache
      const dlJson1Promise = page.waitForEvent("download", { timeout: 20_000 });
      await page.locator("#lang-json-checkbox").check();
      await page.locator("#download-woff2-btn").click();
      const dlJson1 = await dlJson1Promise;
      const dlJson1Path = await dlJson1.path();
      assert.ok(dlJson1Path);
      const dlJson1Ttf = await decompressWoff2(new Uint8Array(await readFile(dlJson1Path)));
      const dlJson1Shaper = FontShaper.fromBytes(dlJson1Ttf, "dl-json-1");
      assert.deepEqual(
        dlJson1Shaper.getGsubHeader().featureTags,
        ["calt", "ss01"],
        "Concurrent WOFF2 download while JSON compile is in-flight must include ss01",
      );
      await page.waitForFunction(
        () => (document.querySelector("#lang-pack-summary")?.textContent ?? "").includes("ss01"),
        undefined,
        { timeout: 10_000 },
      );
      const readout = (await page.locator("#active-feature-readout").textContent()) ?? "";
      assert.ok(readout.includes('"ss01" 1'), `Expected ss01 feature readout, got "${readout}"`);

      // Verify Embed CSS keeps primary calt enabled globally, escapes quotes, and matches empty-name fallback ("TS Font")
      const embedCssJson = (await page.locator("#css-embed-code").textContent()) ?? "";
      assert.match(
        embedCssJson,
        /pre, code, textarea \{[\s\S]*font-feature-settings: "calt" 1;/,
        `Embed CSS should keep primary calt enabled globally:\n${embedCssJson}`,
      );
      assert.match(
        embedCssJson,
        /code\.lang-json \{[\s\S]*font-feature-settings: "calt" 0, "ss01" 1;/,
      );
      await page.locator("#family-name-input").fill("");
      const embedCssEmpty = (await page.locator("#css-embed-code").textContent()) ?? "";
      assert.ok(
        embedCssEmpty.includes('font-family: "TS Font";') &&
          embedCssEmpty.includes('src: url("./ts-font.woff2") format("woff2");'),
        `Cleared family name must consistently fall back to "TS Font" / "./ts-font.woff2":\n${embedCssEmpty}`,
      );
      await page.locator("#family-name-input").fill('My "Quoted" Font');
      const embedCssQuoted = (await page.locator("#css-embed-code").textContent()) ?? "";
      assert.ok(
        embedCssQuoted.includes('font-family: "My \\"Quoted\\" Font";'),
        `Expected escaped quotes in Embed CSS, got:\n${embedCssQuoted}`,
      );
      await page.locator("#family-name-input").fill("JetBrains Mono TS");
      await page.waitForFunction(
        () => document.querySelector("#compile-dot")?.getAttribute("data-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      // Switch back to TypeScript tab and test Owl preset + immediate concurrent Download .woff2 click
      await page.locator('[data-lang-tab="typescript"]').click();
      const raceDownloadPromise = page.waitForEvent("download", { timeout: 20_000 });
      await page.locator('[data-preset="owl"]').click();
      await page.locator("#download-woff2-btn").click();
      await raceDownloadPromise;
      await page.waitForFunction(
        () => document.querySelector("#compile-dot")?.getAttribute("data-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      const kwHexInput = page.locator('input[aria-label="Keyword dark hex color"]');
      await kwHexInput.fill("#ff66aa");
      await page.waitForFunction(
        () => document.querySelector("#compile-dot")?.getAttribute("data-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      // Upload a real .ttf font (DejaVu Sans Mono)
      if (existsSync(DEJAVU_PATH)) {
        await page.locator("#font-file-input").setInputFiles(DEJAVU_PATH);
        await page.waitForFunction(
          () =>
            (document.querySelector("#dropzone-subline")?.textContent ?? "").includes(
              "DejaVu Sans Mono",
            ),
          undefined,
          { timeout: 10_000 },
        );
      }

      // Upload a real .woff2 font (dist/ts-font.woff2)
      await page.locator("#font-file-input").setInputFiles(DEFAULT_WOFF2_PATH);
      await page.waitForFunction(
        () => (document.querySelector("#font-format-pill")?.textContent ?? "").includes("WOFF2"),
        undefined,
        { timeout: 10_000 },
      );

      // Upload a CFF .otf font -> must show actionable alert while preserving active font metadata & restoring status on Dismiss
      if (existsSync(INCONSOLATA_OTF_PATH)) {
        const prevHeadline = (await page.locator("#dropzone-headline").textContent()) ?? "";
        const prevSubline = (await page.locator("#dropzone-subline").textContent()) ?? "";
        await page.locator("#font-file-input").setInputFiles(INCONSOLATA_OTF_PATH);
        await page.waitForFunction(
          () => !document.querySelector<HTMLElement>("#dropzone-error")?.hidden,
          undefined,
          { timeout: 5_000 },
        );
        const errText = (await page.locator("#dropzone-error-text").textContent()) ?? "";
        assert.match(errText, /CFF \(\.otf\)/i);
        assert.equal(await page.locator("#dropzone-headline").textContent(), prevHeadline);
        assert.equal(await page.locator("#dropzone-subline").textContent(), prevSubline);
        await page.locator("#dismiss-error-btn").click();
        assert.equal(await page.locator("#compile-dot").getAttribute("data-state"), "ready");
        assert.match(
          (await page.locator("#compile-status").textContent()) ?? "",
          /Built in \d+ ms/,
        );
      }

      // Download .woff2 and verify the blob is a valid wOF2 that shapes in HarfBuzz
      const downloadPromise = page.waitForEvent("download", { timeout: 20_000 });
      await page.locator("#download-woff2-btn").click();
      const download = await downloadPromise;
      const downloadPath = await download.path();
      assert.ok(downloadPath, "Download produced no file path");
      const downloadedBytes = new Uint8Array(await readFile(downloadPath));
      assert.equal(
        Buffer.from(downloadedBytes.subarray(0, 4)).toString("ascii"),
        "wOF2",
        "Downloaded file does not have wOF2 signature",
      );

      const ttfFromDownload = await decompressWoff2(downloadedBytes);
      const shaper = FontShaper.fromBytes(ttfFromDownload, "downloaded-woff2");
      assert.equal(shaper.getCpalTable().palettes[0]?.[2]?.hex, "#ff66aa");
      const shaped = shaper.shape("const x = 42;");
      assert.deepEqual(
        shaped.slice(0, 5).map((c) => c.bucket),
        ["kw", "kw", "kw", "kw", "kw"],
      );

      assert.deepEqual(pageErrors, [], `Web app uncaught page errors: ${pageErrors.join("; ")}`);
      assert.deepEqual(consoleErrors, [], `Web app console errors: ${consoleErrors.join("; ")}`);
    } finally {
      await page.close();
      await close();
    }
  });
});
