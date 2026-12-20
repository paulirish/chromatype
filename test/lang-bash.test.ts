import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { BASH_GRAMMAR } from "../src/grammar/languages/bash.ts";
import { patchFont } from "../src/index.ts";
import { FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";

const JETBRAINS_PATH = new URL("../fonts/JetBrainsMono-Regular.ttf", import.meta.url);
const baseFontBytes = new Uint8Array(readFileSync(JETBRAINS_PATH));

const patchedSingle = await patchFont(baseFontBytes, {
  languages: [BASH_GRAMMAR],
  includeWoff2: false,
});
const shaper = FontShaper.fromBytes(patchedSingle.ttf, "bash-single");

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

describe("Bash OpenType shaping", () => {
  test("highlights shebang and # comments without miscoloring non-comment hashes", () => {
    const shebang = "#!/usr/bin/env bash";
    assert.equal(bucketOf(shebang, shebang), "cmt");

    const indentedCmt = `  # don't break on "quotes" or $VAR`;
    assert.equal(bucketOf(indentedCmt, "# don't break"), "cmt");

    const inlineCmt = `echo "ok" # trailing comment`;
    assert.equal(bucketOf(inlineCmt, '"ok"'), "str");
    assert.equal(bucketOf(inlineCmt, "# trailing comment"), "cmt");

    assert.equal(bucketOf('HEX_COLOR="#1a1b26"', '"#1a1b26"'), "str");
    assert.equal(bucketOf("MSG='literal # hash'", "'literal # hash'"), "str");
    assert.equal(bucketOf('LEN="${#LANGUAGES[@]}"', "#LANGUAGES[@]"), "plain");
    assert.equal(bucketOf('TRIM="${SCRIPT_DIR#*/code/}"', "SCRIPT_DIR#*/code/"), "plain");
    assert.equal(bucketOf("echo foo#bar $# end", "foo#bar"), "plain");
    assert.equal(bucketOf("echo foo#bar $# end", "$#"), "plain");
  });

  test("handles single quotes literally and double quotes with $var and ${...} interpolation", () => {
    const single = `LITERAL='no $USER or \${HOME} or \\'`;
    assert.equal(bucketOf(single, "'no $USER or ${HOME} or \\'"), "str");

    const dbl = `MSG="hi \\"dev\\" $USER from \${HOME:-/tmp} (\${1:-0})"`;
    assert.equal(bucketOf(dbl, '"hi \\"dev\\" '), "str");
    assert.equal(bucketOf(dbl, "$USER"), "plain");
    assert.equal(bucketOf(dbl, "${"), "op");
    assert.equal(bucketOf(dbl, "HOME:-/tmp"), "plain");
    assert.equal(bucketOf(dbl, "1:-0"), "plain");
    assert.equal(bucketOf(dbl, "}"), "op");
  });

  test("highlights keywords while guarding flags, identifiers, and paths", () => {
    const loop = `for lang in "\${LANGUAGES[@]}"; do continue; done`;
    assert.equal(bucketOf(loop, "for"), "kw");
    assert.equal(bucketOf(loop, "lang"), "plain");
    assert.equal(bucketOf(loop, "in"), "kw");
    assert.equal(bucketOf(loop, "do"), "kw");
    assert.equal(bucketOf(loop, "continue"), "kw");
    assert.equal(bucketOf(loop, "done"), "kw");

    const decl = `export local_count=1; readonly MAX=3`;
    assert.equal(bucketOf(decl, "export"), "kw");
    assert.equal(bucketOf(decl, "local_count"), "plain");
    assert.equal(bucketOf(decl, "readonly"), "kw");

    const flagAndPath = `grep --in-place /usr/local/bin/for_each`;
    assert.equal(bucketOf(flagAndPath, "grep"), "fn");
    assert.equal(bucketOf(flagAndPath, "--in-place"), "plain");
    assert.equal(bucketOf(flagAndPath, "/usr/local/bin/for_each"), "plain");
  });

  test("highlights function definitions and command-position builtins without coloring arguments", () => {
    const fnDef = "build_all_fonts() {";
    assert.equal(bucketOf(fnDef, "build_all_fonts"), "fn");
    assert.equal(bucketOf(fnDef, "()"), "op");
    assert.equal(bucketOf(fnDef, "{"), "op");

    const pipeline = `grep --color=never -E '^a' "$0" | sort -u | head -n 10 > /tmp/vars.txt`;
    assert.equal(bucketOf(pipeline, "grep"), "fn");
    assert.equal(bucketOf(pipeline, "--color"), "plain");
    assert.equal(bucketOf(pipeline, "="), "op");
    assert.equal(bucketOf(pipeline, "never"), "plain");
    assert.equal(bucketOf(pipeline, "sort"), "fn");
    assert.equal(bucketOf(pipeline, "head"), "fn");
    assert.equal(bucketOf(pipeline, "10"), "num");
    assert.equal(bucketOf(pipeline, "/tmp/vars.txt"), "plain");

    const chained = `if ! command -v node >/dev/null 2>&1; then exit 1; fi`;
    assert.equal(bucketOf(chained, "if"), "kw");
    assert.equal(bucketOf(chained, "!"), "op");
    assert.equal(bucketOf(chained, "command"), "fn");
    assert.equal(bucketOf(chained, "2"), "num");
    assert.equal(bucketOf(chained, ">&"), "op");
    assert.equal(shaper.shape(chained)[chained.indexOf("1;")]?.bucket, "num");
    assert.equal(bucketOf(chained, "then"), "kw");
    assert.equal(bucketOf(chained, "exit"), "fn");
    assert.equal(bucketOf(chained, "fi"), "kw");
  });

  test("highlights numbers, operators, and case patterns accurately", () => {
    const nums = "PORT=4173; sleep 0.5; xargs -0 ls -lh 2>&1 || true";
    assert.equal(bucketOf(nums, "PORT"), "plain");
    assert.equal(bucketOf(nums, "4173"), "num");
    assert.equal(bucketOf(nums, "sleep"), "fn");
    assert.equal(bucketOf(nums, "0.5"), "num");
    assert.equal(bucketOf(nums, "xargs"), "fn");
    assert.equal(bucketOf(nums, "ls"), "plain");
    assert.equal(bucketOf(nums, "true"), "fn");

    const multiDigitVar = `echo $10 ${"sha256"} ${"${10:-0}"}`;
    assert.equal(bucketOf(multiDigitVar, "$10"), "plain");
    assert.equal(bucketOf(multiDigitVar, "sha256"), "plain");

    const cond = `if [[ "$x" == "a" || -n "$y" ]]; then count=$((count + 1)); fi`;
    assert.equal(bucketOf(cond, "[["), "op");
    assert.equal(bucketOf(cond, "=="), "op");
    assert.equal(bucketOf(cond, "||"), "op");
    assert.equal(bucketOf(cond, "-n"), "plain");
    assert.equal(bucketOf(cond, "]]"), "op");
    assert.equal(bucketOf(cond, "$(("), "op");
    assert.equal(bucketOf(cond, "count + "), "plain");
    assert.equal(bucketOf(cond, "))"), "op");

    const caseArm = "  dev|development)";
    assert.equal(bucketOf(caseArm, "dev"), "plain");
    assert.equal(bucketOf(caseArm, "|"), "op");
    assert.equal(bucketOf(caseArm, "development"), "plain");
    assert.equal(bucketOf(caseArm, ")"), "op");
  });

  test("packs cleanly as ss01 alongside typescript with strict monospace widths", async () => {
    const packed = await patchFont(baseFontBytes, {
      languages: ["typescript", BASH_GRAMMAR],
      includeWoff2: false,
    });
    assert.deepEqual(
      packed.stats.languageBindings.map((b) => [b.languageId, b.featureTag]),
      [
        ["typescript", "calt"],
        ["bash", "ss01"],
      ],
    );

    const multiShaper = FontShaper.fromBytes(packed.ttf, "ts+bash");
    const bashLine = 'if [[ -n "$target" ]]; then printf "%s\\n" "$target" >&2; fi';
    const check = multiShaper.shapeWithMonospaceCheck(bashLine, ["-calt", "+ss01"]);
    assert.equal(check.uniformAdvance, true);
    assert.equal(check.chars[0]?.bucket, "kw");
    assert.equal(check.chars[bashLine.indexOf("[[")]?.bucket, "op");
    assert.equal(check.chars[bashLine.indexOf("-n")]?.bucket, "plain");
    assert.equal(check.chars[bashLine.indexOf("$target")]?.bucket, "plain");
    assert.equal(check.chars[bashLine.indexOf("printf")]?.bucket, "fn");
    assert.equal(check.chars[bashLine.indexOf("2")]?.bucket, "num");
  });
});
