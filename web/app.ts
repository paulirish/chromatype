import { LANGUAGES } from "../src/grammar/languages/index.ts";
import { COLORED_BUCKETS, getThemePreset, THEME_PRESETS } from "../src/grammar/themes.ts";
import type { ColoredBucket, ThemePreset } from "../src/grammar/themes.ts";
import type { PatchFontOptions, PatchFontStats } from "../src/index.ts";
import type { WorkerRequest, WorkerResponse } from "./worker.ts";

type SpecimenPolarity = "light" | "dark";
type ChromePolarity = "light" | "dark";

interface FontPreset {
  readonly id: string;
  readonly label: string;
  readonly fileName: string;
  readonly url: string;
  readonly defaultFamily: string;
  readonly baselineWoff2Bytes: number;
}

interface CodeSample {
  readonly id: string;
  readonly label: string;
  readonly languageId: string;
  readonly code: string;
}

const FALLBACK_FAMILY_NAME = "ChromaType Font";
const MIN_FONT_SIZE = 11;
const MAX_FONT_SIZE = 22;
const COMPILE_FLASH_MS = 550;
const IDLE_WOFF2_DELAY_MS = 280;
const FAMILY_DEBOUNCE_MS = 120;

const SWATCH_BAR_BUCKETS: readonly ColoredBucket[] = ["kw", "str", "fn"];

const FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    fileName: "JetBrainsMono-Regular.ttf",
    url: "./fonts/JetBrainsMono-Regular.ttf",
    defaultFamily: "JetBrains Mono Chroma",
    baselineWoff2Bytes: 92_396,
  },
  {
    id: "fira-code",
    label: "Fira Code",
    fileName: "FiraCode-Variable.ttf",
    url: "./fonts/FiraCode-Variable.ttf",
    defaultFamily: "Fira Code Chroma",
    baselineWoff2Bytes: 106_344,
  },
  {
    id: "ibm-plex-mono",
    label: "IBM Plex Mono",
    fileName: "IBMPlexMono-Regular.ttf",
    url: "./fonts/IBMPlexMono-Regular.ttf",
    defaultFamily: "IBM Plex Mono Chroma",
    baselineWoff2Bytes: 39_244,
  },
  {
    id: "roboto-mono",
    label: "Roboto Mono",
    fileName: "RobotoMono-Variable.ttf",
    url: "./fonts/RobotoMono-Variable.ttf",
    defaultFamily: "Roboto Mono Chroma",
    baselineWoff2Bytes: 105_240,
  },
  {
    id: "source-code-pro",
    label: "Source Code Pro",
    fileName: "SourceCodePro-Variable.ttf",
    url: "./fonts/SourceCodePro-Variable.ttf",
    defaultFamily: "Source Code Pro Chroma",
    baselineWoff2Bytes: 89_652,
  },
  {
    id: "inconsolata",
    label: "Inconsolata",
    fileName: "Inconsolata-Variable.ttf",
    url: "./fonts/Inconsolata-Variable.ttf",
    defaultFamily: "Inconsolata Chroma",
    baselineWoff2Bytes: 151_708,
  },
];

const SAMPLES: readonly CodeSample[] = [
  {
    id: "ts-generics",
    label: "TypeScript",
    languageId: "typescript",
    code: [
      'import type { Readable } from "node:stream";',
      '/* Inline comment with "str" and 42 */',
      '@Injectable("http-client")',
      "export class ApiClient<T extends object> {",
      '  private readonly base = "https://api.example.com";',
      "  public static retries: number = 3;",
      "  async fetchUser(id: number, flags = 0x1F) {",
      "    const max = 1_000, ratio = 3.14, ok = true;",
      "    const url = `${this.base}/users/${id}`;",
      "    if (id <= 0 || Number.isNaN(flags)) {",
      "      throw new RangeError('Bad id');",
      "    }",
      "    const res = await fetch(url);",
      "    return (await res.json()) as Promise<T>;",
      "  }",
      "}",
    ].join("\n"),
  },
  ...LANGUAGES.filter((lang) => lang.id !== "typescript").map((lang) => ({
    id: `${lang.id}-sample`,
    label: lang.name,
    languageId: lang.id,
    code: lang.sampleCode,
  })),
];

interface AppState {
  activePresetId: string | null;
  activeFileName: string;
  activeFormat: "ttf" | "woff2";
  activeIsProportionalOverride: boolean;
  pendingProportionalFile: { fileName: string; bytes: ArrayBuffer } | null;
  familyName: string;
  familyTouched: boolean;
  languages: string[];
  activePreviewLang: string;
  themeId: string;
  hoveredThemeId: string | null;
  viewMode: SpecimenPolarity;
  chromePolarity: ChromePolarity;
  syntaxEnabled: boolean;
  fontSize: number;
  activeSampleId: string;
  sampleDirty: boolean;
  nextRequestId: number;
  latestBuildId: number;
  lastCompiledBuildId: number;
  activeCompileId: number | null;
  pendingWoff2BuildId: number | null;
  pendingWoff2AfterCompile: boolean;
  pendingTtfAfterCompile: boolean;
  lastTtf: Uint8Array | null;
  lastWoff2: Uint8Array | null;
  lastWoff2CompressMs: number | null;
  baselineWoff2Bytes: number | null;
  lastStats: PatchFontStats | null;
  lastSourceBytes: number;
  activeFontFace: FontFace | null;
  uiCssFontFace: FontFace | null;
  uiCssRequestId: number;
  uiCssFontKey: string | null;
  fontSwapCounter: number;
  idlePreloadScheduled: boolean;
}

function getEl<T extends HTMLElement>(id: string, ctor: abstract new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Missing required element #${id}`);
  }
  return el;
}

