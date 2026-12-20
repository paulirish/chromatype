import { contrastRatio, parseHexColor } from "../colr-cpal.ts";

export const BUCKETS = ["plain", "cmt", "str", "kw", "num", "fn", "type", "op", "dec"] as const;
export type ColorBucket = (typeof BUCKETS)[number];

export const COLORED_BUCKETS = ["cmt", "str", "kw", "num", "fn", "type", "op", "dec"] as const;
export type ColoredBucket = (typeof COLORED_BUCKETS)[number];

export type PaletteColors = Record<ColoredBucket, string>;

export interface BucketMeta {
  readonly suffix: ColoredBucket;
  readonly paletteIndex: number;
  readonly label: string;
}

export const BUCKET_META: readonly BucketMeta[] = [
  { suffix: "cmt", paletteIndex: 0, label: "Comment" },
  { suffix: "str", paletteIndex: 1, label: "String" },
  { suffix: "kw", paletteIndex: 2, label: "Keyword" },
  { suffix: "num", paletteIndex: 3, label: "Number" },
  { suffix: "fn", paletteIndex: 4, label: "Function" },
  { suffix: "type", paletteIndex: 5, label: "Type" },
  { suffix: "op", paletteIndex: 6, label: "Operator" },
  { suffix: "dec", paletteIndex: 7, label: "Decorator" },
];

export const BUCKET_PALETTE_INDEX: Readonly<Record<ColoredBucket, number>> = {
  cmt: 0,
  str: 1,
  kw: 2,
  num: 3,
  fn: 4,
  type: 5,
  op: 6,
  dec: 7,
};

export interface ThemePreset {
  readonly id: string;
  readonly name: string;
  readonly darkBg: string;
  readonly lightBg: string;
  readonly darkFg: string;
  readonly lightFg: string;
  readonly dark: PaletteColors;
  readonly light: PaletteColors;
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: "default",
    name: "GitHub",
    darkBg: "#0d1117",
    lightBg: "#ffffff",
    darkFg: "#e6edf3",
    lightFg: "#1f2328",
    dark: {
      cmt: "#8b949e",
      str: "#7ee787",
      kw: "#ff7b72",
      num: "#ffa657",
      fn: "#79c0ff",
      type: "#f2cc60",
      op: "#72a8b8",
      dec: "#d2a8ff",
    },
    light: {
      cmt: "#656d76",
      str: "#116329",
      kw: "#cf222e",
      num: "#bc4c00",
      fn: "#0550ae",
      type: "#0e7490",
      op: "#3b6475",
      dec: "#8250df",
    },
  },
  {
    id: "owl",
    name: "Night / Light Owl",
    darkBg: "#011627",
    lightBg: "#fbfbfb",
    darkFg: "#d6deeb",
    lightFg: "#403f53",
    dark: {
      cmt: "#7b9999",
      str: "#ecc48d",
      kw: "#c792ea",
      num: "#f78c6c",
      fn: "#82aaff",
      type: "#addb67",
      op: "#7fdbca",
      dec: "#ffcb8b",
    },
    light: {
      cmt: "#6b7575",
      str: "#a54a00",
      kw: "#8f299c",
      num: "#aa0982",
      fn: "#2a5db0",
      type: "#136b4f",
      op: "#0c6b78",
      dec: "#8c5300",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    darkBg: "#1a1b26",
    lightBg: "#f5f6fa",
    darkFg: "#c0caf5",
    lightFg: "#343b58",
    dark: {
      cmt: "#848cb5",
      str: "#9ece6a",
      kw: "#bb9af7",
      num: "#ff9e64",
      fn: "#7aa2f7",
      type: "#2ac3de",
      op: "#89ddff",
      dec: "#f7768e",
    },
    light: {
      cmt: "#616885",
      str: "#3a6619",
      kw: "#7847bd",
      num: "#965027",
      fn: "#2e5cb8",
      type: "#0f6e80",
      op: "#3c5f78",
      dec: "#9e2444",
    },
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    darkBg: "#1e1e2e",
    lightBg: "#eff1f5",
    darkFg: "#cdd6f4",
    lightFg: "#4c4f69",
    dark: {
      cmt: "#9399b2",
      str: "#a6e3a1",
      kw: "#cba6f7",
      num: "#fab387",
      fn: "#89b4fa",
      type: "#f9e2af",
      op: "#89dceb",
      dec: "#f38ba8",
    },
    light: {
      cmt: "#5c5f77",
      str: "#2b7320",
      kw: "#7c3aed",
      num: "#a84300",
      fn: "#1e56cc",
      type: "#8a5a00",
      op: "#046b7d",
      dec: "#b5173d",
    },
  },
  {
    id: "solarized",
    name: "Solarized",
    darkBg: "#002b36",
    lightBg: "#fdf6e3",
    darkFg: "#93a1a1",
    lightFg: "#586e75",
    dark: {
      cmt: "#839496",
      str: "#2aa198",
      kw: "#859900",
      num: "#e06d3b",
      fn: "#4ea1df",
      type: "#d49b1a",
      op: "#6c9ead",
      dec: "#e06c9f",
    },
    light: {
      cmt: "#586e75",
      str: "#18756d",
      kw: "#596b00",
      num: "#b53f0e",
      fn: "#1a6da8",
      type: "#876100",
      op: "#3d626e",
      dec: "#b52b69",
    },
  },
  {
    id: "github-high-contrast",
    name: "High Contrast",
    darkBg: "#0a0c10",
    lightBg: "#ffffff",
    darkFg: "#f0f3f6",
    lightFg: "#0e1116",
    dark: {
      cmt: "#9ea7b3",
      str: "#7ae89b",
      kw: "#ff9492",
      num: "#ffb757",
      fn: "#91cbff",
      type: "#f5d76e",
      op: "#88c0d0",
      dec: "#dbb7ff",
    },
    light: {
      cmt: "#525a65",
      str: "#0a5321",
      kw: "#a0111f",
      num: "#8f3900",
      fn: "#0349b4",
      type: "#0b5c73",
      op: "#2f5260",
      dec: "#622cbc",
    },
  },
];

