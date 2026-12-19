# ts-font

OpenType `COLR` v0 + `CPAL` v1 + `GSUB` (`calt`) font compiler that bakes TypeScript & JavaScript syntax highlighting directly into any monospace TrueType font — zero JavaScript, zero `<span>` wrappers, works in `<pre>`, `<code>`, and native `<textarea>` / `<input>` elements.

Defaults to [JetBrains Mono](fonts/OFL.txt) (SIL Open Font License 1.1), producing a ~103 KB `.woff2` with built-in **Dark** and **Light** palettes selectable via standard CSS `font-palette`.

## Usage

Build the default font (`dist/ts-font.ttf` and `dist/ts-font.woff2`):

```sh
pnpm run build:font
```

Or compile any monospace `.ttf`:

```sh
python3 build/build_font.py \
  --input /path/to/MyMono-Regular.ttf \
  --output dist/my-mono-ts.ttf \
  --name "My Mono TS" \
  --dump-fea dist/ts.fea
```

### CSS Integration

```css
@font-face {
  font-family: "JetBrains Mono TS";
  src: url("./dist/ts-font.woff2") format("woff2");
}

:root {
  color-scheme: light dark;
  --code-palette: light;

  @media (prefers-color-scheme: dark) {
    --code-palette: dark;
  }
}

pre, code, textarea {
  font-family: "JetBrains Mono TS", monospace;
  font-palette: var(--code-palette);
  background: light-dark(#ffffff, #0d1117);
  color: light-dark(#1f2328, #e6edf3);
}
```

Override any of the 8 `CPAL` palette indices (`0` comment, `1` string, `2` keyword, `3` number/literal, `4` function, `5` type, `6` operator/punctuation, `7` decorator/`this`/`super`) with `@font-palette-values`:

```css
@font-palette-values --custom {
  font-family: "JetBrains Mono TS";
  base-palette: 0;
  override-colors: 2 #c792ea, 5 #82aaff;
}
```

## How It Works

1. **Empty-Glyph `COLR` v0**: Appends zero-contour placeholder glyphs (`a.kw`, `a.str`, etc.) with exact base `advanceWidth` (`lsb=0`) and maps them via `COLR` v0 back to the original contours plus a `CPAL` v1 palette index — preserving strict monospace alignment without duplicating vector outlines.
2. **Single-Pass Lexical FSM (`calt`)**: A unified left-to-right GSUB lookup handles `//`, `/* ... */`, `'...'`, `"..."`, and `` `...` `` (including `\"`/`\'`/`\\` escapes, depth-1 `${...}` template interpolation, and in-font Unicode punctuation/accents) so whichever delimiter appears first on a line wins (`'https://...'` stays a string; `// send 'PING'` stays a comment).
3. **Token Rules**: Subsequent `useExtension` (GSUB Type 7) lookups color JS/TS keywords (with `@Ident` and member-dot guards), numbers (`0xFF`, `0b101`, `1_000`, `10n`, avoiding `foo1`), PascalCase & single-letter generic types (`<T, K extends keyof T>`, `T[K]`, `: string`), decorators (`@Injectable`), function/method calls (up to 60 chars, including `?.(`), and operators/punctuation while preserving the input font's `GPOS` and `GDEF` tables.

## Development & Verification

Requires Node.js 24+, `pnpm`, Python 3.12+ with `fontTools` + `brotli`, and `uv` (for `ruff` + `basedpyright`).

```sh
pnpm run build:font      # Build dist/ts-font.ttf + dist/ts-font.woff2
pnpm run preflight       # tsc --noEmit + Tier 2 oxlint/tsrs + ruff + basedpyright + node:test
pnpm run benchmark       # HarfBuzz vs TypeScript ts.createScanner accuracy scorecard
pnpm run preview:render  # Render preview/demo.html (Dark + Light + <textarea>) via headless Chrome
```

## Known OpenType Boundaries

OpenType shapers evaluate text line-by-line with a finite lookup state machine:
- **Multi-line state**: Multi-line `/* ... */` blocks and multi-line template literals reset at `\n`.
- **Ambiguous grammar**: Quotes inside regex literals (`/'/g`) and nested `{}` blocks inside template `${...}` expressions cannot be balanced without a full parser.
