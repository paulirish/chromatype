import { LANGUAGES } from "../src/grammar/languages/index.ts";
import { getThemePreset, THEME_PRESETS } from "../src/grammar/themes.ts";
import type { ColoredBucket, ThemePreset } from "../src/grammar/themes.ts";
import type { PatchFontOptions, PatchFontStats } from "../src/index.ts";
import type { WorkerRequest, WorkerResponse } from "./worker.ts";

type ViewMode = "dark" | "light" | "split";
type Polarity = "dark" | "light";

interface FontPreset {
  readonly id: string;
  readonly label: string;
  readonly fileName: string;
  readonly url: string;
  readonly defaultFamily: string;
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
const COMPILE_INDICATOR_DELAY_MS = 120;
const FAMILY_DEBOUNCE_MS = 120;

const SWATCH_BUCKETS: readonly ColoredBucket[] = ["kw", "str", "fn", "type", "num", "cmt"];

const FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    fileName: "JetBrainsMono-Regular.ttf",
    url: "./fonts/JetBrainsMono-Regular.ttf",
    defaultFamily: "JetBrains Mono Chroma",
  },
  {
    id: "fira-code",
    label: "Fira Code",
    fileName: "FiraCode-Variable.ttf",
    url: "./fonts/FiraCode-Variable.ttf",
    defaultFamily: "Fira Code Chroma",
  },
  {
    id: "ibm-plex-mono",
    label: "IBM Plex Mono",
    fileName: "IBMPlexMono-Regular.ttf",
    url: "./fonts/IBMPlexMono-Regular.ttf",
    defaultFamily: "IBM Plex Mono Chroma",
  },
  {
    id: "roboto-mono",
    label: "Roboto Mono",
    fileName: "RobotoMono-Variable.ttf",
    url: "./fonts/RobotoMono-Variable.ttf",
    defaultFamily: "Roboto Mono Chroma",
  },
  {
    id: "source-code-pro",
    label: "Source Code Pro",
    fileName: "SourceCodePro-Variable.ttf",
    url: "./fonts/SourceCodePro-Variable.ttf",
    defaultFamily: "Source Code Pro Chroma",
  },
  {
    id: "inconsolata",
    label: "Inconsolata",
    fileName: "Inconsolata-Variable.ttf",
    url: "./fonts/Inconsolata-Variable.ttf",
    defaultFamily: "Inconsolata Chroma",
  },
];

const SAMPLES: readonly CodeSample[] = [
  {
    id: "trace-cafe",
    label: "trace.cafe (JS)",
    languageId: "typescript",
    code: [
      "// 1. Open trace.cafe (popup or hidden <iframe>)",
      "const origin = 'https://trace.cafe';",
      "const win = window.open(origin);",
      "",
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
    ].join("\n"),
  },
  {
    id: "ts-generics",
    label: "TypeScript Generics",
    languageId: "typescript",
    code: [
      'import type { Readable } from "node:stream";',
      '/* Single-line block comment with "string" and 42 */',
      '@Injectable("http-client")',
      "export class ApiClient<T extends Record<string, unknown>> {",
      '  private readonly baseUrl: string = "https://api.example.com/v2";',
      "  public static retries: number = 3;",
      "  async fetchUser(id: number, flags = 0x1F): Promise<UserResult<T>> {",
      "    const limit = 1_000, ratio = 3.14, big = 10n, active = true;",
      "    const url = `${this.baseUrl}/users/${id}?mode=fast`;",
      "    if (id <= 0 || Number.isNaN(flags)) throw new RangeError('Bad id');",
      "    const res = await fetch(url, { method: 'GET' });",
      "    const data = (await res.json()) as UserResult<T>;",
      "    type Prop<U, K extends keyof U> = (x: U[K]) => Promise<boolean | never>;",
      "    return data ?? null;",
      "  }",
      "}",
    ].join("\n"),
  },
  {
    id: "json-manifest",
    label: "JSON Config",
    languageId: "json",
    code: [
      "{",
      '  "name": "chromatype",',
      '  "version": "0.1.0",',
      '  "private": false,',
      '  "url": "https://a1b2c3d4e5.example.com/schema.json",',
      '  "languages": ["typescript", "json"],',
      '  "metrics": {',
      '    "tokenAccuracy": 99.7,',
      '    "monospaceViolations": 0,',
      '    "offset": -42,',
      '    "extra": null',
      "  }",
      "}",
    ].join("\n"),
  },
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
  viewMode: ViewMode;
  appPolarity: Polarity;
  fontSize: number;
  activeSampleId: string;
  sampleDirty: boolean;
  cssOpen: boolean;
  nextRequestId: number;
  latestBuildId: number;
  lastCompiledBuildId: number;
  activeCompileId: number | null;
  pendingWoff2BuildId: number | null;
  pendingWoff2AfterCompile: boolean;
  pendingTtfAfterCompile: boolean;
  lastTtf: Uint8Array | null;
  lastWoff2: Uint8Array | null;
  lastStats: PatchFontStats | null;
  lastSourceBytes: number;
  activeFontFace: FontFace | null;
  fontSwapCounter: number;
}

