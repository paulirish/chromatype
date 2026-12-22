# ChromaType Project Plan

Roadmap, completed milestones, and open engineering tracks for **ChromaType** (`~/code/chromatype`).

---

## Completed Milestones

### Phase 1: OpenType Proof-of-Concept & TS/JS Grammar (Completed)
- [x] Build empty-glyph `COLR` v0 + `CPAL` v1 (Dark `0x0002` + Light `0x0001`) + `GSUB` (`calt`) compiler prototype.
- [x] Implement unified single-pass left-to-right lexical FSM (resolving `'https://...'` vs `// ... 'PING' -> 'PONG'`, `\"`/`\\"` escapes, `/*/` block comment guards, depth-1 `${...}` template interpolation, and 122 in-font Unicode punctuation/accent glyphs).
- [x] Build TypeScript compiler-scanner oracle (`src/ts-oracle.ts` via `ts.createScanner`) and hill-climb single-line accuracy to **99.7% exact token accuracy** (`1191/1195`) / **99.6% visible-char accuracy** (`4494/4511`) with `0` monospace violations.

### Phase 2: Pure-TS Isomorphic Compiler & Oxc Toolchain (Completed)
- [x] Replace Python `fontTools` builder with pure-TypeScript binary compiler (`src/sfnt.ts`, `src/colr-cpal.ts`, `src/gsub-compiler.ts`, `src/grammar/*`, `src/index.ts`, `src/cli.ts`) using `wawoff2` — zero Python and zero `opentype.js` dependency.
- [x] Support `post` v3.0 compact output (~89 KB `.woff2`), compressed `hmtx`, `loca` Format 0→1 auto-upgrade, OpenType `name` Format 1 `langTagRecords`, `GPOS`/`GDEF` preservation, and variable font `HVAR` + `gvar` phantom-point delta preservation (`0.000 px` width drift across `wdth`/`wght` axes).
- [x] Fix Blink incremental `ShapeResult` word-boundary caching for live keystroke-by-keystroke `<textarea>` typing purely in `GSUB` via the ~30-byte `mark_ident_unsafe` (`delta = 0`) lookup.
- [x] Configure Oxc toolchain (`tsdown` / `rolldown`, `oxfmt`, Tier 2 `oxlint` + `tsrs`, `tsc --noEmit`) emitting npm ESM package (`dist/index.js` + `.d.ts` + `dist/woff2.js`), symlink-safe CLI (`dist/cli.js`), and static web app (`site/`).
- [x] Implement multi-language single-font packing (`calt` = primary language, `ss01`–`ss20` = secondary languages over 100% shared `COLR`/`CPAL`/empty glyphs; verified with `typescript` + `json`).

### Phase 3: Autonomous 5-Tier Validation & ChromaType Web Studio (Completed)
- [x] Upgrade `src/shaper.ts` to resolve color buckets directly from `COLR` v0 (`glyphId → paletteIndex`) so `post` v3.0 fonts and actual `COLR` tables are verified directly.
- [x] Build 17-font + 3-negative-fixture real-font corpus validator (`corpus/fonts.json`, `scripts/validate-corpus.ts`) with Chrome OTS decode, Canvas 2D RGB pixel probes, and visual contact sheet generation.
- [x] Build live keystroke-by-keystroke `<textarea>` E2E verification in headless Chrome (`test/e2e/browser-validation.test.ts`).
- [x] Ship redesigned **ChromaType** static web studio (`web/` → `site/`): left-controls / right-specimen layout, 6 bundled OFL monospace preset fonts + drag-and-drop / file picker, 6 WCAG-AA curated paired Dark/Light themes, single `[ Dark | Light | Split ]` toggle booting from `prefers-color-scheme`, unified Output Bar, and Heikki Lotvonen attribution.
- [x] Rename repo, package, CLI, and outputs from `ts-font` → `chromatype`.

---

## Active & Planned Roadmap

### Phase 4: Ship-Readiness & Cross-Browser Verification (In Progress)
- [x] **Cross-Browser Verification — Firefox (146 & 155)**:
  - Verified clean OTS decode, `11/11` exact RGB matches (`dist: 0`) on DOM `<pre>`/`<textarea>` in both `font-palette: dark` and `font-palette: light`, live keystroke-by-keystroke `<textarea>` transitions (`0px` width drift), and `site/` Web Worker compile (`39 ms`) + `.woff2` download.
  - Quirk noted: Firefox Canvas 2D ignores CSS `font-palette: light` (falls back to CPAL Palette 0), so cross-browser pixel probes should target DOM `<pre>` rather than `<canvas>`.