export interface BucketContrastEntry {
  bucket: ColoredBucket;
  darkHex: string;
  lightHex: string;
  darkRatio: number;
  lightRatio: number;
  darkPassesAA: boolean;
  lightPassesAA: boolean;
}

export interface PaletteContrastReport {
  darkBg: string;
  lightBg: string;
  minDarkRatio: number;
  minLightRatio: number;
  allPassAA: boolean;
  buckets: BucketContrastEntry[];
}

export const WCAG_AA_NORMAL_TEXT = 4.5;

export function getThemePreset(id = "default"): ThemePreset {
  const found = THEME_PRESETS.find((t) => t.id === id);
  if (!found) {
    const available = THEME_PRESETS.map((t) => t.id).join(", ");
    throw new Error(`Unknown theme preset "${id}". Available: ${available}`);
  }
  return found;
}

export function resolveThemePalettes(options: {
  themeId?: string;
  darkOverrides?: Partial<PaletteColors>;
  lightOverrides?: Partial<PaletteColors>;
}): { preset: ThemePreset; dark: PaletteColors; light: PaletteColors } {
  const preset = getThemePreset(options.themeId ?? "default");
  const dark: PaletteColors = { ...preset.dark };
  const light: PaletteColors = { ...preset.light };

  if (options.darkOverrides) {
    for (const bucket of COLORED_BUCKETS) {
      const hex = options.darkOverrides[bucket];
      if (hex !== undefined) {
        parseHexColor(hex);
        dark[bucket] = hex;
      }
    }
  }
  if (options.lightOverrides) {
    for (const bucket of COLORED_BUCKETS) {
      const hex = options.lightOverrides[bucket];
      if (hex !== undefined) {
        parseHexColor(hex);
        light[bucket] = hex;
      }
    }
  }

  return { preset, dark, light };
}

export function paletteToOrderedHex(palette: PaletteColors): string[] {
  return COLORED_BUCKETS.map((b) => palette[b]);
}

export function evaluatePaletteContrast(
  dark: PaletteColors,
  light: PaletteColors,
  darkBg = "#0d1117",
  lightBg = "#ffffff",
): PaletteContrastReport {
  let minDarkRatio = Number.POSITIVE_INFINITY;
  let minLightRatio = Number.POSITIVE_INFINITY;
  const buckets: BucketContrastEntry[] = [];

  for (const bucket of COLORED_BUCKETS) {
    const darkHex = dark[bucket];
    const lightHex = light[bucket];
    const darkRatio = contrastRatio(darkHex, darkBg);
    const lightRatio = contrastRatio(lightHex, lightBg);
    if (darkRatio < minDarkRatio) {
      minDarkRatio = darkRatio;
    }
    if (lightRatio < minLightRatio) {
      minLightRatio = lightRatio;
    }
    buckets.push({
      bucket,
      darkHex,
      lightHex,
      darkRatio,
      lightRatio,
      darkPassesAA: darkRatio >= WCAG_AA_NORMAL_TEXT,
      lightPassesAA: lightRatio >= WCAG_AA_NORMAL_TEXT,
    });
  }

  return {
    darkBg,
    lightBg,
    minDarkRatio,
    minLightRatio,
    allPassAA: minDarkRatio >= WCAG_AA_NORMAL_TEXT && minLightRatio >= WCAG_AA_NORMAL_TEXT,
    buckets,
  };
}