const dom = {
  chromeThemeBtn: getEl("chrome-theme-btn", HTMLButtonElement),
  dropzone: getEl("dropzone", HTMLDivElement),
  fileInput: getEl("font-file-input", HTMLInputElement),
  chooseFontBtn: getEl("choose-font-btn", HTMLButtonElement),
  dropzoneHeadline: getEl("dropzone-headline", HTMLSpanElement),
  dropzoneSubline: getEl("dropzone-subline", HTMLSpanElement),
  deckAlerts: getEl("deck-alerts", HTMLDivElement),
  dropzoneError: getEl("dropzone-error", HTMLDivElement),
  dropzoneErrorText: getEl("dropzone-error-text", HTMLParagraphElement),
  dismissErrorBtn: getEl("dismiss-error-btn", HTMLButtonElement),
  propWarning: getEl("proportional-warning", HTMLDivElement),
  propWarningText: getEl("proportional-warning-text", HTMLParagraphElement),
  patchAnywayBtn: getEl("patch-anyway-btn", HTMLButtonElement),
  dismissWarnBtn: getEl("dismiss-warn-btn", HTMLButtonElement),
  fontPresetGrid: getEl("font-preset-grid", HTMLDivElement),
  languageGrid: getEl("language-grid", HTMLDivElement),
  langPackSummary: getEl("lang-pack-summary", HTMLSpanElement),
  themeGrid: getEl("theme-grid", HTMLDivElement),
  themeMoreBtn: getEl("theme-more-btn", HTMLButtonElement),
  themeMorePopover: getEl("theme-more-popover", HTMLDivElement),
  studioStage: getEl("studio-stage", HTMLElement),
  stageLangReadout: getEl("stage-lang-readout", HTMLSpanElement),
  resetSampleBtn: getEl("reset-sample-btn", HTMLButtonElement),
  syntaxToggleBtn: getEl("syntax-toggle-btn", HTMLButtonElement),
  viewLightBtn: getEl("view-light-btn", HTMLButtonElement),
  viewDarkBtn: getEl("view-dark-btn", HTMLButtonElement),
  sizeDecBtn: getEl("size-dec-btn", HTMLButtonElement),
  sizeIncBtn: getEl("size-inc-btn", HTMLButtonElement),
  sizeReadout: getEl("size-readout", HTMLSpanElement),
  specimenShell: getEl("specimen-shell", HTMLDivElement),
  specimenPaletteReadout: getEl("specimen-palette-readout", HTMLSpanElement),
  editor: getEl("editor", HTMLTextAreaElement),
  editableHint: getEl("editable-hint", HTMLSpanElement),
  compileIndicator: getEl("compile-indicator", HTMLSpanElement),
  compileIndicatorText: getEl("compile-indicator-text", HTMLSpanElement),
  familyNameInput: getEl("family-name-input", HTMLInputElement),
  sizeSummary: getEl("size-summary", HTMLSpanElement),
  copyCssBtn: getEl("copy-css-btn", HTMLButtonElement),
  cssDrawer: getEl("css-drawer", HTMLDivElement),
  cssEmbedCode: getEl("css-embed-code", HTMLElement),
  downloadTtfBtn: getEl("download-ttf-btn", HTMLButtonElement),
  downloadWoff2Btn: getEl("download-woff2-btn", HTMLButtonElement),
  downloadWoff2Item: getEl("download-woff2-item", HTMLButtonElement),
  downloadMenuTrigger: getEl("download-menu-trigger", HTMLButtonElement),
  downloadMenu: getEl("download-menu", HTMLDivElement),
  dragOverlay: getEl("drag-overlay", HTMLDivElement),
};

const hoverPaletteStyle = document.createElement("style");
hoverPaletteStyle.id = "theme-hover-palette";
document.head.append(hoverPaletteStyle);

const state: AppState = {
  activePresetId: FONT_PRESETS[0]?.id ?? "jetbrains-mono",
  activeFileName: FONT_PRESETS[0]?.fileName ?? "JetBrainsMono-Regular.ttf",
  activeFormat: "ttf",
  activeIsProportionalOverride: false,
  pendingProportionalFile: null,
  familyName: FONT_PRESETS[0]?.defaultFamily ?? "JetBrains Mono Chroma",
  familyTouched: false,
  languages: ["typescript"],
  activePreviewLang: "typescript",
  themeId: "default",
  hoveredThemeId: null,
  viewMode: "light",
  chromePolarity: "light",
  syntaxEnabled: true,
  fontSize: 15,
  activeSampleId: "ts-generics",
  sampleDirty: false,
  nextRequestId: 1,
  latestBuildId: 0,
  lastCompiledBuildId: 0,
  activeCompileId: null,
  pendingWoff2BuildId: null,
  pendingWoff2AfterCompile: false,
  pendingTtfAfterCompile: false,
  lastTtf: null,
  lastWoff2: null,
  lastWoff2CompressMs: null,
  baselineWoff2Bytes: FONT_PRESETS[0]?.baselineWoff2Bytes ?? null,
  lastStats: null,
  lastSourceBytes: 0,
  activeFontFace: null,
  uiCssFontFace: null,
  uiCssRequestId: 0,
  uiCssFontKey: null,
  fontSwapCounter: 0,
  idlePreloadScheduled: false,
};

const presetFontCache = new Map<string, ArrayBuffer>();
const loadedLabelFonts = new Set<string>();
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

let compileDebounceTimer: number | null = null;
let compileFlashTimer: number | null = null;
let idleWoff2Timer: number | null = null;
let dragDepth = 0;

function formatKb(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

function slugifyFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "chromatype-font";
}

function escapeCssString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function resolvedFamilyName(): string {
  return state.familyName.trim() || FALLBACK_FAMILY_NAME;
}

function langDisplayName(langId: string): string {
  const lang = LANGUAGES.find((l) => l.id === langId);
  return lang ? lang.name : langId;
}

function featureTagForLanguageIndex(index: number): string {
  if (index === 0) {
    return "calt";
  }
  return `ss${String(index).padStart(2, "0")}`;
}

function featureTagTooltip(tag: string): string {
  if (tag === "calt") {
    return 'OpenType "calt" (Contextual Alternates) — default language, active automatically when this font is used.';
  }
  return `OpenType "${tag}" (Stylistic Set) — packed in the same font. Activate in CSS with font-feature-settings: "calt" 0, "${tag}" 1.`;
}

function labelFontFamily(presetId: string): string {
  return `ChromaTypeLabel_${presetId}`;
}

async function registerPresetLabelFont(presetId: string, bytes: ArrayBuffer): Promise<void> {
  if (loadedLabelFonts.has(presetId)) {
    return;
  }
  loadedLabelFonts.add(presetId);
  try {
    const face = new FontFace(labelFontFamily(presetId), bytes.slice(0));
    await face.load();
    document.fonts.add(face);
    const btn = dom.fontPresetGrid.querySelector<HTMLButtonElement>(
      `[data-font-preset="${presetId}"]`,
    );
    if (btn) {
      btn.style.fontFamily = `"${labelFontFamily(presetId)}", var(--font-mono)`;
    }
  } catch {
    loadedLabelFonts.delete(presetId);
  }
}

function scheduleIdlePresetPreload(): void {
  if (state.idlePreloadScheduled) {
    return;
  }
  state.idlePreloadScheduled = true;

  const runPreload = async (): Promise<void> => {
    for (const preset of FONT_PRESETS) {
      if (presetFontCache.has(preset.id)) {
        const cached = presetFontCache.get(preset.id);
        if (cached) {
          await registerPresetLabelFont(preset.id, cached);
        }
        continue;
      }
      try {
        const response = await fetch(preset.url);
        if (!response.ok) {
          continue;
        }
        const bytes = await response.arrayBuffer();
        presetFontCache.set(preset.id, bytes);
        await registerPresetLabelFont(preset.id, bytes);
      } catch {
        // Non-fatal: preset will still fetch on click
      }
    }
  };

  if (typeof globalThis.requestIdleCallback === "function") {
    globalThis.requestIdleCallback(() => {
      void runPreload();
    });
  } else {
    globalThis.setTimeout(() => {
      void runPreload();
    }, 450);
  }
}

