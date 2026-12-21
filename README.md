# ChromaType

Pure-TypeScript OpenType `COLR` v0 + `CPAL` v1 + `GSUB` (`calt` / `ss01`–`ss06`) font compiler that bakes syntax highlighting for **7 languages** (TypeScript/JS, JSON, HTML, Python, CSS, SQL, Bash) directly into any monospace TrueType (`.ttf`) or `.woff2` font. Zero runtime JavaScript, zero `<span>` wrappers, and works in `<pre>`, `<code>`, and live keystroke-by-keystroke native `<textarea>` / `<input>` elements.

Compiles in ~25–60ms in Node or a browser Web Worker into a compact `~89 KB` 1-language or `~105 KB` all-7-language `.woff2` (with 6 paired Dark and Light `CPAL` v1 palettes selectable via CSS `font-palette`).

![ChromaType browser studio](docs/studio.png)

## Credit & Related Work

ChromaType builds directly on Heikki Lotvonen's [*Font with Built-In Syntax Highlighting*](https://blog.glyphdrawing.club/font-with-built-in-syntax-highlighting/) ([`FontWithASyntaxHighlighter`](https://github.com/hlotvonen/FontWithASyntaxHighlighter)), turning those OpenType `COLR` + `calt` ideas into a pure-TypeScript binary compiler you can run on any monospace font in the browser or via npm.

