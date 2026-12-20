import {
  BUCKET_META,
  COLORED_BUCKETS,
  WCAG_AA_NORMAL_TEXT,
  contrastRatio,
  getLanguage,
  getThemePreset,
  parseHexColor,
} from "../src/index.ts";
import type {
  ColoredBucket,
  PaletteColors,
  PatchFontOptions,
  PatchFontStats,
} from "../src/index.ts";
import type { WorkerRequest, WorkerResponse } from "./worker.ts";

const SAMPLES: Readonly<Record<string, string>> = {
  "trace-cafe": `// 1. Open trace.cafe (popup or hidden <iframe>)
const origin = 'https://trace.cafe';
const win = window.open(origin);

// 2. Wait for CAFEOPEN (or send 'PING' -> 'PONG'), then send a trace.
// Accepts a File/Blob (raw or .gz), ArrayBuffer, Uint8Array, JSON string, or object.
window.addEventListener('message', (e) => {
  if (e.origin !== origin) return;
  const msg = e.data?.msg ?? e.data;
  if (msg === 'CAFEOPEN') {
    win.postMessage({msg: 'TRACE', data: traceFile}, origin);
  } else if (msg === 'UPLOADCOMPLETE') {
    console.log('Trace opened in DevTools');
  }
});`,
  "ts-showcase": `import type { Readable } from "node:stream";
/* Single-line block comment with "string" and 42 */
@Injectable("http-client")
export class ApiClient<T extends Record<string, unknown>> {
  private readonly baseUrl: string = "https://api.example.com/v2";
  async fetchUser(id: number, flags = 0x1F): Promise<UserResult<T>> {
    const limit = 1_000, ratio = 3.14, big = 10n, active = true;
    const url = \`\${this.baseUrl}/users/\${id}?mode=fast\`;
    if (id <= 0 || Number.isNaN(flags)) throw new RangeError('Bad id');
    const res = await fetch(url, { method: "GET" });
    return (await res.json()) as UserResult<T>;
  }
}`,
  "ts-edge-cases": `const url = "https://a.example.com//b"; // don't trigger string on '
const esc = "a \\"b\\" c" + 'it\\'s' + "trail\\\\"; const ok = true;
const blk = "/* not comment */" + '/* nope */'; /* real 'cmt' */
const nums = [0, 42, 0xFF, 0b101, 1_000, 3.14, 10n, NaN, Infinity];
const ids = foo1 + bar_2 + v3 + if2 + my_if + $const + returnVal;
type Fn<T, K extends keyof T> = (x: T[K]) => Promise<boolean | never>;
@Sealed class Box extends Base { get id() { return super.run(); } }
if (ok) render(item.compute(1, 2)); // kw if( vs fn render(`,
  json: getLanguage("json").sampleCode,
};

function requireEl<T extends Element>(selector: string, ctor: { new (): T }): T {
  const el = document.querySelector(selector);
  if (!el || !(el instanceof ctor)) {
    throw new Error(`Missing required DOM element: ${selector}`);
  }
  return el;
}

