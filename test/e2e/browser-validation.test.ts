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
import { patchFont } from "../../src/index.ts";
import { DEFAULT_WOFF2_PATH, FontShaper } from "../../src/shaper.ts";
import { decompressWoff2 } from "../../src/woff2.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SITE_DIR = resolve(REPO_ROOT, "site");
const JETBRAINS_PATH = resolve(REPO_ROOT, "fonts", "JetBrainsMono-Regular.ttf");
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

  it("packs all 8 languages (calt + ss01..ss07) and passes Chrome OTS + RGB pixel probes on every language", async () => {
    const raw = new Uint8Array(readFileSync(JETBRAINS_PATH));
    const packed = await patchFont(raw, {
      languages: ["typescript", "json", "html", "python", "css", "sql", "bash", "go"],
      includeWoff2: true,
    });
    assert.ok(packed.woff2, "Expected compressed 8-language WOFF2");

    const langProbes = [
      {
        lang: "typescript",
        features: '"calt" 1',
        spans: [
          { line: "const n = 42; // hi", token: "const", expected: "kw" as const },
          { line: "const n = 42; // hi", token: "42", expected: "num" as const },
          { line: "const n = 42; // hi", token: "// hi", expected: "cmt" as const },
        ],
      },
      {
        lang: "json",
        features: '"calt" 0, "ss01" 1',
        spans: [
          { line: '{"ok": true, "n": 42}', token: '"ok"', expected: "str" as const },
          { line: '{"ok": true, "n": 42}', token: "true", expected: "kw" as const },
          { line: '{"ok": true, "n": 42}', token: "42", expected: "num" as const },
        ],
      },
      {
        lang: "html",
        features: '"calt" 0, "ss02" 1',
        spans: [
          { line: '<my-el data-id="1">Don\'t</my-el>', token: "my-el", expected: "kw" as const },
          { line: '<my-el data-id="1">Don\'t</my-el>', token: "data-id", expected: "dec" as const },
          { line: '<my-el data-id="1">Don\'t</my-el>', token: '"1"', expected: "str" as const },
          { line: '<my-el data-id="1">Don\'t</my-el>', token: "Don't", expected: "plain" as const },
        ],
      },
      {
        lang: "python",
        features: '"calt" 0, "ss03" 1',
        spans: [
          {
            line: "@dataclass def run(self) -> int: # ok",
            token: "@dataclass",
            expected: "dec" as const,
          },
          { line: "@dataclass def run(self) -> int: # ok", token: "def", expected: "kw" as const },
          { line: "@dataclass def run(self) -> int: # ok", token: "run", expected: "fn" as const },
          {
            line: "@dataclass def run(self) -> int: # ok",
            token: "int",
            expected: "type" as const,
          },
          {
            line: "@dataclass def run(self) -> int: # ok",
            token: "# ok",
            expected: "cmt" as const,
          },
        ],
      },
      {
        lang: "css",
        features: '"calt" 0, "ss04" 1',
        spans: [
          { line: ".card:hover { color: #79c0ff; }", token: ".card", expected: "type" as const },
          { line: ".card:hover { color: #79c0ff; }", token: ":hover", expected: "dec" as const },
          { line: ".card:hover { color: #79c0ff; }", token: "color", expected: "fn" as const },
          { line: ".card:hover { color: #79c0ff; }", token: "#79c0ff", expected: "num" as const },
        ],
      },
      {
        lang: "sql",
        features: '"calt" 0, "ss05" 1',
        spans: [
          {
            line: "SELECT COUNT(*) FROM t WHERE s = 'it''s';",
            token: "SELECT",
            expected: "kw" as const,
          },
          {
            line: "SELECT COUNT(*) FROM t WHERE s = 'it''s';",
            token: "COUNT",
            expected: "fn" as const,
          },
          {
            line: "SELECT COUNT(*) FROM t WHERE s = 'it''s';",
            token: "'it''s'",
            expected: "str" as const,
          },
        ],
      },
      {
        lang: "bash",
        features: '"calt" 0, "ss06" 1',
        spans: [
          { line: 'export X="hi $USER" # cmt', token: "export", expected: "kw" as const },
          { line: 'export X="hi $USER" # cmt', token: '"hi', expected: "str" as const },
          { line: 'export X="hi $USER" # cmt', token: "# cmt", expected: "cmt" as const },
        ],
      },
      {
        lang: "go",
        features: '"calt" 0, "ss07" 1',
        spans: [
          {
            line: 'func main() { n := 0x1p-2; fmt.Println("ok") } // hi',
            token: "func",
            expected: "kw" as const,
          },
          {
            line: 'func main() { n := 0x1p-2; fmt.Println("ok") } // hi',
            token: "0x1p-2",
            expected: "num" as const,
          },
          {
            line: 'func main() { n := 0x1p-2; fmt.Println("ok") } // hi',
            token: "Println",
            expected: "fn" as const,
          },
          {
            line: 'func main() { n := 0x1p-2; fmt.Println("ok") } // hi',
            token: '"ok"',
            expected: "str" as const,
          },
          {
            line: 'func main() { n := 0x1p-2; fmt.Println("ok") } // hi',
            token: "// hi",
            expected: "cmt" as const,
          },
        ],
      },
    ];

    const page = await context.newPage();
    try {
      for (const spec of langProbes) {
        const probe = await runCanvasColorProbe({
          page,
          fontBytes: packed.woff2,
          fontFamily: `All8_${spec.lang}`,
          fontFeatureSettings: spec.features,
          spans: spec.spans,
        });
        assert.deepEqual(
          probe.otsErrors,
          [],
          `[${spec.lang}] OTS errors: ${probe.otsErrors.join("; ")}`,
        );
        assert.ok(probe.widthDriftPx < 0.5, `[${spec.lang}] width drift ${probe.widthDriftPx}px`);
        assert.deepEqual(
          probe.darkChecks.filter((c) => !c.ok),
          [],
          `[${spec.lang}] Dark probe failed: ${JSON.stringify(probe.darkChecks.filter((c) => !c.ok))}`,
        );
        assert.deepEqual(
          probe.lightChecks.filter((c) => !c.ok),
          [],
          `[${spec.lang}] Light probe failed: ${JSON.stringify(probe.lightChecks.filter((c) => !c.ok))}`,
        );
      }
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

      // Wait for auto-loaded demo font (JetBrains Mono) to compile in Web Worker
      await page.waitForFunction(
        () => document.querySelector("#studio-stage")?.getAttribute("data-build-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      const buildMs = Number(
        (await page.locator("#studio-stage").getAttribute("data-build-ms")) ?? "9999",
      );
      assert.ok(buildMs < 500, `Demo compile took ${buildMs}ms (expected < 500ms)`);

      // Verify clean UI invariants: Light chrome + Dark editor default, compile timing, X-ray toggle, More? popover, zero Keynote focus
      assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
      assert.equal(await page.locator("#specimen-shell").getAttribute("data-view"), "dark");
      const compileText = (await page.locator("#compile-indicator").textContent()) ?? "";
      assert.match(compileText, /Patched in \d+ ms/);
      const bodyText = (await page.locator("body").textContent()) ?? "";
      assert.ok(!bodyText.includes("Monospace ✓"), "Monospace ✓ badge should be removed");
      assert.ok(!bodyText.includes("Keynote"), "Keynote focus should be removed");
      assert.equal(await page.locator('input[type="color"]').count(), 0);
      assert.ok(bodyText.includes("Heikki Lotvonen"), "Footer should credit Heikki Lotvonen");

      // Verify X-ray Syntax toggle flips font-feature-settings to "calt" 0 without recompiling
      await page.locator("#syntax-toggle-btn").click();
      assert.equal(await page.locator("#syntax-toggle-btn").getAttribute("aria-pressed"), "false");
      assert.equal(
        await page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--preview-features").trim(),
        ),
        '"calt" 0',
      );
      await page.locator("#syntax-toggle-btn").click();
      assert.equal(await page.locator("#syntax-toggle-btn").getAttribute("aria-pressed"), "true");

      // Verify Light / Dark specimen toggle works cleanly without changing page chrome
      await page.locator("#view-light-btn").click();
      assert.equal(await page.locator("#specimen-shell").getAttribute("data-view"), "light");
      assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
      await page.locator("#view-dark-btn").click();
      assert.equal(await page.locator("#specimen-shell").getAttribute("data-view"), "dark");

      // Verify "More?" theme popover opens and closes cleanly
      await page.locator("#theme-more-btn").click();
      assert.equal(await page.locator("#theme-more-popover").isVisible(), true);
      await page.keyboard.press("Escape");

      // Verify live <textarea> editing in single-pane stage
      await page.locator("#editor").fill("const liveTest = 123; // editable");
      assert.equal(await page.locator("#editor").inputValue(), "const liveTest = 123; // editable");

      // Switch preset font (Fira Code) and verify compile completes cleanly
      await page.locator('[data-font-preset="fira-code"]').click();
      await page.waitForFunction(
        () =>
          document.querySelector('[data-font-preset="fira-code"]')?.getAttribute("aria-pressed") ===
            "true" &&
          document.querySelector("#studio-stage")?.getAttribute("data-build-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      // Verify shopping-cart "+" packs JSON as ss01 + immediate concurrent Download .woff2 (COV-R2)
      const dlJson1Promise = page.waitForEvent("download", { timeout: 20_000 });
      await page.locator('[data-lang-cart="json"]').click();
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

      // Verify tooltips explain calt and ss01
      const jsonTagTitle =
        (await page.locator('[data-lang-option="json"] .lang-pill-tag').getAttribute("title")) ??
        "";
      assert.match(jsonTagTitle, /ss01/i);

      // Verify 2-row Download CTA displays Chroma'd label + family name (non-renameable)
      assert.equal(await page.locator("#family-name-input").count(), 0);
      assert.match(
        (await page.locator("#download-woff2-label").textContent()) ?? "",
        /Download Chroma’d \.woff2/,
      );
      assert.equal(
        (await page.locator("#download-family-label").textContent()) ?? "",
        "Fira Code Chroma",
      );

      // Verify split download menu .ttf downloads fresh nameID 1 for active preset
      await page.locator("#download-menu-trigger").click({ timeout: 5_000 });
      await page.waitForFunction(
        () => document.querySelector("#download-menu")?.matches(":popover-open") === true,
        undefined,
        { timeout: 5_000 },
      );
      const dlTtfPromise = page.waitForEvent("download", { timeout: 20_000 });
      await page.locator("#download-ttf-btn").click({ timeout: 5_000 });
      const dlTtf = await dlTtfPromise;
      const dlTtfPath = await dlTtf.path();
      assert.ok(dlTtfPath);
      const dlTtfBytes = new Uint8Array(await readFile(dlTtfPath));
      assert.equal(
        Buffer.from(dlTtfBytes).includes(Buffer.from("Fira Code Chroma", "utf16le")) ||
          Buffer.from(dlTtfBytes).includes(Buffer.from("Fira Code Chroma", "latin1")) ||
          Buffer.from(dlTtfBytes).includes(
            Buffer.from(Array.from("Fira Code Chroma").flatMap((c) => [0, c.charCodeAt(0)])),
          ),
        true,
        "Downloaded .ttf must contain active preset family name",
      );

      // Verify always-visible Usage CSS card keeps primary calt enabled and stays on its dedicated CSS font
      assert.equal(await page.locator("#css-drawer").isVisible(), true);
      await page.waitForFunction(
        () => {
          const el = document.querySelector("#css-embed-code");
          return el !== null && /ChromaTypeUiCss/.test(getComputedStyle(el).fontFamily);
        },
        undefined,
        { timeout: 5_000 },
      );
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

      // Regression: packing CSS as secondary (ss01) or switching primary language + baking non-CSS langs
      // must never leak ChromaTypeLive_ into #css-embed-code or break CSS highlighting.
      await page.locator('[data-lang-cart="css"]').click();
      await page.waitForFunction(
        () => document.querySelector("#studio-stage")?.getAttribute("data-build-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );
      const cssFontWhenPacked = await page.evaluate(() => {
        const el = document.querySelector("#css-embed-code");
        return el ? getComputedStyle(el).fontFamily : "";
      });
      assert.match(
        cssFontWhenPacked,
        /ChromaTypeUiCss/,
        `#css-embed-code must keep dedicated ChromaTypeUiCss font when CSS is packed (got: ${cssFontWhenPacked})`,
      );

      // Switch primary to Python and bake SQL + Bash (no CSS); verify #css-embed-code renders real CSS colors
      await page.locator('[data-lang-select="python"]').click();
      await page.locator('[data-lang-cart="sql"]').click();
      await page.locator('[data-lang-cart="bash"]').click();
      await page.waitForFunction(
        () => {
          const el = document.querySelector("#css-embed-code");
          return (
            document.querySelector("#studio-stage")?.getAttribute("data-build-state") === "ready" &&
            el !== null &&
            /ChromaTypeUiCss/.test(getComputedStyle(el).fontFamily)
          );
        },
        undefined,
        { timeout: 10_000 },
      );
      const cssEl = page.locator("#css-embed-code");
      await cssEl.scrollIntoViewIfNeeded();
      const cssDrawerPng = decodePng(await page.locator("#css-drawer").screenshot());
      const tokenBoxes = await page.evaluate(() => {
        const drawerEl = document.querySelector("#css-drawer");
        const code = document.querySelector("#css-embed-code");
        if (!drawerEl || !code) {
          throw new Error("Missing #css-drawer or #css-embed-code");
        }
        const drawer = drawerEl.getBoundingClientRect();
        const textNode = code.firstChild;
        if (!(textNode instanceof Text)) {
          throw new Error("Expected Text node inside #css-embed-code");
        }
        const text = textNode.data;
        const boxFor = (needle: string) => {
          const idx = text.indexOf(needle);
          const range = document.createRange();
          range.setStart(textNode, idx);
          range.setEnd(textNode, idx + needle.length);
          const r = range.getBoundingClientRect();
          return {
            x: Math.round(r.left - drawer.left),
            y: Math.round(r.top - drawer.top),
            width: Math.round(r.width),
            height: Math.round(r.height),
          };
        };
        return { atRule: boxFor("@font-face"), prop: boxFor("font-family") };
      });
      const defaultPreset = getThemePreset("default");
      const atRuleSample = sampleBoxInkRgb(cssDrawerPng, tokenBoxes.atRule, defaultPreset.lightBg);
      const propSample = sampleBoxInkRgb(cssDrawerPng, tokenBoxes.prop, defaultPreset.lightBg);
      const atRuleMatch = classifyRgb(atRuleSample.rgb, defaultPreset.light, defaultPreset.lightFg);
      const propMatch = classifyRgb(propSample.rgb, defaultPreset.light, defaultPreset.lightFg);
      assert.equal(
        atRuleMatch.bucket,
        "kw",
        `@font-face in #css-embed-code should render as CSS kw, got ${atRuleMatch.bucket}`,
      );
      assert.equal(
        propMatch.bucket,
        "fn",
        `font-family in #css-embed-code should render as CSS fn, got ${propMatch.bucket}`,
      );

      // Switch preview back to TypeScript and test Tokyo Night preset + immediate concurrent Download .woff2
      await page.locator('[data-lang-select="typescript"]').click();
      const raceDownloadPromise = page.waitForEvent("download", { timeout: 20_000 });
      await page.locator('[data-preset="tokyo-night"]').click();
      await page.locator("#download-woff2-btn").click();
      await raceDownloadPromise;
      await page.waitForFunction(
        () => document.querySelector("#studio-stage")?.getAttribute("data-build-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      // Upload a real .ttf font (DejaVu Sans Mono)
      if (existsSync(DEJAVU_PATH)) {
        await page.locator("#font-file-input").setInputFiles(DEJAVU_PATH);
        await page.waitForFunction(
          () =>
            (document.querySelector("#dropzone-headline")?.textContent ?? "").includes(
              "DejaVuSansMono.ttf",
            ),
          undefined,
          { timeout: 10_000 },
        );
      }

      // Upload a real .woff2 font (dist/chromatype.woff2)
      await page.locator("#font-file-input").setInputFiles(DEFAULT_WOFF2_PATH);
      await page.waitForFunction(
        () =>
          (document.querySelector("#dropzone-subline")?.textContent ?? "").includes("WOFF2") &&
          document.querySelector("#studio-stage")?.getAttribute("data-build-state") === "ready",
        undefined,
        { timeout: 10_000 },
      );

      // Upload a CFF .otf font -> shows inline alert, preserves active metadata, and COV-R3: clears automatically on next compile
      if (existsSync(INCONSOLATA_OTF_PATH)) {
        const prevHeadline = (await page.locator("#dropzone-headline").textContent()) ?? "";
        await page.locator("#font-file-input").setInputFiles(INCONSOLATA_OTF_PATH);
        await page.waitForFunction(
          () => !document.querySelector<HTMLElement>("#dropzone-error")?.hidden,
          undefined,
          { timeout: 5_000 },
        );
        const errText = (await page.locator("#dropzone-error-text").textContent()) ?? "";
        assert.match(errText, /CFF \(\.otf\)/i);
        assert.equal(await page.locator("#dropzone-headline").textContent(), prevHeadline);
      }

      // Switch to Catppuccin (and COV-R3: clears any stale dropzone alert cleanly without clicking Dismiss)
      await page.locator('[data-preset="catppuccin"]').click();
      await page.waitForFunction(
        () =>
          document.querySelector("#studio-stage")?.getAttribute("data-build-state") === "ready" &&
          document.querySelector<HTMLElement>("#dropzone-error")?.hidden === true,
        undefined,
        { timeout: 10_000 },
      );

      // Download .woff2 and verify the blob is a valid wOF2 with Catppuccin palette that shapes in HarfBuzz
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
      assert.equal(
        shaper.getCpalTable().palettes[0]?.[2]?.hex,
        getThemePreset("catppuccin").dark.kw,
      );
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
