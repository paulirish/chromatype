"""Compile a monospace TTF into a COLR/CPAL + GSUB TypeScript syntax-highlighting font."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import cast

from fontTools.colorLib.builder import ColorPaletteType, buildCOLR, buildCPAL
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import Glyph, table__g_l_y_f
from fontTools.ttLib.tables._h_m_t_x import table__h_m_t_x
from fontTools.ttLib.tables._n_a_m_e import table__n_a_m_e
from fontTools.ttLib.tables._p_o_s_t import table__p_o_s_t
from fontTools.ttLib.tables.G_S_U_B_ import table_G_S_U_B_
from ts_grammar import (
    ASCII_END,
    ASCII_START,
    BUCKETS,
    LEX_EXTRA_RANGES,
    build_palettes,
    generate_fea,
    required_extra_glyphs,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = REPO_ROOT / "fonts" / "JetBrainsMono-Regular.ttf"
DEFAULT_OUTPUT = REPO_ROOT / "dist" / "ts-font.ttf"
DEFAULT_NAME = "JetBrains Mono TS"


def extract_ascii_glyphs(font: TTFont) -> dict[int, str]:
    """Map ASCII codepoints 0x20..0x7E to their glyph names in the input font."""
    cmap = font.getBestCmap()
    if cmap is None:
        raise ValueError("Input font has no Unicode cmap subtable")

    ascii_glyphs: dict[int, str] = {}
    missing: list[str] = []
    for cp in range(ASCII_START, ASCII_END + 1):
        glyph_name = cmap.get(cp)
        if glyph_name is None:
            missing.append(f"0x{cp:02X} ({chr(cp)!r})")
        else:
            ascii_glyphs[cp] = glyph_name

    if missing:
        raise ValueError(f"Input font is missing required ASCII glyphs: {', '.join(missing)}")
    return ascii_glyphs


def extract_lex_extra_glyphs(
    font: TTFont,
    ascii_glyphs: Mapping[int, str],
) -> tuple[list[str], frozenset[str]]:
    """Collect extra monospace Unicode glyphs for comment/string FSM continuity.

    Returns:
        lex_extra: deduplicated glyph names in `LEX_EXTRA_RANGES` matching `space`'s advanceWidth.
        empty_contour_glyphs: base glyphs among ASCII + lex_extra with zero contours (skipped in
            COLR so COLR never references empty base layers like `space` or NBSP).
    """
    cmap = font.getBestCmap()
    if cmap is None:
        raise ValueError("Input font has no Unicode cmap subtable")

    hmtx = cast(table__h_m_t_x, font["hmtx"])
    glyf = cast(table__g_l_y_f, font["glyf"])
    mono_width = hmtx[ascii_glyphs[ASCII_START]][0]

    seen: set[str] = set(ascii_glyphs.values())
    lex_extra: list[str] = []
    for start_cp, end_cp in LEX_EXTRA_RANGES:
        for cp in range(start_cp, end_cp + 1):
            glyph_name = cmap.get(cp)
            if glyph_name is None or glyph_name in seen:
                continue
            if hmtx[glyph_name][0] != mono_width:
                continue
            seen.add(glyph_name)
            lex_extra.append(glyph_name)

    empty_contours = frozenset(
        name for name in seen if glyf[name].numberOfContours == 0
    )
    return lex_extra, empty_contours


def add_empty_glyphs(
    font: TTFont,
    extra_glyphs: list[tuple[str, str]],
) -> None:
    """Append empty TrueType glyphs preserving exact base advanceWidth with lsb=0."""
    if "glyf" not in font:
        raise ValueError("Input font must be a TrueType (glyf) font")

    glyf = cast(table__g_l_y_f, font["glyf"])
    hmtx = cast(table__h_m_t_x, font["hmtx"])
    post = cast(table__p_o_s_t, font["post"])

    existing_order = list(font.getGlyphOrder())
    existing_set = set(existing_order)
    appended: list[str] = []

    for new_name, base_name in extra_glyphs:
        if new_name in existing_set:
            raise ValueError(f"Glyph {new_name!r} already exists in input font")
        glyf[new_name] = Glyph()
        hmtx[new_name] = (hmtx[base_name][0], 0)
        existing_set.add(new_name)
        appended.append(new_name)

    font.setGlyphOrder(existing_order + appended)
    # Ensure glyph names are preserved in the post table (required for shaping inspection).
    setattr(post, "formatType", 2.0)


def rename_font_family(font: TTFont, family_name: str) -> None:
    """Update family, full, unique, and PostScript name records while preserving subfamily."""
    name_table = cast(table__n_a_m_e, font["name"])
    subfamily = name_table.getDebugName(2) or "Regular"
    ps_family = "".join(ch for ch in family_name if ch.isalnum())
    ps_subfamily = "".join(ch for ch in subfamily if ch.isalnum()) or "Regular"
    ps_name = f"{ps_family}-{ps_subfamily}"
    full_name = f"{family_name} {subfamily}"
    unique_id = f"1.000;TSFT;{ps_name}"

    replacements: dict[int, str] = {
        1: family_name,
        3: unique_id,
        4: full_name,
        6: ps_name,
        16: family_name,
    }

    for rec in list(name_table.names):
        if rec.nameID in replacements:
            name_table.setName(
                replacements[rec.nameID],
                rec.nameID,
                rec.platformID,
                rec.platEncID,
                rec.langID,
            )

    # Ensure standard Windows Unicode BMP records exist for IDs 1, 3, 4, 6.
    for name_id in (1, 3, 4, 6):
        if name_table.getName(name_id, 3, 1, 0x409) is None:
            name_table.setName(replacements[name_id], name_id, 3, 1, 0x409)


def build_font(
    input_path: Path,
    output_ttf: Path,
    *,
    family_name: str = DEFAULT_NAME,
    dump_fea_path: Path | None = None,
) -> tuple[Path, Path]:
    """Compile input TTF to colored TTF + WOFF2 with GSUB syntax highlighting."""
    font = TTFont(input_path)
    ascii_glyphs = extract_ascii_glyphs(font)
    lex_extra_glyphs, empty_contour_glyphs = extract_lex_extra_glyphs(font, ascii_glyphs)
    include_notdef = ".notdef" in font.getGlyphOrder()

    extra_glyphs, color_glyphs = required_extra_glyphs(
        ascii_glyphs,
        lex_extra_glyphs=lex_extra_glyphs,
        empty_contour_glyphs=empty_contour_glyphs,
        include_notdef=include_notdef,
    )

    add_empty_glyphs(font, extra_glyphs)
    rename_font_family(font, family_name)

    # Strip existing GSUB (e.g. JetBrains Mono's calt ligatures like //, /*, =>, ===)
    # while preserving GPOS and GDEF via `tables=("GSUB",)`.
    if "GSUB" in font:
        del font["GSUB"]

    fea_source = generate_fea(
        ascii_glyphs,
        lex_extra_glyphs=lex_extra_glyphs,
        include_notdef=include_notdef,
    )
    if dump_fea_path is not None:
        if str(dump_fea_path) == "-":
            sys.stdout.write(fea_source)
        else:
            dump_fea_path.parent.mkdir(parents=True, exist_ok=True)
            dump_fea_path.write_text(fea_source, encoding="utf-8")

    addOpenTypeFeaturesFromString(font, fea_source, tables=("GSUB",))

    # Build COLR v0 (BaseGlyphRecords sorted by glyph ID) and CPAL v1 (Dark + Light palettes).
    palettes, entry_labels = build_palettes()
    font["COLR"] = buildCOLR(
        color_glyphs,  # pyright: ignore[reportArgumentType]
        version=0,
        glyphMap=font.getReverseGlyphMap(),
    )
    font["CPAL"] = buildCPAL(
        palettes,
        paletteTypes=[
            ColorPaletteType.USABLE_WITH_DARK_BACKGROUND,
            ColorPaletteType.USABLE_WITH_LIGHT_BACKGROUND,
        ],
        paletteLabels=["Dark", "Light"],
        paletteEntryLabels=entry_labels,
        nameTable=cast(table__n_a_m_e, font["name"]),
    )

    output_ttf.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = None
    font.save(output_ttf)

    output_woff2 = output_ttf.with_suffix(".woff2")
    font.flavor = "woff2"
    font.save(output_woff2)
    font.flavor = None

    gsub = cast(table_G_S_U_B_, font["GSUB"])
    lookup_count = len(gsub.table.LookupList.Lookup)
    ttf_size = output_ttf.stat().st_size
    woff2_size = output_woff2.stat().st_size

    dark_summary = ", ".join(f"{b.suffix}={b.dark_hex}" for b in BUCKETS)
    light_summary = ", ".join(f"{b.suffix}={b.light_hex}" for b in BUCKETS)
    print(
        f"Built {output_ttf} ({ttf_size:,} bytes) and {output_woff2} ({woff2_size:,} bytes)\n"
        f"  Family: {family_name}\n"
        f"  Glyphs: {len(font.getGlyphOrder()):,} "
        f"(+{len(extra_glyphs):,} empty, {len(color_glyphs):,} COLR v0, "
        f"{len(lex_extra_glyphs)} non-ASCII lex)\n"
        f"  GSUB lookups: {lookup_count} "
        f"(GPOS={'yes' if 'GPOS' in font else 'no'}, GDEF={'yes' if 'GDEF' in font else 'no'})\n"
        f"  Dark palette (0):  {dark_summary}\n"
        f"  Light palette (1): {light_summary}"
    )
    return output_ttf, output_woff2


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(
        description="Build an OpenType COLR/CPAL + GSUB TypeScript syntax-highlighting font.",
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=DEFAULT_INPUT,
        help=f"Input monospace TTF path (default: {DEFAULT_INPUT})",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"Output TTF path; sibling .woff2 is also written (default: {DEFAULT_OUTPUT})",
    )
    parser.add_argument(
        "--name",
        type=str,
        default=DEFAULT_NAME,
        help=f"Output font family name (default: {DEFAULT_NAME!r})",
    )
    parser.add_argument(
        "--dump-fea",
        type=Path,
        default=None,
        help="Optional path to write generated .fea source (use '-' for stdout)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entry point."""
    args = parse_args(argv)
    build_font(
        input_path=args.input,
        output_ttf=args.output,
        family_name=args.name,
        dump_fea_path=args.dump_fea,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