const el = {
  stageLangTabs: requireEl("#stage-lang-tabs", HTMLDivElement),
  featureReadout: requireEl("#active-feature-readout", HTMLElement),
  compileDot: requireEl("#compile-dot", HTMLSpanElement),
  compileStatus: requireEl("#compile-status", HTMLOutputElement),
  stagePanes: requireEl("#stage-panes", HTMLDivElement),
  editorDark: requireEl("#editor-dark", HTMLTextAreaElement),
  editorLight: requireEl("#editor-light", HTMLTextAreaElement),
  sizeDec: requireEl("#size-dec", HTMLButtonElement),
  sizeInc: requireEl("#size-inc", HTMLButtonElement),
  sizeValue: requireEl("#size-value", HTMLSpanElement),
  sampleSelect: requireEl("#sample-select", HTMLSelectElement),
  resetSampleBtn: requireEl("#reset-sample-btn", HTMLButtonElement),
  cssEmbedCode: requireEl("#css-embed-code", HTMLElement),
  copyCssBtn: requireEl("#copy-css-btn", HTMLButtonElement),
  fontFormatPill: requireEl("#font-format-pill", HTMLSpanElement),
  dropzone: requireEl("#dropzone", HTMLDivElement),
  fileInput: requireEl("#font-file-input", HTMLInputElement),
  dropzoneHeadline: requireEl("#dropzone-headline", HTMLParagraphElement),
  dropzoneSubline: requireEl("#dropzone-subline", HTMLParagraphElement),
  chooseFontBtn: requireEl("#choose-font-btn", HTMLButtonElement),
  resetDemoBtn: requireEl("#reset-demo-btn", HTMLButtonElement),
  dropzoneError: requireEl("#dropzone-error", HTMLDivElement),
  dropzoneErrorText: requireEl("#dropzone-error-text", HTMLParagraphElement),
  dismissErrorBtn: requireEl("#dismiss-error-btn", HTMLButtonElement),
  familyNameInput: requireEl("#family-name-input", HTMLInputElement),
  langPackSummary: requireEl("#lang-pack-summary", HTMLOutputElement),
  langJsonCheckbox: requireEl("#lang-json-checkbox", HTMLInputElement),
  resetPaletteBtn: requireEl("#reset-palette-btn", HTMLButtonElement),
  darkAaSummary: requireEl("#dark-aa-summary", HTMLSpanElement),
  lightAaSummary: requireEl("#light-aa-summary", HTMLSpanElement),
  tabDarkPalette: requireEl("#tab-dark-palette", HTMLButtonElement),
  tabLightPalette: requireEl("#tab-light-palette", HTMLButtonElement),
  paletteRows: requireEl("#palette-rows", HTMLDivElement),
  downloadWoff2Btn: requireEl("#download-woff2-btn", HTMLButtonElement),
  downloadTtfBtn: requireEl("#download-ttf-btn", HTMLButtonElement),
  exportTelemetry: requireEl("#export-telemetry", HTMLOutputElement),
  dragOverlay: requireEl("#drag-overlay", HTMLDivElement),
};

interface AppState {
  isCustomFont: boolean;
  familyNameManual: boolean;
  familyName: string;
  languages: string[];
  activePreviewLang: string;
  presetId: string;
  isCustomPalette: boolean;
  polarity: "dark" | "light";
  darkPalette: PaletteColors;
  lightPalette: PaletteColors;
  fontSizePx: number;
  editorDirty: boolean;
  latestBuildId: number;
  activeFontFace?: FontFace;
  activeFontVersion: number;
  lastCompiledBuildId: number;
  lastTtf?: Uint8Array;
  lastWoff2?: Uint8Array;
  lastWoff2BuildId?: number;
  lastStats?: PatchFontStats;
  lastSourceBytes: number;
  lastFileName: string;
}

const DEFAULT_FALLBACK_FAMILY = "TS Font";

const defaultPreset = getThemePreset("default");
const state: AppState = {
  isCustomFont: false,
  familyNameManual: false,
  familyName: "JetBrains Mono TS",
  languages: ["typescript"],
  activePreviewLang: "typescript",
  presetId: "default",
  isCustomPalette: false,
  polarity: "dark",
  darkPalette: { ...defaultPreset.dark },
  lightPalette: { ...defaultPreset.light },
  fontSizePx: 13,
  editorDirty: false,
  latestBuildId: 0,
  lastCompiledBuildId: 0,
  activeFontVersion: 0,
  lastSourceBytes: 0,
  lastFileName: "JetBrainsMono-Regular.ttf",
};

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
let inFlightCompileId: number | undefined;
let pendingCompile = false;
let compileDebounceTimer: ReturnType<typeof setTimeout> | undefined;
let nextWorkerReqId = 0;
let pendingWoff2Export: { reqId: number; buildId: number; fileName: string } | undefined;
let pendingWoff2AfterCompile = false;
let dragDepth = 0;

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function resolvedFamilyName(): string {
  return state.familyName.trim() || DEFAULT_FALLBACK_FAMILY;
}

function slugifyFamily(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "ts-font"
  );
}

function buildPatchOptions(): PatchFontOptions {
  return {
    familyName: resolvedFamilyName(),
    languages: [...state.languages],
    theme: state.presetId,
    darkColors: { ...state.darkPalette },
    lightColors: { ...state.lightPalette },
    includeWoff2: false,
  };
}

function currentFeatureCss(): string {
  const idx = state.languages.indexOf(state.activePreviewLang);
  if (idx <= 0) {
    return '"calt" 1';
  }
  const tag = `ss${String(idx).padStart(2, "0")}`;
  return `"calt" 0, "${tag}" 1`;
}

function escapeCssString(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\r", "\\d ")
    .replaceAll("\n", "\\a ");
}

