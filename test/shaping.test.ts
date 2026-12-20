import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { before, describe, it } from "node:test";
import { FontShaper } from "../src/shaper.ts";
import type { ColorBucket, ShapedChar } from "../src/shaper.ts";

let shaper: FontShaper;

function formatLineDebug(chars: readonly ShapedChar[]): string {
  return chars.map((c) => `${c.char}[${c.bucket}:${c.glyphName}]`).join(" ");
}

function assertSpanBucket(
  line: string,
  target: string,
  expected: ColorBucket,
  fromIndex = 0,
): void {
  const shaped = shaper.shape(line);
  assert.equal(
    shaped.length,
    line.length,
    `Shaped glyph count (${shaped.length}) != char count (${line.length}) for "${line}" — possible unwanted ligature`,
  );

  const start = line.indexOf(target, fromIndex);
  assert.ok(start >= 0, `Test setup error: "${target}" not found in "${line}"`);

  for (let i = start; i < start + target.length; i += 1) {
    const ch = shaped[i];
    assert.ok(ch, `Missing shaped char at index ${i}`);
    if (ch.char === " " && expected !== "plain" && ch.bucket === "plain") {
      // Invisible space glyphs don't affect visual ink; skip strict color check on spaces only if plain.
      continue;
    }
    assert.equal(
      ch.bucket,
      expected,
      `Mismatch for "${target}" in \`${line}\` at char '${ch.char}' (idx ${i}): expected '${expected}', got '${ch.bucket}' (${ch.glyphName})\nFull line: ${formatLineDebug(shaped)}`,
    );
  }
}

function assertVisibleLineBucket(line: string, expected: ColorBucket): void {
  const shaped = shaper.shape(line);
  assert.equal(shaped.length, line.length, `Ligature/glyph count drift on "${line}"`);
  for (let i = 0; i < shaped.length; i += 1) {
    const ch = shaped[i];
    assert.ok(ch);
    if (ch.char === " ") {
      continue;
    }
    assert.equal(
      ch.bucket,
      expected,
      `Expected entire visible line to be '${expected}' in \`${line}\`, failed at idx ${i} '${ch.char}' -> '${ch.bucket}' (${ch.glyphName})\nFull line: ${formatLineDebug(shaped)}`,
    );
  }
}

