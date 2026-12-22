# How ChromaType works

[@paulirish](https://github.com/paulirish) · Dec 2026 · Architecture & compiler notes

In short:

- ChromaType compiles syntax highlighting for 7 languages (TypeScript/JS, JSON, HTML, Python, CSS, SQL, Bash) directly into any monospace TrueType or WOFF2 font, with zero runtime JS and zero DOM spans.
- All 7 languages pack into a single ~104 KB WOFF2 (~88 KB for 1 language; each extra language adds ~2.7 KB over the wire after Brotli).
- Compilation runs in ~60 ms inside a browser Web Worker (or ~120 ms in Node for all 7 languages) via a pure-TypeScript binary OpenType compiler, with no Python or opentype.js dependency.
- Every language hits 99%+ exact token accuracy against a real tokenizer oracle (TypeScript's `ts.createScanner` for TS/JS, `@pierre/highlights` WASM lexers for the other 6) and passes headless Chrome OTS + Dark/Light RGB pixel probes.

Credit where it's due: this builds directly on Heikki Lotvonen's [Font with Built-In Syntax Highlighting](https://blog.glyphdrawing.club/font-with-built-in-syntax-highlighting/) and [FontWithASyntaxHighlighter](https://github.com/hlotvonen/FontWithASyntaxHighlighter). What ChromaType adds is an isomorphic binary compiler (so you can drop any monospace font into a browser and get a highlighted WOFF2 back), multi-language packing over shared color tables, variable-font metric preservation, live `<textarea>` support, and an oracle-driven testing loop.

---

## How can a font highlight syntax at all?

OpenType already has two features browsers execute inside HarfBuzz on every line of text:

1. **Contextual substitution (`GSUB`)**: swap one glyph ID for another based on surrounding glyphs (backtrack, input, lookahead). Normally used for Arabic shaping or `=>` ligatures; here we run a finite-state tokenizer across each line.
2. **Color layers + palettes (`COLR` v0 + `CPAL` v1)**: paint a glyph ID by referencing an existing outline glyph plus a palette slot index.

Put those two together and you get syntax highlighting without touching the DOM:

```mermaid
flowchart LR
  A["Plain text line"] --> B["GSUB calt / ss01..ss06"]
  B --> C["Empty placeholder glyph IDs (g42.kw, g18.str...)"]
  C --> D["COLR v0 redirects to original outline + palette slot 0..7"]
  D --> E["CPAL v1 Dark (0) or Light (1) via CSS font-palette"]
```

The trick that keeps file sizes tiny is **empty-glyph redirection** (`COLR` v0). When we need a keyword-colored `c`, we do _not_ duplicate the bezier contours of `c` (and we never build multi-character word ligatures, which would explode glyph counts and break 1-to-1 monospace caret/selection math). Instead, we append a zero-contour glyph to `glyf` with the exact same `advanceWidth` (and `lsb = 0`), then add a 6-byte `COLR` v0 record pointing that new glyph ID back at the original `c` outline with palette index `2` (`kw`). Every substitution stays strictly 1-to-1, preserving exact cursor positions, copy-paste, and `<textarea>` editing.

Every language shares the exact same 8 canonical color slots:

| Slot | Bucket | Role                                                                           |
| ---: | ------ | ------------------------------------------------------------------------------ |
|    0 | `cmt`  | Comments                                                                       |
|    1 | `str`  | Strings, URLs, JSON keys                                                       |
|    2 | `kw`   | Keywords, HTML tags, CSS at-rules                                              |
|    3 | `num`  | Numbers, CSS units/hex colors, HTML entities, TS/Py booleans                   |
|    4 | `fn`   | Function defs/calls, CSS properties, shell builtins                            |
|    5 | `type` | Types, classes, CSS `.class`/`#id` selectors                                   |
|    6 | `op`   | Operators and punctuation                                                      |
|    7 | `dec`  | Decorators (`@foo`), `this`/`self`, HTML attributes, CSS `:pseudo` & functions |

Anything left unsubstituted stays at its original glyph ID and inherits the element's normal CSS `color` (`plain`).

`CPAL` v1 stores two palettes in the font: palette `0` tagged `0x0002` (`USABLE_WITH_DARK_BACKGROUND`) and palette `1` tagged `0x0001` (`USABLE_WITH_LIGHT_BACKGROUND`). All 5 bundled themes pass WCAG AA (>= 4.5:1) on both dark and light surfaces, and switch with plain CSS `font-palette: dark` / `font-palette: light` (or `@media (prefers-color-scheme: dark)`).

---

## Why not translate TextMate grammars?

Because OpenType has no regex engine, no stack, no capture groups, and no memory across line breaks. Every lookup in `GSUB` is just a flat list of fixed-length glyph pattern rules evaluated left-to-right on a single line.

Trying to compile TextMate `.tmLanguage.json` into `GSUB` either explodes the lookup table past OpenType's 16-bit limits or collapses on edge cases. Instead, each language in ChromaType is a small, purpose-built OpenType IR ([src/grammar/ir.ts](../src/grammar/ir.ts)) that compiles straight to binary `GSUB` `Type 1` (single substitution) and `Type 6` Format 3 (chaining contextual substitution) lookups wrapped in 32-bit `Type 7` Extensions.

### The core trick: one unified left-to-right lexical pass

Early prototypes ran comments in one lookup and strings in another. That breaks immediately on real code:

- `'https://example.com'` gets its `//example.com` eaten as a comment.
- `// send 'PING' -> 'PONG'` opens a string at `'PING'` and leaks into the rest of the line.
- `/* " */` or `"/* not a comment */"` fight over who wins.

The fix is running **every delimiter state inside one single `GSUB` lookup** (`lex_main`), using temporary "transient" glyph IDs (`_lc`, `_bc`, `_dq`, `_sq`, `_bt`, `_te`) as the state register:

- HarfBuzz walks the line left-to-right, position by position.
- At each glyph, it checks the first matching rule: if the previous glyph is already in state `_dq` (inside a double-quoted string), `//` and `/*` never trigger because the `_dq` continuation rules sit above all entry rules.
- Escapes (`\"`, `\\`, or SQL's doubled `''`) consume two glyphs at once in state so `\\"` closes the string properly instead of escaping the closing quote.
- When a delimiter closes, it emits the final colored glyph (`str` or `cmt`), dropping out of the transient state so normal lexing resumes on the same line.
- Right after `lex_main`, one flat `Type 1` lookup normalizes every transient glyph (`_lc`, `_bc`, `_dq`, ...) into its final colored bucket (`cmt` or `str`).

We also include 122 monospace-matched non-ASCII glyphs (tabs, Latin-1 accents like `é`, smart quotes, em-dashes, arrows `→`) in the lexical glyph set so a single `→` or `café` inside a comment or string never breaks the state chain.

### Reusing the 6 transient states across wildly different languages

Rather than allocating fresh transient glyphs for each new language (which would bloat `hmtx`, `glyf`, `loca`, and `gvar` by ~218 empty glyphs per state), every language reuses the same 6 base transient suffixes in its own feature:

- **HTML**: reuses `_bt` as "inside `<tag ...>`" state. Quotes (`"` and `'`) only transition to `_dq`/`_sq` when the backtrack glyph is `_bt`. Body text like `<p>Don't break "quotes"</p>` stays 100% plain. After lexing, 3 tiny passes over `_bt` color the tag name right after `<`/`</` as `kw`, `=`/`/` as `op`, and every remaining `_bt` attribute (`class`, `data-id`, `aria-label`, `disabled`) as `dec` without any attribute wordlist.
- **Python**: reuses `_bc`/`_bt` for inline `"""..."""` / `'''...'''` triple-quoted strings, and `_te` for `f"..."` strings (coloring `{` and `}` as `op`).
- **CSS**: uses `_te` as a temporary "protected value / at-rule argument" shield so declaration values (`display: table;`) and `@layer main;` are shielded in one pass rather than adding 6 guard rules to every HTML tag selector.
- **SQL**: uses `buildWordLengthLookups({ caseInsensitive: true })`, which represents each letter as a 2-glyph `[lower, upper]` `GlyphSet` (`['s', 'S']`). Zero case permutations, constant rule count for `SELECT`, `select`, `Select`.
- **Bash**: only starts a `#` comment at start-of-line, whitespace, or `;`, so `${#LANGUAGES[@]}`, `${DIR#*/}`, `"#1a1b26"`, and `'# hash'` never accidentally turn into comments.

### Avoid split-coloring long identifiers

In `GSUB`, matching a word followed by `(` (like a function call) requires fixed-length lookahead rules. A naive 1..24 char pyramid split-colors any function longer than 24 chars (leaving the first few letters plain and coloring only the last 24).

Our fix (`buildCallCascadeLookups` in [src/grammar/ir.ts](../src/grammar/ir.ts), and the same pattern in TS/CSS) is a **5-pass chunk-8 right-to-left cascade**:

- Pass 1 colors up to 8 identifier chars immediately before `(`.
- Passes 2 through 5 each color up to 8 identifier chars immediately before an already-colored `.fn` glyph.

That covers identifiers up to 40 characters with 40 tiny rules total (fewer bytes than a single 24-length pyramid) and no split coloring.

---

## Why live `<textarea>` typing broke in Chrome (and the 30-byte fix)

When we added headless Chrome keystroke-by-keystroke E2E tests inside a native `<textarea>`, we hit a subtle Blink bug:

1. Type `cons` (plain).
2. Type `t` -> `const` should snap to red (`kw`). Instead, `const` stayed plain until you forced a full re-layout.
3. Type `x` -> `constx` stayed red instead of reverting to plain.

Why? Blink's incremental `ShapeResult` cache splits words at safe-to-break boundaries so it only reshapes the newly typed character instead of the whole token. Because `cons` had no `GSUB` match yet, HarfBuzz never flagged those glyphs as `HB_GLYPH_FLAG_UNSAFE_TO_BREAK`, so Blink cached `cons` and shaped `t` in isolation.

The fix is a ~30-byte identity lookup (`mark_ident_unsafe`) that runs right after the lex pass:

- Whenever two word/tag/property characters (`[A-Za-z0-9_$-<#/:.]`) sit next to each other, apply a `delta = 0` single substitution (`g -> g`).
- Visually it changes nothing. Internally, HarfBuzz sees a contextual rule touching both glyphs and marks the span `UNSAFE_TO_BREAK`.
- Blink immediately invalidates the whole token on every keystroke and Backspace, with `0.000 px` width drift.

---

## Pure-TS binary compiler & surviving real-world fonts

We started with a Python `fontTools` prototype, then replaced it completely with a pure-TypeScript binary SFNT compiler ([src/sfnt.ts](../src/sfnt.ts), [src/colr-cpal.ts](../src/colr-cpal.ts), [src/gsub-compiler.ts](../src/gsub-compiler.ts)) plus `wawoff2` for WOFF2 compression/decompression ([src/woff2.ts](../src/woff2.ts) `.slice()`-copies output buffers out of Emscripten's shared `HEAPU8` so sequential or concurrent calls never overwrite earlier `Uint8Array`s). No Python, no `opentype.js` (which doesn't reliably round-trip `GSUB`, `COLR`, `CPAL`, `HVAR`, or `gvar`).

Security note: `GSUB` (`Type 1`/`6`/`7`), `COLR` v0, and `CPAL` v1 are purely declarative static lookup tables — no HarfBuzz Wasm, no executable code or scripting, and `cmap` is untouched. Every browser runs the downloaded font through **OTS (OpenType Sanitizer)** before HarfBuzz or CoreText ever touches it.

Testing against a 17-font corpus of real OFL/system monospace fonts (static, variable, compressed `hmtx`, WOFF2, CFF negative fixtures) surfaced almost every OpenType edge case:

- **Stripping existing `GSUB` while keeping `GPOS` + `GDEF`**: coding fonts like JetBrains Mono and Fira Code ship `calt` ligatures (`//`, `/*`, `=>`) that turn `//` into a single ligature glyph _before_ our comment FSM ever sees two slashes. Stripping existing `GSUB` avoids all interference while keeping kerning/mark attachment (`GPOS`/`GDEF`).
- **Compressed `hmtx` & `loca` 0 -> 1 auto-upgrade**: fonts like DejaVu Sans Mono and Liberation Mono pack `numberOfHMetrics < numGlyphs` and short 16-bit `loca` tables. Appending ~2,300 empty glyphs can overflow `loca` Format 0, so we automatically upgrade `head.indexToLocFormat` to Format 1 (32-bit offsets) when needed.
- **Variable font width drift (`HVAR` + `gvar`)**: `Inconsolata-Variable.ttf` varies glyph advance width across its `wdth` axis (`75..125`). Empty placeholder glyphs have 0 outline points, so if you append empty `gvar` entries (or skip extending `HVAR`'s `DeltaSetIndexMap`), colored keywords stay at default width while plain identifiers narrow, causing visible column jitter.
  - When `HVAR` is present, we extend its `DeltaSetIndexMap` so each added glyph inherits its source glyph's exact delta set.
  - When `HVAR` is absent (like Inconsolata), we parse the source glyph's `gvar` tuples (respecting `varDataSize = 0` empty tuples and strict tuple byte bounds) and extract _only_ the 4 TrueType phantom-point deltas (`lsb`/`advanceWidth`) onto the empty placeholder glyph. Result: **0.000 px** drift across `wdth=75, wght=700`.
- **`post` v3.0 compacting**: omitting debug glyph names cuts ~20 KB from `.ttf` (pass `emitGlyphNames: true` if you want `post` v2.0 names like `g42.kw` for debugging).
- **`name` Format 1 preservation**: keeps `langTagRecords` intact when rewriting family names and adding `CPAL` palette/entry labels.
- **Reachable `COLR` v0 pruning**: `collectReachableGsubOutputGids` ([src/grammar/ir.ts](../src/grammar/ir.ts)) walks every active feature lookup and prunes `COLR` v0 entries whose `baseGlyphId` is never emitted by `GSUB` (dropping `COLR` records from 994 down to 710 for TS-only and 820 for all 7 languages, trimming ~0.5–1.2 KB WOFF2 with zero accuracy loss).
- **Fail fast on bad inputs**: CFF `.otf` fonts, proportional fonts (unless `allowProportional: true`), icon fonts, and `uint16`/`int16` writer overflows throw explicit errors immediately instead of emitting corrupt fonts that Chrome's OTS silently drops.

---

## Packing 7 languages inside OpenType's 16-bit limits

Every language packs into the same font over 100% shared glyphs, `COLR`, and `CPAL`: the first selected language binds to `calt` (on by default in CSS) and languages 2..21 bind to Stylistic Sets `ss01`..`ss20` (`font-feature-settings: "calt" 0, "ss03" 1`).

There is one hard ceiling in the OpenType spec to watch out for: `GSUB`'s `LookupList` stores each lookup's start offset as a **`uint16` (`<= 65,535` bytes)**. Even though we wrap every subtable payload in 32-bit `Type 7` Extension subtables (so the actual `ChainContext` payloads can live at arbitrary 32-bit offsets beyond 64 KB), all the lookup headers + 8-byte `ExtensionSubst` wrappers themselves still have to fit inside that first 65,535-byte window.

Here's our measured budget on JetBrains Mono:

| Packed scope        | Lookups | Subtables | Max lookup offset (`/ 65,535`) |   Raw GSUB |        TTF |        WOFF2 |
| ------------------- | ------: | --------: | -----------------------------: | ---------: | ---------: | -----------: |
| TypeScript only     |      62 |       543 |                 5,912 (`9.0%`) |     113 KB |     359 KB |  **88.2 KB** |
| TS + JSON           |      68 |       564 |                 6,170 (`9.4%`) |     116 KB |     362 KB |  **88.2 KB** |
| **All 7 languages** | **186** | **2,283** |           **24,304 (`37.1%`)** | **429 KB** | **676 KB** | **104.1 KB** |

A real example of why measuring that ceiling matters: our first CSS grammar put 9 guard rules on each of 135 HTML tag selectors = 1,215 subtables (173 KB GSUB, 21% of the entire 16-bit ceiling for CSS alone, _and_ one of those guards accidentally broke descendant selectors like `ul li`). Replacing those per-tag guards with one `_te` value-region protection pass cut CSS from 1,322 subtables down to 439 (82 KB GSUB), fixed `ul li` / `div p` / `table td`, and left 63% of the 16-bit wrapper budget still free.

And WOFF2 Brotli loves repetitive `GSUB` Coverage tables: all 6 extra languages combined add just **15.9 KB** to the shipped WOFF2 (~2.7 KB per language).

---

## How we verify it without eyeballing screenshots

Eyeballing one demo snippet hides subtle bugs (`a11y` coloring `11` as a number, `ul li` missing `li`, `Inconsolata` drifting at narrow width, Firefox Canvas ignoring `font-palette: light`). We run a 5-tier autonomous loop instead:

1. **SFNT binary & table invariants**: checksums (`head.checkSumAdjustment` + every table), `gvar` glyph-count sync, `COLR` base-glyph sort order (required for binary search in HarfBuzz/CoreText), `LookupList` 16-bit offset headroom, and WCAG AA contrast checks across all 5 themes.
2. **HarfBuzz + real tokenizer oracles (`pnpm run benchmark -- --all`)**:
   - `FontShaper` ([src/shaper.ts](../src/shaper.ts)) shapes each frozen corpus in `harfbuzzjs`, checks 1-to-1 monospace advance widths on every character, and reads each output glyph's color bucket directly from the font's `COLR` v0 table (not glyph names, so it validates `post` v3.0 web fonts directly).
   - **TypeScript/JS** scores against TypeScript's own `ts.createScanner` ([src/ts-oracle.ts](../src/ts-oracle.ts)): **99.7% exact token accuracy** (1191/1195).
   - **JSON, HTML, Python, CSS, SQL, Bash** score against [`@pierre/highlights`](https://www.npmjs.com/package/@pierre/highlights) (`LiveTokenizer.getLineRecords()` + flat 75 `tokenNames`) in [scripts/pierre-oracle.ts](../scripts/pierre-oracle.ts), restricted via `oxlint` so its 355 KB WASM can never leak into `src/` or `web/`.
   - Crucial oracle detail: we tokenize each **full corpus file** rather than line-by-line (otherwise indented CSS declarations and multi-line HTML attributes lose their block context), and skip _only_ lines whose leading comment/string came from a cross-line state (detected automatically by comparing full-file vs solo-line leading tokens).
3. **Real-font corpus validator (`pnpm run validate:corpus`)**: patches 17 real fonts (static, variable, WOFF2) + 3 negative fixtures (CFF `.otf`, proportional, icon font), verifies checksums + `gvar` + accuracy + Chrome OTS + RGB pixel probes, and renders a dark/light visual contact sheet.
4. **Headless Chrome E2E (`pnpm run test:e2e`)**:
   - Decodes the `.woff2` through Chrome's OTS sanitizer (0 errors).
   - Renders both `font-palette: dark` and `font-palette: light`, decodes the PNG in pure Node, samples the top 25% highest-contrast ink pixels inside each token's bounding box, and asserts nearest-palette-color Euclidean RGB distance matches expected buckets across **all 7 packed languages**.
   - Types keystroke-by-keystroke into a real `<textarea>` (`cons` -> `t` -> `x` -> `Backspace` -> string -> comment) and checks the painted pixels after each key.
   - Drives the static web studio (`site/`) end-to-end: <500 ms auto-demo compile, font switching, multi-language packing, concurrent `.ttf`/`.woff2` downloads while compiles are in flight, custom uploads, and error recovery.
5. **Cross-browser verification**:
   - **Firefox (Gecko, 146 / 155 / 162)**: `11/11` exact RGB matches (`dist = 0`) on DOM `<pre>`/`<textarea>` in Dark + Light, live `<textarea>` typing (`0.000 px` width drift), and `site/` Web Worker compile (`39 ms`) + `.woff2` download. One quirk: Firefox Canvas 2D ignores CSS `font-palette: light` and falls back to palette `0`, while DOM `<pre>`/`<textarea>` honors it properly, so cross-browser pixel probes target DOM `<pre>`.
   - **Safari / WebKit (macOS CoreText, WebKit 27.2)**: all 7 packed languages (`calt` + `ss01`–`ss06`) passed Dark + Light RGB probes (`dist = 0`, `0px`–`0.0001px` drift), `Inconsolata-Variable.ttf` at `wdth=75, wght=700` hit `0px` drift, live `<textarea>` keystroke shaping hit `0.0000px` drift, and `site/` built in `12 ms` with `0` errors.

---

## Honest OpenType boundaries

Because OpenType shapers evaluate each visual line independently with a finite lookup table, a few things are out of scope by physics:

- **Cross-line & run-splitting boundaries**: multi-line `/* ... */` block comments, multi-line Python docstrings, and multi-line JS template literals reset at line breaks (including soft-wrapped visual lines under `white-space: pre-wrap`). Browser spellcheck underlines (if `spellcheck="false"` is omitted on `<textarea>`) and OS font fallback on unmapped glyphs (emoji/CJK outside the 122 in-font non-ASCII glyphs) also split shaping runs mid-line.
- **Main-thread layout scaling**: shaping runs synchronously per visible line during layout (~15 ms for 200 lines in desktop Chrome). On huge multi-thousand-line code pages, pair `<pre>` blocks with `content-visibility: auto` + `contain-intrinsic-size` so off-screen blocks don't pay layout cost upfront.
- **Nested / ambiguous constructs**: quotes inside JS regex literals (`/'/g`), deeply nested `{}` inside template `${...}`, or nested `"$(...)"` inside Bash double quotes cannot be balanced without a stack.
- **CFF `.otf` outlines**: TrueType (`glyf`/`loca`) `.ttf` and TTF-backed `.woff2` work today; CFF `.otf` fails fast until we add a `CharStrings INDEX` empty-glyph appender (Phase 6 in [PLAN.md](../PLAN.md)).
- **Existing coding ligatures**: stripped alongside base `GSUB` today so comment ligatures don't swallow `//` or `/*`; selective preservation of non-comment operator ligatures (`=>`, `===`) is also a Phase 6 follow-up.