function renderEmbedCss(): void {
  const family = resolvedFamilyName();
  const cssFamily = escapeCssString(family);
  const slug = slugifyFamily(family);
  const extraRules = state.languages
    .slice(1)
    .map((langId, idx) => {
      const tag = `ss${String(idx + 1).padStart(2, "0")}`;
      const lang = getLanguage(langId);
      return `\n/* Secondary language (${lang.shortName} via ${tag}) */\ncode.lang-${langId} {\n  font-feature-settings: "calt" 0, "${tag}" 1;\n}`;
    })
    .join("");

  el.cssEmbedCode.textContent = `@font-face {
  font-family: "${cssFamily}";
  src: url("./${slug}.woff2") format("woff2");
  font-display: swap;
}

pre, code, textarea {
  font-family: "${cssFamily}", monospace;
  font-feature-settings: "calt" 1;
  font-palette: light;
}

@media (prefers-color-scheme: dark) {
  pre, code, textarea {
    font-palette: dark;
  }
}${extraRules}`;
}

function renderStageLanguageTabs(): void {
  el.stageLangTabs.replaceChildren();
  for (let i = 0; i < state.languages.length; i += 1) {
    const langId = state.languages[i];
    if (!langId) {
      continue;
    }
    const lang = getLanguage(langId);
    const tag = i === 0 ? "calt" : `ss${String(i).padStart(2, "0")}`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lang-tab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(langId === state.activePreviewLang));
    btn.dataset.langTab = langId;
    btn.append(document.createTextNode(`${lang.shortName} `));
    const code = document.createElement("code");
    code.textContent = tag;
    btn.append(code);
    btn.addEventListener("click", () => {
      state.activePreviewLang = langId;
      applyActiveLanguagePreview();
    });
    el.stageLangTabs.append(btn);
  }
}

function syncSampleOptions(): void {
  const hasJsonOption = el.sampleSelect.querySelector('option[value="json"]');
  if (state.languages.includes("json") && !hasJsonOption) {
    const opt = document.createElement("option");
    opt.value = "json";
    opt.textContent = "JSON (ss01)";
    el.sampleSelect.append(opt);
  } else if (!state.languages.includes("json") && hasJsonOption) {
    hasJsonOption.remove();
  }
}

function setSpecimenText(text: string, markClean: boolean): void {
  el.editorDark.value = text;
  el.editorLight.value = text;
  state.editorDirty = !markClean;
  el.resetSampleBtn.hidden = markClean;
}

function applyActiveLanguagePreview(): void {
  const featureCss = currentFeatureCss();
  document.documentElement.style.setProperty("--preview-features", featureCss);
  el.featureReadout.textContent = `font-feature-settings: ${featureCss}`;
  renderStageLanguageTabs();
  syncSampleOptions();

  if (state.activePreviewLang === "json") {
    el.sampleSelect.value = "json";
    setSpecimenText(SAMPLES.json ?? "", true);
  } else if (el.sampleSelect.value === "json") {
    el.sampleSelect.value = "trace-cafe";
    setSpecimenText(SAMPLES["trace-cafe"] ?? "", true);
  }
  renderEmbedCss();
}

function adjustContrastHex(hex: string, bgHex: string, targetRatio = 4.6): string {
  const { r, g, b } = parseHexColor(hex);
  const lighten = bgHex.toLowerCase() === "#0d1117";
  const target = lighten ? 255 : 0;

  let lo = 0;
  let hi = 1;
  let best = hex;
  for (let step = 0; step < 18; step += 1) {
    const t = (lo + hi) / 2;
    const nr = Math.round(r + (target - r) * t);
    const ng = Math.round(g + (target - g) * t);
    const nb = Math.round(b + (target - b) * t);
    const candidate = `#${nr.toString(16).padStart(2, "0")}${ng.toString(16).padStart(2, "0")}${nb.toString(16).padStart(2, "0")}`;
    if (contrastRatio(candidate, bgHex) >= targetRatio) {
      best = candidate;
      hi = t;
    } else {
      lo = t;
    }
  }
  return best;
}

function updateAaSummaries(): void {
  const darkPass = COLORED_BUCKETS.filter(
    (b) => contrastRatio(state.darkPalette[b], "#0d1117") >= WCAG_AA_NORMAL_TEXT,
  ).length;
  const lightPass = COLORED_BUCKETS.filter(
    (b) => contrastRatio(state.lightPalette[b], "#ffffff") >= WCAG_AA_NORMAL_TEXT,
  ).length;

  el.darkAaSummary.textContent = `${darkPass}/8 AA`;
  el.darkAaSummary.dataset.warn = String(darkPass < 8);
  el.lightAaSummary.textContent = `${lightPass}/8 AA`;
  el.lightAaSummary.dataset.warn = String(lightPass < 8);
}

