"""
Builds the dot-matrix face Quizzr ships, from Doto.

One change: Doto draws zero as a diamond, which next to its own round O and
beside the other digits reads as a shape rather than a number on a clock. This
copies the O's outline — and its variations across the weight and roundness
axes — into the zero, so 0 reads as the round figure a station board shows.

Only the drawing changes. The character is still U+0030, so screen readers,
copy and paste, and search all see a zero. Join codes cannot be confused by it:
their alphabet excludes both O and 0 (core/ids.ts).

Doto is licensed under the SIL Open Font License 1.1 with no Reserved Font
Name. The modified face is renamed "Quizzr Dots" all the same, so it is never
mistaken for the upstream font, and ships with the licence beside it.

Usage (needs fonttools and brotli: pip install fonttools brotli):
    python3 scripts/fonts/patch-doto.py
Reads node_modules/@fontsource-variable/doto (a devDependency kept only as this
script's source; the app never imports it) and writes src/ui/fonts/.
"""

import copy
import pathlib
import shutil

from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / "node_modules/@fontsource-variable/doto"
OUT = ROOT / "src/ui/fonts"
FAMILY = "Quizzr Dots"

SUBSETS = {
    "doto-latin-full-normal.woff2": "quizzr-dots-latin.woff2",
    "doto-latin-ext-full-normal.woff2": "quizzr-dots-latin-ext.woff2",
}


def patch(src: pathlib.Path, dst: pathlib.Path) -> None:
    font = TTFont(src)
    cmap = font.getBestCmap()

    if ord("0") in cmap and ord("O") in cmap:
        zero, oh = cmap[ord("0")], cmap[ord("O")]
        if font["hmtx"][zero][0] != font["hmtx"][oh][0]:
            raise SystemExit(f"{src.name}: 0 and O advance widths differ; refusing to patch")
        font["glyf"][zero] = copy.deepcopy(font["glyf"][oh])
        font["gvar"].variations[zero] = copy.deepcopy(font["gvar"].variations.get(oh, []))
        font["hmtx"][zero] = font["hmtx"][oh]

    for record in font["name"].names:
        if record.nameID in (1, 16):
            record.string = FAMILY
        elif record.nameID == 4:
            record.string = f"{FAMILY} Black"
        elif record.nameID == 6:
            record.string = "QuizzrDots-Black"

    font.flavor = "woff2"
    font.save(dst)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for src_name, dst_name in SUBSETS.items():
        patch(SOURCE / "files" / src_name, OUT / dst_name)
    shutil.copy(SOURCE / "LICENSE", OUT / "OFL.txt")
    print(f"wrote {', '.join(SUBSETS.values())} and OFL.txt to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
