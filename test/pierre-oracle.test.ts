import assert from "node:assert/strict";
import test from "node:test";
import { tokenNames } from "@pierre/highlights";
import { mapPierreTokenToBucket, tokenizeDocumentWithPierre } from "../scripts/pierre-oracle.ts";

test("all @pierre/highlights tokenNames have an explicit bucket mapping", () => {
  for (const name of tokenNames) {
    const bucket = mapPierreTokenToBucket("typescript", name);
    assert.ok(bucket.length > 0, `expected bucket for ${name}`);
  }
});

test("full-document Pierre tokenization preserves multi-line CSS declarations and HTML attributes", () => {
  const css = `.card {\n  background-color: #1a1b26;\n}`;
  const cssDoc = tokenizeDocumentWithPierre("css", css);
  assert.equal(cssDoc.skippedLines, 0);
  const propLine = cssDoc.lines[1];
  assert.ok(propLine);
  assert.equal(propLine.skippedReason, undefined);
  const propTok = propLine.tokens.find((t) => t.text === "background-color");
  assert.ok(propTok, "expected background-color token");
  assert.equal(propTok.pierreToken, "property");
  assert.equal(propTok.bucket, "fn");

  const html = `<button\n  class="primary"\n  disabled\n>Go</button>`;
  const htmlDoc = tokenizeDocumentWithPierre("html", html);
  assert.equal(htmlDoc.skippedLines, 0);
  const attrLine = htmlDoc.lines[1];
  assert.ok(attrLine);
  const classTok = attrLine.tokens.find((t) => t.text === "class");
  assert.ok(classTok, "expected class attribute token");
  assert.equal(classTok.pierreToken, "attribute");
  assert.equal(classTok.bucket, "dec");
});

test("cross-line comment and docstring continuations are skipped without dropping normal lines", () => {
  const css = `/*\n * continuation\n */\nbody { margin: 0; }`;
  const cssDoc = tokenizeDocumentWithPierre("css", css);
  assert.equal(cssDoc.lines[0]?.skippedReason, undefined);
  assert.equal(cssDoc.lines[1]?.skippedReason, "multiline-comment");
  assert.equal(cssDoc.lines[2]?.skippedReason, "multiline-comment");
  assert.equal(cssDoc.lines[3]?.skippedReason, undefined);

  const py = `def f():\n    """\n    docstring body\n    """\n    return 1`;
  const pyDoc = tokenizeDocumentWithPierre("python", py);
  assert.equal(pyDoc.lines[0]?.skippedReason, undefined);
  assert.equal(pyDoc.lines[2]?.skippedReason, "multiline-string");
  assert.equal(pyDoc.lines[4]?.skippedReason, undefined);
});
