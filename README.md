# ChromaType

Pure-TypeScript OpenType `COLR` v0 + `CPAL` v1 + `GSUB` (`calt` / `ss01`–`ss20`) font compiler that bakes syntax highlighting for **7 languages** (TypeScript/JS, JSON, HTML, Python, CSS, SQL, Bash) directly into any monospace TrueType (`.ttf`) or `.woff2` font — zero runtime JavaScript, zero `<span>` wrappers, works in `<pre>`, `<code>`, and live keystroke-by-keystroke native `<textarea>` / `<input>` elements.

Compiles in ~25–60 ms right in Node or a browser Web Worker into a compact `~89 KB` 1-language or `~105 KB` all-7-language `post` v3.0 `.woff2` (defaults to [JetBrains Mono](fonts/OFL.txt), SIL OFL 1.1) with 6 curated paired **Dark** and **Light** `CPAL` v1 palettes selectable via standard CSS `font-palette`.

> **Credit & Inspiration**: ChromaType builds directly on Heikki Lotvonen’s [*Font with Built-In Syntax Highlighting*](https://blog.glyphdrawing.club/font-with-built-in-syntax-highlighting/) and [`FontWithASyntaxHighlighter`](https://github.com/hlotvonen/FontWithASyntaxHighlighter), extending those OpenType `COLR`+`calt` techniques with a pure-TypeScript binary compiler so you can highlight any monospace font live in the browser or via npm.

## Usage

### CLI

Build the default font (`dist/chromatype.ttf` and `dist/chromatype.woff2`):

```sh
pnpm run build:font
```

Or compile any monospace `.ttf` / `.woff2` (including variable `gvar` fonts and multi-language single-font packing):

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

const input = await readFile("JetBrainsMono-Regular.ttf");
const { ttf, woff2, stats } = await patchFont(input, {
  familyName: "JetBrains Mono Chroma",
  languages: ["typescript", "json"], // calt = TS/JS, ss01 = JSON
  theme: "default",                  // default | owl | tokyo-night | catppuccin | solarized | github-high-contrast
  // Optional library-level custom palette overrides:
  // darkColors: { kw: "#c792ea" },
  // lightColors: { kw: "#7c3aed" },
});
await writeFile("jetbrains-mono-chroma.woff2", woff2!);
```

### Static Web App (`site/`)

Build the npm library, CLI, and 100% client-side drag-and-drop font studio (bundled via Oxc `tsdown` / `rolldown`, zero Vite):

```sh
pnpm run build
python3 -m http.server --directory site 8080
```

Pick from 6 bundled OFL monospace fonts (JetBrains Mono, Fira Code, IBM Plex Mono, Roboto Mono, Source Code Pro, Inconsolata) or drop any `.ttf`/`.woff2`, choose languages and a paired Dark/Light theme, edit live in `<textarea>`, and download `.woff2` / `.ttf` + ready-to-paste CSS.

### CSS Integration

```css
@font-face {
  font-family: "JetBrains Mono Chroma";
  src: url("./jetbrains-mono-chroma.woff2") format("woff2");
}

:root {
  color-scheme: light dark;
  --code-palette: light;

  @media (prefers-color-scheme: dark) {
    --code-palette: dark;
  }
}

pre, code, textarea {
  font-family: "JetBrains Mono Chroma", monospace;
  font-palette: var(--code-palette);
  font-feature-settings: "calt" 1;
  background: light-dark(#ffffff, #0d1117);
  color: light-dark(#1f2328, #e6edf3);
}

/* Optional secondary language packed into the same font */
code.lang-json {
  font-feature-settings: "calt" 0, "ss01" 1;
}
```

Override any of the 8 `CPAL` palette indices (`0` comment, `1` string, `2` keyword, `3` number/literal, `4` function, `5` type, `6` operator/punctuation, `7` decorator/`this`/`super`) via `@font-palette-values`:

```css
@font-palette-values --custom {
  font-family: "JetBrains Mono Chroma";
  base-palette: 0;
  override-colors: 2 #c792ea, 5 #82aaff;
}
```

## How We Built This

> Full architecture & compiler deep-dive: **[docs/how-it-works.md](docs/how-it-works.md)**

Instead of trying to translate stack-based TextMate regex grammars into OpenType (which has no regex engine, no stack, and no cross-line state), ChromaType compiles a small, purpose-built OpenType finite-state IR directly into binary `GSUB` (`Type 1` + `Type 6` Format 3 wrapped in 32-bit `Type 7` Extensions), `COLR` v0, and `CPAL` v1 tables:

1. **Oracle-driven hill-climbing (`ts.createScanner` + `@pierre/highlights`)**: Rather than eyeballing a few demos, we built a compiler-oracle benchmark ([src/ts-oracle.ts](src/ts-oracle.ts), [scripts/pierre-oracle.ts](scripts/pierre-oracle.ts), [scripts/benchmark.ts](scripts/benchmark.ts)) that shapes frozen real-world corpora in `harfbuzzjs`, reads every output glyph’s `COLR` v0 palette index, and scores every token — hitting **99.2%–100.0%** exact token accuracy across all 7 languages (`typescript`, `json`, `html`, `python`, `css`, `sql`, `bash`) with zero monospace width drift.
2. **Single-pass lexical FSM**: Comments, strings, escapes, template/f-string interpolation, HTML tag-scoped strings, and 122 in-font Unicode punctuation/accent glyphs (`’`, `—`, `→`, `café`) all run in one unified left-to-right lookup so whichever delimiter appears first on a line wins (`'https://...'` stays a string; `// send 'PING'` stays a comment; `<p>Don't</p>` stays plain text).
3. **Fixing live `<textarea>` typing purely inside `GSUB`**: Automated headless Chrome keystroke-by-keystroke pixel probes caught Blink’s incremental `ShapeResult` cache splitting words across edits. Adding a ~30-byte identity (`delta = 0`) `mark_ident_unsafe` lookup marks adjacent token glyphs `HB_GLYPH_FLAG_UNSAFE_TO_BREAK`, forcing browsers to reshape whole tokens on every keystroke natively.
4. **Empty-glyph `COLR` v0 & variable font preservation**: Appends zero-contour placeholder glyphs with exact base `advanceWidth` (`lsb = 0`) and maps them via `COLR` v0 back to original contours — zero outline duplication, preserving `GPOS`, `GDEF`, `HVAR`, and `gvar` phantom deltas (`0.000 px` width drift across variable `wdth`/`wght` axes).
5. **Multi-language packing**: All extra glyphs, `COLR`, and `CPAL` are shared across languages; packing all 7 languages into `calt` + `ss01`–`ss06` adds just **~15 KB** over the wire (`89.4 KB` → `104.6 KB` `.woff2`, ~2.5 KB per extra language).

## Development & Verification

Requires Node.js 24+, `pnpm`, and Google Chrome (for E2E/corpus pixel probes).

```sh
pnpm run build            # Bundle dist/index.js + .d.ts, dist/cli.js, and static site/ via tsdown
pnpm run build:font       # Build default dist/chromatype.ttf + dist/chromatype.woff2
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
