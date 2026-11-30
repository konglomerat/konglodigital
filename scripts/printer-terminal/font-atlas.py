"""Rasterize the site's Fira Sans faces into compact four-bit coverage maps."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

FONTS = Path(__file__).resolve().parents[2] / "public/fonts"


def generate(output):
    out = [
        "typedef struct { unsigned offset; unsigned char w,h,advance; signed char x,y; } Glyph;"
    ]
    for label, face, size in (
        ("small", "Regular", 15),
        ("body", "Bold", 18),
        ("title", "Bold", 25),
    ):
        font = ImageFont.truetype(str(FONTS / ("FiraSans-" + face + ".ttf")), size)
        pixels, glyphs = bytearray(), []
        for code in range(32, 256):
            c = chr(code) if 32 <= code <= 126 or code >= 160 else "?"
            x, y, r, b = font.getbbox(c, anchor="ls")
            w, h = r - x, b - y
            glyphs.append((len(pixels), w, h, round(font.getlength(c)), x, y))
            if w and h:
                image = Image.new("L", (w, h))
                ImageDraw.Draw(image).text((-x, -y), c, 255, font=font, anchor="ls")
                samples = image.tobytes() + b"\0"
                pixels.extend(
                    (samples[i] & 240) | (samples[i + 1] >> 4)
                    for i in range(0, w * h, 2)
                )
        out.append(
            "static const unsigned char "
            + label
            + "_alpha[]={"
            + ",".join(map(str, pixels))
            + "};"
        )
        out.append(
            "static const Glyph "
            + label
            + "_glyphs[]={"
            + ",".join("{%d,%d,%d,%d,%d,%d}" % g for g in glyphs)
            + "};"
        )
    output.write_text("\n".join(out))
