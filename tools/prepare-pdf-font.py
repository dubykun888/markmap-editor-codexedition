"""One-time build of the bundled OFL font. Normal builds use the checked-in WOFF.

Run with Python 3.12 and fonttools 4.69.1, passing a local source directory
containing the three TTFs and matching OFL files listed below. The filenames
in the upstream google/fonts repository are documented in plugin/fonts/README.md.
"""

from hashlib import sha256
from pathlib import Path
import sys

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SOURCE = Path(sys.argv[1])
DEST = Path(__file__).resolve().parents[1] / "plugin" / "fonts"
FILES = [
    ("NotoSansSC-VF.ttf", "OFL.txt", "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da"),
    ("notosanssymbols2.ttf", "notosanssymbols2-OFL.txt", "7d5fb73b7ca67a6798101741f5d280a3d016a56a197afcd4199dbb57b4b82a21"),
    ("notoemoji.ttf", "notoemoji-OFL.txt", "de6c18832938afc99caf132b39d6a30a19bac7f2e812e28db2535b4608d27551"),
]

DEST.mkdir(exist_ok=True)
characters = {}
glyphs = {}
metrics = {}
copyrights = []

# The viewer already measures line breaks and spacing. Keep just the static
# outlines, their Unicode coverage and the metrics required by the PDF font.
for filename, license_file, digest in FILES:
    src = SOURCE / filename
    if sha256(src.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Unexpected upstream font: {filename}")
    font = TTFont(src, recalcTimestamp=False)
    copyrights.append(font["name"].getDebugName(0))
    license_text = (SOURCE / license_file).read_text(encoding="utf-8").splitlines()
    (DEST / license_file).write_text(
        "\n".join(line.rstrip() for line in license_text) + "\n", encoding="utf-8", newline="\n"
    )
    if "fvar" in font:
        instantiateVariableFont(font, {"wght": 400}, inplace=True)
    scale = 1000 / font["head"].unitsPerEm
    face = font.getGlyphSet()
    items = list(font.getBestCmap().items())
    if not glyphs:
        items.insert(0, (None, ".notdef"))
    for cp, name in items:
        if cp in characters:
            continue
        key = f"u{cp:X}" if cp is not None else ".notdef"
        if cp is not None:
            characters[cp] = key
        # Resolve composite references before changing the glyph order.
        recording = DecomposingRecordingPen(face)
        face[name].draw(recording)
        pen = TTGlyphPen(None)
        recording.replay(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
        glyphs[key] = pen.glyph()
        advance, bearing = font["hmtx"][name]
        metrics[key] = (round(advance * scale), round(bearing * scale))

builder = FontBuilder(1000, isTTF=True)
builder.setupGlyphOrder(list(glyphs))
builder.setupCharacterMap(characters)
builder.setupGlyf(glyphs)
builder.setupHorizontalMetrics(metrics)
builder.setupHorizontalHeader(ascent=1160, descent=-288)
builder.setupNameTable({
    "familyName": "Map Sans", "styleName": "Regular", "fullName": "Map Sans Regular",
    "psName": "MapSans-Regular", "uniqueFontIdentifier": "MapSans-Regular-1.0",
    "version": "Version 1.0", "copyright": "\n".join(copyrights),
    "licenseDescription": "Licensed under the SIL Open Font License, Version 1.1.",
    "licenseInfoURL": "https://openfontlicense.org/",
})
builder.setupOS2(sTypoAscender=880, sTypoDescender=-120, usWinAscent=1160,
                 usWinDescent=288, sCapHeight=733, sxHeight=543, fsType=0)
builder.setupPost(keepGlyphNames=False)
builder.font["head"].created = builder.font["head"].modified = 3800000000
builder.font.recalcTimestamp = False
builder.font.flavor = "woff"
builder.save(DEST / "map-sans.woff")
print("Map Sans", len(characters), "Unicode characters")