function getEl<T extends HTMLElement>(id: string, ctor: abstract new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Missing required element #${id}`);
  }
  return el;
}

const dom = {
  dropzone: getEl("dropzone", HTMLDivElement),
  fileInput: getEl("font-file-input", HTMLInputElement),
  chooseFontBtn: getEl("choose-font-btn", HTMLButtonElement),
  dropzoneHeadline: getEl("dropzone-headline", HTMLDivElement),
  dropzoneSubline: getEl("dropzone-subline", HTMLDivElement),
  dropzoneError: getEl("dropzone-error", HTMLDivElement),
  dropzoneErrorText: getEl("dropzone-error-text", HTMLParagraphElement),
  dismissErrorBtn: getEl("dismiss-error-btn", HTMLButtonElement),
  propWarning: getEl("proportional-warning", HTMLDivElement),
  propWarningText: getEl("proportional-warning-text", HTMLParagraphElement),
  patchAnywayBtn: getEl("patch-anyway-btn", HTMLButtonElement),
  dismissWarnBtn: getEl("dismiss-warn-btn", HTMLButtonElement),
  fontPresetGrid: getEl("font-preset-grid", HTMLDivElement),
  languageGrid: getEl("language-grid", HTMLDivElement),
  langMultiHint: getEl("lang-multi-hint", HTMLParagraphElement),
  themeGrid: getEl("theme-grid", HTMLDivElement),
  studioStage: getEl("studio-stage", HTMLElement),
  stageLangTabs: getEl("stage-lang-tabs", HTMLDivElement),
  sampleSelect: getEl("sample-select", HTMLSelectElement),
  resetSampleBtn: getEl("reset-sample-btn", HTMLButtonElement),
  compileIndicator: getEl("compile-indicator", HTMLSpanElement),
  sizeDecBtn: getEl("size-dec-btn", HTMLButtonElement),
  sizeIncBtn: getEl("size-inc-btn", HTMLButtonElement),
  sizeReadout: getEl("size-readout", HTMLSpanElement),
  specimenGrid: getEl("specimen-grid", HTMLDivElement),
  editorDark: getEl("editor-dark", HTMLTextAreaElement),
  editorLight: getEl("editor-light", HTMLTextAreaElement),
  editableHint: getEl("editable-hint", HTMLSpanElement),
  familyNameInput: getEl("family-name-input", HTMLInputElement),
  sizeSummary: getEl("size-summary", HTMLSpanElement),
  copyCssBtn: getEl("copy-css-btn", HTMLButtonElement),
  toggleCssBtn: getEl("toggle-css-btn", HTMLButtonElement),
  cssDrawer: getEl("css-drawer", HTMLDivElement),
  cssEmbedCode: getEl("css-embed-code", HTMLElement),
  downloadTtfBtn: getEl("download-ttf-btn", HTMLButtonElement),
  downloadWoff2Btn: getEl("download-woff2-btn", HTMLButtonElement),
  dragOverlay: getEl("drag-overlay", HTMLDivElement),
};

const SHORT_LANG_LABELS: Readonly<Record<string, string>> = {
  typescript: "TS / JS",
  json: "JSON",
};

function shortLangLabel(langId: string, fallbackName: string): string {
  return SHORT_LANG_LABELS[langId] ?? fallbackName;
}

