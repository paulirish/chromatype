# ChromaType

Pure-TypeScript OpenType `COLR` v0 + `CPAL` v1 + `GSUB` (`calt` / `ss01`–`ss07`) font compiler that bakes syntax highlighting for **8 languages** (TypeScript/JS, JSON, HTML, Python, CSS, SQL, Bash, Go) directly into any monospace TrueType (`.ttf`) or `.woff2` font. Zero runtime JavaScript, zero `<span>` wrappers, and works in `<pre>`, `<code>`, and live keystroke-by-keystroke native `<textarea>` / `<input>` elements.

Compiles in ~25–60ms in Node or a browser Web Worker into a compact `~89 KB` 1-language or `~105 KB` all-8-language `.woff2` (with 6 paired Dark and Light `CPAL` v1 palettes selectable via CSS `font-palette`).

**[Try the live studio →](https://paulirish.github.io/chromatype/)**

![ChromaType browser studio](docs/studio.png)

## Credit & Related Work

If this all feels familiar, you probably saw Heikki Lotvonen's [_Font with Built-In Syntax Highlighting_](https://blog.glyphdrawing.club/font-with-built-in-syntax-highlighting/) from Aug 2024 ([`FontWithASyntaxHighlighter`](https://github.com/hlotvonen/FontWithASyntaxHighlighter)). ChromaType turns those OpenType `COLR` + `calt` ideas into a pure-TypeScript binary compiler you can run on any monospace font in the browser or via npm.

If you're exploring span-free syntax highlighting on the web, also check out Dave Rupert's [MicroLighter](https://github.com/davatron5000/microlighter) (which avoids DOM `<span>` bloat via `CSS.highlights`) and [@pierre/highlights](https://diffs.com/docs#highlights).

Funny timing: while ChromaType was being built, Shu Ding at Vercel Labs launched [Geist Mono Highlight](https://geist-mono-highlight.vercel.app/) on Dec 21, 2026. It takes a wildly different bet in the same OpenType space, compiling a tiny neural word-classifier (`gpu-lexer`) directly into ~3,600 `GSUB` lookups and ~48k glyphs inside Geist Mono (plus a slick `THME` variable axis) so it guesses colors for almost any language without a picker, which is genuinely fascinating.

**Companion project:** Also check out [ThousandType](https://paulirish.github.io/ThousandType/) ([GitHub](https://github.com/paulirish/ThousandType)), which uses OpenType `reversesub` rules to bake live digit grouping (`1048576` → `1_048_576`) into terminal and web fonts without changing the underlying characters.

## Supported Languages & Accuracy

Most font-based highlighters hand-tune rules for a small demo. Here, each language is a [single-pass OpenType state machine](src/grammar/languages/) [hill-climbed in HarfBuzz](scripts/benchmark.ts) against a real tokenizer (`ts.createScanner` for TS/JS, `go/parser` for Go, and `@pierre/highlights`'s 75 grammar token types mapped to our 8 color slots for the other six):

| Language                                                   | Token acc | Oracle               | Unsupported syntax                                            |
| ---------------------------------------------------------- | --------: | -------------------- | ------------------------------------------------------------- |
| [**TypeScript / JS**](src/grammar/languages/typescript.ts) |   `99.7%` | `ts.createScanner`   | Regex literals (`/…/g`), nested `{}` in `${…}`, JSX tags      |
| [**JSON**](src/grammar/languages/json.ts)                  |  `100.0%` | `@pierre/highlights` | JSONC / JSON5 comments, distinct colors for keys vs values    |
| [**HTML**](src/grammar/languages/html.ts)                  |   `99.9%` | `@pierre/highlights` | Embedded `<script>`/`<style>` languages, standalone `>` lines |
| [**Python**](src/grammar/languages/python.ts)              |   `99.9%` | `@pierre/highlights` | Nested `{}` in f-strings, 1-letter type vars (`T`)            |
| [**CSS**](src/grammar/languages/css.ts)                    |  `100.0%` | `@pierre/highlights` | Deeply nested selectors without `&`                           |
| [**SQL**](src/grammar/languages/sql.ts)                    |   `99.4%` | `@pierre/highlights` | Dialect extensions (PL/pgSQL, `$$` dollar-quotes)             |
| [**Bash**](src/grammar/languages/bash.ts)                  |   `99.2%` | `@pierre/highlights` | Heredocs (`<<EOF`), nested `"$(…)"` command substitution      |
| [**Go**](src/grammar/languages/go.ts)                      |   `99.6%` | `go/parser`          | Qualified `pkg.Type` vs `val.Field`, shadowed builtins        |

Single-line accuracy hits **99.2% to 100%** on real-world test files with 0 monospace width errors (multi-line comments and strings/templates reset at `\n` since OpenType shapes one line at a time).

## Web Performance & Tradeoffs

- **Good fit:** You already ship a monospace webfont (adding 1 language is `~0` to `+8 KB` WOFF2; all 7 is `+14` to `+24 KB`), you want zero runtime JS and zero DOM `<span>`s, or you want live highlighting inside a native `<textarea>`.
- **Skip it if:** You stick with system `monospace` and watch every KB ([MicroLighter](https://github.com/davatron5000/microlighter) is `~4 KB` brotli), or you need dozens of languages and exact multi-line parsing ([@pierre/highlights](https://diffs.com/docs#highlights) or [Prism](https://prismjs.com/)).

Measured in Chrome (first 200 lines of `src/sfnt.ts`, warm `p50` incl. Style/Layout/Paint) and Node (all wire sizes compressed with Brotli-11 / WOFF2):

| Approach                                 | Wire (compressed)                     | Main thread (200L)                     | `<textarea>` |
| ---------------------------------------- | ------------------------------------- | -------------------------------------- | ------------ |
| **ChromaType** (over a web font)         | `~0–8 KB` (`+14–24 KB` 7 langs)       | `~15ms` shaping                        | Yes          |
| **ChromaType** (over a system font)      | `~45–155 KB` (`+14–24 KB` 7 langs)    | `~15ms` shaping                        | Yes          |
| **Pre-rendered HTML** (build time / SSR) | `0 B` JS (`+<1 KB` HTML)              | `~10ms` parse + layout (`~1.2k` spans) | No           |
| **MicroLighter** (`CSS.highlights`)      | `~4 KB` (`~6–8 KB` 7 langs)           | `~11ms` (`~3ms` JS + layout/paint)     | No           |
| **PrismJS**                              | `~5 KB` (`~11–12 KB` 7 langs)         | `~15ms` (`~4ms` JS + layout/paint)     | No           |
| **`@pierre/highlights`** (WAT / Wasm)    | `~27 KB` (`~45 KB` 7 langs)           | `~10ms` (`+~3–11ms` init)              | No           |
| **Shiki** (client-side Wasm)             | `~150–200 KB` (`~190–245 KB` 7 langs) | `~27ms` Wasm + layout/paint            | No           |
| **Geist Mono Highlight** (Dec 21, 2026)  | `~840 KB` (all langs)                 | `~330ms` shaping (`+~50ms` decode)     | Yes          |

OpenType shaping runs synchronously on the main thread during Layout, landing around `~15ms` for a real 200-line TS file (tying PrismJS and beating client-side Wasm Shiki, with `~0.6ms` Paint and zero DOM `<span>` nodes hanging around for later style recalcs). Pair with `content-visibility: auto` on long pages to defer off-screen shaping.

## Browser Support

| Environment          | Support   | Notes                                                                                                                       |
| -------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Web browsers**     | Full      | Chrome/Edge 101+, Firefox 107+, Safari 15.4+ (`COLR` v0 + `font-palette`, verified across Blink, Gecko, and macOS CoreText) |
| **Terminals / IDEs** | Not ideal | Most strip `COLR` tables or render ANSI color escapes                                                                       |

## Usage

### Static Web App (`site/`)

Build the library, CLI, and 100% client-side drag-and-drop studio (bundled with `tsdown` / `rolldown`, zero Vite):

```sh
pnpm run build
python3 -m http.server --directory site 8080
```

Pick from 6 bundled OFL monospace fonts (Inconsolata, Fira Code, Source Code Pro, JetBrains Mono, IBM Plex Mono, Roboto Mono) or drop any `.ttf`/`.woff2`, bake in one or more languages, pick a paired Dark/Light theme, edit live in `<textarea>`, and download the `.woff2` / `.ttf`.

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
import { patchFont } from "@paulirish/chromatype";

const input = await readFile("Inconsolata-Variable.ttf");
const { ttf, woff2, stats } = await patchFont(input, {
  familyName: "Inconsolata Chroma",
  languages: ["typescript", "json"], // calt = TS/JS, ss01 = JSON
  theme: "default", // default | owl | tokyo-night | catppuccin | github-high-contrast | gruvbox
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
  font-display: swap;
}

:root {
  --code-palette: dark;
  @media (prefers-color-scheme: light) {
    --code-palette: light;
  }
}

pre,
code,
textarea {
  color-scheme: light dark;
  font-family: "Inconsolata Chroma", monospace;
  font-palette: var(--code-palette);
  font-feature-settings: "calt" 1;
  background: light-dark(#ffffff, #0d1117);
  color: light-dark(#1f2328, #e6edf3);
}

/* Optional secondary language baked into the same font */
code.lang-json {
  font-feature-settings:
    "calt" 0,
    "ss01" 1;
}
```

## How It Works

Full compiler and architecture deep-dive: [docs/how-it-works.md](docs/how-it-works.md).

OpenType has no regex engine, no stack, and no cross-line state. ChromaType compiles a purpose-built finite-state IR straight into binary `GSUB` (`Type 1` + `Type 6` Format 3 wrapped in 32-bit `Type 7` Extensions), `COLR` v0, and `CPAL` v1 tables:

- **Oracle-driven hill-climbing.** Every grammar is scored in HarfBuzz (`harfbuzzjs`) against frozen real-world corpora using `ts.createScanner` (for TS/JS), `go/parser` (for Go), and `@pierre/highlights` (for JSON, HTML, Python, CSS, SQL, Bash), hitting **99.2%–100%** token accuracy with zero monospace width drift.
- **Single-pass lexical FSM.** Comments, strings, escapes, template/f-string interpolation, HTML tag-scoped strings, and 122 in-font Unicode punctuation/accent glyphs run in one left-to-right lookup so whichever delimiter appears first wins (`'https://...'` stays a string; `// 'PING'` stays a comment).
- **Live `<textarea>` reshaping in `GSUB`.** A ~30-byte identity (`delta = 0`) `mark_ident_unsafe` lookup sets `HB_GLYPH_FLAG_UNSAFE_TO_BREAK` on adjacent token glyphs, preventing Blink's incremental `ShapeResult` cache from splitting keywords mid-word as you type.
- **Zero-contour `COLR` v0 + variable font preservation.** Colored variants are empty glyphs (`lsb = 0`, exact base `advanceWidth`) pointing back to the font's original contours via `COLR` v0, preserving `GPOS`, `GDEF`, `HVAR`, and `gvar` phantom deltas (`0.000px` drift across variable `wdth`/`wght` axes).
- **Multi-language packing.** Extra glyphs, `COLR`, and `CPAL` are shared across languages, so packing all 8 languages into `calt` + `ss01`–`ss07` adds ~15 KB over the wire (~2.5 KB per extra language).

## Development & Verification

Requires Node.js 24+, `pnpm`, and Chrome (for E2E/corpus pixel probes).

```sh
pnpm run build                # Bundle dist/index.js + .d.ts, dist/cli.js, and static site/ via tsdown
pnpm run build:font           # Build default dist/chromatype.ttf + dist/chromatype.woff2
pnpm run preflight            # tsc --noEmit + Tier 2 oxlint/tsrs + oxfmt --check + node:test + Chrome E2E
pnpm run benchmark -- --all   # HarfBuzz oracle accuracy scorecard across all 8 languages (99.2%–100%)
pnpm run validate:corpus      # 5-tier validation across 17 static/variable/WOFF2 fonts + contact sheet
```

## Known OpenType Limits

OpenType shapers evaluate text line-by-line with a finite lookup state machine:

- **Multi-line state:** Multi-line `/* ... */` blocks and multi-line template literals reset at `\n`.
- **Ambiguous grammar:** Quotes inside regex literals (`/'/g`) and nested `{}` blocks inside template `${...}` expressions cannot be balanced without a full parser.
- **CFF `.otf` outlines:** Only TrueType (`glyf`/`loca`) `.ttf` and TTF-backed `.woff2` fonts are supported; CFF `.otf` inputs fail fast with an error.

## Instant Re-Theming with `@font-palette-values`

Every ChromaType font exposes the same 8 `CPAL` v1 palette indices in both Dark (`base-palette: 0`) and Light (`base-palette: 1`) palettes:

| Index | Token Role                     |
| ----: | ------------------------------ |
|   `0` | Comment                        |
|   `1` | String / template              |
|   `2` | Keyword / tag                  |
|   `3` | Number / literal               |
|   `4` | Function / method call         |
|   `5` | Type / class                   |
|   `6` | Operator / punctuation         |
|   `7` | Decorator / attribute / `this` |

Because the font only references slot indices (`0`..`7`), you can re-theme a compiled `.woff2` in 0ms purely in CSS without recompiling the binary (this is how the studio's live theme hover preview works):

```css
@font-palette-values --my-theme {
  font-family: "Inconsolata Chroma";
  base-palette: 0; /* 0 = dark, 1 = light */
  override-colors:
    2 #c792ea,
    5 #82aaff;
}

pre.custom {
  font-palette: --my-theme;
}
```