function isCompilePending(): boolean {
  return compileDebounceTimer !== null || state.activeCompileId !== null;
}

function clearCompileDebounce(): void {
  if (compileDebounceTimer !== null) {
    window.clearTimeout(compileDebounceTimer);
    compileDebounceTimer = null;
  }
}

function clearIdleWoff2Timer(): void {
  if (idleWoff2Timer !== null) {
    window.clearTimeout(idleWoff2Timer);
    idleWoff2Timer = null;
  }
}

function clearCompileFlashTimer(): void {
  if (compileFlashTimer !== null) {
    window.clearTimeout(compileFlashTimer);
    compileFlashTimer = null;
  }
}

function showCompilingIndicator(): void {
  clearCompileFlashTimer();
  dom.compileIndicator.dataset.state = "compiling";
  dom.compileIndicator.dataset.flash = "false";
  dom.compileIndicatorText.textContent = "Rebuilding…";
}

function showCompiledIndicator(elapsedMs: number): void {
  clearCompileFlashTimer();
  const rounded = Math.max(1, Math.round(elapsedMs));
  dom.compileIndicator.dataset.state = "ready";
  dom.compileIndicatorText.textContent = `Built in ${String(rounded)} ms`;
  dom.compileIndicator.dataset.flash = "true";
  compileFlashTimer = window.setTimeout(() => {
    compileFlashTimer = null;
    dom.compileIndicator.dataset.flash = "false";
  }, COMPILE_FLASH_MS);
}

function showCompileErrorIndicator(): void {
  clearCompileFlashTimer();
  dom.compileIndicator.dataset.state = "error";
  dom.compileIndicator.dataset.flash = "false";
  dom.compileIndicatorText.textContent = "Build error";
}

function hideDropzoneAlerts(): void {
  dom.deckAlerts.hidden = true;
  dom.dropzoneError.hidden = true;
  dom.dropzoneErrorText.textContent = "";
  dom.propWarning.hidden = true;
  dom.propWarningText.textContent = "";
  state.pendingProportionalFile = null;
}

function showDropzoneError(message: string): void {
  dom.propWarning.hidden = true;
  state.pendingProportionalFile = null;
  dom.dropzoneErrorText.textContent = message;
  dom.dropzoneError.hidden = false;
  dom.deckAlerts.hidden = false;
  dom.dropzone.dataset.state = "error";
}

function showProportionalWarning(fileName: string, bytes: ArrayBuffer, message: string): void {
  dom.dropzoneError.hidden = true;
  state.pendingProportionalFile = { fileName, bytes };
  dom.propWarningText.textContent = message;
  dom.propWarning.hidden = false;
  dom.deckAlerts.hidden = false;
  dom.dropzone.dataset.state = "error";
}

function renderDropzoneState(): void {
  const isCustom = state.activePresetId === null;
  dom.dropzone.dataset.state = isCustom ? "custom" : "preset";

  if (isCustom) {
    dom.dropzoneHeadline.textContent = state.activeFileName;
    dom.dropzoneSubline.textContent = state.activeFormat.toUpperCase();
    if (state.activeIsProportionalOverride) {
      const pill = document.createElement("span");
      pill.className = "prop-pill";
      pill.textContent = "Proportional";
      dom.dropzoneSubline.append(pill);
    }
    dom.dropzoneSubline.hidden = false;
    dom.chooseFontBtn.hidden = false;
  } else {
    dom.dropzoneHeadline.textContent = "Drop .ttf / .woff2";
    dom.dropzoneSubline.textContent = "";
    dom.dropzoneSubline.hidden = true;
    dom.chooseFontBtn.hidden = true;
  }
}

function renderFontPresets(loadingPresetId: string | null = null): void {
  dom.fontPresetGrid.replaceChildren();
  for (const preset of FONT_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "font-strip-btn";
    btn.dataset.fontPreset = preset.id;
    btn.setAttribute("aria-pressed", String(state.activePresetId === preset.id));
    if (loadingPresetId === preset.id) {
      btn.dataset.loading = "true";
    }
    if (loadedLabelFonts.has(preset.id)) {
      btn.style.fontFamily = `"${labelFontFamily(preset.id)}", var(--font-mono)`;
    }
    btn.textContent = preset.label;
    btn.addEventListener("click", () => {
      void selectFontPreset(preset);
    });
    dom.fontPresetGrid.append(btn);
  }
}

function renderLanguageGrid(): void {
  dom.languageGrid.replaceChildren();
  const nextExtraTag = featureTagForLanguageIndex(state.languages.length);
  const primaryLangName = langDisplayName(state.languages[0] ?? "typescript");

  for (const lang of LANGUAGES) {
    const idx = state.languages.indexOf(lang.id);
    const packed = idx !== -1;
    const isActivePreview = packed && state.activePreviewLang === lang.id;
    const isSole = packed && state.languages.length === 1;
    const tag = packed ? featureTagForLanguageIndex(idx) : null;

    const pill = document.createElement("div");
    pill.className = "lang-pill";
    pill.dataset.langOption = lang.id;
    pill.dataset.packed = String(packed);
    pill.dataset.activePreview = String(isActivePreview);
    pill.dataset.sole = String(isSole);

    const mainBtn = document.createElement("button");
    mainBtn.type = "button";
    mainBtn.className = "lang-pill-main";
    mainBtn.dataset.langSelect = lang.id;
    mainBtn.setAttribute("aria-pressed", String(isActivePreview));
    if (packed && tag) {
      mainBtn.title = isActivePreview
        ? `Previewing ${lang.name} (${tag}). ${featureTagTooltip(tag)}`
        : `Preview ${lang.name} (${tag}) in the editor. ${featureTagTooltip(tag)}`;
    } else {
      mainBtn.title = `Switch to ${lang.name} as the primary (calt) language, or click + to pack it alongside ${primaryLangName}.`;
    }

    const nameSpan = document.createElement("span");
    nameSpan.textContent = lang.shortName;
    mainBtn.append(nameSpan);

    if (packed && tag) {
      const tagSpan = document.createElement("span");
      tagSpan.className = "lang-pill-tag";
      tagSpan.textContent = tag;
      tagSpan.title = featureTagTooltip(tag);
      mainBtn.append(tagSpan);
    }

    mainBtn.addEventListener("click", () => {
      selectLanguagePrimaryOrPreview(lang.id);
    });

    const cartBtn = document.createElement("button");
    cartBtn.type = "button";
    cartBtn.className = "lang-pill-cart";
    cartBtn.dataset.langCart = lang.id;
    if (packed) {
      cartBtn.textContent = "×";
      cartBtn.setAttribute("aria-label", `Remove ${lang.name} from font pack`);
      cartBtn.title = `Remove ${lang.name} from this font pack`;
    } else {
      cartBtn.textContent = "+";
      cartBtn.setAttribute("aria-label", `Add ${lang.name} to font pack`);
      cartBtn.title = `Pack ${lang.name} into this font as OpenType ${nextExtraTag} (Stylistic Set) — ship multiple languages in one .woff2`;
    }
    cartBtn.addEventListener("click", () => {
      toggleLanguageInPack(lang.id, !packed);
    });

    pill.append(mainBtn, cartBtn);
    dom.languageGrid.append(pill);
  }

  if (state.languages.length > 1) {
    dom.langPackSummary.textContent = `${String(state.languages.length)} packed`;
  } else {
    dom.langPackSummary.textContent = "Click + to pack more";
  }
}

