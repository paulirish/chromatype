import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { patchFont } from "../src/index.ts";
import { FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";

const JETBRAINS_PATH = new URL("../fonts/JetBrainsMono-Regular.ttf", import.meta.url);
const baseFontBytes = new Uint8Array(readFileSync(JETBRAINS_PATH));

const patchedSingle = await patchFont(baseFontBytes, {
  languages: ["python"],
  includeWoff2: false,
});
const shaper = FontShaper.fromBytes(patchedSingle.ttf, "python-single");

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

describe("Python OpenType shaping", () => {
  test("highlights # comments without leaking quotes or keywords", () => {
    const line = `# don't break on "quotes" or def foo():`;
    assert.equal(bucketOf(line, line), "cmt");
  });

  test("highlights single, double, raw, byte, f-string, and inline triple-quoted strings", () => {
    const line = `a = "hi # not cmt"; b = 'don\\'t'; c = r"\\d+"; d = b"OTTO"`;
    assert.equal(bucketOf(line, '"hi # not cmt"'), "str");
    assert.equal(bucketOf(line, "'don\\'t'"), "str");
    assert.equal(bucketOf(line, 'r"\\d+"'), "str");
    assert.equal(bucketOf(line, 'b"OTTO"'), "str");

    const fstr = `msg = f"count={len(items) + 1}"`;
    assert.equal(bucketOf(fstr, 'f"count='), "str");
    assert.equal(bucketOf(fstr, "{"), "op");
    assert.equal(bucketOf(fstr, "}"), "op");

    const triple = `doc = """inline docstring with 'quotes' and # hash"""`;
    assert.equal(bucketOf(triple, '"""inline docstring with \'quotes\' and # hash"""'), "str");
  });

  test("highlights decorators, self/cls, keywords, literals, numbers, types, and functions", () => {
    const dec = "@dataclass(frozen=True)";
    assert.equal(bucketOf(dec, "@dataclass"), "dec");
    assert.equal(bucketOf(dec, "True"), "num");

    const defLine = "async def fetch_data(self, limit: int = 0xFF) -> Optional[FontArtifact]:";
    assert.equal(bucketOf(defLine, "async"), "kw");
    assert.equal(bucketOf(defLine, "def"), "kw");
    assert.equal(bucketOf(defLine, "fetch_data"), "fn");
    assert.equal(bucketOf(defLine, "self"), "dec");
    assert.equal(bucketOf(defLine, "int"), "type");
    assert.equal(bucketOf(defLine, "0xFF"), "num");
    assert.equal(bucketOf(defLine, "Optional"), "type");
    assert.equal(bucketOf(defLine, "FontArtifact"), "type");
  });

  test("does not miscolor keywords, multi-digit identifiers, or long (>24-char) calls", () => {
    const line = "def_count = re.match(pattern, class_name)";
    assert.equal(bucketOf(line, "def_count"), "plain");
    assert.equal(bucketOf(line, "match"), "fn");
    assert.equal(bucketOf(line, "class_name"), "plain");

    const digitsAndLongCall = "sha256_hash = process_font_configuration(base64_in, item99)";
    assert.equal(bucketOf(digitsAndLongCall, "sha256_hash"), "plain");
    assert.equal(bucketOf(digitsAndLongCall, "process_font_configuration"), "fn");
    assert.equal(bucketOf(digitsAndLongCall, "base64_in"), "plain");
    assert.equal(bucketOf(digitsAndLongCall, "item99"), "plain");
  });

  test("packs cleanly alongside typescript, json, and html with strict monospace widths", async () => {
    const packed = await patchFont(baseFontBytes, {
      languages: ["typescript", "json", "html", "python"],
      includeWoff2: false,
    });
    const multiShaper = FontShaper.fromBytes(packed.ttf, "ts+json+html+py");
    const pyLine = "return round(self.size_bytes / 1024.0, 2) if True else None";
    const check = multiShaper.shapeWithMonospaceCheck(pyLine, ["-calt", "+ss03"]);
    assert.equal(check.uniformAdvance, true);
    assert.equal(check.chars[0]?.bucket, "kw");
    assert.equal(check.chars[pyLine.indexOf("round")]?.bucket, "fn");
    assert.equal(check.chars[pyLine.indexOf("self")]?.bucket, "dec");
    assert.equal(check.chars[pyLine.indexOf("1024.0")]?.bucket, "num");
    assert.equal(check.chars[pyLine.indexOf("None")]?.bucket, "num");
  });
});
