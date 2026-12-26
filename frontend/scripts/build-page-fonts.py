
















from __future__ import annotations

import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

OUT = Path(__file__).resolve().parents[1] / "public" / "page-kit" / "fonts"


def gb2312_level1() -> str:
    chars = []
    for hi in range(0xB0, 0xD8):
        for lo in range(0xA1, 0xFF):
            try:
                chars.append(bytes([hi, lo]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    return "".join(chars)


LATIN = "".join(chr(c) for c in range(0x20, 0x7F)) + "·—–‘’“”…‰′″※€£¥°±×÷"
PUNCT = "".join(chr(c) for c in range(0x3000, 0x3020)) + "".join(
    chr(c) for c in range(0xFF01, 0xFF5F)
)


def write(font: TTFont, text: str, name: str) -> None:
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=text)
    subsetter.subset(font)
    OUT.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(OUT / name)
    print(name, (OUT / name).stat().st_size // 1024, "KB")


def main(src: Path) -> None:
    cjk = gb2312_level1() + LATIN + PUNCT
    for weight in (400, 700):
        font = instancer.instantiateVariableFont(TTFont(src / "serif.ttf"), {"wght": weight})
        write(font, cjk, f"noto-serif-sc-{weight}.woff2")


if __name__ == "__main__":
    main(Path(sys.argv[1]))