function renderPaletteRows(): void {
  const activePalette = state.polarity === "dark" ? state.darkPalette : state.lightPalette;
  const bgHex = state.polarity === "dark" ? "#0d1117" : "#ffffff";

  el.paletteRows.replaceChildren();
  for (const meta of BUCKET_META) {
    const bucket: ColoredBucket = meta.suffix;
    const hex = activePalette[bucket];
    const ratio = contrastRatio(hex, bgHex);
    const passes = ratio >= WCAG_AA_NORMAL_TEXT;

    const row = document.createElement("div");
    row.className = "palette-row";

    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.className = "color-swatch";
    colorInput.value = hex;
    colorInput.setAttribute("aria-label", `${meta.label} ${state.polarity} mode color`);

    const label = document.createElement("span");
    label.className = "token-label";
    label.textContent = meta.label;

    const hexInput = document.createElement("input");
    hexInput.type = "text";
    hexInput.className = "hex-input";
    hexInput.value = hex;
    hexInput.maxLength = 7;
    hexInput.spellcheck = false;
    hexInput.setAttribute("aria-label", `${meta.label} ${state.polarity} hex color`);

    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "contrast-badge";
    badge.dataset.pass = String(passes);
    badge.textContent = passes ? `${ratio.toFixed(1)} AA` : `${ratio.toFixed(1)} !`;
    badge.title = passes
      ? `WCAG AA contrast ${ratio.toFixed(2)}:1 against ${bgHex}`
      : `Below 4.5:1 (${ratio.toFixed(2)}:1) — click to auto-adjust lightness`;

    const applyColor = (nextHex: string, shouldRenderInputs: boolean): void => {
      activePalette[bucket] = nextHex;
      state.isCustomPalette = true;
      el.resetPaletteBtn.hidden = false;
      updatePresetButtons();
      if (shouldRenderInputs) {
        colorInput.value = nextHex;
        hexInput.value = nextHex;
      }
      const nextRatio = contrastRatio(nextHex, bgHex);
      const nextPass = nextRatio >= WCAG_AA_NORMAL_TEXT;
      badge.dataset.pass = String(nextPass);
      badge.textContent = nextPass ? `${nextRatio.toFixed(1)} AA` : `${nextRatio.toFixed(1)} !`;
      updateAaSummaries();
      scheduleCompile(60);
    };

    colorInput.addEventListener("input", () => {
      hexInput.value = colorInput.value;
      applyColor(colorInput.value, false);
    });

    hexInput.addEventListener("input", () => {
      const val = hexInput.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(val)) {
        colorInput.value = val;
        applyColor(val, false);
      }
    });

    badge.addEventListener("click", () => {
      if (contrastRatio(activePalette[bucket], bgHex) < WCAG_AA_NORMAL_TEXT) {
        const fixed = adjustContrastHex(activePalette[bucket], bgHex);
        applyColor(fixed, true);
      }
    });

    row.append(colorInput, label, hexInput, badge);
    el.paletteRows.append(row);
  }

  updateAaSummaries();
}

function updatePresetButtons(): void {
  const buttons = document.querySelectorAll<HTMLButtonElement>("#preset-bar .seg-btn");
  for (const btn of buttons) {
    const active = !state.isCustomPalette && btn.dataset.preset === state.presetId;
    btn.setAttribute("aria-pressed", String(active));
  }
}

function isCompileActive(): boolean {
  return inFlightCompileId !== undefined || pendingCompile || compileDebounceTimer !== undefined;
}

function setCompileStatus(kind: "idle" | "busy" | "ready" | "error", text: string): void {
  el.compileDot.dataset.state = kind;
  el.compileStatus.textContent = text;
}

function renderActiveFontMetadata(): void {
  if (!state.lastStats) {
    el.fontFormatPill.textContent = "Bundled Demo";
    el.dropzoneHeadline.textContent = "Drop any .ttf or .woff2 font here";
    el.dropzoneHeadline.title = "";
    el.dropzoneSubline.textContent = "Choose a monospace .ttf or .woff2 font to get started.";
    el.chooseFontBtn.textContent = "Choose font file";
    el.resetDemoBtn.hidden = true;
    return;
  }
  const isCustom = state.isCustomFont;
  el.fontFormatPill.textContent = isCustom
    ? `${state.lastStats.inputFormat.toUpperCase()} · Custom`
    : "Bundled Demo";
  el.dropzoneHeadline.textContent = isCustom
    ? state.lastFileName
    : "Drop any .ttf or .woff2 font here";
  el.dropzoneHeadline.title = state.lastFileName;
  el.dropzoneSubline.textContent = `Active: ${state.lastStats.originalFamily} · ${state.lastStats.numGlyphsAfter.toLocaleString("en-US")} glyphs · Monospace ✓`;
  el.chooseFontBtn.textContent = isCustom ? "Replace font file" : "Choose font file";
  el.resetDemoBtn.hidden = !isCustom;
}