function buildThemeSwatch(preset: ThemePreset): HTMLSpanElement {
  const swatch = document.createElement("span");
  swatch.className = "theme-dual-swatch";
  swatch.setAttribute("aria-hidden", "true");

  const darkHalf = document.createElement("span");
  darkHalf.className = "theme-swatch-half";
  darkHalf.style.backgroundColor = preset.darkBg;
  for (const bucket of SWATCH_BAR_BUCKETS) {
    const bar = document.createElement("span");
    bar.className = "theme-swatch-bar";
    bar.style.backgroundColor = preset.dark[bucket];
    darkHalf.append(bar);
  }

  const lightHalf = document.createElement("span");
  lightHalf.className = "theme-swatch-half";
  lightHalf.style.backgroundColor = preset.lightBg;
  for (const bucket of SWATCH_BAR_BUCKETS) {
    const bar = document.createElement("span");
    bar.className = "theme-swatch-bar";
    bar.style.backgroundColor = preset.light[bucket];
    lightHalf.append(bar);
  }

  swatch.append(darkHalf, lightHalf);
  return swatch;
}

function applyThemeSurfaces(preset: ThemePreset): void {
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty("--pane-bg-dark", preset.darkBg);
  rootStyle.setProperty("--pane-fg-dark", preset.darkFg);
  rootStyle.setProperty("--pane-bg-light", preset.lightBg);
  rootStyle.setProperty("--pane-fg-light", preset.lightFg);
}

function applyThemeHoverPreview(themeId: string | null): void {
  state.hoveredThemeId = themeId;
  if (!themeId || themeId === state.themeId || !state.activeFontFace) {
    hoverPaletteStyle.textContent = "";
    dom.specimenShell.dataset.hoverTheme = "false";
    applyThemeSurfaces(getThemePreset(state.themeId));
    return;
  }

  const preset = getThemePreset(themeId);
  const colors = state.viewMode === "dark" ? preset.dark : preset.light;
  const overrides = COLORED_BUCKETS.map((bucket, idx) => `${String(idx)} ${colors[bucket]}`).join(
    ", ",
  );
  hoverPaletteStyle.textContent = [
    "@font-palette-values --chromatype-hover {",
    `  font-family: "${state.activeFontFace.family}";`,
    `  base-palette: ${state.viewMode === "dark" ? "0" : "1"};`,
    `  override-colors: ${overrides};`,
    "}",
  ].join("\n");
  applyThemeSurfaces(preset);
  dom.specimenShell.dataset.hoverTheme = "true";
}

function renderThemeGrid(): void {
  dom.themeGrid.replaceChildren();
  for (const preset of THEME_PRESETS) {
    const selected = preset.id === state.themeId;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-chip";
    btn.setAttribute("role", "radio");
    btn.dataset.preset = preset.id;
    btn.setAttribute("aria-checked", String(selected));
    btn.title = `${preset.name} — hover to preview live, click to bake into CPAL v1`;

    const name = document.createElement("span");
    name.className = "theme-chip-name";
    name.textContent = preset.name;

    btn.append(buildThemeSwatch(preset), name);
    btn.addEventListener("mouseenter", () => {
      applyThemeHoverPreview(preset.id);
    });
    btn.addEventListener("mouseleave", () => {
      if (state.hoveredThemeId === preset.id) {
        applyThemeHoverPreview(null);
      }
    });
    btn.addEventListener("click", () => {
      applyThemeHoverPreview(null);
      if (state.themeId === preset.id) {
        return;
      }
      state.themeId = preset.id;
      applyThemeSurfaces(preset);
      renderThemeGrid();
      triggerCompile();
    });
    dom.themeGrid.append(btn);
  }
}

function activeFeatureTag(): string {
  const idx = state.languages.indexOf(state.activePreviewLang);
  return featureTagForLanguageIndex(idx >= 0 ? idx : 0);
}

function activeFeatureCssValue(): string {
  if (!state.syntaxEnabled) {
    return '"calt" 0';
  }
  const idx = state.languages.indexOf(state.activePreviewLang);
  if (idx <= 0) {
    return '"calt" 1';
  }
  const tag = featureTagForLanguageIndex(idx);
  return `"calt" 0, "${tag}" 1`;
}

function renderStageHeaderState(): void {
  const tag = activeFeatureTag();
  const cssVal = activeFeatureCssValue();
  const langName = langDisplayName(state.activePreviewLang);

  dom.stageLangReadout.replaceChildren();
  const nameEl = document.createElement("span");
  nameEl.textContent = langName;

  const codeEl = document.createElement("code");
  codeEl.className = "stage-feature-code";
  codeEl.textContent = state.syntaxEnabled
    ? `font-feature-settings: ${cssVal}`
    : `font-feature-settings: "calt" 0 (original monochrome font)`;
  codeEl.title = featureTagTooltip(tag);

  dom.stageLangReadout.append(nameEl, codeEl);

  dom.syntaxToggleBtn.setAttribute("aria-pressed", String(state.syntaxEnabled));
  dom.syntaxToggleBtn.textContent = `Syntax (${tag}): ${state.syntaxEnabled ? "On" : "Off"}`;

  document.documentElement.style.setProperty("--preview-features", cssVal);
}

function applyViewMode(mode: SpecimenPolarity): void {
  state.viewMode = mode;
  dom.specimenShell.dataset.view = mode;
  dom.viewLightBtn.setAttribute("aria-pressed", String(mode === "light"));
  dom.viewDarkBtn.setAttribute("aria-pressed", String(mode === "dark"));
  dom.specimenPaletteReadout.textContent = `font-palette: ${mode}`;
  if (state.hoveredThemeId) {
    applyThemeHoverPreview(state.hoveredThemeId);
  }
}

