import { patchFont } from "../src/index.ts";
import type { PatchFontOptions, PatchFontStats } from "../src/index.ts";
import { isWoff2 } from "../src/sfnt.ts";

export type WorkerRequest =
  | {
      type: "load-source";
      id: number;
      fileName: string;
      bytes: ArrayBuffer;
      baselineWoff2Bytes?: number;
      options: PatchFontOptions;
    }
  | {
      type: "compile";
      id: number;
      options: PatchFontOptions;
    }
  | {
      type: "export-woff2";
      id: number;
      ttf: ArrayBuffer;
      baselineWoff2Bytes?: number;
      sourceTtf?: ArrayBuffer;
    }
  | {
      type: "compile-ui-css";
      id: number;
      bytes: ArrayBuffer;
      theme: string;
    };

export type WorkerResponse =
  | {
      type: "compiled";
      id: number;
      fileName: string;
      sourceBytes: number;
      baselineWoff2Bytes?: number;
      ttf: ArrayBuffer;
      stats: PatchFontStats;
    }
  | {
      type: "woff2-ready";
      id: number;
      woff2: ArrayBuffer;
      baselineWoff2Bytes: number;
      compressMs: number;
    }
  | {
      type: "ui-css-ready";
      id: number;
      ttf: ArrayBuffer;
    }
  | {
      type: "error";
      id: number;
      message: string;
    };

let cachedTtf: Uint8Array | undefined;
let cachedFileName = "JetBrainsMono-Regular.ttf";
let cachedSourceBytes = 0;
let cachedInputFormat: "ttf" | "woff2" = "ttf";
let cachedBaselineWoff2Bytes: number | undefined;

function postReply(msg: WorkerResponse, transfer: Transferable[] = []): void {
  globalThis.postMessage(msg, { transfer });
}

async function handleLoadSource(
  msg: Extract<WorkerRequest, { type: "load-source" }>,
): Promise<void> {
  const raw = new Uint8Array(msg.bytes);
  const inputFormat: "ttf" | "woff2" = isWoff2(raw) ? "woff2" : "ttf";
  const decompressed =
    inputFormat === "woff2" ? await (await import("../src/woff2.ts")).decompressWoff2(raw) : raw;

  const result = await patchFont(decompressed, {
    ...msg.options,
    includeWoff2: false,
  });

  // Only commit the new source font after patching succeeds so errors preserve previous working font
  cachedTtf = decompressed;
  cachedFileName = msg.fileName;
  cachedSourceBytes = raw.byteLength;
  cachedInputFormat = inputFormat;
  cachedBaselineWoff2Bytes = inputFormat === "woff2" ? raw.byteLength : msg.baselineWoff2Bytes;

  const ttfCopy = result.ttf.slice().buffer;
  postReply(
    {
      type: "compiled",
      id: msg.id,
      fileName: cachedFileName,
      sourceBytes: cachedSourceBytes,
      baselineWoff2Bytes: cachedBaselineWoff2Bytes,
      ttf: ttfCopy,
      stats: { ...result.stats, inputFormat: cachedInputFormat },
    },
    [ttfCopy],
  );
}

async function handleCompile(msg: Extract<WorkerRequest, { type: "compile" }>): Promise<void> {
  if (!cachedTtf) {
    throw new Error("No source font loaded yet");
  }
  const result = await patchFont(cachedTtf, {
    ...msg.options,
    includeWoff2: false,
  });
  const ttfCopy = result.ttf.slice().buffer;
  postReply(
    {
      type: "compiled",
      id: msg.id,
      fileName: cachedFileName,
      sourceBytes: cachedSourceBytes,
      baselineWoff2Bytes: cachedBaselineWoff2Bytes,
      ttf: ttfCopy,
      stats: { ...result.stats, inputFormat: cachedInputFormat },
    },
    [ttfCopy],
  );
}

async function handleExportWoff2(
  msg: Extract<WorkerRequest, { type: "export-woff2" }>,
): Promise<void> {
  const start = performance.now();
  const { compressWoff2 } = await import("../src/woff2.ts");
  const woff2 = await compressWoff2(new Uint8Array(msg.ttf));
  const compressMs = performance.now() - start;
  let baselineBytes = msg.baselineWoff2Bytes ?? cachedBaselineWoff2Bytes;
  if (baselineBytes === undefined) {
    const baseSource = msg.sourceTtf ? new Uint8Array(msg.sourceTtf) : cachedTtf;
    if (baseSource) {
      const baseline = await compressWoff2(baseSource);
      baselineBytes = baseline.byteLength;
    }
  }
  const woff2Copy = woff2.slice().buffer;
  postReply(
    {
      type: "woff2-ready",
      id: msg.id,
      woff2: woff2Copy,
      baselineWoff2Bytes: baselineBytes ?? 0,
      compressMs,
    },
    [woff2Copy],
  );
}

async function handleCompileUiCss(
  msg: Extract<WorkerRequest, { type: "compile-ui-css" }>,
): Promise<void> {
  const raw = new Uint8Array(msg.bytes);
  const ttfInput = isWoff2(raw)
    ? await (await import("../src/woff2.ts")).decompressWoff2(raw)
    : raw;
  const result = await patchFont(ttfInput, {
    familyName: "ChromaType UI CSS",
    languages: ["css", "html"],
    theme: msg.theme,
    includeWoff2: false,
    allowProportional: true,
  });
  const ttfCopy = result.ttf.slice().buffer;
  postReply({ type: "ui-css-ready", id: msg.id, ttf: ttfCopy }, [ttfCopy]);
}

globalThis.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  const run = async (): Promise<void> => {
    try {
      switch (msg.type) {
        case "load-source":
          await handleLoadSource(msg);
          break;
        case "compile":
          await handleCompile(msg);
          break;
        case "export-woff2":
          await handleExportWoff2(msg);
          break;
        case "compile-ui-css":
          await handleCompileUiCss(msg);
          break;
        default: {
          const _exhaustive: never = msg;
          throw new Error(`Unknown worker request: ${String(_exhaustive)}`);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      postReply({ type: "error", id: msg.id, message });
    }
  };
  void run();
});
