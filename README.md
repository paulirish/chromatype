# ts-font

Pure-TypeScript OpenType `COLR` v0 + `CPAL` v1 + `GSUB` (`calt` / `ss01`–`ss20`) font compiler that bakes syntax highlighting directly into any monospace TrueType (`.ttf`) or `.woff2` font — zero runtime JavaScript, zero `<span>` wrappers, works in `<pre>`, `<code>`, and live keystroke-by-keystroke native `<textarea>` / `<input>` elements.

Defaults to [JetBrains Mono](fonts/OFL.txt) (SIL Open Font License 1.1), compiling in ~35–50 ms into a compact ~91 KB `post` v3.0 `.woff2` with built-in **Dark** and **Light** `CPAL` v1 palettes selectable via standard CSS `font-palette`.

## Usage

### CLI

Build the default font (`dist/ts-font.ttf` and `dist/ts-font.woff2`):

```sh
pnpm run build:font
```

Or compile any monospace `.ttf` / `.woff2` (including variable `gvar` fonts and multi-language single-font packing):

```sh
node src/cli.ts \
  --input /path/to/MyMono-Regular.ttf \
  --output dist/my-mono-ts.ttf \
  --name "My Mono TS" \
  --lang typescript,json \
  --theme default
```

### Programmatic ESM API

```ts
import { readFile, writeFile } from 'node:fs/promises';
import { patchFont } from 'ts-font';

const input = await readFile('JetBrainsMono-Regular.ttf');
const { ttf, woff2, stats } = await patchFont(input, {
  familyName: 'JetBrains Mono TS',
  languages: ['typescript', 'json'], // calt = TS/JS, ss01 = JSON
  theme: 'default',
});
await writeFile('jetbrains-mono-ts.woff2', woff2!);
```

### Static Web App (`site/`)

Build the npm library, CLI, and 100% client-side drag-and-drop font studio (bundled via Oxc `tsdown` / `rolldown`, zero Vite):

```sh
pnpm run build
python3 -m http.server --directory site 8080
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

/* Optional secondary language packed into the same font */
code.lang-json {
  font-feature-settings: "calt" 0, "ss01" 1;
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

1. **Empty-Glyph `COLR` v0**: Appends zero-contour placeholder glyphs with exact base `advanceWidth` (`lsb=0`) and maps them via `COLR` v0 back to the original outlines plus a `CPAL` v1 palette index — preserving strict monospace alignment without duplicating vector contours. Supports static `.ttf`, variable `gvar` fonts (patching `gvar` offsets and stripping `HVAR`/`MVAR`/`VVAR`), compressed `hmtx`, `loca` format 0→1 upgrades, and `post` v3.0.
2. **Single-Pass Lexical FSM & Live Typing**: A unified left-to-right GSUB lookup handles `//`, `/* ... */`, `'...'`, `"..."`, and `` `...` `` (including `\"`/`\'`/`\\` escapes, depth-1 `${...}` template interpolation, and in-font Unicode punctuation/accents). An identity (`delta=0`) `mark_ident_unsafe` lookup marks adjacent identifier glyphs `UNSAFE_TO_BREAK` so browsers incrementally reshape entire words on every keystroke in native `<textarea>` elements with zero JavaScript.
3. **Multi-Language Packing**: `COLR`, `CPAL`, and empty glyphs are 100% shared across languages. The primary language binds to `calt` and additional languages pack into OpenType Stylistic Sets (`ss01`–`ss20`) using 32-bit `GSUB` Type 7 Extension lookups.

## Development & Verification

Requires Node.js 24+, `pnpm`, and Google Chrome (for E2E/corpus pixel probes).

```sh
pnpm run build            # Bundle dist/index.js + .d.ts, dist/cli.js, and static site/ via tsdown
pnpm run build:font       # Build default dist/ts-font.ttf + dist/ts-font.woff2
pnpm run preflight        # tsc --noEmit + Tier 2 oxlint/tsrs + oxfmt --check + node:test + Chrome E2E
pnpm run benchmark        # HarfBuzz vs TypeScript ts.createScanner accuracy scorecard (99.7% token acc)
pnpm run validate:corpus  # 5-tier autonomous validation across 17 static/variable/WOFF2 fonts + contact sheet
pnpm run preview:render   # Render preview/demo.html (Dark + Light + <textarea>) via headless Chrome
```

## Known OpenType Boundaries

OpenType shapers evaluate text line-by-line with a finite lookup state machine:
- **Multi-line state**: Multi-line `/* ... */` blocks and multi-line template literals reset at `\n`.
- **Ambiguous grammar**: Quotes inside regex literals (`/'/g`) and nested `{}` blocks inside template `${...}` expressions cannot be balanced without a full parser.
- **CFF `.otf` outlines**: Phase 1 targets TrueType (`glyf`/`loca`) `.ttf` and TTF-backed `.woff2` fonts; CFF `.otf` fonts fail fast with an actionable error message.