function showDropzoneError(message: string): void {
  renderActiveFontMetadata();
  el.dropzone.dataset.state = "error";
  el.dropzoneErrorText.textContent = message;
  el.dropzoneError.hidden = false;
  setCompileStatus("error", "Font rejected");
}

function clearDropzoneError(restoreStatus = true): void {
  el.dropzoneError.hidden = true;
  el.dropzoneErrorText.textContent = "";
  el.dropzone.dataset.state = state.isCustomFont ? "custom-font-active" : "demo-active";
  renderActiveFontMetadata();
  if (restoreStatus && !isCompileActive()) {
    if (state.lastStats) {
      setCompileStatus("ready", `Built in ${Math.round(state.lastStats.elapsedMs)} ms`);
    } else {
      setCompileStatus("idle", "No font loaded");
    }
  }
}

function sendCompileNow(): void {
  if (inFlightCompileId !== undefined) {
    pendingCompile = true;
    return;
  }
  pendingCompile = false;
  nextWorkerReqId += 1;
  state.latestBuildId = nextWorkerReqId;
  inFlightCompileId = state.latestBuildId;
  state.lastWoff2 = undefined;
  state.lastWoff2BuildId = undefined;
  setCompileStatus("busy", "Compiling…");
  const req: WorkerRequest = {
    type: "compile",
    id: state.latestBuildId,
    options: buildPatchOptions(),
  };
  worker.postMessage(req);
}

function scheduleCompile(delayMs = 0): void {
  if (compileDebounceTimer !== undefined) {
    clearTimeout(compileDebounceTimer);
  }
  if (delayMs <= 0) {
    sendCompileNow();
    return;
  }
  compileDebounceTimer = setTimeout(() => {
    compileDebounceTimer = undefined;
    sendCompileNow();
  }, delayMs);
}

function loadFontBuffer(fileName: string, buffer: ArrayBuffer, isCustom: boolean): void {
  clearDropzoneError(false);
  pendingCompile = false;
  nextWorkerReqId += 1;
  state.latestBuildId = nextWorkerReqId;
  inFlightCompileId = state.latestBuildId;
  state.lastWoff2 = undefined;
  state.lastWoff2BuildId = undefined;
  setCompileStatus("busy", `Patching ${fileName}…`);
  if (!state.lastStats) {
    el.dropzoneHeadline.textContent = fileName;
    el.dropzoneSubline.textContent = "Compiling OpenType COLR/CPAL + GSUB tables…";
  }

  const options = buildPatchOptions();
  if (isCustom && !state.familyNameManual) {
    delete options.familyName;
  }

  const req: WorkerRequest = {
    type: "load-source",
    id: state.latestBuildId,
    fileName,
    bytes: buffer,
    options,
  };
  worker.postMessage(req, [buffer]);
}

function startWoff2Export(): void {
  if (!state.lastTtf || pendingWoff2Export !== undefined) {
    return;
  }
  const buildId = state.lastCompiledBuildId;
  const fileName = `${slugifyFamily(resolvedFamilyName())}.woff2`;
  if (state.lastWoff2 && state.lastWoff2BuildId === buildId) {
    triggerBlobDownload(state.lastWoff2, fileName, "font/woff2");
    return;
  }
  nextWorkerReqId += 1;
  pendingWoff2Export = { reqId: nextWorkerReqId, buildId, fileName };
  el.downloadWoff2Btn.disabled = true;
  el.downloadWoff2Btn.textContent = "Compressing .woff2…";
  const copy = state.lastTtf.slice().buffer;
  const req: WorkerRequest = {
    type: "export-woff2",
    id: pendingWoff2Export.reqId,
    ttf: copy,
  };
  worker.postMessage(req, [copy]);
}