const initialPolarity: Polarity = window.matchMedia("(prefers-color-scheme: dark)").matches
  ? "dark"
  : "light";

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
  viewMode: initialPolarity,
  appPolarity: initialPolarity,
  fontSize: 13,
  activeSampleId: "trace-cafe",
  sampleDirty: false,
  cssOpen: false,
  nextRequestId: 1,
  latestBuildId: 0,
  lastCompiledBuildId: 0,
  activeCompileId: null,
  pendingWoff2BuildId: null,
  pendingWoff2AfterCompile: false,
  pendingTtfAfterCompile: false,
  lastTtf: null,
  lastWoff2: null,
  lastStats: null,
  lastSourceBytes: 0,
  activeFontFace: null,
  fontSwapCounter: 0,
};

const presetFontCache = new Map<string, ArrayBuffer>();
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

let compileDebounceTimer: number | null = null;
let indicatorDelayTimer: number | null = null;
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

function isCompilePending(): boolean {
  return compileDebounceTimer !== null || state.activeCompileId !== null;
}

function clearCompileDebounce(): void {
  if (compileDebounceTimer !== null) {
    window.clearTimeout(compileDebounceTimer);
    compileDebounceTimer = null;
  }
}

function clearIndicatorTimer(): void {
  if (indicatorDelayTimer !== null) {
    window.clearTimeout(indicatorDelayTimer);
    indicatorDelayTimer = null;
  }
}

function scheduleCompilingIndicator(): void {
  clearIndicatorTimer();
  indicatorDelayTimer = window.setTimeout(() => {
    indicatorDelayTimer = null;
    if (state.activeCompileId !== null) {
      dom.compileIndicator.textContent = "Compiling…";
      dom.compileIndicator.dataset.state = "compiling";
      dom.compileIndicator.hidden = false;
    }
  }, COMPILE_INDICATOR_DELAY_MS);
}

function hideCompileIndicator(): void {
  clearIndicatorTimer();
  dom.compileIndicator.hidden = true;
  dom.compileIndicator.dataset.state = "idle";
}

function hideDropzoneAlerts(): void {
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
  dom.dropzone.dataset.state = "error";
}

function showProportionalWarning(fileName: string, bytes: ArrayBuffer, message: string): void {
  dom.dropzoneError.hidden = true;
  state.pendingProportionalFile = { fileName, bytes };
  dom.propWarningText.textContent = message;
  dom.propWarning.hidden = false;
  dom.dropzone.dataset.state = "error";
}

function renderDropzoneState(): void {
  const isCustom = state.activePresetId === null;
  dom.dropzone.dataset.state = isCustom ? "custom" : "preset";

  if (isCustom) {
    dom.dropzoneHeadline.textContent = state.activeFileName;
    dom.dropzoneSubline.textContent = `${state.activeFormat.toUpperCase()} · Custom font`;
    if (state.activeIsProportionalOverride) {
      const pill = document.createElement("span");
      pill.className = "prop-pill";
      pill.textContent = "Proportional";
      dom.dropzoneSubline.append(pill);
    }
    dom.chooseFontBtn.textContent = "Replace";
  } else {
    dom.dropzoneHeadline.textContent = "Drop .ttf or .woff2";
    dom.dropzoneSubline.textContent = "or use your own font";
    dom.chooseFontBtn.textContent = "Browse";
  }
}

function renderFontPresets(loadingPresetId: string | null = null): void {
  dom.fontPresetGrid.replaceChildren();
  for (const preset of FONT_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tile-btn";
    btn.dataset.fontPreset = preset.id;
    btn.setAttribute("aria-pressed", String(state.activePresetId === preset.id));
    if (loadingPresetId === preset.id) {
      btn.dataset.loading = "true";
    }

    const label = document.createElement("span");
    label.className = "tile-label";
    label.textContent = preset.label;

    const dot = document.createElement("span");
    dot.className = "font-tile-dot";
    dot.setAttribute("aria-hidden", "true");

    btn.append(label, dot);
    btn.addEventListener("click", () => {
      void selectFontPreset(preset);
    });
    dom.fontPresetGrid.append(btn);
  }
}

function featureTagForLanguageIndex(index: number): string {
  if (index === 0) {
    return "calt";
  }
  return `ss${String(index).padStart(2, "0")}`;
}

