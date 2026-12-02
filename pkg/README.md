# Handwriting renderer (prototype)

Turns your handwriting sample into glyphs, then writes text onto a PDF with natural wobble.

## Setup
pip install pillow numpy scipy reportlab pypdf
(also needs poppler: `pdftoppm`)

## Steps
1. Render your handwriting sample page at 300 dpi:
   pdftoppm -r 300 -png -f 1 -l 1 handwriting.pdf s && mv s-1.png sample300.png
2. Build the glyph library (writes lib.pkl):
   python3 extract_glyphs.py
   NOTE: row positions in `bands` (extract_glyphs.py) match one specific sample layout
   (A-J / a-j, K-T / k-t, U-Z / u-z, 0-9, punctuation row). Adjust them for a new layout.
3. Edit PAGES in build.py: per page, start y (pt), line pitch, and blocks of text.
   Text markup: _{x} subscript, ^{x} superscript, \U...\E underline, ∑@{limits} display sum.
4. Render onto a blank PDF:
   python3 build.py blank.pdf     # writes output.pdf

Wobble settings are in hw.py -> draw_line (slope, wave, word_dy, letter jitter) and make_glyph (rotation).
Handwriting size is hw.S.xh (x-height in points), set in build.py.