function applyChromePolarity(polarity: ChromePolarity): void {
  state.chromePolarity = polarity;
  document.documentElement.dataset.theme = polarity;
}

function applyFontSize(size: number): void {
  const clamped = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size));
  state.fontSize = clamped;
  dom.sizeReadout.textContent = `${String(clamped)}px`;
  document.documentElement.style.setProperty("--preview-font-size", `${String(clamped)}px`);
}

function loadSample(sampleId: string): void {
  const sample = SAMPLES.find((s) => s.id === sampleId) ?? SAMPLES[0];
  if (!sample) {
    return;
  }
  state.activeSampleId = sample.id;
  state.sampleDirty = false;
  dom.resetSampleBtn.hidden = true;
  dom.editor.value = sample.code;
}

function loadSampleForLanguage(langId: string): void {
  const matchingSample = SAMPLES.find((s) => s.languageId === langId);
  if (matchingSample && !state.sampleDirty) {
    loadSample(matchingSample.id);
  }
}

function selectLanguagePrimaryOrPreview(langId: string): void {
  if (state.languages.includes(langId)) {
    state.activePreviewLang = langId;
    loadSampleForLanguage(langId);
    renderLanguageGrid();
    renderStageHeaderState();
    return;
  }

  // Single-click on an unpacked language switches directly to that language as primary calt
  state.languages = [langId];
  state.activePreviewLang = langId;
  loadSampleForLanguage(langId);
  renderLanguageGrid();
  renderStageHeaderState();
  triggerCompile();
}

function toggleLanguageInPack(langId: string, add: boolean): void {
  if (add) {
    if (!state.languages.includes(langId)) {
      state.languages = [...state.languages, langId];
    }
    state.activePreviewLang = langId;
    loadSampleForLanguage(langId);
  } else {
    if (state.languages.length <= 1) {
      return;
    }
    state.languages = state.languages.filter((id) => id !== langId);
    if (!state.languages.includes(state.activePreviewLang)) {
      state.activePreviewLang = state.languages[0] ?? "typescript";
      loadSampleForLanguage(state.activePreviewLang);
    }
  }

  renderLanguageGrid();
  renderStageHeaderState();
  triggerCompile();
}

function renderSizeSummary(): void {
  if (!state.lastTtf || !state.lastStats) {
    dom.sizeSummary.textContent = "";
    dom.sizeSummary.title = "";
    return;
  }
  const buildMs = Math.max(1, Math.round(state.lastStats.elapsedMs));
  if (state.lastWoff2) {
    const outKb = Math.round(state.lastWoff2.byteLength / 1024);
    if (state.baselineWoff2Bytes && state.baselineWoff2Bytes > 0) {
      const baseKb = Math.round(state.baselineWoff2Bytes / 1024);
      const deltaKb = Math.round((state.lastWoff2.byteLength - state.baselineWoff2Bytes) / 1024);
      const visibleDelta = deltaKb <= 0 ? "~0 KB added" : `+${String(deltaKb)} KB`;
      const exactDelta = deltaKb === 0 ? "±0 KB" : `${deltaKb > 0 ? "+" : ""}${String(deltaKb)} KB`;
      dom.sizeSummary.textContent = `${String(outKb)} KB WOFF2 (${visibleDelta})`;
      const compressPart =
        state.lastWoff2CompressMs !== null
          ? ` · WOFF2 compressed in ${String(Math.round(state.lastWoff2CompressMs))} ms`
          : "";
      dom.sizeSummary.title = `Baseline: ${String(baseKb)} KB WOFF2 → With syntax tables: ${String(outKb)} KB WOFF2 (${exactDelta}) · OpenType tables built in ${String(buildMs)} ms${compressPart}`;
      return;
    }
    dom.sizeSummary.textContent = `${String(outKb)} KB WOFF2`;
    dom.sizeSummary.title = `OpenType tables built in ${String(buildMs)} ms`;
    return;
  }
  dom.sizeSummary.textContent = "… WOFF2";
  dom.sizeSummary.title = `Compressing WOFF2 from ${formatKb(state.lastTtf.byteLength)} TTF`;
}

function renderEmbedCss(): void {
  const family = resolvedFamilyName();
  const escapedFamily = escapeCssString(family);
  const fileBase = slugifyFileName(family);
  const preset = getThemePreset(state.themeId);

  const lines: string[] = [
    "@font-face {",
    `  font-family: "${escapedFamily}";`,
    `  src: url("./${fileBase}.woff2") format("woff2");`,
    "}",
    "",
    ":root {",
    "  color-scheme: light dark;",
    "  --code-palette: light;",
    "",
    "  @media (prefers-color-scheme: dark) {",
    "    --code-palette: dark;",
    "  }",
    "}",
    "",
    "pre, code, textarea {",
    `  font-family: "${escapedFamily}", monospace;`,
    "  font-palette: var(--code-palette);",
    '  font-feature-settings: "calt" 1;',
    `  background: light-dark(${preset.lightBg}, ${preset.darkBg});`,
    `  color: light-dark(${preset.lightFg}, ${preset.darkFg});`,
    "}",
  ];

  if (state.languages.length > 1) {
    lines.push("");
    state.languages.forEach((langId, idx) => {
      if (idx === 0) {
        return;
      }
      const tag = featureTagForLanguageIndex(idx);
      lines.push(`code.lang-${langId} {`, `  font-feature-settings: "calt" 0, "${tag}" 1;`, "}");
    });
  }

  dom.cssEmbedCode.textContent = lines.join("\n");
  syncCssDrawerHighlighting();
}

function syncCssDrawerHighlighting(): void {
  const cssIdx = state.languages.indexOf("css");
  if (cssIdx !== -1) {
    const tag = featureTagForLanguageIndex(cssIdx);
    const features = cssIdx === 0 ? '"calt" 1' : `"calt" 0, "${tag}" 1`;
    document.documentElement.style.setProperty(
      "--css-preview-font-family",
      "var(--preview-font-family)",
    );
    document.documentElement.style.setProperty("--css-preview-features", features);
    return;
  }

  const wantKey = `${state.activePresetId ?? state.activeFileName}:${state.themeId}`;
  if (state.uiCssFontFace && state.uiCssFontKey === wantKey) {
    document.documentElement.style.setProperty(
      "--css-preview-font-family",
      `"${state.uiCssFontFace.family}", ui-monospace, SFMono-Regular, Menlo, monospace`,
    );
    document.documentElement.style.setProperty("--css-preview-features", '"calt" 1');
    return;
  }

  if (state.lastTtf === null) {
    return;
  }

  const id = state.nextRequestId;
  state.nextRequestId += 1;
  state.uiCssRequestId = id;
  state.uiCssFontKey = wantKey;
  const req: WorkerRequest = { type: "compile-ui-css", id, theme: state.themeId };
  worker.postMessage(req);
}

