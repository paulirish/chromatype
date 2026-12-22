import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { defineConfig } from "tsdown";

const PRESET_FONT_SOURCES = [
  "fonts/Inconsolata-Variable.ttf",
  "fonts/FiraCode-Variable.ttf",
  "fonts/SourceCodePro-Variable.ttf",
  "fonts/JetBrainsMono-Regular.ttf",
  "fonts/IBMPlexMono-Regular.ttf",
  "fonts/RobotoMono-Variable.ttf",
];

const browserNodeStubPlugin = {
  name: "browser-node-stub",
  resolveId(id: string) {
    if (id === "fs" || id === "path") {
      return `\0empty-${id}`;
    }
    return undefined;
  },
  load(id: string) {
    if (id === "\0empty-fs" || id === "\0empty-path") {
      return "export default {};";
    }
    return undefined;
  },
  transform(code: string, id: string) {
    if (id.endsWith("compress_binding.js") || id.endsWith("decompress_binding.js")) {
      // wawoff2's Emscripten wrapper only sets module.exports inside ENVIRONMENT_IS_NODE and
      // checks importScripts for worker detection (missing in ES module Web Workers).
      const patched = code.replace(
        'typeof importScripts==="function"',
        '(typeof importScripts==="function"||typeof self==="object")',
      );
      return `${patched}\nif(typeof module!=="undefined"){module["exports"]=Module;}\n`;
    }
    return undefined;
  },
};

export default defineConfig([
  {
    entry: { index: "src/index.ts" },
    outDir: "dist",
    format: ["esm"],
    platform: "neutral",
    target: "es2022",
    dts: true,
    clean: false,
    hash: false,
    fixedExtension: false,
    deps: {
      neverBundle: [/^wawoff2(\/|$)/],
    },
  },
  {
    entry: { cli: "src/cli.ts" },
    outDir: "dist",
    format: ["esm"],
    platform: "node",
    target: "node24",
    dts: false,
    clean: false,
    hash: false,
    fixedExtension: false,
    deps: {
      neverBundle: [/^wawoff2(\/|$)/],
    },
  },
  {
    entry: {
      app: "web/app.ts",
      worker: "web/worker.ts",
    },
    outDir: "site",
    format: ["esm"],
    platform: "browser",
    target: "es2022",
    dts: false,
    clean: true,
    fixedExtension: false,
    deps: {
      alwaysBundle: [/^wawoff2(\/|$)/],
      onlyBundle: [/^wawoff2(\/|$)/],
    },
    plugins: [browserNodeStubPlugin],
    copy: [
      { from: "web/index.html", to: "site" },
      { from: "web/style.css", to: "site" },
      { from: "web/label-fonts.css", to: "site" },
      { from: "web/og-image.png", to: "site" },
    ],
    async onSuccess() {
      const { default: compress } = await import("wawoff2/compress.js");
      await mkdir("site/fonts", { recursive: true });
      for (const srcPath of PRESET_FONT_SOURCES) {
        const ttf = new Uint8Array(await readFile(srcPath));
        const woff2 = await compress(ttf);
        const outName = basename(srcPath).replace(/\.ttf$/i, ".woff2");
        await writeFile(join("site/fonts", outName), woff2);
      }
    },
  },
]);
