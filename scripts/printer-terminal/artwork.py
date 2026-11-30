"""Small indexed, run-length encoded plate images for the touchscreen."""

import hashlib
import io
from itertools import groupby

from PIL import Image, ImageChops, ImageOps

SIDE = 128
BACKGROUND = (247, 247, 242)


def encode_preview(data):
    with Image.open(io.BytesIO(data)) as source:
        if source.width * source.height > 12_000_000:
            raise ValueError("Vorschau zu groß")
        rgba = source.convert("RGBA")
    background = Image.new("RGB", rgba.size, BACKGROUND)
    background.paste(rgba, mask=rgba.getchannel("A"))
    bounds = rgba.getchannel("A").getbbox()
    if bounds == (0, 0, *rgba.size):
        difference = ImageChops.difference(
            background, Image.new("RGB", rgba.size, background.getpixel((0, 0)))
        )
        bounds = difference.convert("L").point(lambda v: 255 if v > 12 else 0).getbbox()
    art = ImageOps.contain(
        background.crop(bounds) if bounds else background,
        (SIDE - 8, SIDE - 8),
        Image.Resampling.LANCZOS,
    )
    tile = Image.new("RGB", (SIDE, SIDE), BACKGROUND)
    tile.paste(art, ((SIDE - art.width) // 2, (SIDE - art.height) // 2))
    indexed = tile.quantize(16, dither=Image.Dither.NONE)
    palette = bytes(indexed.getpalette()[:48]).ljust(48, b"\0")
    runs = bytearray()
    for color, group in groupby(indexed.tobytes()):
        count = sum(1 for _ in group)
        while count:
            n = min(count, 16)
            runs.append((n - 1) * 16 + color)
            count -= n
    key = hashlib.sha256(palette + runs).hexdigest()[:16]
    return key, palette, bytes(runs)


def toolpath_preview(raw, plate):
    """Draw a top view of extruded paths when the selected plate has no PNG."""
    import math
    import re
    import zipfile
    from PIL import ImageDraw

    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        entry = archive.getinfo(f"Metadata/plate_{int(plate)}.gcode")
        if entry.file_size > 96 * 1024 * 1024:
            raise ValueError("Werkzeugpfad zu groß")
        gcode = archive.read(entry)
    coordinates = re.compile(rb"([XYE])(-?\d+(?:\.\d+)?)")

    def segments():
        x = y = e = 0.0
        relative_xy = relative_e = False
        for line in io.BytesIO(gcode):
            parts = line.split(b";", 1)[0].strip().split(None, 1)
            if not parts:
                continue
            cmd = parts[0]
            if cmd in (b"G90", b"G91"):
                relative_xy = cmd == b"G91"
            elif cmd in (b"M82", b"M83"):
                relative_e = cmd == b"M83"
            elif len(parts) == 2 and cmd in (b"G0", b"G1", b"G2", b"G3", b"G92"):
                args = {k: float(v) for k, v in coordinates.findall(parts[1])}
                if not all(math.isfinite(v) and abs(v) < 1e7 for v in args.values()):
                    raise ValueError("Ungültige Koordinaten")
                if cmd == b"G92":
                    x, y, e = args.get(b"X", x), args.get(b"Y", y), args.get(b"E", e)
                    continue
                nx = x + args.get(b"X", 0) if relative_xy else args.get(b"X", x)
                ny = y + args.get(b"Y", 0) if relative_xy else args.get(b"Y", y)
                ne = e + args.get(b"E", 0) if relative_e else args.get(b"E", e)
                if ne > e and (nx, ny) != (x, y):
                    yield x, y, nx, ny
                x, y, e = nx, ny, ne

    left = bottom = float("inf")
    right = top = float("-inf")
    for x, y, nx, ny in segments():
        left = min(left, x, nx)
        right = max(right, x, nx)
        bottom = min(bottom, y, ny)
        top = max(top, y, ny)
    scale = max(right - left, top - bottom)
    if not math.isfinite(scale) or scale <= 0:
        raise ValueError("Kein druckbarer Pfad")
    factor = 240 / scale
    bitmap = Image.new("RGB", (256, 256), BACKGROUND)
    pen = ImageDraw.Draw(bitmap)
    for x, y, nx, ny in segments():
        pen.line(
            (
                8 + (x - left) * factor,
                8 + (top - y) * factor,
                8 + (nx - left) * factor,
                8 + (top - ny) * factor,
            ),
            fill=(47, 67, 56),
            width=2,
        )
    image = io.BytesIO()
    bitmap.save(image, format="PNG")
    return image.getvalue()
