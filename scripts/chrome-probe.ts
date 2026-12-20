import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { chromium } from "playwright-core";
import type { BrowserContext, Page } from "playwright-core";
import { parseHexColor } from "../src/colr-cpal.ts";
import { BUCKET_META, COLORED_BUCKETS, getThemePreset } from "../src/grammar/themes.ts";
import type { ColorBucket, PaletteColors } from "../src/grammar/themes.ts";

export const CHROME_EXECUTABLE = "/usr/bin/google-chrome";

export interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface CellColorSample {
  char: string;
  col: number;
  rgb: RgbTuple;
  nearestBucket: ColorBucket;
  distance: number;
  pixelCount: number;
}

export interface CanvasProbeSpan {
  line: string;
  token: string;
  expected: ColorBucket;
  fromIndex?: number;
}

export interface CanvasProbeResult {
  fontFamily: string;
  consoleErrors: string[];
  otsErrors: string[];
  widthDriftPx: number;
  darkChecks: {
    token: string;
    expected: ColorBucket;
    actual: ColorBucket;
    maxDist: number;
    ok: boolean;
  }[];
  lightChecks: {
    token: string;
    expected: ColorBucket;
    actual: ColorBucket;
    maxDist: number;
    ok: boolean;
  }[];
  ok: boolean;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  return pb <= pc ? b : c;
}

