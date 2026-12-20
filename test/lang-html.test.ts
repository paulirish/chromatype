import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { patchFont } from "../src/index.ts";
import { FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";

const JETBRAINS_PATH = new URL("../fonts/JetBrainsMono-Regular.ttf", import.meta.url);
const baseFontBytes = new Uint8Array(readFileSync(JETBRAINS_PATH));

const patchedSingle = await patchFont(baseFontBytes, {
  languages: ["html"],
  includeWoff2: false,
});
const shaper = FontShaper.fromBytes(patchedSingle.ttf, "html-single");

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

describe("HTML OpenType shaping", () => {
  test("does not open strings from apostrophes or quotes in body text", () => {
    const line = `<p>It's compiled — use "font-palette: light" or 'ss01' in CSS!</p>`;
    assert.equal(bucketOf(line, "<"), "op");
    assert.equal(bucketOf(line, "p"), "kw");
    assert.equal(bucketOf(line, "It's"), "plain");
    assert.equal(bucketOf(line, '"font-palette: light"'), "plain");
    assert.equal(bucketOf(line, "'ss01'"), "plain");
    assert.equal(bucketOf(line, "</"), "op");
  });

  test("highlights tag names, custom elements, hyphenated/boolean attributes, and tag-scoped strings", () => {
    const line = `<my-element data-id="1" aria-label='ok' disabled />`;
    assert.equal(bucketOf(line, "<"), "op");
    assert.equal(bucketOf(line, "my-element"), "kw");
    assert.equal(bucketOf(line, "data-id"), "dec");
    assert.equal(bucketOf(line, '"1"'), "str");
    assert.equal(bucketOf(line, "aria-label"), "dec");
    assert.equal(bucketOf(line, "'ok'"), "str");
    assert.equal(bucketOf(line, "disabled"), "dec");
    assert.equal(bucketOf(line, "/>"), "op");
  });

  test("highlights <!-- ... --> comments and resumes tags afterward", () => {
    const line = `<div class="a"><!-- don't "break" <fake> --><span>Hi</span></div>`;
    assert.equal(bucketOf(line, '<!-- don\'t "break" <fake> -->'), "cmt");
    assert.equal(bucketOf(line, "span"), "kw");
    assert.equal(bucketOf(line, "Hi"), "plain");
  });

  test("highlights <!DOCTYPE html> and HTML character entities", () => {
    assert.equal(bucketOf("<!DOCTYPE html>", "<!DOCTYPE"), "kw");
    assert.equal(bucketOf("<!DOCTYPE html>", "html>"), "kw");

    const entities = "<p>GSUB &amp; COLR &#x2014; &#169; 2026</p>";
    assert.equal(bucketOf(entities, "&amp;"), "num");
    assert.equal(bucketOf(entities, "&#x2014;"), "num");
    assert.equal(bucketOf(entities, "&#169;"), "num");
    assert.equal(bucketOf(entities, "2026"), "plain");
  });

  test("highlights indented multi-line tag attribute and closer lines", () => {
    const attrLine = '        data-language="typescript"';
    assert.equal(bucketOf(attrLine, "data-language"), "dec");
    assert.equal(bucketOf(attrLine, "="), "op");
    assert.equal(bucketOf(attrLine, '"typescript"'), "str");

    const boolLine = "        autofocus";
    assert.equal(bucketOf(boolLine, "autofocus"), "dec");

    const closeLine = "        />";
    assert.equal(bucketOf(closeLine, "/>"), "op");
  });

  test("packs cleanly as ss01 alongside typescript calt with strict monospace widths", async () => {
    const packed = await patchFont(baseFontBytes, {
      languages: ["typescript", "html"],
      includeWoff2: false,
    });
    const multiShaper = FontShaper.fromBytes(packed.ttf, "ts+html");
    const htmlLine = `<button data-action="copy">Don't click</button>`;
    const check = multiShaper.shapeWithMonospaceCheck(htmlLine, ["-calt", "+ss01"]);
    assert.equal(check.uniformAdvance, true);
    const idxBtn = htmlLine.indexOf("button");
    assert.equal(check.chars[idxBtn]?.bucket, "kw");
    const idxAttr = htmlLine.indexOf("data-action");
    assert.equal(check.chars[idxAttr]?.bucket, "dec");
    const idxDont = htmlLine.indexOf("Don't");
    assert.equal(check.chars[idxDont]?.bucket, "plain");
  });
});