function renderLanguageGrid(): void {
  dom.languageGrid.replaceChildren();
  for (const lang of LANGUAGES) {
    const idx = state.languages.indexOf(lang.id);
    const checked = idx !== -1;
    const isLastChecked = checked && state.languages.length === 1;

    const label = document.createElement("label");
    label.className = "lang-tile";
    label.dataset.checked = String(checked);
    label.dataset.langOption = lang.id;

    const left = document.createElement("span");
    left.className = "lang-tile-left";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = `lang-${lang.id}-checkbox`;
    input.checked = checked;
    input.disabled = isLastChecked;
    input.addEventListener("change", () => {
      toggleLanguage(lang.id, input.checked);
    });

    const name = document.createElement("span");
    name.className = "tile-label";
    name.textContent = shortLangLabel(lang.id, lang.name);

    left.append(input, name);
    label.append(left);

    if (checked) {
      const tag = document.createElement("span");
      tag.className = "lang-tag";
      tag.textContent = featureTagForLanguageIndex(idx);
      label.append(tag);
    }

    dom.languageGrid.append(label);
  }

  dom.langMultiHint.hidden = state.languages.length < 2;
}

function renderThemeGrid(): void {
  dom.themeGrid.replaceChildren();
  for (const preset of THEME_PRESETS) {
    const selected = preset.id === state.themeId;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tile-btn theme-tile";
    btn.setAttribute("role", "radio");
    btn.dataset.preset = preset.id;
    btn.setAttribute("aria-checked", String(selected));

    const label = document.createElement("span");
    label.className = "tile-label";
    label.textContent = preset.name;

    const swatches = document.createElement("span");
    swatches.className = "theme-swatches";
    swatches.setAttribute("aria-hidden", "true");
    const colors = state.appPolarity === "dark" ? preset.dark : preset.light;
    for (const bucket of SWATCH_BUCKETS) {
      const dot = document.createElement("span");
      dot.className = "swatch-dot";
      dot.style.backgroundColor = colors[bucket];
      swatches.append(dot);
    }

    btn.append(label, swatches);
    btn.addEventListener("click", () => {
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

function applyThemeSurfaces(preset: ThemePreset): void {
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty("--pane-bg-dark", preset.darkBg);
  rootStyle.setProperty("--pane-fg-dark", preset.darkFg);
  rootStyle.setProperty("--pane-bg-light", preset.lightBg);
  rootStyle.setProperty("--pane-fg-light", preset.lightFg);
}

function applyViewMode(mode: ViewMode): void {
  state.viewMode = mode;
  dom.specimenGrid.dataset.view = mode;
  if (mode === "dark" || mode === "light") {
    state.appPolarity = mode;
    document.documentElement.dataset.theme = mode;
  } else {
    document.documentElement.dataset.theme = state.appPolarity;
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.view === mode));
  }
  renderThemeGrid();
}

function applyFontSize(size: number): void {
  const clamped = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size));
  state.fontSize = clamped;
  dom.sizeReadout.textContent = String(clamped);
  document.documentElement.style.setProperty("--preview-font-size", `${String(clamped)}px`);
}

function activeFeatureCssValue(): string {
  const idx = state.languages.indexOf(state.activePreviewLang);
  if (idx <= 0) {
    return '"calt" 1';
  }
  const tag = featureTagForLanguageIndex(idx);
  return `"calt" 0, "${tag}" 1`;
}

function renderStageLanguageTabs(): void {
  dom.stageLangTabs.replaceChildren();
  if (state.languages.length < 2) {
    dom.stageLangTabs.hidden = true;
    document.documentElement.style.setProperty("--preview-features", activeFeatureCssValue());
    return;
  }

  dom.stageLangTabs.hidden = false;
  state.languages.forEach((langId, idx) => {
    const lang = LANGUAGES.find((l) => l.id === langId);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.dataset.langTab = langId;
    btn.setAttribute("aria-selected", String(langId === state.activePreviewLang));

    const name = document.createElement("span");
    name.textContent = shortLangLabel(langId, lang ? lang.name : langId);

    const tag = document.createElement("span");
    tag.className = "seg-tag";
    tag.textContent = featureTagForLanguageIndex(idx);

    btn.append(name, tag);
    btn.addEventListener("click", () => {
      selectPreviewLanguage(langId);
    });
    dom.stageLangTabs.append(btn);
  });

  document.documentElement.style.setProperty("--preview-features", activeFeatureCssValue());
}

