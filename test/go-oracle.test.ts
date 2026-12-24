import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { loadGoOracleDocument } from "../scripts/go-oracle.ts";

const CORPUS_PATH = fileURLToPath(new URL("../test/corpus/go.go", import.meta.url));
const CACHE_PATH = fileURLToPath(new URL("../test/corpus/go.tokens.json", import.meta.url));

test("cached Go oracle matches test/corpus/go.go and decodes expected token buckets", () => {
  const corpusText = readFileSync(CORPUS_PATH, "utf8");
  const doc = loadGoOracleDocument(corpusText, CACHE_PATH);

  assert.equal(doc.lang, "go");
  assert.ok(doc.scoredLines > 100, `expected >100 scored lines, got ${doc.scoredLines}`);
  assert.equal(doc.skippedLines, 0);

  const pkgLine = doc.lines.find((l) => l.text === "package main");
  assert.ok(pkgLine);
  assert.equal(pkgLine.tokens.find((t) => t.text === "package")?.bucket, "kw");
  assert.equal(pkgLine.tokens.find((t) => t.text === "main")?.bucket, "plain");

  const structLine = doc.lines.find((l) => l.text === "type FontArtifact struct {");
  assert.ok(structLine);
  assert.equal(structLine.tokens.find((t) => t.text === "FontArtifact")?.bucket, "type");

  const sprintfLine = doc.lines.find((l) => l.text.includes("fmt.Sprintf"));
  assert.ok(sprintfLine);
  assert.equal(sprintfLine.tokens.find((t) => t.text === "Sprintf")?.bucket, "fn");

  const floatLine = doc.lines.find((l) => l.text.includes("0x1p-2"));
  assert.ok(floatLine);
  assert.equal(floatLine.tokens.find((t) => t.text === "0x1p-2")?.bucket, "num");
});

test("loadGoOracleDocument rejects a stale cache when the corpus text changes", () => {
  const corpusText = readFileSync(CORPUS_PATH, "utf8");
  assert.throws(() => loadGoOracleDocument(`${corpusText}\n// modified`, CACHE_PATH), /is stale/i);
});