async function applyCompiledResult(
  msg: Extract<WorkerResponse, { type: "compiled" }>,
): Promise<void> {
  if (msg.id !== state.latestBuildId) {
    return;
  }

  const ttfBytes = new Uint8Array(msg.ttf);
  state.lastTtf = ttfBytes;
  state.lastCompiledBuildId = msg.id;
  if (state.lastWoff2BuildId !== msg.id) {
    state.lastWoff2 = undefined;
    state.lastWoff2BuildId = undefined;
  }
  state.lastStats = msg.stats;
  state.lastSourceBytes = msg.sourceBytes;
  state.lastFileName = msg.fileName;

  if (!state.familyNameManual) {
    state.familyName = msg.stats.familyName;
    el.familyNameInput.value = state.familyName;
  }

  // Double-buffered FontFace swap: load next face completely before switching CSS family
  state.activeFontVersion += 1;
  const previewFamily = `ts-font-preview-v${state.activeFontVersion}`;
  const nextFace = new FontFace(previewFamily, ttfBytes);
  await nextFace.load();
  document.fonts.add(nextFace);
  document.documentElement.style.setProperty("--preview-font", `"${previewFamily}", monospace`);
  if (state.activeFontFace) {
    document.fonts.delete(state.activeFontFace);
  }
  state.activeFontFace = nextFace;

  const isCustom = msg.fileName !== "JetBrainsMono-Regular.ttf";
  state.isCustomFont = isCustom;
  el.dropzone.dataset.state = isCustom ? "custom-font-active" : "demo-active";
  renderActiveFontMetadata();

  if (pendingWoff2Export === undefined && !pendingWoff2AfterCompile) {
    el.downloadWoff2Btn.disabled = false;
  }
  el.downloadTtfBtn.disabled = false;
  setCompileStatus("ready", `Built in ${Math.round(msg.stats.elapsedMs)} ms`);

  const deltaKb = ((msg.stats.ttfBytes - msg.sourceBytes) / 1024).toFixed(1);
  const sign = Number(deltaKb) >= 0 ? "+" : "";
  el.exportTelemetry.textContent = `${formatKb(msg.sourceBytes)} -> ${formatKb(msg.stats.ttfBytes)} TTF (${sign}${deltaKb} KB) · ${Math.round(msg.stats.elapsedMs)} ms`;
  el.langPackSummary.textContent = `${msg.stats.languageBindings.length} active · ${msg.stats.languageBindings.map((b) => b.featureTag).join(", ")}`;
  renderEmbedCss();
}

function triggerBlobDownload(bytes: Uint8Array, filename: string, mime: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;
  if (msg.type === "compiled") {
    if (msg.id === inFlightCompileId) {
      inFlightCompileId = undefined;
    }
    void applyCompiledResult(msg).then(() => {
      if (pendingCompile) {
        sendCompileNow();
      } else if (pendingWoff2AfterCompile && !isCompileActive()) {
        pendingWoff2AfterCompile = false;
        startWoff2Export();
      }
    });
    return;
  }

  if (msg.type === "woff2-ready") {
    if (pendingWoff2Export && msg.id === pendingWoff2Export.reqId) {
      const { buildId, fileName } = pendingWoff2Export;
      pendingWoff2Export = undefined;
      const woff2Bytes = new Uint8Array(msg.woff2);
      const isCurrent = buildId === state.lastCompiledBuildId && !isCompileActive();
      if (isCurrent) {
        state.lastWoff2 = woff2Bytes;
        state.lastWoff2BuildId = buildId;
        el.exportTelemetry.textContent = `WOFF2 ready: ${formatKb(woff2Bytes.byteLength)} (compressed in ${Math.round(msg.compressMs)} ms)`;
      }
      if (!pendingWoff2AfterCompile) {
        el.downloadWoff2Btn.disabled = !state.lastTtf;
        el.downloadWoff2Btn.textContent = "Download .woff2";
      }
      triggerBlobDownload(woff2Bytes, fileName, "font/woff2");
    }
    return;
  }

  if (msg.type === "error") {
    if (pendingWoff2Export && msg.id === pendingWoff2Export.reqId) {
      pendingWoff2Export = undefined;
      el.downloadWoff2Btn.disabled = !state.lastTtf;
      el.downloadWoff2Btn.textContent = "Download .woff2";
      el.exportTelemetry.textContent = `WOFF2 export failed: ${msg.message}`;
      return;
    }
    if (msg.id === inFlightCompileId) {
      inFlightCompileId = undefined;
    }
    if (pendingWoff2AfterCompile) {
      pendingWoff2AfterCompile = false;
      el.downloadWoff2Btn.disabled = !state.lastTtf;
      el.downloadWoff2Btn.textContent = "Download .woff2";
    }
    showDropzoneError(msg.message);
    if (pendingCompile) {
      sendCompileNow();
    }
  }
});

async function handleFileSelection(file: File): Promise<void> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".otf")) {
    showDropzoneError(
      `OpenType CFF (.otf) outlines aren't supported in Phase 1 — please supply a TrueType (.ttf or .woff2) build of "${file.name}".`,
    );
    return;
  }
  const buffer = await file.arrayBuffer();
  loadFontBuffer(file.name, buffer, true);
}