function populateSampleSelect(): void {
  dom.sampleSelect.replaceChildren();
  for (const sample of SAMPLES) {
    const opt = document.createElement("option");
    opt.value = sample.id;
    opt.textContent = sample.label;
    dom.sampleSelect.append(opt);
  }
  dom.sampleSelect.value = state.activeSampleId;
}

function loadSample(sampleId: string): void {
  const sample = SAMPLES.find((s) => s.id === sampleId) ?? SAMPLES[0];
  if (!sample) {
    return;
  }
  state.activeSampleId = sample.id;
  state.sampleDirty = false;
  dom.sampleSelect.value = sample.id;
  dom.resetSampleBtn.hidden = true;
  dom.editorDark.value = sample.code;
  dom.editorLight.value = sample.code;
}

function selectPreviewLanguage(langId: string): void {
  if (!state.languages.includes(langId)) {
    return;
  }
  state.activePreviewLang = langId;
  renderStageLanguageTabs();

  const matchingSample = SAMPLES.find((s) => s.languageId === langId);
  if (matchingSample && !state.sampleDirty) {
    loadSample(matchingSample.id);
  }
}

function renderSizeSummary(): void {
  if (!state.lastTtf || !state.lastStats) {
    dom.sizeSummary.textContent = "";
    return;
  }
  if (state.lastWoff2) {
    dom.sizeSummary.textContent = `${formatKb(state.lastWoff2.byteLength)} WOFF2`;
    return;
  }
  const ttfBytes = state.lastTtf.byteLength;
  const delta = ttfBytes - state.lastSourceBytes;
  const sign = delta >= 0 ? "+" : "";
  dom.sizeSummary.textContent = `${formatKb(ttfBytes)} TTF (${sign}${formatKb(delta)})`;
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
  const id = state.nextRequestId;
  state.nextRequestId += 1;
  state.latestBuildId = id;
  state.activeCompileId = id;
  state.lastWoff2 = null;
  state.pendingWoff2BuildId = null;
  dom.studioStage.dataset.buildState = "compiling";
  scheduleCompilingIndicator();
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

function loadFontBuffer(
  fileName: string,
  bytes: ArrayBuffer,
  opts: {
    presetId: string | null;
    defaultFamily?: string;
    allowProportional?: boolean;
  },
): void {
  // COV-R3: Cancel any stale debounced compile before loading a new font source
  clearCompileDebounce();

  const id = state.nextRequestId;
  state.nextRequestId += 1;
  state.latestBuildId = id;
  state.activeCompileId = id;
  state.lastWoff2 = null;
  state.pendingWoff2BuildId = null;

  const isProportionalOverride = opts.allowProportional ?? false;
  if (!state.familyTouched && opts.defaultFamily) {
    state.familyName = opts.defaultFamily;
    dom.familyNameInput.value = state.familyName;
  }

  dom.studioStage.dataset.buildState = "compiling";
  scheduleCompilingIndicator();

  const transferBytes = bytes.slice(0);
  const req: WorkerRequest = {
    type: "load-source",
    id,
    fileName,
    bytes: transferBytes,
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

interface PendingLoadMeta {
  presetId: string | null;
  fileName: string;
  rawBytes: ArrayBuffer;
  allowProportional: boolean;
}

const pendingLoadMeta = new Map<number, PendingLoadMeta>();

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
  });
}

