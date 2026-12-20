import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const CHROME_PATH = "/usr/bin/google-chrome";
const CHROME_TIMEOUT_MS = 30_000;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEMO_HTML_PATH = resolve(REPO_ROOT, "preview", "demo.html");
const DEFAULT_OUTPUT_PATH = join(tmpdir(), "chromatype-preview.png");

async function ensureFontBuilt(): Promise<void> {
  const woff2Path = resolve(REPO_ROOT, "dist", "chromatype.woff2");
  try {
    const info = await stat(woff2Path);
    if (!info.isFile() || info.size === 0) {
      throw new Error(`Font artifact is empty: ${woff2Path}`);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Missing dist/chromatype.woff2 (${detail}). Run "pnpm run build:font" before rendering preview.`,
    );
  }
}

async function ensureScreenshotWritten(outputPath: string): Promise<number> {
  try {
    const info = await stat(outputPath);
    if (!info.isFile() || info.size === 0) {
      throw new Error(`Screenshot is empty: ${outputPath}`);
    }
    return info.size;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Headless Chrome did not produce screenshot at ${outputPath}: ${detail}`);
  }
}

export async function renderPreview(outputPath: string): Promise<number> {
  await ensureFontBuilt();
  await mkdir(dirname(outputPath), { recursive: true });
  await rm(outputPath, { force: true });

  const userDataDir = await mkdtemp(join(tmpdir(), "chromatype-chrome-"));
  // Load via file:// so headless Chrome doesn't stall on managed PAC/proxy resolution
  // for loopback HTTP; preview/demo.html uses relative @font-face URLs and zero JS fetch().
  const pageUrl = pathToFileURL(DEMO_HTML_PATH).href;

  try {
    await execFileAsync(
      CHROME_PATH,
      [
        "--headless=new",
        "--disable-gpu",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-sync",
        "--no-first-run",
        "--no-proxy-server",
        "--hide-scrollbars",
        "--window-size=1440,1200",
        "--force-device-scale-factor=1",
        "--virtual-time-budget=3000",
        `--user-data-dir=${userDataDir}`,
        `--screenshot=${outputPath}`,
        pageUrl,
      ],
      { timeout: CHROME_TIMEOUT_MS },
    );
  } finally {
    await rm(userDataDir, { force: true, recursive: true });
  }

  return ensureScreenshotWritten(outputPath);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isMainModule()) {
  const rawArg = process.argv[2];
  const outputPath = rawArg ? resolve(process.cwd(), rawArg) : DEFAULT_OUTPUT_PATH;
  const bytes = await renderPreview(outputPath);
  process.stdout.write(`Saved preview screenshot to ${outputPath} (${String(bytes)} bytes)\n`);
}