async function applyUiCssFont(
  msg: Extract<WorkerResponse, { type: "ui-css-ready" }>,
): Promise<void> {
  if (msg.id !== state.uiCssRequestId) {
    return;
  }
  state.fontSwapCounter += 1;
  const family = `ChromaTypeUiCss_${String(state.fontSwapCounter)}`;
  const face = new FontFace(family, new Uint8Array(msg.ttf));
  await face.load();
  if (msg.id !== state.uiCssRequestId) {
    return;
  }
  document.fonts.add(face);
  const prev = state.uiCssFontFace;
  state.uiCssFontFace = face;
  if (prev) {
    document.fonts.delete(prev);
  }
  if (!state.languages.includes("css")) {
    document.documentElement.style.setProperty(
      "--css-preview-font-family",
      `"${family}", ui-monospace, SFMono-Regular, Menlo, monospace`,
    );
    document.documentElement.style.setProperty("--css-preview-features", '"calt" 1');
  }
}

function buildPatchOptions(): PatchFontOptions {
  return {
    familyName: resolvedFamilyName(),
    languages: [...state.languages],
    theme: state.themeId,
    includeWoff2: false,
    allowProportional: state.activeIsProportionalOverride,
  };
}

function triggerCompile(): void {
  clearCompileDebounce();
  clearIdleWoff2Timer();
  const id = state.nextRequestId;
  state.nextRequestId += 1;
  state.latestBuildId = id;
  state.activeCompileId = id;
  state.lastWoff2 = null;
  state.lastWoff2CompressMs = null;
  state.pendingWoff2BuildId = null;
  dom.studioStage.dataset.buildState = "compiling";
  showCompilingIndicator();
  renderSizeSummary();
  renderEmbedCss();

  const req: WorkerRequest = {
    type: "compile",
    id,
    options: buildPatchOptions(),
  };
  worker.postMessage(req);
}

function scheduleDebouncedCompile(delayMs: number): void {
  clearCompileDebounce();
  compileDebounceTimer = window.setTimeout(() => {
    compileDebounceTimer = null;
    triggerCompile();
  }, delayMs);
}

interface PendingLoadMeta {
  presetId: string | null;
  fileName: string;
  rawBytes: ArrayBuffer;
  allowProportional: boolean;
}

const pendingLoadMeta = new Map<number, PendingLoadMeta>();

function loadFontBuffer(
  fileName: string,
  bytes: ArrayBuffer,
  opts: {
    presetId: string | null;
    defaultFamily?: string;
    baselineWoff2Bytes?: number;
    allowProportional?: boolean;
  },
): void {
  clearCompileDebounce();
  clearIdleWoff2Timer();

  const id = state.nextRequestId;
  state.nextRequestId += 1;
  state.latestBuildId = id;
  state.activeCompileId = id;
  state.lastWoff2 = null;
  state.lastWoff2CompressMs = null;
  state.baselineWoff2Bytes = opts.baselineWoff2Bytes ?? null;
  state.pendingWoff2BuildId = null;

  const isProportionalOverride = opts.allowProportional ?? false;
  if (!state.familyTouched && opts.defaultFamily) {
    state.familyName = opts.defaultFamily;
    dom.familyNameInput.value = state.familyName;
  }

  dom.studioStage.dataset.buildState = "compiling";
  showCompilingIndicator();

  const transferBytes = bytes.slice(0);
  const req: WorkerRequest = {
    type: "load-source",
    id,
    fileName,
    bytes: transferBytes,
    baselineWoff2Bytes: opts.baselineWoff2Bytes,
    options: {
      familyName: opts.presetId === null && !state.familyTouched ? undefined : resolvedFamilyName(),
      languages: [...state.languages],
      theme: state.themeId,
      includeWoff2: false,
      allowProportional: isProportionalOverride,
    },
  };

  pendingLoadMeta.set(id, {
    presetId: opts.presetId,
    fileName,
    rawBytes: bytes,
    allowProportional: isProportionalOverride,
  });

  worker.postMessage(req, [transferBytes]);
}

async function selectFontPreset(preset: FontPreset): Promise<void> {
  hideDropzoneAlerts();
  let cached = presetFontCache.get(preset.id);
  if (!cached) {
    renderFontPresets(preset.id);
    try {
      const response = await fetch(preset.url);
      if (!response.ok) {
        throw new Error(`Failed to fetch ${preset.label} (${String(response.status)})`);
      }
      cached = await response.arrayBuffer();
      presetFontCache.set(preset.id, cached);
    } catch (error) {
      renderFontPresets(null);
      const message = error instanceof Error ? error.message : String(error);
      showDropzoneError(message);
      return;
    }
  }

  void registerPresetLabelFont(preset.id, cached);
  state.activePresetId = preset.id;
  state.activeIsProportionalOverride = false;
  if (!state.familyTouched) {
    state.familyName = preset.defaultFamily;
    dom.familyNameInput.value = state.familyName;
  }
  renderFontPresets(null);
  renderDropzoneState();
  loadFontBuffer(preset.fileName, cached, {
    presetId: preset.id,
    defaultFamily: preset.defaultFamily,
    baselineWoff2Bytes: preset.baselineWoff2Bytes,
  });
}

