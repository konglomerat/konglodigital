import io
import unittest
import zipfile
from PIL import Image
from artwork import encode_preview, toolpath_preview, SIDE


class Artwork(unittest.TestCase):
    def test_raster_uses_real_colors_and_fits_the_canvas(self):
        source = Image.new("RGBA", (240, 180))
        source.paste((194, 38, 52, 255), (100, 60, 140, 120))
        buf = io.BytesIO()
        source.save(buf, format="PNG")
        key, palette, runs = encode_preview(buf.getvalue())
        self.assertEqual(len(key), 16)
        self.assertEqual(len(palette), 48)
        self.assertEqual(sum((r >> 4) + 1 for r in runs), SIDE**2)
        self.assertGreater(len({r & 15 for r in runs}), 1)

    def test_fallback_uses_selected_plate_extrusions(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as z:
            z.writestr(
                "Metadata/plate_2.gcode", b"M83\nG0 X10 Y10\nG1 X24 E1\nG1 Y16 E1\n"
            )
        self.assertGreater(len(toolpath_preview(data.getvalue(), 2)), 100)
        with self.assertRaises(KeyError):
            toolpath_preview(data.getvalue(), 1)
