import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { SQL_GRAMMAR } from "../src/grammar/languages/sql.ts";
import { patchFont } from "../src/index.ts";
import { FontShaper } from "../src/shaper.ts";
import type { ColorBucket } from "../src/shaper.ts";

const JETBRAINS_PATH = new URL("../fonts/JetBrainsMono-Regular.ttf", import.meta.url);
const baseFontBytes = new Uint8Array(readFileSync(JETBRAINS_PATH));

const patchedSingle = await patchFont(baseFontBytes, {
  languages: [SQL_GRAMMAR],
  includeWoff2: false,
});
const shaper = FontShaper.fromBytes(patchedSingle.ttf, "sql-single");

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

describe("SQL OpenType shaping", () => {
  test("highlights -- line comments and /* */ block comments without leaking quotes or keywords", () => {
    const lineComment = `-- don't break on 'quotes' or SELECT 42 /* nested */`;
    assert.equal(bucketOf(lineComment, lineComment), "cmt");

    const blockComment = `/* Inline block comment with SELECT 'str' and 42 */ UPDATE t SET x = 1;`;
    assert.equal(
      bucketOf(blockComment, "/* Inline block comment with SELECT 'str' and 42 */"),
      "cmt",
    );
    assert.equal(bucketOf(blockComment, "UPDATE"), "kw");
    assert.equal(bucketOf(blockComment, "1"), "num");

    const multiBlock = `SELECT /* one */ 1 /*/*/ + /**/ 2;`;
    assert.equal(bucketOf(multiBlock, "/* one */"), "cmt");
    assert.equal(bucketOf(multiBlock, "/*/*/"), "cmt");
    assert.equal(bucketOf(multiBlock, "/**/"), "cmt");
    assert.equal(bucketOf(multiBlock, "1"), "num");
    assert.equal(bucketOf(multiBlock, "2"), "num");
  });

  test("highlights single-quoted strings with SQL '' escapes and protects -- / /* inside strings", () => {
    const line = `INSERT INTO t VALUES ('It''s variable-width safe', 'Supports -- flags and /* literal */', '''', '');`;
    assert.equal(bucketOf(line, "'It''s variable-width safe'"), "str");
    assert.equal(bucketOf(line, "'Supports -- flags and /* literal */'"), "str");
    assert.equal(bucketOf(line, "''''"), "str");
    assert.equal(bucketOf(line, "''"), "str");
    assert.equal(bucketOf(line, "INSERT"), "kw");
  });

  test("highlights mixed-case SQL keywords, booleans, and NULL", () => {
    const line = `select a from x Left Outer Join y on x.id = y.id where a is not null and b = true or c = false;`;
    assert.equal(bucketOf(line, "select"), "kw");
    assert.equal(bucketOf(line, "from"), "kw");
    assert.equal(bucketOf(line, "Left"), "kw");
    assert.equal(bucketOf(line, "Outer"), "kw");
    assert.equal(bucketOf(line, "Join"), "kw");
    assert.equal(bucketOf(line, "null"), "kw");
    assert.equal(bucketOf(line, "true"), "kw");
    assert.equal(bucketOf(line, "false"), "kw");
  });

  test("highlights builtin types including parameterized VARCHAR(128), ::INT, and DOUBLE PRECISION", () => {
    const ddl = `CREATE TABLE t (name VARCHAR(128), acc NUMERIC(5, 2));`;
    assert.equal(bucketOf(ddl, "VARCHAR"), "type");
    assert.equal(bucketOf(ddl, "128"), "num");
    assert.equal(bucketOf(ddl, "NUMERIC"), "type");

    const castLine = `SELECT u.user_id::INT, CAST(u.score AS DOUBLE PRECISION) FROM users u;`;
    assert.equal(bucketOf(castLine, "::"), "op");
    assert.equal(bucketOf(castLine, "INT"), "type");
    assert.equal(bucketOf(castLine, "CAST"), "fn");
    assert.equal(bucketOf(castLine, "DOUBLE"), "type");
    assert.equal(bucketOf(castLine, "PRECISION"), "type");
  });

  test("highlights SQL functions, numbers, and operators", () => {
    const line = `SELECT COUNT(*), DATE_TRUNC('day', u.updated_at), ROUND(99.70 + .5 + 1.5e-3, 1) FROM users u WHERE u.id <> 0 AND u.role != 'guest';`;
    assert.equal(bucketOf(line, "COUNT"), "fn");
    assert.equal(bucketOf(line, "*"), "op");
    assert.equal(bucketOf(line, "DATE_TRUNC"), "fn");
    assert.equal(bucketOf(line, "ROUND"), "fn");
    assert.equal(bucketOf(line, "99.70"), "num");
    assert.equal(bucketOf(line, ".5"), "num");
    assert.equal(bucketOf(line, "1.5e-3"), "num");
    assert.equal(bucketOf(line, "<>"), "op");
    assert.equal(bucketOf(line, "!="), "op");

    const longFn = `SELECT get_font_advance_width_info(build_id) FROM font_builds;`;
    assert.equal(bucketOf(longFn, "get_font_advance_width_info"), "fn");
  });

  test("guards keyword/type boundaries inside identifiers and after member dots", () => {
    const line = `SELECT select_count, from_address, order_total, created_from, is_selected, table_name, b.default, t.key, u.date, item99 FROM order_items;`;
    assert.equal(bucketOf(line, "select_count"), "plain");
    assert.equal(bucketOf(line, "from_address"), "plain");
    assert.equal(bucketOf(line, "order_total"), "plain");
    assert.equal(bucketOf(line, "created_from"), "plain");
    assert.equal(bucketOf(line, "is_selected"), "plain");
    assert.equal(bucketOf(line, "table_name"), "plain");
    assert.equal(bucketOf(line, "default"), "plain");
    assert.equal(bucketOf(line, "key"), "plain");
    assert.equal(bucketOf(line, "date"), "plain");
    assert.equal(bucketOf(line, "item99"), "plain");
  });

  test("packs cleanly as ss01 alongside typescript with strict monospace widths", async () => {
    const packed = await patchFont(baseFontBytes, {
      languages: ["typescript", SQL_GRAMMAR],
      includeWoff2: false,
    });
    const multiShaper = FontShaper.fromBytes(packed.ttf, "ts+sql");
    const sqlLine = `SELECT COUNT(*), u.id::INT FROM users u WHERE u.note <> 'It''s ok' AND u.score >= 99.70;`;
    const check = multiShaper.shapeWithMonospaceCheck(sqlLine, ["-calt", "+ss01"]);
    assert.equal(check.uniformAdvance, true);
    assert.equal(check.chars[0]?.bucket, "kw");
    assert.equal(check.chars[sqlLine.indexOf("COUNT")]?.bucket, "fn");
    assert.equal(check.chars[sqlLine.indexOf("INT")]?.bucket, "type");
    assert.equal(check.chars[sqlLine.indexOf("'It''s ok'")]?.bucket, "str");
    assert.equal(check.chars[sqlLine.indexOf("99.70")]?.bucket, "num");
  });
});