function triggerFileDownload(bytes: Uint8Array, fileName: string, mime: string): void {
  const blob = new Blob([bytes.slice().buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 5_000);
}

interface Woff2ExportMeta {
  buildId: number;
  triggerDownload: boolean;
}

const woff2ExportMeta = new Map<number, Woff2ExportMeta>();

function requestWoff2Export(triggerDownload = true): void {
  if (!state.lastTtf) {
    return;
  }
  clearIdleWoff2Timer();
  if (state.lastWoff2) {
    if (triggerDownload) {
      triggerFileDownload(
        state.lastWoff2,
        `${slugifyFileName(resolvedFamilyName())}.woff2`,
        "font/woff2",
      );
    }
    return;
  }
  if (state.pendingWoff2BuildId !== null) {
    if (triggerDownload) {
      for (const meta of woff2ExportMeta.values()) {
        if (meta.buildId === state.pendingWoff2BuildId) {
          meta.triggerDownload = true;
        }
      }
      dom.downloadWoff2Btn.disabled = true;
      dom.downloadWoff2Btn.textContent = "Compressing…";
    }
    return;
  }

  state.pendingWoff2BuildId = state.lastCompiledBuildId;
  if (triggerDownload) {
    dom.downloadWoff2Btn.disabled = true;
    dom.downloadWoff2Btn.textContent = "Compressing…";
  }

  const id = state.nextRequestId;
  state.nextRequestId += 1;
  woff2ExportMeta.set(id, { buildId: state.lastCompiledBuildId, triggerDownload });
  const ttfCopy = state.lastTtf.slice().buffer;
  const req: WorkerRequest = { type: "export-woff2", id, ttf: ttfCopy };
  worker.postMessage(req, [ttfCopy]);
}

function scheduleBackgroundWoff2(): void {
  clearIdleWoff2Timer();
  const targetBuildId = state.lastCompiledBuildId;
  idleWoff2Timer = window.setTimeout(() => {
    idleWoff2Timer = null;
    if (
      state.lastCompiledBuildId === targetBuildId &&
      !isCompilePending() &&
      state.lastWoff2 === null &&
      state.pendingWoff2BuildId === null
    ) {
      requestWoff2Export(false);
    }
  }, IDLE_WOFF2_DELAY_MS);
}

async function applyCompiledResult(
  msg: Extract<WorkerResponse, { type: "compiled" }>,
): Promise<void> {
  const loadMeta = pendingLoadMeta.get(msg.id);
  pendingLoadMeta.delete(msg.id);

  if (msg.id !== state.latestBuildId) {
    return;
  }

  hideDropzoneAlerts();

  const ttfBytes = new Uint8Array(msg.ttf);
  state.fontSwapCounter += 1;
  const runtimeFamily = `ChromaTypeLive_${String(state.fontSwapCounter)}`;
  const face = new FontFace(runtimeFamily, ttfBytes);
  await face.load();

  if (msg.id !== state.latestBuildId) {
    return;
  }

  document.fonts.add(face);
  const prevFace = state.activeFontFace;
  state.activeFontFace = face;
  document.documentElement.style.setProperty(
    "--preview-font-family",
    `"${runtimeFamily}", ui-monospace, SFMono-Regular, Menlo, monospace`,
  );
  if (prevFace) {
    document.fonts.delete(prevFace);
  }
  if (state.hoveredThemeId) {
    applyThemeHoverPreview(state.hoveredThemeId);
  }

  if (loadMeta) {
    state.activePresetId = loadMeta.presetId;
    state.activeFileName = loadMeta.fileName;
    state.activeFormat = msg.stats.inputFormat;
    state.activeIsProportionalOverride = loadMeta.allowProportional;
    if (loadMeta.presetId === null && !state.familyTouched) {
      state.familyName = msg.stats.familyName;
      dom.familyNameInput.value = state.familyName;
    }
    renderFontPresets(null);
    renderDropzoneState();
  }

  state.lastTtf = ttfBytes;
  state.lastStats = msg.stats;
  state.lastSourceBytes = msg.sourceBytes;
  state.lastCompiledBuildId = msg.id;
  state.activeCompileId = null;

  showCompiledIndicator(msg.stats.elapsedMs);
  dom.studioStage.dataset.buildState = "ready";
  dom.studioStage.dataset.buildMs = String(Math.round(msg.stats.elapsedMs));
  dom.downloadTtfBtn.disabled = false;
  dom.downloadWoff2Btn.disabled = false;
  dom.downloadMenuTrigger.disabled = false;

  renderSizeSummary();
  renderEmbedCss();
  scheduleIdlePresetPreload();

  if (state.pendingTtfAfterCompile) {
    state.pendingTtfAfterCompile = false;
    triggerFileDownload(ttfBytes, `${slugifyFileName(resolvedFamilyName())}.ttf`, "font/ttf");
  }

  if (state.pendingWoff2AfterCompile) {
    state.pendingWoff2AfterCompile = false;
    requestWoff2Export(true);
  } else {
    scheduleBackgroundWoff2();
  }
}

worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;
  if (msg.type === "compiled") {
    void applyCompiledResult(msg).catch((err: unknown) => {
      const text = err instanceof Error ? err.message : String(err);
      showDropzoneError(`Failed to load compiled font: ${text}`);
      showCompileErrorIndicator();
      dom.studioStage.dataset.buildState = "error";
    });
    return;
  }

  if (msg.type === "ui-css-ready") {
    void applyUiCssFont(msg).catch(() => {
      // Non-fatal: CSS drawer keeps monospace fallback
    });
    return;
  }

  if (msg.type === "woff2-ready") {
    const meta = woff2ExportMeta.get(msg.id);
    woff2ExportMeta.delete(msg.id);
    state.pendingWoff2BuildId = null;
    dom.downloadWoff2Btn.disabled = false;
    dom.downloadWoff2Btn.textContent = "Download .woff2";

    const woff2Bytes = new Uint8Array(msg.woff2);
    if (meta && meta.buildId === state.lastCompiledBuildId && !isCompilePending()) {
      state.lastWoff2 = woff2Bytes;
      state.lastWoff2CompressMs = msg.compressMs;
      if (msg.baselineWoff2Bytes > 0) {
        state.baselineWoff2Bytes = msg.baselineWoff2Bytes;
      }
      renderSizeSummary();
      if (meta.triggerDownload) {
        triggerFileDownload(
          woff2Bytes,
          `${slugifyFileName(resolvedFamilyName())}.woff2`,
          "font/woff2",
        );
      }
    } else if (meta?.triggerDownload) {
      if (state.lastTtf && !isCompilePending()) {
        requestWoff2Export(true);
      } else {
        state.pendingWoff2AfterCompile = true;
      }
    }
    return;
  }

  if (msg.type === "error") {
    const loadMeta = pendingLoadMeta.get(msg.id);
    pendingLoadMeta.delete(msg.id);
    const woff2Meta = woff2ExportMeta.get(msg.id);
    woff2ExportMeta.delete(msg.id);

    if (woff2Meta) {
      state.pendingWoff2BuildId = null;
      dom.downloadWoff2Btn.disabled = false;
      dom.downloadWoff2Btn.textContent = "Download .woff2";
      if (woff2Meta.triggerDownload) {
        showDropzoneError(`WOFF2 compression failed: ${msg.message}`);
      }
      return;
    }

    if (msg.id === state.activeCompileId) {
      state.activeCompileId = null;
      state.pendingWoff2AfterCompile = false;
      state.pendingTtfAfterCompile = false;
      dom.downloadWoff2Btn.textContent = "Download .woff2";
      dom.downloadTtfBtn.disabled = state.lastTtf === null;
      dom.downloadWoff2Btn.disabled = state.lastTtf === null;
      dom.downloadMenuTrigger.disabled = state.lastTtf === null;
      if (state.lastStats) {
        showCompiledIndicator(state.lastStats.elapsedMs);
      } else {
        showCompileErrorIndicator();
      }
      dom.studioStage.dataset.buildState = state.lastTtf ? "ready" : "error";
    }

    if (loadMeta && /not monospaced/i.test(msg.message) && !loadMeta.allowProportional) {
      showProportionalWarning(
        loadMeta.fileName,
        loadMeta.rawBytes,
        `Not monospaced — ${loadMeta.fileName} has variable character widths, so alignment may look uneven.`,
      );
      return;
    }

    showDropzoneError(msg.message);
  }
});