async function loadBundledDemo(): Promise<void> {
  state.familyNameManual = false;
  state.familyName = "JetBrains Mono TS";
  el.familyNameInput.value = state.familyName;
  const res = await fetch("./demo.ttf");
  if (!res.ok) {
    showDropzoneError(`Failed to load bundled demo font (HTTP ${res.status}).`);
    return;
  }
  const buffer = await res.arrayBuffer();
  loadFontBuffer("JetBrainsMono-Regular.ttf", buffer, false);
}

// Accessible copy button with Invoker Commands + fallback + VoiceOver duplicate announcement guard
let lastCopyAnnouncement = "";
const copyTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

function reportCopy(button: HTMLButtonElement, ok: boolean): void {
  const tip = button.nextElementSibling;
  if (!(tip instanceof HTMLElement)) {
    return;
  }
  const prevTimer = copyTimers.get(button);
  if (prevTimer !== undefined) {
    clearTimeout(prevTimer);
  }
  button.removeAttribute("data-copied");
  button.removeAttribute("data-failed");
  let message = ok ? "Copied ✓" : "Copy failed";
  if (message === lastCopyAnnouncement) {
    message += "\u00a0";
  }
  lastCopyAnnouncement = message;
  tip.textContent = "";
  button.setAttribute(ok ? "data-copied" : "data-failed", "");
  requestAnimationFrame(() => {
    tip.textContent = message;
  });
  copyTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      tip.textContent = "";
    }, 2000),
  );
}

async function copyElementText(button: HTMLButtonElement, target: HTMLElement): Promise<void> {
  const text = target.textContent?.trim() ?? "";
  if (!text) {
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    reportCopy(button, true);
  } catch {
    reportCopy(button, false);
  }
}

function wireCopyCommand(): void {
  if ("CommandEvent" in window) {
    document.addEventListener(
      "command",
      (event: Event) => {
        if (
          "command" in event &&
          event.command === "--copy" &&
          "source" in event &&
          event.source instanceof HTMLButtonElement &&
          event.target instanceof HTMLElement
        ) {
          void copyElementText(event.source, event.target);
        }
      },
      true,
    );
    return;
  }
  el.copyCssBtn.addEventListener("click", () => {
    void copyElementText(el.copyCssBtn, el.cssEmbedCode);
  });
}