- [x] **Cross-Browser Verification — Safari / WebKit (CoreText)**:
  - Verified on macOS Playwright WebKit 27.2 (`webkit-2413`, real CoreText): all 7 packed languages (`calt` + `ss01`–`ss06`) passed Dark + Light RGB probes (`dist = 0`, `0px`–`0.0001px` drift), `Inconsolata-Variable.ttf` at `wdth=75, wght=700` hit `0px` drift, live `<textarea>` keystroke shaping hit `0.0000px` drift (`dist = 0`), and `site/` Web Studio built in `12 ms` with `0` errors.
- [x] **GitHub Actions CI & Dependabot**:
  - Add `.github/workflows/ci.yml` (`preflight` + `benchmark`, pinned SHAs, `zizmor`-audited) and `.github/dependabot.yml`.
- [ ] **Static Site Deploy & npm Release**:
  - [x] Add GitHub Pages deployment workflow (`.github/workflows/deploy-pages.yml`, SHA-pinned, `zizmor`-audited) publishing `site/` on push to `main` (verified under `/chromatype/` subpath).
  - [ ] Enable GitHub Pages (Source: GitHub Actions) on the GitHub repo once pushed.
  - [ ] Verify `npm pack --dry-run` tarball contents and publish `@paulirish/chromatype` to npm (with Trusted Publishing / OIDC).

### Phase 5: Multi-Language Expansion (Oracle-Driven) (Completed)
All 7 everyday programming/markup languages pack cleanly into a single font (`calt` + `ss01`–`ss06`, `117 ms` compile, `60 ms` in browser Web Worker, `< 37%` of `uint16` `LookupList` headroom), verified against frozen corpora via `@pierre/highlights` (`ts.createScanner` for TypeScript) and Chrome OTS + Dark/Light RGB pixel probes:
- [x] **HTML** (`ss02`): `99.9%` token / `100.0%` visible-char accuracy — tag-scoped strings (`<p>Don't</p>` stays plain), `<!-- ... -->` comments, `<!DOCTYPE html>`, custom elements, hyphenated/boolean attributes, multi-line tag continuations, character entities.
- [x] **Python** (`ss03`): `99.9%` token / `100.0%` visible-char accuracy — `#` comments, single/double/raw/byte/f-strings + inline triple-quoted strings, `@decorator`, `self`/`cls`, keywords (`async`/`match`/`case`), `True`/`False`/`None`, builtin & PascalCase types, numbers, function defs & calls.
- [x] **CSS** (`ss04`): `100.0%` token / `100.0%` visible-char accuracy — `@layer`/`@media`/`@container`/`@keyframes`/`!important`, `--custom-properties`, properties, functions (`oklch()`, `light-dark()`, `clamp()`), hex colors vs `#id`/`.class`/`:pseudo` selectors, descendant tag selectors, dimension units, `/* ... */` comments.
- [x] **SQL** (`ss05`): `99.4%` token / `98.5%` visible-char accuracy — `--` & `/* */` comments, doubled-quote `'It''s'` escapes, case-insensitive keywords & builtin types via `[lower, upper]` `GlyphSet`s, window/aggregate functions, casts, identifier boundary guards.
- [x] **Bash / Shell** (`ss06`): `99.2%` token / `98.6%` visible-char accuracy — shebang & `#` comments vs `${#arr[@]}` / `"#hex"`, literal `'...'` vs interpolated `"..."` with `$var`/`${...}`, keywords, command-position builtins & functions, pipes/redirects/fd numbers.

### Phase 6: Font Format & Typography Craft Upgrades (Nice-to-Have)
- [ ] **CFF `.otf` Empty-Glyph Appender**:
  - Implement a compact (~150–200 LOC) pure-binary CFF empty-glyph appender (`CharStrings INDEX` `endchar` `0x0e` + `charset` + `Top DICT` offset updates + `maxp` v0.5, zero `opentype.js`) so CFF-outline `.otf` fonts (`SF Mono`, `Monaspace OTF`, `Inconsolata.otf`, `Source Code Pro OTF`) patch cleanly instead of failing fast.
- [ ] **Selective Coding Ligature Preservation (`=>`, `===`, `!==`, `<=`, `>=`, `->`)**:
  - Currently existing `GSUB` is stripped so base-font comment ligatures (`//`, `/*`, `*/`) don't break lexical FSM entry transitions.
  - Explore selectively retaining or re-binding non-comment operator ligatures (and mapping colored `.op` ligature variants in `COLR` v0) so fonts like Fira Code and JetBrains Mono keep crisp arrow/comparison ligatures alongside syntax highlighting.
- [ ] **Multi-Weight Family Support (Bold / Italic / Variable Weight Instances)**:
  - Verify and streamline patching Bold/Italic styles and bundling variable-weight CSS recipes in the web studio.