async function handleUploadedFile(file: File): Promise<void> {
  hideDropzoneAlerts();
  const bytes = await file.arrayBuffer();
  state.familyTouched = false;
  loadFontBuffer(file.name, bytes, { presetId: null });
}

function wireEvents(): void {
  // Header page chrome light/dark toggle (decoupled from specimen polarity)
  dom.chromeThemeBtn.addEventListener("click", () => {
    applyChromePolarity(state.chromePolarity === "light" ? "dark" : "light");
  });

  // Dropzone & file input
  dom.chooseFontBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dom.fileInput.click();
  });

  dom.dropzone.addEventListener("click", () => {
    dom.fileInput.click();
  });

  dom.fileInput.addEventListener("change", () => {
    const file = dom.fileInput.files?.[0];
    dom.fileInput.value = "";
    if (file) {
      void handleUploadedFile(file);
    }
  });

  dom.dismissErrorBtn.addEventListener("click", () => {
    hideDropzoneAlerts();
    renderDropzoneState();
  });

  dom.dismissWarnBtn.addEventListener("click", () => {
    hideDropzoneAlerts();
    renderDropzoneState();
  });

  dom.patchAnywayBtn.addEventListener("click", () => {
    const pending = state.pendingProportionalFile;
    if (!pending) {
      return;
    }
    hideDropzoneAlerts();
    state.familyTouched = false;
    loadFontBuffer(pending.fileName, pending.bytes, {
      presetId: null,
      allowProportional: true,
    });
  });

  // Full-window drag & drop
  window.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) {
      return;
    }
    e.preventDefault();
    dragDepth += 1;
    dom.dragOverlay.hidden = false;
  });

  window.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) {
      return;
    }
    e.preventDefault();
  });

  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dom.dragOverlay.hidden = true;
    }
  });

  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    dom.dragOverlay.hidden = true;
    const file = e.dataTransfer?.files[0];
    if (file) {
      void handleUploadedFile(file);
    }
  });

  // Theme "More?" popover aria-expanded sync
  dom.themeMorePopover.addEventListener("toggle", () => {
    dom.themeMoreBtn.setAttribute(
      "aria-expanded",
      String(dom.themeMorePopover.matches(":popover-open")),
    );
  });

  // X-ray Syntax On/Off toggle (0 ms CSS toggle, no recompile)
  dom.syntaxToggleBtn.addEventListener("click", () => {
    state.syntaxEnabled = !state.syntaxEnabled;
    renderStageHeaderState();
  });

  // Light | Dark specimen segmented toggle
  dom.viewLightBtn.addEventListener("click", () => applyViewMode("light"));
  dom.viewDarkBtn.addEventListener("click", () => applyViewMode("dark"));

  // Font size stepper
  dom.sizeDecBtn.addEventListener("click", () => applyFontSize(state.fontSize - 1));
  dom.sizeIncBtn.addEventListener("click", () => applyFontSize(state.fontSize + 1));

  // Editor live input & reset
  dom.resetSampleBtn.addEventListener("click", () => {
    loadSample(state.activeSampleId);
  });

  dom.editor.addEventListener("input", () => {
    state.sampleDirty = true;
    dom.resetSampleBtn.hidden = false;
    dom.editableHint.dataset.faded = "true";
  });

  // Inline output family name
  dom.familyNameInput.addEventListener("input", () => {
    state.familyName = dom.familyNameInput.value;
    state.familyTouched = true;
    renderEmbedCss();
    scheduleDebouncedCompile(FAMILY_DEBOUNCE_MS);
  });

  // Copy CSS (with plain-HTTP fallback when navigator.clipboard is unavailable)
  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  };

  dom.copyCssBtn.addEventListener("click", () => {
    const css = dom.cssEmbedCode.textContent ?? "";
    void copyTextToClipboard(css).then((ok) => {
      dom.copyCssBtn.textContent = ok ? "Copied ✓" : "Copy failed";
      window.setTimeout(() => {
        dom.copyCssBtn.textContent = "Copy";
      }, 1500);
    });
  });

  // Split Download Button + Popover Menu
  const closeDownloadMenu = (): void => {
    if (dom.downloadMenu.matches(":popover-open")) {
      dom.downloadMenu.hidePopover();
    }
  };

  dom.downloadMenu.addEventListener("toggle", () => {
    dom.downloadMenuTrigger.setAttribute(
      "aria-expanded",
      String(dom.downloadMenu.matches(":popover-open")),
    );
  });

  if (!("commandForElement" in HTMLButtonElement.prototype)) {
    dom.downloadMenuTrigger.addEventListener("click", () => {
      dom.downloadMenu.togglePopover();
    });
  }

  const triggerWoff2DownloadClick = (): void => {
    closeDownloadMenu();
    if (compileDebounceTimer !== null) {
      state.pendingWoff2AfterCompile = true;
      dom.downloadWoff2Btn.disabled = true;
      dom.downloadWoff2Btn.textContent = "Compressing…";
      triggerCompile();
      return;
    }
    if (state.activeCompileId !== null) {
      state.pendingWoff2AfterCompile = true;
      dom.downloadWoff2Btn.disabled = true;
      dom.downloadWoff2Btn.textContent = "Compressing…";
      return;
    }
    requestWoff2Export();
  };

  dom.downloadWoff2Btn.addEventListener("click", triggerWoff2DownloadClick);
  dom.downloadWoff2Item.addEventListener("click", triggerWoff2DownloadClick);

  dom.downloadTtfBtn.addEventListener("click", () => {
    closeDownloadMenu();
    if (compileDebounceTimer !== null) {
      state.pendingTtfAfterCompile = true;
      triggerCompile();
      return;
    }
    if (state.activeCompileId !== null) {
      state.pendingTtfAfterCompile = true;
      return;
    }
    if (state.lastTtf) {
      triggerFileDownload(
        state.lastTtf,
        `${slugifyFileName(resolvedFamilyName())}.ttf`,
        "font/ttf",
      );
    }
  });
}

function init(): void {
  applyThemeSurfaces(getThemePreset(state.themeId));
  applyChromePolarity(state.chromePolarity);
  applyViewMode(state.viewMode);
  applyFontSize(state.fontSize);
  loadSample(state.activeSampleId);
  renderDropzoneState();
  renderFontPresets();
  renderThemeGrid();
  renderLanguageGrid();
  renderStageHeaderState();
  renderEmbedCss();
  wireEvents();

  const initialPreset = FONT_PRESETS[0];
  if (initialPreset) {
    void selectFontPreset(initialPreset);
  }
}

init();
