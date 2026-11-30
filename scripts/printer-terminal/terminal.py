"""Touch terminal for the ST-LINK USB port. Only an explicit touch can issue a command."""

import argparse
import hashlib
import json
import os
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import time
import unicodedata
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

import serial
from serial.tools.list_ports import comports

MAX_FILE = 50 * 1024 * 1024
SUPPORT = Path.home() / "Library/Application Support/Konglo-Druckterminal"


class Refusal(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, token, body=None, binary=False):
    headers = {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Konglo-Digital/1.0 (+https://digital.konglomerat.org)",
    }
    data = None if body is None else json.dumps(body).encode()
    try:
        with build_opener(NoRedirect()).open(
            Request(url, data=data, headers=headers), timeout=45
        ) as response:
            if binary:
                payload = response.read(MAX_FILE + 1)
                if len(payload) > MAX_FILE or hashlib.sha256(
                    payload
                ).hexdigest() != response.headers.get("X-Content-SHA256"):
                    raise Refusal("Druckdatei unvollstaendig")
                return payload
            return json.loads(response.read(2 * 1024 * 1024))
    except HTTPError as exc:
        raise Refusal(
            {
                401: "Anmeldung pruefen",
                403: "Kein Zugriff",
                404: "Vorlage nicht gefunden",
                503: "Dienst nicht verfuegbar",
            }.get(exc.code, "Dienst meldet Fehler " + str(exc.code))
        ) from None


def ascii_text(value):
    for old, new in (
        ("ä", "ae"),
        ("ö", "oe"),
        ("ü", "ue"),
        ("Ä", "Ae"),
        ("Ö", "Oe"),
        ("Ü", "Ue"),
        ("ß", "ss"),
        ("·", "/"),
    ):
        value = value.replace(old, new)
    return " ".join(
        unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().split()
    )


def material_plan(file, plate, inventory):
    """Resolve only filament actually consumed on this plate to fresh reported trays."""
    if not inventory or not inventory.get("confirmed"):
        raise Refusal("Materialdaten fehlen")
    age = (
        time.time()
        - datetime.fromisoformat(
            inventory["observedAt"].replace("Z", "+00:00")
        ).timestamp()
    )
    if not -2 <= age <= 30:
        raise Refusal("Materialdaten veraltet")
    with zipfile.ZipFile(file) as z:
        xml = ET.fromstring(z.read("Metadata/slice_info.config"))
        cfg = json.loads(z.read("Metadata/project_settings.config"))
    plates = [
        p
        for p in xml.findall("plate")
        if any(
            m.get("key") == "index" and m.get("value") == str(plate)
            for m in p.findall("metadata")
        )
    ]
    if len(plates) != 1:
        raise Refusal("Plattendaten fehlen")
    filaments = [
        f
        for f in plates[0].findall("filament")
        if float(f.get("used_g", "0")) > 0 or float(f.get("used_m", "0")) > 0
    ]
    if not filaments:
        raise Refusal("Kein Filament in Druckdatei")
    metadata = {m.get("key"): m.get("value", "") for m in plates[0].findall("metadata")}
    diameters = [float(v) for v in cfg["nozzle_diameter"]]
    dual = cfg["printer_model"].upper().endswith("H2D")
    nozzle_info = []
    maps = metadata.get("filament_maps", "").split()
    if dual:
        if (
            len(diameters) != 2
            or metadata.get("enable_filament_dynamic_map") != "false"
            or metadata.get("nozzle_volume_type", "").split() != ["0", "0"]
        ):
            raise Refusal("Werkzeugzuordnung in Bambu Studio")
        installed = {n["extruder"]: n["diameter"] for n in inventory.get("nozzles", [])}
        for index, diameter in enumerate(diameters):
            physical = 1 - index
            if installed.get(physical) != diameter:
                raise Refusal("Duesen am H2D pruefen")
            nozzle_info.append(
                {
                    "id": physical,
                    "type": None,
                    "flowSize": "standard_flow",
                    "diameter": diameter,
                }
            )
    elif len(diameters) != 1:
        raise Refusal("Werkzeugzuordnung in Bambu Studio")
    slots = inventory["slots"]
    mapping = [-1] * len(cfg["filament_ids"])
    mapping2 = [{"ams_id": 255, "slot_id": 255} for _ in mapping]
    info = [
        {"ams": -1, "targetColor": "", "filamentId": "", "filamentType": ""}
        for _ in mapping
    ]
    source = None
    labels = []
    for filament in filaments:
        i = int(filament.get("id", "0")) - 1
        color = filament.get("color", "").lstrip("#").upper()
        profile = filament.get("tray_info_idx", "")
        if (
            not 0 <= i < len(mapping)
            or not profile
            or len(color) != 6
            or cfg["filament_ids"][i] != profile
        ):
            raise Refusal("Filamentprofil unklar")
        if dual and (i >= len(maps) or maps[i] not in ("1", "2")):
            raise Refusal("Werkzeugzuordnung unklar")
        extruder = (1 if maps[i] == "1" else 0) if dual else 0
        nozzle = diameters[1 - extruder] if dual else diameters[0]

        def matches(s):
            rgb = s.get("color", "").upper()
            same = rgb == color
            if color == "000000" and len(rgb) == 6:
                values = bytes.fromhex(rgb)
                same = max(values) <= 32 and max(values) - min(values) <= 8
            return (
                same
                and s["present"]
                and s["profile"] == profile
                and s["type"] == filament.get("type")
                and s["extruder"] == extruder
                and s["nozzle"] == nozzle
                and (s["source"] == "ams" or s["loaded"])
            )

        candidates = sorted(
            (s for s in slots if matches(s)),
            key=lambda s: (s["source"] != "ams", not s["loaded"], s["id"]),
        )
        if not candidates:
            raise Refusal("Passende Spule oder Duese fehlt")
        s = candidates[0]
        if source and source != s["source"]:
            raise Refusal("Gemischte Zufuhr in Bambu Studio")
        source = s["source"]
        mapping[i] = s["id"] if source == "ams" else -1
        labels.append(s["label"])
        mapping2[i] = (
            {"ams_id": s["id"] // 4, "slot_id": s["id"] % 4}
            if source == "ams"
            else {"ams_id": 254, "slot_id": 254}
        )
        info[i] = {
            "ams": s["id"],
            "sourceColor": color + "FF",
            "targetColor": s["color"] + "FF",
            "filamentId": profile,
            "filamentType": s["type"],
        }
        if dual:
            info[i]["nozzleId"] = extruder
    bed = {
        "Textured PEI Plate": "textured_plate",
        "Cool Plate": "cool_plate",
        "Engineering Plate": "eng_plate",
        "High Temp Plate": "hot_plate",
        "Smooth PEI Plate / High Temp Plate": "hot_plate",
        "Smooth PEI Plate": "hot_plate",
        "Cool Plate SuperTack": "supertack_plate",
    }.get(cfg.get("curr_bed_type"))
    if not bed:
        raise Refusal("Plattentyp in Bambu Studio pruefen")
    return {
        "ams": source == "ams",
        "mapping": json.dumps(mapping),
        "mappingInfo": json.dumps(info),
        "mapping2": json.dumps(mapping2),
        "nozzles": json.dumps(nozzle_info),
        "bedType": bed,
        "label": ", ".join(labels),
    }


def open_catalog_file(raw, dest):
    dest.write_bytes(raw)
    with zipfile.ZipFile(dest) as z:
        cfg = dest.with_name("config.3mf")
        with zipfile.ZipFile(cfg, "w", compression=zipfile.ZIP_DEFLATED) as out:
            for item in z.infolist():
                if item.filename.startswith("Metadata/") and not item.filename.endswith(
                    (".gcode", ".gcode.md5")
                ):
                    out.writestr(item.filename, z.read(item))
                elif item.filename in ("[Content_Types].xml", "_rels/.rels"):
                    out.writestr(item.filename, z.read(item))
    return cfg


def sdk_call(cfg, printer, directory, mode, params=None):
    camera = next(
        (
            p["camera"]
            for p in json.loads(Path(cfg["bridgeConfig"]).read_text())["printers"]
            if p["id"] == printer["id"]
            and p.get("camera", {}).get("type") == "bambu-cloud"
        ),
        None,
    )
    if not camera:
        raise Refusal("Bambu-Anbindung fehlt")
    auth = json.loads(Path(cfg["bambuTokens"]).read_text())
    ttl = int(auth["expiresAt"] / 1000 - time.time())
    if ttl < 60:
        raise Refusal("Bambu-Anmeldung erneuern")
    profile = fetch(
        "https://api.bambulab.com/v1/user-service/my/profile", auth["token"]
    )
    devices = fetch(
        "https://api.bambulab.com/v1/iot-service/api/user/bind", auth["token"]
    )
    uid = str(profile.get("uidStr") or profile.get("uid") or "")
    if not uid or not any(
        d.get("dev_id") == printer["id"] for d in devices.get("devices", [])
    ):
        raise Refusal("Drucker ist nicht gekoppelt")
    login = {
        "command": "user_login",
        "data": {
            "token": auth["token"],
            "expires_in": str(ttl),
            "refresh_token": auth.get("refreshToken", ""),
            "refresh_expires_in": "31536000" if auth.get("refreshToken") else "0",
            "user": {
                "uid": uid,
                "name": profile.get("name", ""),
                "account": profile.get("account", ""),
                "avatar": profile.get("avatar", ""),
            },
        },
    }
    request = {
        "device": printer["id"],
        "printerName": printer["name"],
        "directory": "/job",
        "login": json.dumps(login),
        **(params or {}),
    }
    for key in ("file", "configFile"):
        if key in request:
            request[key] = "/job/" + Path(request[key]).name
    command = [
        camera["dockerPath"],
        "run",
        "--rm",
        "--init",
        "--platform",
        "linux/arm64",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "-i",
        "-e",
        "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt",
        "-e",
        "SSL_CERT_DIR=/etc/ssl/certs",
        "-e",
        "CURL_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt",
        "-v",
        camera["networkSdkDirectory"] + ":/sdk:ro",
        "-v",
        camera["certificateDirectory"]
        + ":/Applications/BambuStudio.app/Contents/Resources/cert:ro",
        "-v",
        str(SUPPORT / "druck-sender-linux") + ":/sender:ro",
        "-v",
        str(directory) + ":/job",
        "-w",
        "/job",
        camera["dockerImage"],
        "qemu-x86_64",
        "-L",
        "/amd64",
        "/sender",
        mode,
    ]
    result = subprocess.run(
        command,
        input=json.dumps(request) + "\n",
        text=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        timeout=150,
    )
    if mode == "probe":
        import re

        for line in result.stderr.splitlines():
            if re.fullmatch(r"TERMINAL [a-z]+ -?[0-9]+", line):
                print(line, flush=True)
    if result.returncode in (10, 11, 12, 13, 14):
        raise Refusal(
            {
                10: "Bambu-Dienst nicht verfuegbar",
                11: "Bambu-Verbindung fehlt",
                12: "Kein Live-Status",
                13: "Drucker nicht frei",
                14: "Bambu-Anmeldung fehlt",
            }[result.returncode]
        )
    if result.returncode:
        raise RuntimeError("Druckergebnis unklar")


class Terminal:
    def __init__(self, cfg, port):
        self.cfg, self.port = cfg, port
        self.url = cfg["url"].rstrip("/") + "/api/printers/terminal"
        u = urlparse(self.url)
        if u.scheme != "https" and not (
            u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1", "::1")
        ):
            raise ValueError("HTTPS erforderlich")
        self.token = Path(cfg["tokenFile"]).read_text().strip()
        self.db = sqlite3.connect(SUPPORT / "auftraege.sqlite3")
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS runs (job TEXT PRIMARY KEY, printer TEXT, template TEXT, time REAL, state TEXT)"
        )
        self.seq = secrets.randbelow(800000000) + 1
        self.actions = []

    def api(self, printer=None, fmt=None, template=None, body=None):
        args = {
            k: v
            for k, v in (("printer", printer), ("format", fmt), ("template", template))
            if v is not None
        }
        return fetch(self.url + "?" + urlencode(args), self.token, body, fmt == "file")

    def page(self, title, sub, rows):
        self.seq = (self.seq + 1) % 999999998 + 1
        self.actions = [action for _, action in rows]
        fields = ["PAGE", str(self.seq), ascii_text(title)[:32], ascii_text(sub)[:49]]
        for caption, action in rows:
            fields.append(("" if action else "~") + ascii_text(caption)[:37])
        self.port.write(("\t".join(fields + [""] * (9 - len(fields))) + "\n").encode())

    def home(self):
        self.page("3D-Druck", "Verbinde mit Druckerliste ...", [])
        self.printers = self.api()["printers"]
        self.printer_page(0)

    def printer_page(self, n):
        printers = self.printers
        rows = [
            (p["name"], lambda p=p: self.choose_printer(p)) for p in printers[n : n + 3]
        ]
        if len(printers) > 3:
            rows.append(
                (
                    "Weitere Drucker  >"
                    if n + 3 < len(printers)
                    else "<  Erste Drucker",
                    lambda: self.printer_page(n + 3 if n + 3 < len(printers) else 0),
                )
            )
        rows.append(("Alle als geleert melden", lambda: self.confirm_empty(None)))
        self.page("3D-Druck", "Drucker waehlen", rows)

    def choose_printer(self, p):
        self.printer = p
        self.page(p["name"], "Lade Druckvorlagen ...", [])
        data = self.api(p["id"])
        self.templates = data["templates"]
        known = {t["id"]: t for t in self.templates}
        recent = {
            j: t
            for j, t in self.db.execute(
                "SELECT job,template FROM runs WHERE printer=? AND state='accepted' ORDER BY time DESC",
                (p["id"],),
            )
        }
        last = None
        for job in data["recent"]:
            matched = job.get("template") or recent.get(job["name"])
            if matched in known:
                last = matched
                break
        if not last:
            row = self.db.execute(
                "SELECT template FROM runs WHERE printer=? AND state='accepted' ORDER BY time DESC LIMIT 1",
                (p["id"],),
            ).fetchone()
            last = row[0] if row else None
        self.last = known.get(last)
        self.printer_menu()

    def printer_menu(self):
        last = self.last
        rows = [
            ("Letzte Vorlage erneut drucken", lambda: self.choose(last))
            if last
            else ("Noch keine letzte Vorlage", None),
            ("Druckvorlage waehlen", lambda: self.template_page(0)),
            ("Als geleert melden", lambda: self.confirm_empty(self.printer)),
            ("Zur Druckerliste", lambda: self.printer_page(0)),
        ]
        self.page(
            self.printer["name"], last["name"] if last else self.printer["model"], rows
        )

    def template_page(self, n):
        rows = [
            (t["name"], lambda t=t: self.choose(t)) for t in self.templates[n : n + 3]
        ]
        if len(self.templates) > 3:
            rows.append(
                (
                    "Weitere Vorlagen  >"
                    if n + 3 < len(self.templates)
                    else "<  Erste Vorlagen",
                    lambda: self.template_page(
                        n + 3 if n + 3 < len(self.templates) else 0
                    ),
                )
            )
        rows.append(("Zurueck", self.printer_menu))
        self.page("Druckvorlagen", self.printer["name"], rows)

    def confirm_empty(self, p):
        def send():
            self.page("Leermeldung", "Wird gesendet ...", [])
            self.api(body={"action": "emptied", "printer": p["id"] if p else "all"})
            self.page(
                "In Telegram gemeldet",
                p["name"] if p else "Alle Drucker",
                [("Zur Druckerliste", self.home)],
            )

        self.page(
            "Leer melden?",
            p["name"] if p else "Alle Drucker",
            [("Ja, in Telegram melden", send), ("Abbrechen", self.home)],
        )

    def choose(self, t):
        p = self.printer
        self.page(t["name"], "Pruefe Drucker und Material ...", [])
        raw = self.api(p["id"], "file", t["id"])
        with tempfile.TemporaryDirectory(dir=SUPPORT) as directory:
            file = Path(directory) / "vorlage.gcode.3mf"
            file.write_bytes(raw)
            status = self.api(p["id"], "status")
            if not status["idle"]:
                raise Refusal("Drucker ist nicht im Leerlauf")
            try:
                plan = material_plan(file, t["plate"], status["inventory"])
            except Refusal as exc:
                self.page(
                    t["name"],
                    str(exc),
                    [
                        ("In Bambu Studio oeffnen", lambda: self.studio(t, raw)),
                        ("Zurueck", self.printer_menu),
                    ],
                )
                return

        def start():
            self.page(t["name"], "Druckstart wird uebermittelt ...", [])
            self.start(p, t, raw, plan)

        self.page(
            p["name"],
            t["name"],
            [
                (plan["label"], None),
                ("Platte " + str(t["plate"]) + " frei und eingesetzt?", None),
                ("Ja, einmal drucken", start),
                ("Abbrechen", self.printer_menu),
            ],
        )

    def studio(self, t, raw):
        # Keep one content-addressed copy so Studio can finish loading asynchronously.
        target = SUPPORT / "studio"
        target.mkdir(mode=0o700, exist_ok=True)
        path = target / (hashlib.sha256(raw).hexdigest() + ".gcode.3mf")
        if not path.exists():
            path.write_bytes(raw)
        subprocess.run(["/usr/bin/open", "-a", "BambuStudio", str(path)], check=True)
        self.page(
            "Bambu Studio am Mac",
            self.printer["name"],
            [
                ("Dort Drucker und Platte waehlen", None),
                ("Platte " + str(t["plate"]), None),
                ("Zurueck", self.printer_menu),
            ],
        )

    def start(self, p, t, raw, confirmed):
        active = self.db.execute(
            "SELECT state,time FROM runs WHERE printer=? ORDER BY time DESC LIMIT 1",
            (p["id"],),
        ).fetchone()
        if active and active[0] == "pending":
            self.page(
                "Start ungeklart",
                "Auftrag am Drucker kontrollieren",
                [
                    ("Ergebnis am Drucker geprueft", lambda: self.resolve(p)),
                    ("Zurueck", self.printer_menu),
                ],
            )
            return
        if active and time.time() - active[1] < 90:
            raise Refusal("Vorheriger Start wird verarbeitet")
        with tempfile.TemporaryDirectory(dir=SUPPORT) as directory:
            d = Path(directory)
            file = d / "vorlage.gcode.3mf"
            conf = open_catalog_file(raw, file)
            fresh = self.api(p["id"], "status")
            if not fresh["idle"]:
                raise Refusal("Drucker ist nicht im Leerlauf")
            plan = material_plan(file, t["plate"], fresh["inventory"])
            if plan != confirmed:
                raise Refusal("Material hat sich geaendert")
            job = "Konglo-" + uuid.uuid4().hex[:16]
            with self.db:
                self.db.execute(
                    "INSERT INTO runs VALUES (?,?,?,?,?)",
                    (job, p["id"], t["id"], time.time(), "pending"),
                )
            try:
                sdk_call(
                    self.cfg,
                    p,
                    d,
                    "print",
                    {
                        **plan,
                        "file": str(file),
                        "configFile": str(conf),
                        "plate": t["plate"],
                        "job": job,
                    },
                )
            except Refusal:
                with self.db:
                    self.db.execute(
                        "UPDATE runs SET state='rejected' WHERE job=?", (job,)
                    )
                raise
            with self.db:
                self.db.execute("UPDATE runs SET state='accepted' WHERE job=?", (job,))
        self.last = t
        self.page(
            "An Bambu uebermittelt",
            p["name"],
            [(t["name"], None), ("Zurueck", self.printer_menu)],
        )

    def resolve(self, p):
        with self.db:
            self.db.execute(
                "UPDATE runs SET state='reviewed' WHERE printer=? AND state='pending'",
                (p["id"],),
            )
        self.printer_menu()

    def run(self):
        self.home()
        heartbeat = time.monotonic()
        while True:
            if time.monotonic() - heartbeat > 5:
                self.port.write(b"ALIVE\n")
                heartbeat = time.monotonic()
            event = self.port.readline(128).decode("ascii", "replace").strip().split()
            if event[:2] == ["TERMINAL/1", "READY"]:
                self.home()
            if (
                len(event) != 3
                or event[:2] != ["TOUCH", str(self.seq)]
                or not event[2].isdigit()
            ):
                continue
            row = int(event[2])
            if row >= len(self.actions) or self.actions[row] is None:
                continue
            action = self.actions[row]
            self.actions = []
            try:
                action()
            except (
                Refusal,
                OSError,
                ValueError,
                KeyError,
                RuntimeError,
                zipfile.BadZipFile,
                ET.ParseError,
                subprocess.TimeoutExpired,
            ) as exc:
                message = (
                    str(exc)
                    if isinstance(exc, Refusal)
                    else "Ergebnis am Drucker pruefen"
                )
                self.page("Hinweis", message, [("Zur Druckerliste", self.home)])


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=SUPPORT / "terminal.json")
    parser.add_argument("--probe", metavar="DRUCKER_ID")
    args = parser.parse_args()
    cfg = json.loads(args.config.read_text())
    if args.probe:
        with tempfile.TemporaryDirectory(dir=SUPPORT) as directory:
            sdk_call(cfg, {"id": args.probe, "name": ""}, Path(directory), "probe")
        print("Bambu-Sitzung und Live-Status bestaetigt")
        return
    while True:
        try:
            ports = [
                p.device for p in comports() if p.vid == 0x0483 and p.pid == 0x374E
            ]
            if len(ports) != 1:
                raise Refusal("Ein ST-LINK erforderlich")
            with serial.Serial(
                ports[0], 115200, timeout=0.5, write_timeout=2, exclusive=True
            ) as port:
                port.reset_input_buffer()
                port.write(b"\nPING\n")
                if not any(
                    port.readline(128).startswith(b"TERMINAL/1 READY") for _ in range(7)
                ):
                    raise Refusal("Terminal-Firmware fehlt")
                Terminal(cfg, port).run()
        except (OSError, ValueError, Refusal, RuntimeError) as exc:
            print(type(exc).__name__, file=sys.stderr, flush=True)
            time.sleep(5)


if __name__ == "__main__":
    main()
