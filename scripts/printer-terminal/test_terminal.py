from datetime import datetime, timezone
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from terminal import Refusal, material_plan


class MaterialMapping(unittest.TestCase):
    def plan(self, dual=False, wrong_tool=False, stale=False, right=False, left_diameter=0.4, right_diameter=0.4):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "test.gcode.3mf"
            with zipfile.ZipFile(f, "w") as archive:
                config = {
                    "printer_model": "H2D" if dual else "P2S",
                    "filament_ids": ["unused", "GFG03"],
                    "nozzle_diameter": ["0.4", "0.4"] if dual else ["0.4"],
                    "curr_bed_type": "Textured PEI Plate",
                }
                archive.writestr("Metadata/project_settings.config", json.dumps(config))
                archive.writestr(
                    "Metadata/slice_info.config",
                    f"""<config><plate>
                  <metadata key="index" value="1"/><metadata key="filament_maps" value="1 {2 if right else 1}"/>
                  <metadata key="enable_filament_dynamic_map" value="false"/><metadata key="nozzle_volume_type" value="0 0"/>
                  <filament id="2" tray_info_idx="GFG03" type="PETG" color="#000000" used_g="5"/></plate></config>""",
                )
            return material_plan(
                f,
                1,
                {
                    "confirmed": True,
                    "observedAt": "2000-01-01T00:00:00Z"
                    if stale
                    else datetime.now(timezone.utc).isoformat(),
                    "nozzles": [
                        {"extruder": 0, "diameter": right_diameter},
                        {"extruder": 1, "diameter": left_diameter},
                    ],
                    "slots": [
                        {
                            "id": 5,
                            "present": True,
                            "type": "PETG",
                            "loaded": False,
                            "source": "ams",
                            "profile": "GFG03",
                            "extruder": int(dual and not right) ^ int(wrong_tool),
                            "nozzle": 0.4,
                            "color": "161616",
                            "label": "AMS 2 / Fach 2",
                        }
                    ],
                },
            )

    def test_unused_presets_keep_their_index(self):
        plan = self.plan()
        self.assertEqual(json.loads(plan["mapping"]), [-1, 5])
        self.assertEqual(json.loads(plan["mapping2"])[1], {"ams_id": 1, "slot_id": 1})
        self.assertEqual(json.loads(plan["mappingInfo"])[1]["filamentId"], "GFG03")

    def test_h2d_left_tool_is_firmware_extruder_one(self):
        self.assertEqual(
            json.loads(self.plan(dual=True)["mappingInfo"])[1]["nozzleId"], 1
        )
        with self.assertRaises(Refusal):
            self.plan(dual=True, wrong_tool=True)

    def test_h2d_checks_only_the_tool_used_by_the_plate(self):
        plan = self.plan(dual=True, right=True, left_diameter=0.8)
        self.assertEqual(json.loads(plan["mappingInfo"])[1]["nozzleId"], 0)
        self.assertEqual({n["id"]: n["diameter"] for n in json.loads(plan["nozzles"])}, {0: 0.4, 1: 0.8})
        with self.assertRaises(Refusal):
            self.plan(dual=True, right=True, right_diameter=0.8)

    def test_expired_inventory_cannot_start(self):
        with self.assertRaises(Refusal):
            self.plan(stale=True)


if __name__ == "__main__":
    unittest.main()