function toggleLanguage(langId: string, checked: boolean): void {
  if (checked) {
    if (!state.languages.includes(langId)) {
      state.languages = [...state.languages, langId];
    }
    state.activePreviewLang = langId;
    const matchingSample = SAMPLES.find((s) => s.languageId === langId);
    if (matchingSample && !state.sampleDirty) {
      loadSample(matchingSample.id);
    }
  } else {
    if (state.languages.length <= 1) {
      return;
    }
    state.languages = state.languages.filter((id) => id !== langId);
    if (!state.languages.includes(state.activePreviewLang)) {
      state.activePreviewLang = state.languages[0] ?? "typescript";
    }
  }

  renderLanguageGrid();
  renderStageLanguageTabs();
  triggerCompile();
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

function requestWoff2Export(): void {
  if (!state.lastTtf) {
    return;
  }
  if (state.lastWoff2) {
    triggerFileDownload(
      state.lastWoff2,
      `${slugifyFileName(resolvedFamilyName())}.woff2`,
      "font/woff2",
    );
    return;
  }
  if (state.pendingWoff2BuildId !== null) {
    return;
  }

  state.pendingWoff2BuildId = state.lastCompiledBuildId;
  dom.downloadWoff2Btn.disabled = true;
  dom.downloadWoff2Btn.textContent = "Compressing…";

  const id = state.nextRequestId;
  state.nextRequestId += 1;
  woff2ExportToBuildId.set(id, state.lastCompiledBuildId);
  const ttfCopy = state.lastTtf.slice().buffer;
  const req: WorkerRequest = { type: "export-woff2", id, ttf: ttfCopy };
  worker.postMessage(req, [ttfCopy]);
}

const woff2ExportToBuildId = new Map<number, number>();

async function applyCompiledResult(
  msg: Extract<WorkerResponse, { type: "compiled" }>,
): Promise<void> {
  const loadMeta = pendingLoadMeta.get(msg.id);
  pendingLoadMeta.delete(msg.id);

  if (msg.id !== state.latestBuildId) {
    return;
  }

  // COV-R3: Always clear stale dropzone error/warning alerts on a successful compile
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

  hideCompileIndicator();
  dom.studioStage.dataset.buildState = "ready";
  dom.studioStage.dataset.buildMs = String(Math.round(msg.stats.elapsedMs));
  dom.downloadTtfBtn.disabled = false;
  dom.downloadWoff2Btn.disabled = false;

  renderSizeSummary();
  renderEmbedCss();

  // Flush any downloads deferred while this compile was running (COV-R2)
  if (state.pendingTtfAfterCompile) {
    state.pendingTtfAfterCompile = false;
    dom.downloadTtfBtn.textContent = ".ttf";
    triggerFileDownload(ttfBytes, `${slugifyFileName(resolvedFamilyName())}.ttf`, "font/ttf");
  }

  if (state.pendingWoff2AfterCompile) {
    state.pendingWoff2AfterCompile = false;
    requestWoff2Export();
  }
}

worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;
  if (msg.type === "compiled") {
    void applyCompiledResult(msg).catch((err: unknown) => {
      const text = err instanceof Error ? err.message : String(err);
      showDropzoneError(`Failed to load compiled font: ${text}`);
      dom.studioStage.dataset.buildState = "error";
    });
    return;
  }

  if (msg.type === "woff2-ready") {
    const originBuildId = woff2ExportToBuildId.get(msg.id);
    woff2ExportToBuildId.delete(msg.id);
    state.pendingWoff2BuildId = null;
    dom.downloadWoff2Btn.disabled = false;
    dom.downloadWoff2Btn.textContent = "Download .woff2";

    const woff2Bytes = new Uint8Array(msg.woff2);
    if (originBuildId === state.lastCompiledBuildId && !isCompilePending()) {
      state.lastWoff2 = woff2Bytes;
      renderSizeSummary();
      triggerFileDownload(
        woff2Bytes,
        `${slugifyFileName(resolvedFamilyName())}.woff2`,
        "font/woff2",
      );
    } else if (state.lastTtf && !isCompilePending()) {
      requestWoff2Export();
    } else {
      state.pendingWoff2AfterCompile = true;
    }
    return;
  }

  if (msg.type === "error") {
    const loadMeta = pendingLoadMeta.get(msg.id);
    pendingLoadMeta.delete(msg.id);
    const wasWoff2Export = woff2ExportToBuildId.delete(msg.id);

    if (wasWoff2Export) {
      state.pendingWoff2BuildId = null;
      dom.downloadWoff2Btn.disabled = false;
      dom.downloadWoff2Btn.textContent = "Download .woff2";
      showDropzoneError(`WOFF2 compression failed: ${msg.message}`);
      return;
    }

    if (msg.id === state.activeCompileId) {
      state.activeCompileId = null;
      state.pendingWoff2AfterCompile = false;
      state.pendingTtfAfterCompile = false;
      dom.downloadTtfBtn.textContent = ".ttf";
      dom.downloadWoff2Btn.textContent = "Download .woff2";
      dom.downloadTtfBtn.disabled = state.lastTtf === null;
      dom.downloadWoff2Btn.disabled = state.lastTtf === null;
      hideCompileIndicator();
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
  // Dropzone & file input
  dom.chooseFontBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dom.fileInput.click();
  });

  dom.dropzone.addEventListener("click", (e) => {
    const target = e.target;
    if (target instanceof HTMLElement && target.closest(".inline-alert")) {
      return;
    }
    dom.fileInput.click();
  });

  dom.fileInput.addEventListener("change", () => {
    const file = dom.fileInput.files?.[0];
    dom.fileInput.value = "";
    if (file) {
      void handleUploadedFile(file);
    }
  });

  dom.dismissErrorBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    hideDropzoneAlerts();
    renderDropzoneState();
  });

  dom.dismissWarnBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    hideDropzoneAlerts();
    renderDropzoneState();
  });

  dom.patchAnywayBtn.addEventListener("click", (e) => {
    e.stopPropagation();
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

  // Stage polarity [Dark | Light | Split]
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    btn.addEventListener("click", () => {
      const view = btn.dataset.view;
      if (view === "dark" || view === "light" || view === "split") {
        applyViewMode(view);
      }
    });
  }

  // Font size stepper
  dom.sizeDecBtn.addEventListener("click", () => applyFontSize(state.fontSize - 1));
  dom.sizeIncBtn.addEventListener("click", () => applyFontSize(state.fontSize + 1));

  // Sample picker + synced dark/light editors
  dom.sampleSelect.addEventListener("change", () => {
    const sample = SAMPLES.find((s) => s.id === dom.sampleSelect.value);
    if (!sample) {
      return;
    }
    loadSample(sample.id);
    if (state.languages.includes(sample.languageId)) {
      state.activePreviewLang = sample.languageId;
      renderStageLanguageTabs();
    }
  });

  dom.resetSampleBtn.addEventListener("click", () => {
    loadSample(state.activeSampleId);
  });

  const onEditorInput = (source: HTMLTextAreaElement, peer: HTMLTextAreaElement): void => {
    peer.value = source.value;
    state.sampleDirty = true;
    dom.resetSampleBtn.hidden = false;
    dom.editableHint.dataset.faded = "true";
  };

  dom.editorDark.addEventListener("input", () => onEditorInput(dom.editorDark, dom.editorLight));
  dom.editorLight.addEventListener("input", () => onEditorInput(dom.editorLight, dom.editorDark));

  // Inline output family name
  dom.familyNameInput.addEventListener("input", () => {
    state.familyName = dom.familyNameInput.value;
    state.familyTouched = true;
    renderEmbedCss();
    scheduleDebouncedCompile(FAMILY_DEBOUNCE_MS);
  });

  // Copy CSS + collapsible CSS drawer
  dom.copyCssBtn.addEventListener("click", () => {
    const css = dom.cssEmbedCode.textContent ?? "";
    void navigator.clipboard.writeText(css).then(() => {
      dom.copyCssBtn.textContent = "Copied ✓";
      window.setTimeout(() => {
        dom.copyCssBtn.textContent = "Copy CSS";
      }, 1500);
    });
  });

  dom.toggleCssBtn.addEventListener("click", () => {
    state.cssOpen = !state.cssOpen;
    dom.cssDrawer.hidden = !state.cssOpen;
    dom.toggleCssBtn.setAttribute("aria-expanded", String(state.cssOpen));
    dom.toggleCssBtn.textContent = state.cssOpen ? "CSS ▴" : "CSS ▾";
  });

  // COV-R2: Flush debounce & defer .ttf download while compile is active
  dom.downloadTtfBtn.addEventListener("click", () => {
    if (compileDebounceTimer !== null) {
      state.pendingTtfAfterCompile = true;
      dom.downloadTtfBtn.textContent = "Building…";
      triggerCompile();
      return;
    }
    if (state.activeCompileId !== null) {
      state.pendingTtfAfterCompile = true;
      dom.downloadTtfBtn.textContent = "Building…";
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

  dom.downloadWoff2Btn.addEventListener("click", () => {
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
  });
}

function init(): void {
  applyThemeSurfaces(getThemePreset(state.themeId));
  applyViewMode(state.viewMode);
  applyFontSize(state.fontSize);
  populateSampleSelect();
  loadSample(state.activeSampleId);
  renderDropzoneState();
  renderFontPresets();
  renderLanguageGrid();
  renderStageLanguageTabs();
  renderEmbedCss();
  wireEvents();

  const initialPreset = FONT_PRESETS[0];
  if (initialPreset) {
    void selectFontPreset(initialPreset);
  }
}

init();
