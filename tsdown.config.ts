import { defineConfig } from "tsdown";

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
      neverBundle: ["wawoff2"],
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
      neverBundle: ["wawoff2"],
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
      alwaysBundle: ["wawoff2"],
      onlyBundle: ["wawoff2"],
    },
    plugins: [browserNodeStubPlugin],
    copy: [
      { from: "web/index.html", to: "site" },
      { from: "web/style.css", to: "site" },
      { from: "fonts/JetBrainsMono-Regular.ttf", to: "site/fonts" },
      { from: "fonts/FiraCode-Variable.ttf", to: "site/fonts" },
      { from: "fonts/IBMPlexMono-Regular.ttf", to: "site/fonts" },
      { from: "fonts/RobotoMono-Variable.ttf", to: "site/fonts" },
      { from: "fonts/SourceCodePro-Variable.ttf", to: "site/fonts" },
      { from: "fonts/Inconsolata-Variable.ttf", to: "site/fonts" },
    ],
  },
]);