describe("TypeScript/JavaScript OpenType shaping", () => {
  before(() => {
    shaper = new FontShaper();
  });

  describe("keywords and identifier boundary guards", () => {
    it("highlights core JS and TS keywords", () => {
      const line = "export async function fetchData(x: number): Promise<void> { return await x; }";
      assertSpanBucket(line, "export", "kw");
      assertSpanBucket(line, "async", "kw");
      assertSpanBucket(line, "function", "kw");
      assertSpanBucket(line, "return", "kw");
      assertSpanBucket(line, "await", "kw");
    });

    it("highlights control flow and TS type-level keywords", () => {
      const line = "const x = y instanceof Foo ? z as readonly Bar : typeof baz satisfies Qux;";
      assertSpanBucket(line, "const", "kw");
      assertSpanBucket(line, "instanceof", "kw");
      assertSpanBucket(line, "as", "kw");
      assertSpanBucket(line, "readonly", "kw");
      assertSpanBucket(line, "typeof", "kw");
      assertSpanBucket(line, "satisfies", "kw");
    });

    it("does NOT highlight keyword substrings inside identifiers (if2, my_if, $const, returnValue)", () => {
      const line = "const if2 = my_if + $const + returnValue + forEach + className + typeMap;";
      assertSpanBucket(line, "const", "kw");
      assertSpanBucket(line, "if2", "plain");
      assertSpanBucket(line, "my_if", "plain");
      assertSpanBucket(line, "$const", "plain");
      assertSpanBucket(line, "returnValue", "plain");
      assertSpanBucket(line, "forEach", "plain");
      assertSpanBucket(line, "className", "plain");
      assertSpanBucket(line, "typeMap", "plain");
    });

    it("treats contextual keywords used as receiver variables or member names properly", () => {
      const memberLine = 'const v = map.get("a") + obj.type + p.catch(fn) + set.delete(k);';
      assertSpanBucket(memberLine, "get", "fn");
      assertSpanBucket(memberLine, "type", "plain");
      assertSpanBucket(memberLine, "catch", "fn");
      assertSpanBucket(memberLine, "set", "plain");
      assertSpanBucket(memberLine, "delete", "fn");

      const tightAssign = 'let type=1; const from="a"; const { get, set } = obj;';
      assertSpanBucket(tightAssign, "type", "plain");
      assertSpanBucket(tightAssign, "from", "plain");
      assertSpanBucket(tightAssign, "get", "plain");
      assertSpanBucket(tightAssign, "set", "plain");
    });
  });

  describe("comments (// and single-line /* ... */)", () => {
    it("highlights // comments including apostrophes, quotes, keywords, and parens", () => {
      assertVisibleLineBucket("// don't break on apostrophe or 'quoted' or const foo()", "cmt");
      assertVisibleLineBucket("// 1. Open trace.cafe (popup or hidden <iframe>)", "cmt");
      assertVisibleLineBucket(
        "// 2. Wait for CAFEOPEN (or send 'PING' -> 'PONG'), then send a trace.",
        "cmt",
      );
      assertVisibleLineBucket("// ('VIEW' is also accepted instead of 'TRACE'.)", "cmt");
    });

    it("highlights trailing // comments without tainting preceding code", () => {
      const line = 'const count = 42; // don\'t break "here"';
      assertSpanBucket(line, "const", "kw");
      assertSpanBucket(line, "count", "plain");
      assertSpanBucket(line, "42", "num");
      assertSpanBucket(line, '// don\'t break "here"', "cmt");
    });

    it("highlights single-line /* ... */ block comments and resumes code afterward", () => {
      const line = 'const a = /* inline comment with const 42 "str" */ 99;';
      assertSpanBucket(line, "const", "kw");
      assertSpanBucket(line, '/* inline comment with const 42 "str" */', "cmt");
      assertSpanBucket(line, "99", "num");
      assertSpanBucket(line, ";", "op");
    });

    it('handles tricky block comments (/**/, /*/*/, /* // */, /* " */)', () => {
      const empty = "const a = /**/ 1;";
      assertSpanBucket(empty, "/**/", "cmt");
      assertSpanBucket(empty, "1", "num");

      const slashStarSlash = "const b = /*/*/ 2;";
      assertSpanBucket(slashStarSlash, "/*/*/", "cmt");
      assertSpanBucket(slashStarSlash, "2", "num");

      const innerLineCmt = "/* // */ const c = 3;";
      assertSpanBucket(innerLineCmt, "/* // */", "cmt");
      assertSpanBucket(innerLineCmt, "const", "kw");
      assertSpanBucket(innerLineCmt, "3", "num");

      const innerQuote = '/* " */ const d = 4;';
      assertSpanBucket(innerQuote, '/* " */', "cmt");
      assertSpanBucket(innerQuote, "const", "kw");
      assertSpanBucket(innerQuote, "4", "num");
    });

    it("does NOT start a // comment from an escaped slash in a regex (/https?:\\/\\//g)", () => {
      const line = "const re = /https?:\\/\\//g; const after = 1;";
      assertSpanBucket(line, "const", "kw", 25);
      assertSpanBucket(line, "after", "plain");
      assertSpanBucket(line, "1", "num");
    });

    it("keeps non-ASCII punctuation/accents inside strings and comments without breaking FSM", () => {
      const unicodeComment = "// don’t break — → const x = 1;";
      assertVisibleLineBucket(unicodeComment, "cmt");

      const unicodeStr = 'const s = "café — note"; const x = 1;';
      assertSpanBucket(unicodeStr, '"café — note"', "str");
      assertSpanBucket(unicodeStr, "const", "kw", 20);
      assertSpanBucket(unicodeStr, "1", "num");
    });
  });

  describe("strings and template literals", () => {
    it("keeps URLs inside double and single quotes as strings, NOT comments", () => {
      const dbl = 'const url = "https://example.com/api?a=1";';
      assertSpanBucket(dbl, '"https://example.com/api?a=1"', "str");
      assertSpanBucket(dbl, ";", "op");

      const sgl = "const url = 'https://example.com/v2//path';";
      assertSpanBucket(sgl, "'https://example.com/v2//path'", "str");
      assertSpanBucket(sgl, ";", "op");
    });

    it("keeps /* ... */ inside strings as strings, NOT block comments", () => {
      const line = 'const x = "/* not comment */" + 1;';
      assertSpanBucket(line, '"/* not comment */"', "str");
      assertSpanBucket(line, "+", "op");
      assertSpanBucket(line, "1", "num");
    });

    it("handles escaped quotes inside strings", () => {
      const dbl = 'const s = "a \\"b\\" c"; const n = 1;';
      assertSpanBucket(dbl, '"a \\"b\\" c"', "str");
      assertSpanBucket(dbl, "const", "kw", 20);
      assertSpanBucket(dbl, "1", "num");

      const sgl = "const s = 'it\\'s ok'; const n = 2;";
      assertSpanBucket(sgl, "'it\\'s ok'", "str");
      assertSpanBucket(sgl, "const", "kw", 20);
      assertSpanBucket(sgl, "2", "num");
    });

    it('handles escaped backslash immediately before closing quote (\\\\")', () => {
      const line = 'const p = "C:\\\\"; const next = 42;';
      assertSpanBucket(line, '"C:\\\\"', "str");
      assertSpanBucket(line, "const", "kw", 16);
      assertSpanBucket(line, "next", "plain");
      assertSpanBucket(line, "42", "num");
    });

    it("handles empty strings \"\" and '' without eating following tokens", () => {
      const line = "const a = \"\"; const b = ''; const c = 7;";
      assertSpanBucket(line, '""', "str");
      assertSpanBucket(line, "const", "kw", 12);
      assertSpanBucket(line, "''", "str");
      assertSpanBucket(line, "const", "kw", 26);
      assertSpanBucket(line, "7", "num");
    });

    it("highlights single-line template literals including depth-1 ${...} interpolation", () => {
      const line = "const msg = `hello world // not a comment`; const x = 1;";
      assertSpanBucket(line, "`hello world // not a comment`", "str");
      assertSpanBucket(line, "const", "kw", 40);
      assertSpanBucket(line, "1", "num");

      const interp = 'const s = `hi ${ok ? "yes" : "no"} and \\${literal}!`;';
      assertSpanBucket(interp, "`hi ", "str");
      assertSpanBucket(interp, "ok", "plain");
      assertSpanBucket(interp, '"yes"', "str");
      assertSpanBucket(interp, '"no"', "str");
      assertSpanBucket(interp, " and \\${literal}!`", "str");
    });
  });

  describe("numbers and boolean/nullish literals", () => {
    it("highlights decimal, hex, binary, underscore, float, and bigint literals", () => {
      const line = "const nums = [42, 0xFF, 0b1010, 1_000, 3.14, 10n];";
      assertSpanBucket(line, "42", "num");
      assertSpanBucket(line, "0xFF", "num");
      assertSpanBucket(line, "0b1010", "num");
      assertSpanBucket(line, "1_000", "num");
      assertSpanBucket(line, "3.14", "num");
      assertSpanBucket(line, "10n", "num");
    });

    it("does NOT highlight digits embedded in identifiers like foo1 or v2_beta", () => {
      const line = "const foo1 = v2_beta + item99;";
      assertSpanBucket(line, "foo1", "plain");
      assertSpanBucket(line, "v2_beta", "plain");
      assertSpanBucket(line, "item99", "plain");
    });

    it("highlights true, false, null, undefined, NaN, Infinity", () => {
      const line = "const flags = [true, false, null, undefined, NaN, Infinity];";
      assertSpanBucket(line, "true", "num");
      assertSpanBucket(line, "false", "num");
      assertSpanBucket(line, "null", "num");
      assertSpanBucket(line, "undefined", "num");
      assertSpanBucket(line, "NaN", "num");
      assertSpanBucket(line, "Infinity", "num");

      const memberLine = "const v = obj.NaN + obj.Infinity;";
      assertSpanBucket(memberLine, "NaN", "plain");
      assertSpanBucket(memberLine, "Infinity", "plain");
    });
  });

  describe("functions, types, decorators, and operators", () => {
    it("highlights function calls foo() and console.log() while keeping if () as keyword", () => {
      const line = "if (foo(bar)) { console.log(baz()); }";
      assertSpanBucket(line, "if", "kw");
      assertSpanBucket(line, "foo", "fn");
      assertSpanBucket(line, "bar", "plain");
      assertSpanBucket(line, "console", "plain");
      assertSpanBucket(line, "log", "fn");
      assertSpanBucket(line, "baz", "fn");
    });

    it("highlights long method names and optional calls (a?.b?.())", () => {
      const line = "window.addEventListener('message', handler);";
      assertSpanBucket(line, "window", "plain");
      assertSpanBucket(line, "addEventListener", "fn");
      assertSpanBucket(line, "'message'", "str");

      const longFn = "veryLongFunctionNameExceedingThirtyCharacters(1);";
      assertSpanBucket(longFn, "veryLongFunctionNameExceedingThirtyCharacters", "fn");

      const optCall = "const m = obj?.method?.(1);";
      assertSpanBucket(optCall, "method", "fn");
    });

    it("highlights PascalCase types, primitive types, and single-letter generic params", () => {
      const line = "const items: Array<MyType> = new Map<string, number>();";
      assertSpanBucket(line, "Array", "type");
      assertSpanBucket(line, "MyType", "type");
      assertSpanBucket(line, "Map", "type");
      assertSpanBucket(line, "string", "type");
      assertSpanBucket(line, "number", "type");

      const generics = "function f<T, U, V>(a: T, b: U): Map<T, V> {}";
      assertSpanBucket(generics, "T", "type", 10);
      assertSpanBucket(generics, "U", "type", 13);
      assertSpanBucket(generics, "V", "type", 16);
      assertSpanBucket(generics, "T", "type", 22);
      assertSpanBucket(generics, "U", "type", 28);
      assertSpanBucket(generics, "Map", "type");

      const indexedAccess = "type Fn<T, K extends keyof T> = (x: T[K]) => void;";
      const tkIdx = indexedAccess.indexOf("T[K]");
      assertSpanBucket(indexedAccess, "T", "type", tkIdx);
      assertSpanBucket(indexedAccess, "K", "type", tkIdx);
      assertSpanBucket(indexedAccess, "[", "op", tkIdx);
      assertSpanBucket(indexedAccess, "]", "op", tkIdx);
    });

    it("highlights decorators and this/super", () => {
      const decLine = '@Component({ selector: "app-root" })';
      assertSpanBucket(decLine, "@Component", "dec");

      const thisLine = "return this.value + super.base();";
      assertSpanBucket(thisLine, "return", "kw");
      assertSpanBucket(thisLine, "this", "dec");
      assertSpanBucket(thisLine, "super", "dec");
      assertSpanBucket(thisLine, "base", "fn");
    });

    it("highlights operators and punctuation", () => {
      const line = "const ok = a !== b && c?.d ?? e => f + g;";
      assertSpanBucket(line, "=", "op");
      assertSpanBucket(line, "!==", "op");
      assertSpanBucket(line, "&&", "op");
      assertSpanBucket(line, "?.", "op");
      assertSpanBucket(line, "??", "op");
      assertSpanBucket(line, "=>", "op");
      assertSpanBucket(line, "+", "op");
      assertSpanBucket(line, ";", "op");
    });
  });

  describe("golden hero snippet (trace.cafe postMessage)", () => {
    const heroLines = [
      "// 1. Open trace.cafe (popup or hidden <iframe>)",
      "const origin = 'https://trace.cafe';",
      "const win = window.open(origin);",
      "// 2. Wait for CAFEOPEN (or send 'PING' -> 'PONG'), then send a trace.",
      "// Accepts a File/Blob (raw or .gz), ArrayBuffer, Uint8Array, JSON string, or object.",
      "// ('VIEW' is also accepted instead of 'TRACE'.)",
      "window.addEventListener('message', (e) => {",
      "  if (e.origin !== origin) return;",
      "  const msg = e.data?.msg ?? e.data;",
      "  if (msg === 'CAFEOPEN') {",
      "    win.postMessage({msg: 'TRACE', data: traceFile}, origin);",
      "  } else if (msg === 'UPLOADCOMPLETE') {",
      "    console.log('Trace opened in DevTools');",
      "  }",
      "});",
    ];

    it("highlights every critical token in the trace.cafe snippet accurately", () => {
      assertVisibleLineBucket(heroLines[0] ?? "", "cmt");

      const originLine = heroLines[1] ?? "";
      assertSpanBucket(originLine, "const", "kw");
      assertSpanBucket(originLine, "origin", "plain");
      assertSpanBucket(
        originLine,
        "'https://trace.cafe'",
        "str",
      );
      assertSpanBucket(originLine, ";", "op");

      const winLine = heroLines[2] ?? "";
      assertSpanBucket(winLine, "const", "kw");
      assertSpanBucket(winLine, "open", "fn");

      assertVisibleLineBucket(heroLines[3] ?? "", "cmt");
      assertVisibleLineBucket(heroLines[4] ?? "", "cmt");
      assertVisibleLineBucket(heroLines[5] ?? "", "cmt");

      const listenerLine = heroLines[6] ?? "";
      assertSpanBucket(listenerLine, "window", "plain");
      assertSpanBucket(listenerLine, "addEventListener", "fn");
      assertSpanBucket(listenerLine, "'message'", "str");
      assertSpanBucket(listenerLine, "=>", "op");

      const guardLine = heroLines[7] ?? "";
      assertSpanBucket(guardLine, "if", "kw");
      assertSpanBucket(guardLine, "!==", "op");
      assertSpanBucket(guardLine, "return", "kw");

      const msgLine = heroLines[8] ?? "";
      assertSpanBucket(msgLine, "const", "kw");
      assertSpanBucket(msgLine, "?.", "op");
      assertSpanBucket(msgLine, "??", "op");

      const postLine = heroLines[10] ?? "";
      assertSpanBucket(postLine, "postMessage", "fn");
      assertSpanBucket(postLine, "'TRACE'", "str");

      const elseIfLine = heroLines[11] ?? "";
      assertSpanBucket(elseIfLine, "else", "kw");
      assertSpanBucket(elseIfLine, "if", "kw");
      assertSpanBucket(elseIfLine, "'UPLOADCOMPLETE'", "str");

      const logLine = heroLines[12] ?? "";
      assertSpanBucket(logLine, "log", "fn");
      assertSpanBucket(logLine, "'Trace opened in DevTools'", "str");
    });

    it("preserves strict monospace advance widths across every hero line", () => {
      for (const line of heroLines) {
        const check = shaper.shapeWithMonospaceCheck(line);
        assert.equal(
          check.uniformAdvance,
          true,
          `Non-monospace advance width in "${line}": ${JSON.stringify(check.unexpectedAdvances)}`,
        );
      }
    });
  });

  describe("invariants and performance", () => {
    it("maintains strict 1-to-1 monospace advance widths on dense mixed syntax", () => {
      const lines = [
        "const x: Record<string, number> = { a: 1, b: 0xFF }; // comment",
        "export class Foo extends Bar implements Baz { private readonly id = 42; }",
        'const fn = async (url = "https://a.b/c") => await fetch(url);',
      ];
      for (const line of lines) {
        const check = shaper.shapeWithMonospaceCheck(line);
        assert.equal(check.chars.length, line.length, `Unexpected glyph count on "${line}"`);
        assert.ok(
          check.uniformAdvance,
          `Monospace advance violated on "${line}": ${JSON.stringify(check.unexpectedAdvances)}`,
        );
      }
    });

    it("shapes long 500-char lines quickly in HarfBuzz without quadratic blowup", () => {
      const longComment = `// ${"hello world const if 42 ".repeat(20)}`;
      const longString = `const s = "${"https://example.com/a/b/c ".repeat(18)}";`;
      const longCode = `const r = ${"foo(bar + 1) + ".repeat(30)}0;`;

      const start = performance.now();
      for (const line of [longComment, longString, longCode]) {
        const check = shaper.shapeWithMonospaceCheck(line);
        assert.equal(check.chars.length, line.length);
        assert.ok(check.uniformAdvance);
      }
      const elapsedMs = performance.now() - start;
      assert.ok(
        elapsedMs < 500,
        `Long-line shaping took ${elapsedMs.toFixed(1)}ms (budget < 500ms)`,
      );
    });
  });
});