If you're exploring span-free syntax highlighting on the web, also check out Dave Rupert's [MicroLighter](https://github.com/davatron5000/microlighter) (which avoids DOM `<span>` bloat via the CSS Custom Highlight API, `CSS.highlights`) and [Twinkleplop](https://twinkleplop.pngwn.at). ChromaType takes the zero-JS path by moving tokenization into the font itself, which also works natively inside `<textarea>` and `<input>`.

## Browser Support

| Environment | Support | Notes |
| --- | --- | --- |
| **Web browsers** | Full | Chrome/Edge 101+, Firefox 107+, Safari 15.4+ (`COLR` v0 + `font-palette`, verified across Blink, Gecko, and macOS CoreText) |
| **Terminals / IDEs** | Not ideal | Most strip `COLR` tables or render ANSI color escapes |

## Usage

### Static Web App (`site/`)

Build the library, CLI, and 100% client-side drag-and-drop studio (bundled with `tsdown` / `rolldown`, zero Vite):

```sh
pnpm run build
python3 -m http.server --directory site 8080
```

Pick from 6 bundled OFL monospace fonts (Inconsolata, Fira Code, Source Code Pro, JetBrains Mono, IBM Plex Mono, Roboto Mono) or drop any `.ttf`/`.woff2`, pack one or more languages, pick a paired Dark/Light theme, edit live in `<textarea>`, and download the `.woff2` / `.ttf`.

### CLI

Build the default font (`dist/chromatype.ttf` and `dist/chromatype.woff2`, based on [JetBrains Mono](fonts/OFL.txt), SIL OFL 1.1):

```sh
pnpm run build:font
```

Or compile any monospace `.ttf` / `.woff2` (including variable `gvar` fonts and multi-language packing):

```sh
node src/cli.ts \
  --input /path/to/MyMono-Regular.ttf \
  --output dist/my-mono-chroma.ttf \
  --name "My Mono Chroma" \
  --lang typescript,json \
  --theme tokyo-night
```

### Programmatic ESM API

```ts
import { readFile, writeFile } from "node:fs/promises";
import { patchFont } from "chromatype";

const input = await readFile("Inconsolata-Variable.ttf");
const { ttf, woff2, stats } = await patchFont(input, {
  familyName: "Inconsolata Chroma",
  languages: ["typescript", "json"], // calt = TS/JS, ss01 = JSON
  theme: "default", // default | owl | tokyo-night | catppuccin | solarized | github-high-contrast
  // Optional custom palette overrides:
  // darkColors: { kw: "#c792ea" },
  // lightColors: { kw: "#7c3aed" },
});
await writeFile("inconsolata-chroma.woff2", woff2!);
```

### CSS Integration

```css
@font-face {
  font-family: "Inconsolata Chroma";
  src: url("./inconsolata-chroma.woff2") format("woff2");
}

:root {
  color-scheme: light dark;
  --code-palette: dark;
  @media (prefers-color-scheme: light) { --code-palette: light; }
}

pre, code, textarea {
  font-family: "Inconsolata Chroma", monospace;
  font-palette: var(--code-palette);
  font-feature-settings: "calt" 1;
  background: light-dark(#ffffff, #0d1117);
  color: light-dark(#1f2328, #e6edf3);
}

/* Optional secondary language packed into the same font */
code.lang-json { font-feature-settings: "calt" 0, "ss01" 1; }
```

You can also override any of the 8 `CPAL` palette indices (`0` comment, `1` string, `2` keyword, `3` number/literal, `4` function, `5` type, `6` operator/punctuation, `7` decorator/`this`/`super`) purely in CSS without rebuilding the font:

```css
@font-palette-values --custom {
  font-family: "Inconsolata Chroma";
  base-palette: 0;
  override-colors: 2 #c792ea, 5 #82aaff;
}
```

## How It Works

Full compiler and architecture deep-dive: [docs/how-it-works.md](docs/how-it-works.md).

OpenType has no regex engine, no stack, and no cross-line state. ChromaType compiles a purpose-built finite-state IR straight into binary `GSUB` (`Type 1` + `Type 6` Format 3 wrapped in 32-bit `Type 7` Extensions), `COLR` v0, and `CPAL` v1 tables:

- **Oracle-driven hill-climbing.** Every grammar is scored in HarfBuzz (`harfbuzzjs`) against frozen real-world corpora using `ts.createScanner` (for TS/JS) and `@pierre/highlights` (for JSON, HTML, Python, CSS, SQL, Bash), hitting **99.2%–100%** token accuracy with zero monospace width drift.
- **Single-pass lexical FSM.** Comments, strings, escapes, template/f-string interpolation, HTML tag-scoped strings, and 122 in-font Unicode punctuation/accent glyphs run in one left-to-right lookup so whichever delimiter appears first wins (`'https://...'` stays a string; `// 'PING'` stays a comment).
- **Live `<textarea>` reshaping in `GSUB`.** A ~30-byte identity (`delta = 0`) `mark_ident_unsafe` lookup sets `HB_GLYPH_FLAG_UNSAFE_TO_BREAK` on adjacent token glyphs, preventing Blink's incremental `ShapeResult` cache from splitting keywords mid-word as you type.
- **Zero-contour `COLR` v0 + variable font preservation.** Colored variants are empty glyphs (`lsb = 0`, exact base `advanceWidth`) pointing back to the font's original contours via `COLR` v0, preserving `GPOS`, `GDEF`, `HVAR`, and `gvar` phantom deltas (`0.000px` drift across variable `wdth`/`wght` axes).
- **Multi-language packing.** Extra glyphs, `COLR`, and `CPAL` are shared across languages, so packing all 7 languages into `calt` + `ss01`–`ss06` adds ~15 KB over the wire (~2.5 KB per extra language).

## Development & Verification

Requires Node.js 24+, `pnpm`, and Chrome (for E2E/corpus pixel probes).

```sh
pnpm run build                # Bundle dist/index.js + .d.ts, dist/cli.js, and static site/ via tsdown
pnpm run build:font           # Build default dist/chromatype.ttf + dist/chromatype.woff2
pnpm run preflight            # tsc --noEmit + Tier 2 oxlint/tsrs + oxfmt --check + node:test + Chrome E2E
pnpm run benchmark -- --all   # HarfBuzz oracle accuracy scorecard across all 7 languages (99.2%–100%)
pnpm run validate:corpus      # 5-tier validation across 17 static/variable/WOFF2 fonts + contact sheet
pnpm run preview:render       # Render preview/demo.html (Dark + Light + <textarea>) via headless Chrome
```

## Known OpenType Limits

OpenType shapers evaluate text line-by-line with a finite lookup state machine:

- **Multi-line state:** Multi-line `/* ... */` blocks and multi-line template literals reset at `\n`.
- **Ambiguous grammar:** Quotes inside regex literals (`/'/g`) and nested `{}` blocks inside template `${...}` expressions cannot be balanced without a full parser.
- **CFF `.otf` outlines:** Only TrueType (`glyf`/`loca`) `.ttf` and TTF-backed `.woff2` fonts are supported; CFF `.otf` inputs fail fast with an error.