function wireControls(): void {
  // UI color-scheme switcher
  const themeButtons = document.querySelectorAll<HTMLButtonElement>("[data-ui-theme]");
  for (const btn of themeButtons) {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.uiTheme ?? "auto";
      for (const other of themeButtons) {
        other.setAttribute("aria-pressed", String(other === btn));
      }
      if (mode === "auto") {
        delete document.documentElement.dataset.theme;
      } else {
        document.documentElement.dataset.theme = mode;
      }
    });
  }

  // Specimen view mode (Split / Dark / Light)
  const viewButtons = document.querySelectorAll<HTMLButtonElement>("[data-view-mode]");
  for (const btn of viewButtons) {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.viewMode ?? "split";
      el.stagePanes.dataset.mode = mode;
      for (const other of viewButtons) {
        other.setAttribute("aria-pressed", String(other === btn));
      }
    });
  }

  // Font size stepper
  const updateSize = (delta: number): void => {
    state.fontSizePx = Math.min(20, Math.max(11, state.fontSizePx + delta));
    document.documentElement.style.setProperty("--preview-size", `${state.fontSizePx}px`);
    el.sizeValue.textContent = String(state.fontSizePx);
  };
  el.sizeDec.addEventListener("click", () => updateSize(-1));
  el.sizeInc.addEventListener("click", () => updateSize(1));

  // Synced live <textarea> editing
  el.editorDark.addEventListener("input", () => {
    el.editorLight.value = el.editorDark.value;
    state.editorDirty = true;
    el.resetSampleBtn.hidden = false;
  });
  el.editorLight.addEventListener("input", () => {
    el.editorDark.value = el.editorLight.value;
    state.editorDirty = true;
    el.resetSampleBtn.hidden = false;
  });

  el.sampleSelect.addEventListener("change", () => {
    const key = el.sampleSelect.value;
    setSpecimenText(SAMPLES[key] ?? SAMPLES["trace-cafe"] ?? "", true);
    if (key === "json" && state.languages.includes("json")) {
      state.activePreviewLang = "json";
      applyActiveLanguagePreview();
    } else if (key !== "json" && state.activePreviewLang !== "typescript") {
      state.activePreviewLang = "typescript";
      applyActiveLanguagePreview();
    }
  });

  el.resetSampleBtn.addEventListener("click", () => {
    const key = el.sampleSelect.value;
    setSpecimenText(SAMPLES[key] ?? SAMPLES["trace-cafe"] ?? "", true);
  });

  // Dropzone + file input
  el.chooseFontBtn.addEventListener("click", () => el.fileInput.click());
  el.fileInput.addEventListener("change", () => {
    const file = el.fileInput.files?.[0];
    el.fileInput.value = "";
    if (file) {
      void handleFileSelection(file);
    }
  });
  el.resetDemoBtn.addEventListener("click", () => void loadBundledDemo());
  el.dismissErrorBtn.addEventListener("click", () => clearDropzoneError());

  // Full-window drag-and-drop overlay
  const setOverlayVisible = (visible: boolean): void => {
    el.dragOverlay.hidden = !visible;
    el.dragOverlay.setAttribute("aria-hidden", String(!visible));
  };
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth += 1;
    setOverlayVisible(true);
  });
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  window.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      setOverlayVisible(false);
    }
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    setOverlayVisible(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      void handleFileSelection(file);
    }
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && dragDepth > 0) {
      dragDepth = 0;
      setOverlayVisible(false);
    }
  });

  // Family name input
  el.familyNameInput.addEventListener("input", () => {
    state.familyNameManual = true;
    state.familyName = el.familyNameInput.value;
    renderEmbedCss();
    scheduleCompile(120);
  });

  // Multi-language packing (JSON ss01)
  el.langJsonCheckbox.addEventListener("change", () => {
    const checked = el.langJsonCheckbox.checked;
    state.languages = checked ? ["typescript", "json"] : ["typescript"];
    if (!checked && state.activePreviewLang === "json") {
      state.activePreviewLang = "typescript";
    } else if (checked) {
      state.activePreviewLang = "json";
    }
    applyActiveLanguagePreview();
    scheduleCompile(0);
  });

  // Theme presets
  const presetButtons = document.querySelectorAll<HTMLButtonElement>("#preset-bar .seg-btn");
  for (const btn of presetButtons) {
    btn.addEventListener("click", () => {
      const presetId = btn.dataset.preset ?? "default";
      const preset = getThemePreset(presetId);
      state.presetId = presetId;
      state.isCustomPalette = false;
      state.darkPalette = { ...preset.dark };
      state.lightPalette = { ...preset.light };
      el.resetPaletteBtn.hidden = true;
      updatePresetButtons();
      renderPaletteRows();
      scheduleCompile(0);
    });
  }

  el.resetPaletteBtn.addEventListener("click", () => {
    const preset = getThemePreset(state.presetId);
    state.isCustomPalette = false;
    state.darkPalette = { ...preset.dark };
    state.lightPalette = { ...preset.light };
    el.resetPaletteBtn.hidden = true;
    updatePresetButtons();
    renderPaletteRows();
    scheduleCompile(0);
  });

  // Dark / Light polarity tabs
  const setPolarity = (polarity: "dark" | "light"): void => {
    state.polarity = polarity;
    el.tabDarkPalette.setAttribute("aria-selected", String(polarity === "dark"));
    el.tabLightPalette.setAttribute("aria-selected", String(polarity === "light"));
    renderPaletteRows();
  };
  el.tabDarkPalette.addEventListener("click", () => setPolarity("dark"));
  el.tabLightPalette.addEventListener("click", () => setPolarity("light"));

  // Export buttons
  el.downloadTtfBtn.addEventListener("click", () => {
    if (!state.lastTtf) {
      return;
    }
    triggerBlobDownload(state.lastTtf, `${slugifyFamily(resolvedFamilyName())}.ttf`, "font/ttf");
  });

  el.downloadWoff2Btn.addEventListener("click", () => {
    if (isCompileActive()) {
      pendingWoff2AfterCompile = true;
      el.downloadWoff2Btn.disabled = true;
      el.downloadWoff2Btn.textContent = "Compressing .woff2…";
      if (compileDebounceTimer !== undefined) {
        clearTimeout(compileDebounceTimer);
        compileDebounceTimer = undefined;
        sendCompileNow();
      }
      return;
    }
    startWoff2Export();
  });
}

// Initial boot
setSpecimenText(SAMPLES["trace-cafe"] ?? "", true);
applyActiveLanguagePreview();
renderPaletteRows();
wireCopyCommand();
wireControls();
void loadBundledDemo();
