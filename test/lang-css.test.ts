import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { CSS_GRAMMAR } from "../src/grammar/languages/css.ts";
import { patchFont } from "../src/index.ts";
import { FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";

const JETBRAINS_PATH = new URL("../fonts/JetBrainsMono-Regular.ttf", import.meta.url);
const baseFontBytes = new Uint8Array(readFileSync(JETBRAINS_PATH));

const patchedSingle = await patchFont(baseFontBytes, {
  languages: [CSS_GRAMMAR],
  includeWoff2: false,
});
const shaper = FontShaper.fromBytes(patchedSingle.ttf, "css-single");

function bucketOf(line: string, substr: string, features?: readonly string[]): ColorBucket {
  const idx = line.indexOf(substr);
  assert.notEqual(idx, -1, `substring ${JSON.stringify(substr)} not found in ${line}`);
  const shaped = shaper.shape(line, features);
  const buckets = new Set(
    shaped
      .slice(idx, idx + substr.length)
      .filter((c) => c.char !== " " && c.char !== "\t")
      .map((c) => c.bucket),
  );
  assert.equal(
    buckets.size,
    1,
    `expected uniform bucket for ${JSON.stringify(substr)} in ${JSON.stringify(line)}, got ${[...buckets].join(",")}`,
  );
  return [...buckets][0] ?? "plain";
}

describe("CSS OpenType shaping", () => {
  test("highlights /* ... */ comments and quoted strings without cross-leaking", () => {
    const comment = `/* Adversarial inline comment with #fff, 12px, and "quotes" */`;
    assert.equal(bucketOf(comment, comment), "cmt");

    const strWithComment = `content: "url(/* not a comment */) 'single' \\"escaped\\"";`;
    assert.equal(bucketOf(strWithComment, "content"), "fn");
    assert.equal(bucketOf(strWithComment, "url(/*"), "str");
    assert.equal(
      bucketOf(strWithComment, `"url(/* not a comment */) 'single' \\"escaped\\""`),
      "str",
    );

    const singleStr = `background: 'it\\'s /* fine */';`;
    assert.equal(bucketOf(singleStr, `'it\\'s /* fine */'`), "str");
  });

  test("highlights at-rules, query keywords, and !important", () => {
    assert.equal(bucketOf("@layer reset, tokens;", "@layer"), "kw");
    assert.equal(bucketOf("@layer reset, tokens;", "reset"), "plain");
    assert.equal(bucketOf('@import url("mono.css");', "@import"), "kw");
    assert.equal(bucketOf('@import url("mono.css");', "url"), "dec");

    const media =
      "@media only screen and (prefers-color-scheme: light) or (not (min-width: 768px)) {";
    assert.equal(bucketOf(media, "@media"), "kw");
    assert.equal(bucketOf(media, "only"), "kw");
    assert.equal(bucketOf(media, "screen"), "plain");
    assert.equal(bucketOf(media, "and"), "kw");
    assert.equal(bucketOf(media, "prefers-color-scheme"), "fn");
    assert.equal(bucketOf(media, " or "), "kw");
    assert.equal(bucketOf(media, "not"), "kw");
    assert.equal(bucketOf(media, "min-width"), "fn");
    assert.equal(bucketOf(media, "768px"), "num");

    const imp = "z-index: 10 !important;";
    assert.equal(bucketOf(imp, "z-index"), "fn");
    assert.equal(bucketOf(imp, "10"), "num");
    assert.equal(bucketOf(imp, "!important"), "kw");
  });

  test("keeps custom properties plain and highlights properties and functions", () => {
    const decl = "--bg-canvas: oklch(18% 0.015 260);";
    assert.equal(bucketOf(decl, "--bg-canvas"), "plain");
    assert.equal(bucketOf(decl, ":"), "op");
    assert.equal(bucketOf(decl, "oklch"), "dec");
    assert.equal(bucketOf(decl, "18%"), "num");
    assert.equal(bucketOf(decl, "0.015"), "num");

    const usage = "background-color: light-dark(var(--fg-primary), #e6edf3);";
    assert.equal(bucketOf(usage, "background-color"), "fn");
    assert.equal(bucketOf(usage, "light-dark"), "dec");
    assert.equal(bucketOf(usage, "var"), "dec");
    assert.equal(bucketOf(usage, "--fg-primary"), "plain");
    assert.equal(bucketOf(usage, "#e6edf3"), "num");

    const vendor = "-webkit-transform: translateX(-5px) translateY(-.5rem);";
    assert.equal(bucketOf(vendor, "-webkit-transform"), "fn");
    assert.equal(bucketOf(vendor, "translateX"), "dec");
    assert.equal(bucketOf(vendor, "-5px"), "num");
    assert.equal(bucketOf(vendor, "-.5rem"), "num");
  });

  test("distinguishes hex colors from ID selectors and highlights class, pseudo, and attr selectors", () => {
    assert.equal(bucketOf("#app-shell {", "#app-shell"), "type");
    assert.equal(bucketOf("#fade-in {", "#fade-in"), "type");
    assert.equal(bucketOf("#fff {", "#fff"), "type");
    assert.equal(bucketOf("color: #fff;", "#fff"), "num");
    assert.equal(bucketOf("outline: 2px solid #79c0ff;", "#79c0ff"), "num");
    assert.equal(bucketOf("background-color: #388bfd44;", "#388bfd44"), "num");

    const sel = '.btn--primary:hover, .lang-chip[data-active="true"]:not(:disabled)::before {';
    assert.equal(bucketOf(sel, ".btn--primary"), "type");
    assert.equal(bucketOf(sel, ":hover"), "dec");
    assert.equal(bucketOf(sel, ".lang-chip"), "type");
    assert.equal(bucketOf(sel, "["), "op");
    assert.equal(bucketOf(sel, "data-active"), "dec");
    assert.equal(bucketOf(sel, "="), "op");
    assert.equal(bucketOf(sel, '"true"'), "str");
    assert.equal(bucketOf(sel, "]"), "op");
    assert.equal(bucketOf(sel, ":not"), "dec");
    assert.equal(bucketOf(sel, ":disabled"), "dec");
    assert.equal(bucketOf(sel, "::before"), "dec");
    assert.equal(bucketOf(":root {", ":root"), "dec");
  });

  test("highlights numbers with CSS units without coloring digits inside identifiers", () => {
    const units = "gap: clamp(1.25rem, 2vw, 100dvh);";
    assert.equal(bucketOf(units, "1.25rem"), "num");
    assert.equal(bucketOf(units, "2vw"), "num");
    assert.equal(bucketOf(units, "100dvh"), "num");

    const more = "transition: transform 150ms cubic-bezier(0.2, 0, 0, 1) 0.2s;";
    assert.equal(bucketOf(more, "150ms"), "num");
    assert.equal(bucketOf(more, "0.2s"), "num");

    const calc = "width: calc(100% - 2rem);";
    assert.equal(bucketOf(calc, "100%"), "num");
    assert.equal(bucketOf(calc, " - "), "op");
    assert.equal(bucketOf(calc, "2rem"), "num");

    const nonNum = ".col-2 > h1 + div { grid-template-columns: 340px minmax(0, 1fr); }";
    assert.equal(bucketOf(nonNum, ".col-2"), "type");
    assert.equal(bucketOf(nonNum, "h1"), "kw");
    assert.equal(bucketOf(nonNum, "div"), "kw");
    assert.equal(bucketOf(nonNum, "340px"), "num");
    assert.equal(bucketOf(nonNum, "1fr"), "num");

    const multiDigitIdent = "grid-area: a11y; animation-name: foo12;";
    assert.equal(bucketOf(multiDigitIdent, "a11y"), "plain");
    assert.equal(bucketOf(multiDigitIdent, "foo12"), "plain");
  });

  test("highlights HTML tag selectors (including descendants) only outside property values", () => {
    const tags = "pre.specimen-code > code, body, a:hover, input[hidden] {";
    assert.equal(bucketOf(tags, "pre"), "kw");
    assert.equal(bucketOf(tags, ".specimen-code"), "type");
    assert.equal(bucketOf(tags, ">"), "op");
    assert.equal(bucketOf(tags, " code"), "kw");
    assert.equal(bucketOf(tags, "body"), "kw");
    assert.equal(bucketOf(tags, "a"), "kw");
    assert.equal(bucketOf(tags, ":hover"), "dec");
    assert.equal(bucketOf(tags, "input"), "kw");
    assert.equal(bucketOf(tags, "hidden"), "dec");

    const ulLi = "ul li { list-style: none; }";
    assert.equal(bucketOf(ulLi, "ul"), "kw");
    assert.equal(bucketOf(ulLi, "li"), "kw");

    const divP = "div p { margin: 0; }";
    assert.equal(bucketOf(divP, "div"), "kw");
    assert.equal(bucketOf(divP, "p"), "kw");

    const navA = "nav a { color: inherit; }";
    assert.equal(bucketOf(navA, "nav"), "kw");
    assert.equal(bucketOf(navA, "a"), "kw");

    const pA = "p a { text-decoration: underline; }";
    assert.equal(bucketOf(pA, "p"), "kw");
    assert.equal(bucketOf(pA, " a"), "kw");

    const articleH2 = "article h2 { font-size: 1.5rem; }";
    assert.equal(bucketOf(articleH2, "article"), "kw");
    assert.equal(bucketOf(articleH2, "h2"), "kw");

    const tableCells = "table td, table th { border: 1px solid #333; }";
    assert.equal(bucketOf(tableCells, "table"), "kw");
    assert.equal(bucketOf(tableCells, "td"), "kw");
    assert.equal(bucketOf(tableCells, "th"), "kw");

    assert.equal(bucketOf("display: table;", "table"), "plain");
    assert.equal(bucketOf("grid-area: main;", "main"), "plain");
    assert.equal(bucketOf("white-space: pre;", "pre"), "plain");
    assert.equal(bucketOf("grid-column: span 2;", "span"), "plain");
    assert.equal(bucketOf('content: "table" pre;', '"table"'), "str");
    assert.equal(bucketOf('content: "table" pre;', "pre"), "plain");
    assert.equal(bucketOf("@layer main;", "main"), "plain");
    assert.equal(bucketOf("@keyframes table {", "table"), "plain");
    assert.equal(bucketOf("a:hover { display: table; }", "a"), "kw");
    assert.equal(bucketOf("a:hover { display: table; }", "table"), "plain");
    assert.equal(bucketOf("  var(--grad),", "var"), "dec");
    assert.equal(bucketOf("font-family: -apple-system, sans-serif;", "-apple-system"), "plain");
  });

  test("packs as ss01 alongside typescript with strict monospace widths", async () => {
    const packed = await patchFont(baseFontBytes, {
      languages: ["typescript", CSS_GRAMMAR],
      includeWoff2: false,
    });
    const multiShaper = FontShaper.fromBytes(packed.ttf, "ts+css");
    const cssLine =
      ".btn-primary:hover { background-color: oklch(62% 0.19 255); z-index: 10 !important; }";
    const check = multiShaper.shapeWithMonospaceCheck(cssLine, ["-calt", "+ss01"]);
    assert.equal(check.uniformAdvance, true);
    assert.equal(check.chars[cssLine.indexOf(".btn-primary")]?.bucket, "type");
    assert.equal(check.chars[cssLine.indexOf(":hover")]?.bucket, "dec");
    assert.equal(check.chars[cssLine.indexOf("background-color")]?.bucket, "fn");
    assert.equal(check.chars[cssLine.indexOf("oklch")]?.bucket, "dec");
    assert.equal(check.chars[cssLine.indexOf("62%")]?.bucket, "num");
    assert.equal(check.chars[cssLine.indexOf("!important")]?.bucket, "kw");
  });
});
