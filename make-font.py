"""Build dot5x7.woff2, Green Screen BASIC's dot-matrix font.

A 5 x 7 dot glyph in a 7 x 8 dot cell, like the character generators of late-70s
home computers: 40 columns x 24 rows of these make a 280 x 192 dot text screen.
The glyphs are drawn here, dot by dot, for this page.

Each dot row is drawn 3/4 of a row tall, so the dark gap between scanlines is
part of the text itself, in the HTML texture, rather than a shader pattern
that would alias at a distance. Dots next to each other in a row are joined,
as the beam doesn't switch off between them.

    pip install fonttools brotli
    python make-font.py            # writes dot5x7.woff2 next to this file

At font-size 32px one dot is 4 CSS px: a cell is 28 x 32 px, the scanline gap 1 px.
Lowercase letters use the uppercase glyphs, so typed text looks as it did on a
keyboard without lowercase, but the input keeps what was typed.
"""
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

DOT = 100              # font units per dot
EM = 8 * DOT           # a cell is 8 dots tall, so 1em = one text row
ADVANCE = 7 * DOT      # and 7 dots wide
LIT = 75               # lit part of each dot row; the other 25 units are the scanline gap

GLYPHS = {
    " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
    "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
    '"': [".#.#.", ".#.#.", ".#.#.", ".....", ".....", ".....", "....."],
    "#": [".#.#.", ".#.#.", "#####", ".#.#.", "#####", ".#.#.", ".#.#."],
    "$": ["..#..", ".####", "#.#..", ".###.", "..#.#", "####.", "..#.."],
    "%": ["##...", "##..#", "...#.", "..#..", ".#...", "#..##", "...##"],
    "&": [".#...", "#.#..", "#.#..", ".#...", "#.#.#", "#..#.", ".##.#"],
    "'": ["..#..", "..#..", "..#..", ".....", ".....", ".....", "....."],
    "(": ["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
    ")": [".#...", "..#..", "...#.", "...#.", "...#.", "..#..", ".#..."],
    "*": ["..#..", "#.#.#", ".###.", "..#..", ".###.", "#.#.#", "..#.."],
    "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
    ",": [".....", ".....", ".....", ".....", "..#..", "..#..", ".#..."],
    "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
    ".": [".....", ".....", ".....", ".....", ".....", ".....", "..#.."],
    "/": [".....", "....#", "...#.", "..#..", ".#...", "#....", "....."],
    "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
    "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
    "2": [".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####"],
    "3": ["#####", "....#", "...#.", "..##.", "....#", "#...#", ".###."],
    "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
    "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
    "6": ["..###", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
    "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
    "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
    "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", "###.."],
    ":": [".....", ".....", "..#..", ".....", "..#..", ".....", "....."],
    ";": [".....", ".....", "..#..", ".....", "..#..", "..#..", ".#..."],
    "<": ["...#.", "..#..", ".#...", "#....", ".#...", "..#..", "...#."],
    "=": [".....", ".....", "#####", ".....", "#####", ".....", "....."],
    ">": [".#...", "..#..", "...#.", "....#", "...#.", "..#..", ".#..."],
    "?": [".###.", "#...#", "...#.", "..#..", "..#..", ".....", "..#.."],
    "@": [".###.", "#...#", "#.#.#", "#.###", "#.##.", "#....", ".####"],
    "A": ["..#..", ".#.#.", "#...#", "#...#", "#####", "#...#", "#...#"],
    "B": ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
    "C": [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
    "D": ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
    "E": ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
    "F": ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
    "G": [".####", "#....", "#....", "#..##", "#...#", "#...#", ".####"],
    "H": ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    "I": [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
    "J": ["....#", "....#", "....#", "....#", "....#", "#...#", ".###."],
    "K": ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
    "L": ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
    "M": ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
    "N": ["#...#", "#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#"],
    "O": [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    "P": ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
    "Q": [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
    "R": ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
    "S": [".###.", "#...#", "#....", ".###.", "....#", "#...#", ".###."],
    "T": ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
    "U": ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    "V": ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
    "W": ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
    "X": ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
    "Y": ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
    "Z": ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
    "[": [".###.", ".#...", ".#...", ".#...", ".#...", ".#...", ".###."],
    "\\": [".....", "#....", ".#...", "..#..", "...#.", "....#", "....."],
    "]": [".###.", "...#.", "...#.", "...#.", "...#.", "...#.", ".###."],
    "^": [".....", ".....", "..#..", ".#.#.", "#...#", ".....", "....."],
    "_": [".....", ".....", ".....", ".....", ".....", ".....", "#####"],
    "|": ["..#..", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
}
# Characters the 64-glyph set lacks, drawn with the nearest one it has.
ALIASES = {"`": "'", "{": "(", "}": ")", "~": "-"}
ALIASES.update({c.lower(): c for c in GLYPHS if c.isalpha()})


def glyph_name(ch):
    return "space" if ch == " " else f"uni{ord(ch):04X}"


def draw(rows, first_col, width):
    """rows: strings of '#'/'.'; columns start first_col dots into the cell."""
    pen = TTGlyphPen(None)
    for r, row in enumerate(rows):
        top = EM - r * DOT
        bottom = top - LIT
        c = 0
        while c < len(row):
            if row[c] != "#":
                c += 1
                continue
            start = c
            while c < len(row) and row[c] == "#":
                c += 1
            x0, x1 = (first_col + start) * DOT, (first_col + c) * DOT
            # Clockwise, as TrueType wants outer contours.
            pen.moveTo((x0, bottom)); pen.lineTo((x0, top)); pen.lineTo((x1, top)); pen.lineTo((x1, bottom))
            pen.closePath()
    return pen.glyph()


def build(out):
    glyphs = {".notdef": draw([], 0, 7)}
    cmap = {}
    for ch, rows in GLYPHS.items():
        glyphs[glyph_name(ch)] = draw(rows, 1, 5)
        cmap[ord(ch)] = glyph_name(ch)
    # A full lit cell, scanline gaps included, for the block cursor (U+2588).
    glyphs["block"] = draw(["#######"] * 8, 0, 7)
    cmap[0x2588] = "block"
    for ch, target in ALIASES.items():
        cmap[ord(ch)] = glyph_name(target)

    order = list(glyphs)
    fb = FontBuilder(EM, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    glyf = fb.font["glyf"]
    lsb = {}
    for name in order:
        glyf[name].recalcBounds(glyf)
        lsb[name] = getattr(glyf[name], "xMin", 0)  # empty glyphs have no bounds
    fb.setupHorizontalMetrics({name: (ADVANCE, lsb[name]) for name in order})
    # Ascent = the whole cell, descent 0: with line-height 1 each row is exactly one cell.
    fb.setupHorizontalHeader(ascent=EM, descent=0, lineGap=0)
    fb.setupNameTable({"familyName": "Kiosk Dot 5x7", "styleName": "Regular"})
    fb.setupOS2(version=4, sTypoAscender=EM, sTypoDescender=0, sTypoLineGap=0, usWinAscent=EM, usWinDescent=0,
                fsSelection=0x40 | 0x80)  # REGULAR, USE_TYPO_METRICS
    fb.setupPost(isFixedPitch=1)
    fb.font.flavor = "woff2"
    fb.save(out)


if __name__ == "__main__":
    out = Path(__file__).with_name("dot5x7.woff2")
    build(str(out))
    print(out, out.stat().st_size, "bytes")
