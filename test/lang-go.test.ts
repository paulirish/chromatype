import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { patchFont } from "../src/index.ts";
import { FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";

const JETBRAINS_PATH = new URL("../fonts/JetBrainsMono-Regular.ttf", import.meta.url);
const baseFontBytes = new Uint8Array(readFileSync(JETBRAINS_PATH));

const patchedSingle = await patchFont(baseFontBytes, {
  languages: ["go"],
  includeWoff2: false,
});
const shaper = FontShaper.fromBytes(patchedSingle.ttf, "go-single");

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

describe("Go OpenType shaping", () => {
  test("highlights // and /* */ comments without leaking strings or keywords", () => {
    const line = `// don't break on "quotes" or func foo() {}`;
    assert.equal(bucketOf(line, line), "cmt");

    const block = `x := /* inline "str" func */ 42`;
    assert.equal(bucketOf(block, `/* inline "str" func */`), "cmt");
    assert.equal(bucketOf(block, "42"), "num");
  });

  test("highlights interpreted strings, rune literals, and raw backtick strings without escaping", () => {
    const line = `a := "hi // not cmt"; b := '\\''; c := "a\\"b"`;
    assert.equal(bucketOf(line, '"hi // not cmt"'), "str");
    assert.equal(bucketOf(line, "'\\''"), "str");
    assert.equal(bucketOf(line, '"a\\"b"'), "str");

    // In Go raw strings, backslash has NO special meaning, so `\` closes immediately.
    const raw = 'r := `\\` + "ok"';
    assert.equal(bucketOf(raw, "`\\`"), "str");
    assert.equal(bucketOf(raw, "+"), "op");
    assert.equal(bucketOf(raw, '"ok"'), "str");
  });

  test("highlights Go keywords, predeclared types, and predeclared constants", () => {
    const line = "package main; func run(ctx any, ok bool, n int64) (string, error) {";
    assert.equal(bucketOf(line, "package"), "kw");
    assert.equal(bucketOf(line, "func"), "kw");
    assert.equal(bucketOf(line, "run"), "fn");
    assert.equal(bucketOf(line, "any"), "type");
    assert.equal(bucketOf(line, "bool"), "type");
    assert.equal(bucketOf(line, "int64"), "type");
    assert.equal(bucketOf(line, "string"), "type");
    assert.equal(bucketOf(line, "error"), "type");

    const decl = "defer go select { case v := <-ch: return v, true, false, iota, nil }";
    assert.equal(bucketOf(decl, "defer"), "kw");
    assert.equal(bucketOf(decl, "go"), "kw");
    assert.equal(bucketOf(decl, "select"), "kw");
    assert.equal(bucketOf(decl, "case"), "kw");
    assert.equal(bucketOf(decl, "return"), "kw");
    assert.equal(bucketOf(decl, "true"), "num");
    assert.equal(bucketOf(decl, "false"), "num");
    assert.equal(bucketOf(decl, "iota"), "num");
    assert.equal(bucketOf(decl, "nil"), "num");
  });

  test("highlights integer, binary, octal, hex, float, hex float, and imaginary literals", () => {
    const ints = "a, b, c, d, e := 4_2, 0b_1010, 0o600, 0O_755, 0xBad_Face";
    assert.equal(bucketOf(ints, "4_2"), "num");
    assert.equal(bucketOf(ints, "0b_1010"), "num");
    assert.equal(bucketOf(ints, "0o600"), "num");
    assert.equal(bucketOf(ints, "0O_755"), "num");
    assert.equal(bucketOf(ints, "0xBad_Face"), "num");

    const floats = "x := 0. + 72.40 + 1.e+0 + .25 + 0x1p-2 + 0x2.p10 + 0X.8p-0 + 0x1.Fp+0";
    assert.equal(bucketOf(floats, "0."), "num");
    assert.equal(bucketOf(floats, "72.40"), "num");
    assert.equal(bucketOf(floats, "1.e+0"), "num");
    assert.equal(bucketOf(floats, ".25"), "num");
    assert.equal(bucketOf(floats, "0x1p-2"), "num");
    assert.equal(bucketOf(floats, "0x2.p10"), "num");
    assert.equal(bucketOf(floats, "0X.8p-0"), "num");
    assert.equal(bucketOf(floats, "0x1.Fp+0"), "num");

    // 0x15e-2 is integer subtraction, not a float exponent
    const sub = "s := 0x15e-2";
    assert.equal(bucketOf(sub, "0x15e"), "num");
    assert.equal(bucketOf(sub, "-"), "op");
    assert.equal(bucketOf(sub, "2"), "num");

    const imag = "z := 0i + 0o123i + 0xabci + 0.i + .25i + 0x1p-2i";
    assert.equal(bucketOf(imag, "0i"), "num");
    assert.equal(bucketOf(imag, "0o123i"), "num");
    assert.equal(bucketOf(imag, "0xabci"), "num");
    assert.equal(bucketOf(imag, "0.i"), "num");
    assert.equal(bucketOf(imag, ".25i"), "num");
    assert.equal(bucketOf(imag, "0x1p-2i"), "num");
  });

  test("highlights generic func declarations, calls, and guards member fields/identifiers", () => {
    const line = "func MapItems[T comparable](xs []T) int { return len(xs) }";
    assert.equal(bucketOf(line, "func"), "kw");
    assert.equal(bucketOf(line, "MapItems"), "fn");
    assert.equal(bucketOf(line, "comparable"), "type");
    assert.equal(bucketOf(line, "int"), "type");
    assert.equal(bucketOf(line, "len"), "fn");

    const guards = "func_count := s.string + s.error + s.nil + item99 + _42";
    assert.equal(bucketOf(guards, "func_count"), "plain");
    assert.equal(bucketOf(guards, "string"), "plain");
    assert.equal(bucketOf(guards, "error"), "plain");
    assert.equal(bucketOf(guards, "nil"), "plain");
    assert.equal(bucketOf(guards, "item99"), "plain");
    assert.equal(bucketOf(guards, "_42"), "plain");
  });

  test("highlights types by Go syntax context without miscoloring exported fields or constants", () => {
    const decl = "type FontArtifact struct { Name string; SizeBytes int; OK bool }";
    assert.equal(bucketOf(decl, "FontArtifact"), "type");
    assert.equal(bucketOf(decl, "Name"), "plain");
    assert.equal(bucketOf(decl, "SizeBytes"), "plain");
    assert.equal(bucketOf(decl, "OK"), "plain");
    assert.equal(bucketOf(decl, "string"), "type");
    assert.equal(bucketOf(decl, "int"), "type");
    assert.equal(bucketOf(decl, "bool"), "type");

    const recv = "func (r *FontArtifact) Summary() string";
    assert.equal(bucketOf(recv, "r"), "plain");
    assert.equal(bucketOf(recv, "FontArtifact"), "type");
    assert.equal(bucketOf(recv, "Summary"), "fn");

    const lit = `f := FontArtifact{Name: "Mono", OK: true}; cfg := DefaultConfigurationOptions{}`;
    assert.equal(bucketOf(lit, "FontArtifact"), "type");
    assert.equal(bucketOf(lit, "DefaultConfigurationOptions"), "type");
    assert.equal(bucketOf(lit, "Name"), "plain");
    assert.equal(bucketOf(lit, "OK"), "plain");

    const generics = "func Get(m map[K]V, xs []T, rest ...Numeric) chan Result";
    assert.equal(bucketOf(generics, "K"), "type");
    assert.equal(bucketOf(generics, "V"), "type");
    assert.equal(bucketOf(generics, "T"), "type");
    assert.equal(bucketOf(generics, "Numeric"), "type");
    assert.equal(bucketOf(generics, "Result"), "type");

    // Package prefixes stay plain while unqualified type assertions highlight as types.
    const qualified =
      "func Watch(d []time.Duration, m map[time.Time]int, ch chan context.Context, opts ...http.Option)";
    assert.equal(bucketOf(qualified, "time"), "plain");
    assert.equal(bucketOf(qualified, "context"), "plain");
    assert.equal(bucketOf(qualified, "http"), "plain");

    const assertion = "a := v.(FontArtifact)";
    assert.equal(bucketOf(assertion, "FontArtifact"), "type");
  });

  test("packs cleanly alongside all other languages with strict monospace widths", async () => {
    const packed = await patchFont(baseFontBytes, {
      languages: ["typescript", "json", "html", "python", "css", "sql", "bash", "go"],
      includeWoff2: false,
    });
    const multiShaper = FontShaper.fromBytes(packed.ttf, "all-8");
    const goLine = `return fmt.Sprintf("%s=%d", name, 0x1p-2) // ok`;
    const check = multiShaper.shapeWithMonospaceCheck(goLine, ["-calt", "+ss07"]);
    assert.equal(check.uniformAdvance, true);
    assert.equal(check.chars[0]?.bucket, "kw");
    assert.equal(check.chars[goLine.indexOf("Sprintf")]?.bucket, "fn");
    assert.equal(check.chars[goLine.indexOf('"%s=%d"')]?.bucket, "str");
    assert.equal(check.chars[goLine.indexOf("0x1p-2")]?.bucket, "num");
    assert.equal(check.chars[goLine.indexOf("// ok")]?.bucket, "cmt");
  });
});
