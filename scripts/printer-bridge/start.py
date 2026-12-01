"""Read one prevalidated bridge reservation and return the signed sender's receipt."""
import hashlib
import json
import os
import sys
import tempfile
from datetime import datetime
from pathlib import Path
from time import time

from terminal import Refusal, material_plan, open_catalog_file, sdk_call


def native_config(bridge_path, printer):
    camera = printer["camera"]
    return {
        "bridgeConfig": str(bridge_path),
        "senderDirectory": camera["networkSdkDirectory"],
        "bambuTokens": camera["localSdkLoginPath"],
    }


def dispatch(request, bridge, bridge_path, directory):
    printer = next(p for p in bridge["printers"] if p["id"] == request["printerId"])
    job = "konglo-" + request["runId"]
    file = Path(request["filePath"])
    if (not bridge.get("liveEnabled") or request["operation"] != "start"
            or job != request["expectedJobName"] or request["requireFreshIdle"] is not True
            or request["requireFreshMaterial"] is not True
            or file != Path(bridge["stateDirectory"]) / (job + ".gcode.3mf")):
        raise Refusal("Ungültiger Startauftrag")
    raw = file.read_bytes()
    if hashlib.sha256(raw).hexdigest() != request["sha256"]:
        raise Refusal("Datei geändert")
    deadline = datetime.fromisoformat(request["deadlineAt"].replace("Z", "+00:00")).timestamp()
    if not time() < deadline <= time() + 21:
        raise Refusal("Startfreigabe abgelaufen")
    dest = directory / file.name
    config_file = open_catalog_file(raw, dest)
    material = request["material"]
    plan = material_plan(dest, request["plate"], {
        "confirmed": True, "slots": [material["slot"]], "nozzles": material.get("nozzles", []), "observedAt": material["observedAt"],
    })
    mapping = json.loads(plan["mapping"])
    used_slots = [slot for slot in mapping if slot != -1]
    used_tools = [entry for entry in json.loads(plan["mappingInfo"]) if entry["filamentId"]]
    if len(used_tools) != 1 or plan["ams"] != request["useAms"] or used_slots != request["amsMapping"]:
        raise Refusal("Materialzuordnung geändert")
    sdk_call(native_config(bridge_path, printer), {"id": printer["id"], "name": printer["model"]},
             directory, "print", {**plan, "expectedSlot": material["slot"], "deadlineMs": int(deadline * 1000), "file": str(dest),
                                  "configFile": str(config_file), "job": job, "plate": request["plate"]})


if __name__ == "__main__":
    os.umask(0o077)
    path = Path(os.environ["PRINTER_BRIDGE_CONFIG"])
    config = json.loads(path.read_text())
    with tempfile.TemporaryDirectory(dir="/captures") as scratch:
        if len(sys.argv) == 3 and sys.argv[1] == "--probe":
            target = next(p for p in config["printers"] if p["id"] == sys.argv[2])
            sdk_call(native_config(path, target), {"id": target["id"], "name": target["model"]},
                     Path(scratch), "probe")
        elif sys.argv[1:] == ["--control"]:
            req = json.load(sys.stdin)
            try:
                target = next(p for p in config["printers"] if p["id"] == req["printerId"])
                if (not config.get("liveEnabled")
                        or not 0 < req["deadlineMs"] - time() * 1000 <= 46000):
                    raise Refusal("Bedienauftrag abgelaufen")
                camera_move = req.get("operation") == "camera-position"
                if camera_move:
                    model = target["model"].lower().replace("bambu lab", "").replace(" ", "")
                    if model != "a1mini":
                        raise Refusal("Kameraposition nur für A1 Mini")
                    params = {"expectedJob": req["expectedJob"] or "", "deadlineMs": req["deadlineMs"]}
                else:
                    if req["action"] not in ("pause", "resume", "stop"):
                        raise Refusal("Unbekannter Bedienauftrag")
                    params = {"jobKey": req["jobKey"], "action": req["action"],
                              "deadlineMs": req["deadlineMs"], "multiTool": "H2" in target["model"].upper()}
                sdk_call(native_config(path, target), {"id": target["id"], "name": target["model"]},
                         Path(scratch), "position" if camera_move else "control", params)
                state = "accepted"
            except Refusal:
                state = "rejected"
            except Exception:
                state = "unknown"
            print(json.dumps({"state": state}))
        elif len(sys.argv) == 1:
            request = json.load(sys.stdin)
            try:
                dispatch(request, config, path, Path(scratch))
                state = "accepted"
            except Refusal:
                state = "rejected"
            except Exception:
                state = "unknown"
            print(json.dumps({"runId": request["runId"], "state": state}))
        else:
            sys.exit(2)