/** Pure-Node PNG decoder (8-bit RGB/RGBA, non-interlaced — standard Chromium screenshot output). */
export function decodePng(pngBytes: Uint8Array): DecodedPng {
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idatChunks: Uint8Array[] = [];

  while (offset + 8 <= pngBytes.byteLength) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      pngBytes[offset + 4] ?? 0,
      pngBytes[offset + 5] ?? 0,
      pngBytes[offset + 6] ?? 0,
      pngBytes[offset + 7] ?? 0,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (type === "IHDR") {
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      colorType = pngBytes[dataStart + 9] ?? 6;
    } else if (type === "IDAT") {
      idatChunks.push(pngBytes.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  const totalIdat = idatChunks.reduce((sum, c) => sum + c.byteLength, 0);
  const combined = new Uint8Array(totalIdat);
  let pos = 0;
  for (const chunk of idatChunks) {
    combined.set(chunk, pos);
    pos += chunk.byteLength;
  }

  const inflated = new Uint8Array(inflateSync(combined));
  const bpp = colorType === 2 ? 3 : 4;
  const stride = width * bpp;
  const raw = new Uint8Array(height * stride);

  for (let y = 0; y < height; y += 1) {
    const filterType = inflated[y * (stride + 1)] ?? 0;
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const val = inflated[srcRow + x] ?? 0;
      const a = x >= bpp ? (raw[dstRow + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (raw[dstRow - stride + x] ?? 0) : 0;
      const c = x >= bpp && y > 0 ? (raw[dstRow - stride + x - bpp] ?? 0) : 0;
      let recon: number;
      switch (filterType) {
        case 0:
          recon = val;
          break;
        case 1:
          recon = (val + a) & 0xff;
          break;
        case 2:
          recon = (val + b) & 0xff;
          break;
        case 3:
          recon = (val + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          recon = (val + paethPredictor(a, b, c)) & 0xff;
          break;
        default:
          throw new Error(`Unsupported PNG filter type ${filterType}`);
      }
      raw[dstRow + x] = recon;
    }
  }

  if (bpp === 4) {
    return { width, height, rgba: raw };
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < raw.byteLength; i += 3, j += 4) {
    rgba[j] = raw[i] ?? 0;
    rgba[j + 1] = raw[i + 1] ?? 0;
    rgba[j + 2] = raw[i + 2] ?? 0;
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

export function rgbDistance(a: RgbTuple, b: RgbTuple): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export function classifyRgb(
  rgb: RgbTuple,
  palette: PaletteColors,
  plainHex: string,
): { bucket: ColorBucket; distance: number } {
  const plain = parseHexColor(plainHex);
  let bestBucket: ColorBucket = "plain";
  let bestDist = rgbDistance(rgb, plain);

  for (const bucket of COLORED_BUCKETS) {
    const color = parseHexColor(palette[bucket]);
    const dist = rgbDistance(rgb, color);
    if (dist < bestDist) {
      bestDist = dist;
      bestBucket = bucket;
    }
  }
  return { bucket: bestBucket, distance: bestDist };
}

/** Sample dominant non-background ink RGB inside a pixel bounding box of a decoded PNG. */
export function sampleBoxInkRgb(
  png: DecodedPng,
  box: { x: number; y: number; width: number; height: number },
  bgHex: string,
): { rgb: RgbTuple; pixelCount: number } {
  const bg = parseHexColor(bgHex);
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(png.width, Math.ceil(box.x + box.width));
  const y1 = Math.min(png.height, Math.ceil(box.y + box.height));

  const candidates: { dist: number; r: number; g: number; b: number }[] = [];
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = (y * png.width + x) * 4;
      const r = png.rgba[idx] ?? 0;
      const g = png.rgba[idx + 1] ?? 0;
      const b = png.rgba[idx + 2] ?? 0;
      const dist = rgbDistance({ r, g, b }, bg);
      if (dist > 30) {
        candidates.push({ dist, r, g, b });
      }
    }
  }

  if (candidates.length === 0) {
    return { rgb: { r: bg.r, g: bg.g, b: bg.b }, pixelCount: 0 };
  }

  // Average the top 25% highest-contrast ink pixels to ignore anti-aliased fringe blending
  candidates.sort((a, b) => b.dist - a.dist);
  const topCount = Math.max(1, Math.ceil(candidates.length * 0.25));
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < topCount; i += 1) {
    const px = candidates[i];
    if (!px) {
      continue;
    }
    sumR += px.r;
    sumG += px.g;
    sumB += px.b;
  }
  return {
    rgb: {
      r: Math.round(sumR / topCount),
      g: Math.round(sumG / topCount),
      b: Math.round(sumB / topCount),
    },
    pixelCount: candidates.length,
  };
}

export async function launchHeadlessChrome(): Promise<{
  context: BrowserContext;
  close: () => Promise<void>;
}> {
  const userDataDir = await mkdtemp(join(tmpdir(), "chromatype-pw-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROME_EXECUTABLE,
    headless: true,
    args: [
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--no-first-run",
      "--no-proxy-server",
    ],
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });

  return {
    context,
    close: async () => {
      await context.close();
      await rm(userDataDir, { recursive: true, force: true });
    },
  };
}

export async function startEphemeralServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ server: Server; url: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind ephemeral HTTP port");
  }
  return {
    server,
    url: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

export const CANONICAL_PROBE_SPANS: readonly CanvasProbeSpan[] = [
  { line: "const origin = 'https://a.example.com'; // 'ok'", token: "const", expected: "kw" },
  { line: "const origin = 'https://a.example.com'; // 'ok'", token: "origin", expected: "plain" },
  {
    line: "const origin = 'https://a.example.com'; // 'ok'",
    token: "'https://a.example.com'",
    expected: "str",
  },
  { line: "const origin = 'https://a.example.com'; // 'ok'", token: "// 'ok'", expected: "cmt" },
  { line: "type Fn<T, K extends keyof T> = (x: T[K]) => number;", token: "type", expected: "kw" },
  { line: "type Fn<T, K extends keyof T> = (x: T[K]) => number;", token: "Fn", expected: "type" },
  {
    line: "type Fn<T, K extends keyof T> = (x: T[K]) => number;",
    token: "number",
    expected: "type",
  },
  { line: "type Fn<T, K extends keyof T> = (x: T[K]) => number;", token: "=>", expected: "op" },
  { line: "@Injectable() fetchUser(0x1F)", token: "@Injectable", expected: "dec" },
  { line: "@Injectable() fetchUser(0x1F)", token: "fetchUser", expected: "fn" },
  { line: "@Injectable() fetchUser(0x1F)", token: "0x1F", expected: "num" },
];

export async function runCanvasColorProbe(options: {
  page: Page;
  fontBytes: Uint8Array;
  fontFamily: string;
  darkPalette?: PaletteColors;
  lightPalette?: PaletteColors;
  spans?: readonly CanvasProbeSpan[];
  fontFeatureSettings?: string;
}): Promise<CanvasProbeResult> {
  const { page, fontBytes, fontFamily } = options;
  const preset = getThemePreset("default");
  const darkPalette = options.darkPalette ?? preset.dark;
  const lightPalette = options.lightPalette ?? preset.light;
  const spans = options.spans ?? CANONICAL_PROBE_SPANS;
  const fontFeatureSettings = options.fontFeatureSettings ?? '"calt" 1';
  const uniqueLines = [...new Set(spans.map((s) => s.line))];

  const consoleErrors: string[] = [];
  const onConsole = (msg: { type(): string; text(): string }): void => {
    if (msg.type() === "error" || /OTS|Failed to decode|font/i.test(msg.text())) {
      consoleErrors.push(msg.text());
    }
  };
  page.on("console", onConsole);

  try {
    const base64Font = Buffer.from(fontBytes).toString("base64");
    const escapedLines = uniqueLines
      .map((l) => l.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"))
      .join("\n");
    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  body { margin: 0; padding: 12px; background: #222; }
  .probe-wrap { display: grid; gap: 12px; }
  pre.probe {
    margin: 0;
    padding: 14px 16px;
    width: 1100px;
    font-family: "${fontFamily}", monospace;
    font-size: 26px;
    line-height: 46px;
    font-feature-settings: ${fontFeatureSettings};
    white-space: pre;
    overflow: hidden;
  }
  #probe-dark { background: #0d1117; color: #e6edf3; font-palette: dark; }
  #probe-light { background: #ffffff; color: #1f2328; font-palette: light; }
</style>
</head>
<body>
  <div class="probe-wrap">
    <pre id="probe-dark" class="probe">${escapedLines}</pre>
    <pre id="probe-light" class="probe">${escapedLines}</pre>
    <canvas id="canvas-check" width="1100" height="60" style="font-palette: dark"></canvas>
  </div>
</body>
</html>`;

    await page.setContent(html, { waitUntil: "load" });

    const metrics = await page.evaluate(
      async ({ b64, family, lines, featureSettings }) => {
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const face = new FontFace(family, bytes);
        await face.load();
        document.fonts.add(face);
        await document.fonts.ready;

        const fontSize = 26;
        const lineHeight = 46;
        const padX = 16;
        const padY = 14;

        // Exercise Canvas 2D fillText + measureText alongside DOM <pre>
        const canvas = document.getElementById("canvas-check");
        if (!(canvas instanceof HTMLCanvasElement)) {
          throw new Error("Missing canvas-check");
        }
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error("Missing 2d context");
        }
        ctx.fillStyle = "#0d1117";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.font = `${fontSize}px "${family}", monospace`;
        ctx.fillStyle = "#e6edf3";
        const testLine = lines[0] ?? "const x = 1;";
        ctx.fillText(testLine, padX, 40);

        const cellWidth = ctx.measureText("M").width;
        const canvasDrift = Math.abs(ctx.measureText(testLine).width - cellWidth * testLine.length);

        const probeEl = document.createElement("span");
        probeEl.style.fontFamily = `"${family}", monospace`;
        probeEl.style.fontSize = `${fontSize}px`;
        probeEl.style.whiteSpace = "pre";
        probeEl.textContent = testLine;
        document.body.append(probeEl);
        probeEl.style.fontFeatureSettings = '"calt" 0';
        const wOff = probeEl.getBoundingClientRect().width;
        probeEl.style.fontFeatureSettings = featureSettings;
        const wOn = probeEl.getBoundingClientRect().width;
        const domCellWidth = wOn / testLine.length;

        return {
          cellWidth: domCellWidth,
          lineHeight,
          padX,
          padY,
          fontSize,
          widthDriftPx: Math.max(canvasDrift, Math.abs(wOn - wOff)),
        };
      },
      {
        b64: base64Font,
        family: fontFamily,
        lines: uniqueLines,
        featureSettings: fontFeatureSettings,
      },
    );

    const darkShot = await page.locator("#probe-dark").screenshot({ type: "png" });
    const lightShot = await page.locator("#probe-light").screenshot({ type: "png" });
    const darkPng = decodePng(new Uint8Array(darkShot));
    const lightPng = decodePng(new Uint8Array(lightShot));

    const evaluateShot = (
      png: DecodedPng,
      bgHex: string,
      plainHex: string,
      palette: PaletteColors,
    ) => {
      return spans.map((span) => {
        const row = uniqueLines.indexOf(span.line);
        const startCol = span.line.indexOf(span.token, span.fromIndex ?? 0);
        const bucketVotes = new Map<ColorBucket, number>();
        let maxDist = 0;

        for (let k = 0; k < span.token.length; k += 1) {
          const ch = span.token[k] ?? "";
          if (ch === " ") {
            continue;
          }
          const col = startCol + k;
          const sample = sampleBoxInkRgb(
            png,
            {
              x: metrics.padX + col * metrics.cellWidth,
              y: metrics.padY + row * metrics.lineHeight - 4,
              width: metrics.cellWidth,
              height: metrics.fontSize + 10,
            },
            bgHex,
          );
          if (sample.pixelCount === 0) {
            continue;
          }
          const classified = classifyRgb(sample.rgb, palette, plainHex);
          bucketVotes.set(classified.bucket, (bucketVotes.get(classified.bucket) ?? 0) + 1);
          if (classified.distance > maxDist) {
            maxDist = classified.distance;
          }
        }

        let actual: ColorBucket = "plain";
        let bestVotes = -1;
        for (const [b, v] of bucketVotes) {
          if (v > bestVotes) {
            bestVotes = v;
            actual = b;
          }
        }
        const ok = actual === span.expected && bestVotes > 0 && maxDist < 55;
        return {
          token: span.token,
          expected: span.expected,
          actual,
          maxDist: Math.round(maxDist),
          ok,
        };
      });
    };

    const darkChecks = evaluateShot(darkPng, "#0d1117", "#e6edf3", darkPalette);
    const lightChecks = evaluateShot(lightPng, "#ffffff", "#1f2328", lightPalette);
    const otsErrors = consoleErrors.filter((e) => /OTS|Failed to decode|Rejected/i.test(e));

    const allOk =
      otsErrors.length === 0 &&
      metrics.widthDriftPx < 0.5 &&
      darkChecks.every((c) => c.ok) &&
      lightChecks.every((c) => c.ok);

    return {
      fontFamily,
      consoleErrors,
      otsErrors,
      widthDriftPx: metrics.widthDriftPx,
      darkChecks,
      lightChecks,
      ok: allOk,
    };
  } finally {
    page.off("console", onConsole);
  }
}

export { BUCKET_META };
