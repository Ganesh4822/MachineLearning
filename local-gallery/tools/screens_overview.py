"""Combine the rendered screens into one labelled overview image.

Usage (needs Pillow):
    python3 tools/screens_overview.py \\
        android/app/src/screenshotTestDebug/reference/dev/localgallery/screens/ScreenPreviewsKt \\
        docs/screens.png
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

src = Path(sys.argv[1])
out = Path(sys.argv[2])
labels = {
    "Screen1Photos": "Photos",
    "Screen2PhotosDark": "Photos (dark mode)",
    "Screen3Viewer": "Viewer: who's in the photo",
    "Screen3bWhoIsThis": "Who is this?",
    "Screen4PeopleFirstRun": "People: first visit",
    "Screen5PeopleScanning": "People: scanning, same person?",
    "Screen6Person": "A person's photos",
    "Screen7PersonReviewFaces": "Review faces",
    "Screen8CleanUp": "Clean up: duplicates",
    "Screen9Permission": "Asking for access",
}
files = sorted(src.glob("Screen*.png"))
tile_w = 360
shots = []
for f in files:
    key = f.name.split("_")[0]
    im = Image.open(f).convert("RGB")
    im = im.resize((tile_w, round(im.height * tile_w / im.width)), Image.LANCZOS)
    shots.append((labels.get(key, key), im))

cols, gap, label_h, margin = 3, 28, 54, 36
tile_h = max(im.height for _, im in shots)
rows = (len(shots) + cols - 1) // cols
W = margin * 2 + cols * tile_w + (cols - 1) * gap
H = margin * 2 + rows * (tile_h + label_h) + (rows - 1) * gap
sheet = Image.new("RGB", (W, H), (236, 236, 240))
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype("DejaVuSans.ttf", 22)
except OSError:
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 22)
    except OSError:
        font = ImageFont.load_default()
for i, (label, im) in enumerate(shots):
    r, c = divmod(i, cols)
    x = margin + c * (tile_w + gap)
    y = margin + r * (tile_h + label_h + gap)
    # thin frame like a phone screen edge
    draw.rounded_rectangle([x - 3, y - 3, x + tile_w + 2, y + im.height + 2], radius=14, fill=(40, 40, 46))
    sheet.paste(im, (x, y))
    tw = draw.textlength(label, font=font)
    draw.text((x + (tile_w - tw) / 2, y + im.height + 14), label, fill=(30, 30, 36), font=font)
out.parent.mkdir(parents=True, exist_ok=True)
sheet.save(out, optimize=True)
print(out, sheet.size, out.stat().st_size // 1024, "KB")
